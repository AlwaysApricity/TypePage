import * as cheerio from 'cheerio'
import { XMLParser } from 'fast-xml-parser'
import { LIMITS } from '@shared/constants'
import type { BookMetadata, BookWarning, ChapterContent, ChapterSummary, TocItem } from '@shared/types'
import { hashBytes } from '@shared/util/hash'
import { hrefFragment, resolveBookPath, toResourceUrl } from '@shared/util/path'
import { collapseWhitespace, countWords } from '@shared/util/text'
import { scopeChapterCss } from './css-scope'
import { BookError } from './errors'
import { sanitizeChapterHtml } from './html'
import type { BookResource, ParsedBook, ParseContext } from './parsed'
import { unzipBook } from './zip'

type XmlRecord = Record<string, unknown>

interface ManifestItem {
  id: string
  href: string
  mediaType: string
  properties: string[]
}

export interface RawTocNode {
  title: string
  targetPath: string | null
  fragment: string | undefined
  children: RawTocNode[]
}

const MAX_TOC_ITEMS = 5000
const MAX_TOC_TITLE_LENGTH = 200
const MAX_TOC_DEPTH = 6
const MAX_CHAPTER_TITLE_LENGTH = 80
const CSS_PER_CHAPTER_LIMIT = 512 * 1024
const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, blockquote, li, figure, table, pre, hr, dl'

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false
})

const IMAGE_EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif'
}

const SUPPORTED_IMAGE_MIMES = new Set(Object.values(IMAGE_EXT_MIME))

function isRecord(value: unknown): value is XmlRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  if (value === null || value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function attrOf(node: unknown, name: string): string | undefined {
  if (!isRecord(node)) return undefined
  const value = node[`@_${name}`]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

function textOf(node: unknown): string {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (Array.isArray(node)) {
    for (const item of node) {
      const text = textOf(item)
      if (text.trim() !== '') return text
    }
    return ''
  }
  if (isRecord(node)) {
    if ('#text' in node) return textOf(node['#text'])
    return ''
  }
  return ''
}

/** 解码 HTML 实体、去掉可能的标签并折叠空白 */
function decodeHtmlText(input: string): string {
  if (!input) return ''
  try {
    const $ = cheerio.load(input, null, false)
    return collapseWhitespace($.root().text())
  } catch {
    return collapseWhitespace(input)
  }
}

function cleanMetaValue(node: unknown): string {
  return decodeHtmlText(textOf(node))
}

function decodeEntryText(bytes: Uint8Array | undefined): string | null {
  if (!bytes) return null
  try {
    if (bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes.subarray(2))
      }
      if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes.subarray(2))
      }
    }
    return new TextDecoder('utf-8').decode(bytes)
  } catch {
    return null
  }
}

function parseXmlDocument(text: string, label: string): XmlRecord {
  try {
    const parsed: unknown = xmlParser.parse(text)
    return isRecord(parsed) ? parsed : {}
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new BookError('CORRUPT', `${label}已损坏`, detail)
  }
}

function fallbackTitleFromPath(path: string): string {
  const base = path.split('/').pop() ?? path
  const slashDot = base.lastIndexOf('.')
  const name = slashDot > 0 ? base.slice(0, slashDot) : base
  return collapseWhitespace(name) || '未命名'
}

function extractDocumentTitle(html: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (!match) return ''
  return decodeHtmlText(match[1] ?? '')
}

function normalizeImageMime(mime: string): string | null {
  const cleaned = (mime.split(';')[0] ?? '').trim().toLowerCase()
  if (!cleaned) return null
  if (cleaned === 'image/jpg') return 'image/jpeg'
  return SUPPORTED_IMAGE_MIMES.has(cleaned) ? cleaned : null
}

function imageMimeFromPath(path: string): string | null {
  const slash = path.lastIndexOf('/')
  const base = slash >= 0 ? path.slice(slash + 1) : path
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return null
  return IMAGE_EXT_MIME[base.slice(dot + 1).toLowerCase()] ?? null
}

// ---------- 目录解析 ----------

function parseNavOl(
  $: cheerio.CheerioAPI,
  ol: ReturnType<cheerio.CheerioAPI>,
  depth: number,
  navPath: string,
  state: { count: number }
): RawTocNode[] {
  const result: RawTocNode[] = []
  if (depth > MAX_TOC_DEPTH) return result
  const listItems = ol.children('li').toArray()
  for (const li of listItems) {
    if (state.count >= MAX_TOC_ITEMS) break
    const $li = $(li)
    const $anchor = $li.children('a').first()
    const nestedOls = $li.children('ol').toArray()
    const title = $anchor.length > 0 ? collapseWhitespace($anchor.text()).slice(0, MAX_TOC_TITLE_LENGTH) : ''
    if (title) {
      if (state.count >= MAX_TOC_ITEMS) break
      state.count++
      const href = ($anchor.attr('href') ?? '').trim()
      let targetPath: string | null = null
      let fragment: string | undefined
      if (href) {
        const rawFrag = hrefFragment(href)
        fragment = rawFrag === '' ? undefined : rawFrag
        targetPath = href.startsWith('#') ? navPath : resolveBookPath(navPath, href)
      }
      const node: RawTocNode = { title, targetPath, fragment, children: [] }
      result.push(node)
      if (nestedOls.length > 0 && depth + 1 <= MAX_TOC_DEPTH) {
        for (const nested of nestedOls) {
          node.children.push(...parseNavOl($, $(nested), depth + 1, navPath, state))
        }
      }
    } else {
      // 空标题：跳过自身，把子项提升到当前层级
      for (const nested of nestedOls) {
        result.push(...parseNavOl($, $(nested), depth, navPath, state))
      }
    }
  }
  return result
}

function parseNavDocument(html: string, navPath: string): RawTocNode[] {
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(html)
  } catch {
    return []
  }
  try {
    const navElements = $('nav').toArray()
    let chosen: (typeof navElements)[number] | null = null
    for (const el of navElements) {
      const type = ($(el).attr('epub:type') ?? '').toLowerCase()
      if (type.split(/\s+/).includes('toc')) {
        chosen = el
        break
      }
    }
    if (!chosen) {
      for (const el of navElements) {
        if ($(el).find('ol').length > 0) {
          chosen = el
          break
        }
      }
    }
    if (!chosen) return []
    const $ol = $(chosen).find('ol').first()
    if ($ol.length === 0) return []
    return parseNavOl($, $ol, 0, navPath, { count: 0 })
  } catch {
    return []
  }
}

function parseNcxPoints(points: unknown, depth: number, ncxPath: string, state: { count: number }): RawTocNode[] {
  const result: RawTocNode[] = []
  if (depth > MAX_TOC_DEPTH) return result
  for (const point of asArray(points)) {
    if (state.count >= MAX_TOC_ITEMS) break
    if (!isRecord(point)) continue
    const navLabelRaw = point.navLabel
    const navLabel = Array.isArray(navLabelRaw) ? navLabelRaw[0] : navLabelRaw
    const labelText = isRecord(navLabel) ? textOf(navLabel.text) : ''
    const title = collapseWhitespace(decodeHtmlText(labelText)).slice(0, MAX_TOC_TITLE_LENGTH)
    const children = point.navPoint
    if (title) {
      if (state.count >= MAX_TOC_ITEMS) break
      state.count++
      const contentRaw = point.content
      const contentNode = Array.isArray(contentRaw) ? contentRaw[0] : contentRaw
      const src = (attrOf(contentNode, 'src') ?? '').trim()
      let targetPath: string | null = null
      let fragment: string | undefined
      if (src) {
        const rawFrag = hrefFragment(src)
        fragment = rawFrag === '' ? undefined : rawFrag
        targetPath = resolveBookPath(ncxPath, src)
      }
      const node: RawTocNode = { title, targetPath, fragment, children: [] }
      result.push(node)
      if (children !== undefined && depth + 1 <= MAX_TOC_DEPTH) {
        node.children.push(...parseNcxPoints(children, depth + 1, ncxPath, state))
      }
    } else if (children !== undefined) {
      result.push(...parseNcxPoints(children, depth, ncxPath, state))
    }
  }
  return result
}

function parseNcxDocument(text: string, ncxPath: string): RawTocNode[] {
  let parsed: XmlRecord
  try {
    const raw: unknown = xmlParser.parse(text)
    parsed = isRecord(raw) ? raw : {}
  } catch {
    return []
  }
  try {
    const ncx = isRecord(parsed.ncx) ? parsed.ncx : parsed
    const navMap = isRecord(ncx.navMap) ? ncx.navMap : undefined
    if (!navMap) return []
    return parseNcxPoints(navMap.navPoint, 0, ncxPath, { count: 0 })
  } catch {
    return []
  }
}

function collectTocStartTitles(nodes: RawTocNode[], out: Map<string, string>): void {
  for (const node of nodes) {
    if (node.targetPath && !node.fragment && !out.has(node.targetPath)) {
      out.set(node.targetPath, node.title)
    }
    collectTocStartTitles(node.children, out)
  }
}

function findTocFragment(nodes: RawTocNode[], targetPath: string, knownIds: Set<string>): string | null {
  for (const node of nodes) {
    if (node.targetPath === targetPath && node.fragment && knownIds.has(node.fragment)) {
      return node.fragment
    }
    const child = findTocFragment(node.children, targetPath, knownIds)
    if (child) return child
  }
  return null
}

function convertTocNodes(
  nodes: RawTocNode[],
  depth: number,
  state: { counter: number },
  docToChapter: Map<string, number>,
  knownIdsByDoc: Map<string, Set<string>>
): TocItem[] {
  const result: TocItem[] = []
  for (const node of nodes) {
    const chapterIndex = node.targetPath ? docToChapter.get(node.targetPath) ?? -1 : -1
    let anchor: string | undefined
    if (chapterIndex >= 0) {
      const ids = node.targetPath ? knownIdsByDoc.get(node.targetPath) : undefined
      if (node.fragment && ids?.has(node.fragment)) {
        anchor = `tp-ch-${chapterIndex}--${node.fragment}`
      } else {
        anchor = `tp-ch-${chapterIndex}`
      }
    }
    const id = `toc-${++state.counter}`
    const item: TocItem = {
      id,
      title: node.title,
      chapterIndex,
      depth,
      children: convertTocNodes(node.children, depth + 1, state, docToChapter, knownIdsByDoc)
    }
    if (anchor !== undefined) item.anchor = anchor
    result.push(item)
  }
  return result
}

// ---------- 封面页识别 ----------

function detectCoverPageImage(
  html: string,
  item: ManifestItem,
  coverPath: string | undefined,
  addResource: (path: string) => BookResource | null
): string | null {
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(html)
  } catch {
    return null
  }
  try {
    $('script, style, head, svg title, svg desc').remove()
    const bodyText = collapseWhitespace($('body').text())
    // 题记、诗歌和短章也可能只有一张插图，不按字数判断封面。
    const coverLabel = /^(?:cover(?: page)?|封面[页頁]?|表紙)$/i.test(bodyText)
    if (bodyText && !coverLabel) return null
    const imageEls = $('img').toArray()
    const svgImages = $('svg image').toArray()
    if (imageEls.length + svgImages.length !== 1) return null
    let src = ''
    if (imageEls.length === 1) {
      src = ($(imageEls[0]!).attr('src') ?? '').trim()
    } else {
      const $img = $(svgImages[0]!)
      src = ($img.attr('href') ?? $img.attr('xlink:href') ?? '').trim()
    }
    if (!src || /^data:/i.test(src)) return null
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return null
    const resolved = resolveBookPath(item.href, src)
    if (!resolved) return null
    if (coverPath && resolved !== coverPath) return null
    if (!coverPath && !coverLabel) {
      const coverName = /^(?:(?:front[-_]?)?cover(?:[-_]?page)?|title[-_]?page|封面|表紙)(?:[-_]?\d+)?$/i
      const named = [item.id, fallbackTitleFromPath(item.href), fallbackTitleFromPath(resolved)].some((s) => coverName.test(s))
      const marked = $('[epub\\:type~="cover"], [role="doc-cover"]').length > 0
      if (!named && !marked) return null
    }
    if (!addResource(resolved)) return null
    return resolved
  } catch {
    return null
  }
}

// ---------- CSS 截断 ----------

function truncateCssSafely(css: string, maxLength: number): string {
  if (maxLength <= 0) return ''
  if (css.length <= maxLength) return css
  let depth = 0
  let lastClose = 0
  let openAtLastClose = 0
  let quote: string | null = null
  let inComment = false
  let escaped = false
  // 预留少量字符用于补全未闭合的括号，保证截断结果不超过 maxLength
  const scanLimit = Math.max(0, maxLength - 4)
  for (let i = 0; i < scanLimit && i < css.length; i++) {
    const ch = css[i]!
    if (inComment) {
      if (ch === '*' && css[i + 1] === '/') {
        inComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && css[i + 1] === '*') {
      inComment = true
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      if (depth > 0) depth--
      lastClose = i + 1
      openAtLastClose = depth
    }
  }
  if (lastClose === 0) return ''
  let result = css.slice(0, lastClose)
  for (let i = 0; i < openAtLastClose; i++) result += '}'
  return result
}

// ---------- 主流程 ----------

/**
 * 解析 EPUB 2/3 字节。所有书内内容视为不可信数据；
 * 除 BookError 外不向外抛出未捕获异常。
 */
export function parseEpub(bytes: Uint8Array, ctx: ParseContext): ParsedBook {
  try {
    return parseEpubInner(bytes, ctx)
  } catch (err) {
    if (err instanceof BookError) throw err
    const detail = err instanceof Error ? err.message : String(err)
    throw new BookError('CORRUPT', 'EPUB 文件内容异常，无法解析', detail)
  }
}

function parseEpubInner(bytes: Uint8Array, ctx: ParseContext): ParsedBook {
  // 1. 入口检查：不是 ZIP
  if (bytes.length < 2 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new BookError('UNSUPPORTED_FORMAT', '这不是有效的 EPUB 文件（不是 ZIP 压缩包）')
  }
  const archive = unzipBook(bytes)

  if (!archive.has('META-INF/container.xml')) {
    throw new BookError('CORRUPT', 'EPUB 缺少 META-INF/container.xml，可能不是电子书或文件已损坏')
  }
  if (archive.has('META-INF/encryption.xml') || archive.has('META-INF/rights.xml')) {
    throw new BookError('DRM', '这本书受 DRM 保护，TypePage 只能处理无 DRM 的电子书')
  }

  // 2. container.xml → OPF 路径
  const containerText = decodeEntryText(archive.get('META-INF/container.xml'))
  if (containerText === null) {
    throw new BookError('CORRUPT', 'EPUB 的 META-INF/container.xml 无效或已损坏')
  }
  const containerDoc = parseXmlDocument(containerText, 'EPUB 的 META-INF/container.xml')
  const containerNode = isRecord(containerDoc.container) ? containerDoc.container : containerDoc
  const rootfilesNode = isRecord(containerNode.rootfiles) ? containerNode.rootfiles : undefined
  const rootfileNodes = asArray(rootfilesNode?.rootfile).filter(isRecord)
  const fullPathRaw = rootfileNodes
    .map((node) => attrOf(node, 'full-path'))
    .find((value): value is string => typeof value === 'string' && value.trim() !== '')
  if (!fullPathRaw) {
    throw new BookError('CORRUPT', 'EPUB 的 META-INF/container.xml 无效或已损坏')
  }
  const fullPath = fullPathRaw.trim()
  // 按 EPUB 规范 full-path 以 ZIP 根为基准；同时兼容写成相对 META-INF/container.xml 的归档
  const rootRelative = resolveBookPath('', fullPath)
  const containerRelative = resolveBookPath('META-INF/container.xml', fullPath)
  let opfPath: string | null = null
  if (rootRelative && archive.has(rootRelative)) opfPath = rootRelative
  else if (containerRelative && archive.has(containerRelative)) opfPath = containerRelative
  else opfPath = rootRelative ?? containerRelative
  if (!opfPath) {
    throw new BookError('CORRUPT', 'EPUB 的 META-INF/container.xml 无效或已损坏')
  }
  const opfBytes = archive.get(opfPath)
  if (!opfBytes) {
    throw new BookError('EMPTY', '这本书没有可排版的正文内容')
  }
  const opfText = decodeEntryText(opfBytes)
  if (opfText === null) {
    throw new BookError('CORRUPT', 'EPUB 的 OPF 文件已损坏')
  }
  const opfDoc = parseXmlDocument(opfText, 'EPUB 的 OPF 文件')
  const pkg: XmlRecord = isRecord(opfDoc.package) ? opfDoc.package : opfDoc
  const metadataNode: XmlRecord = isRecord(pkg.metadata) ? pkg.metadata : {}
  const manifestNode: XmlRecord | undefined = isRecord(pkg.manifest) ? pkg.manifest : undefined
  const spineNode: XmlRecord | undefined = isRecord(pkg.spine) ? pkg.spine : undefined

  // 3. 元数据
  const opfTitle = asArray(metadataNode.title)
    .map(cleanMetaValue)
    .find((value) => value !== '')
  const title = opfTitle || fallbackTitleFromPath(ctx.fileName) || '未命名'
  const creators = asArray(metadataNode.creator)
    .map(cleanMetaValue)
    .filter((value) => value !== '')
  const author = creators.length > 0 ? creators.join('、') : undefined
  const language = asArray(metadataNode.language)
    .map(cleanMetaValue)
    .find((value) => value !== '')
  const publisher = asArray(metadataNode.publisher)
    .map(cleanMetaValue)
    .find((value) => value !== '')
  const description = asArray(metadataNode.description)
    .map(cleanMetaValue)
    .find((value) => value !== '')

  const metaNodes = asArray(metadataNode.meta).filter(isRecord)

  // 4. 固定版式检查（优先于空 spine）
  const fixedByMeta = metaNodes.some((meta) => {
    const property = (attrOf(meta, 'property') ?? '').trim().toLowerCase()
    if (property !== 'rendition:layout') return false
    return textOf(meta).trim().toLowerCase() === 'pre-paginated'
  })
  const itemrefNodes = asArray(spineNode?.itemref).filter(isRecord)
  const fixedByItemref = itemrefNodes.some((ref) => {
    const props = (attrOf(ref, 'properties') ?? '').split(/\s+/)
    return props.includes('rendition:layout-pre-paginated')
  })
  if (fixedByMeta || fixedByItemref) {
    throw new BookError('FIXED_LAYOUT', '这是固定版式 EPUB（页面尺寸已写死），首版暂不支持重排')
  }

  // 5. manifest 与 spine
  const manifest = new Map<string, ManifestItem>()
  for (const rawItem of asArray(manifestNode?.item)) {
    if (!isRecord(rawItem)) continue
    const id = (attrOf(rawItem, 'id') ?? '').trim()
    const rawHref = (attrOf(rawItem, 'href') ?? '').trim()
    if (!id || !rawHref) continue
    const href = resolveBookPath(opfPath, rawHref)
    if (!href) continue
    const mediaType = (attrOf(rawItem, 'media-type') ?? '').trim().toLowerCase()
    const properties = (attrOf(rawItem, 'properties') ?? '').split(/\s+/).filter(Boolean)
    manifest.set(id, { id, href, mediaType, properties })
  }

  const spineItems: ManifestItem[] = []
  for (const ref of itemrefNodes) {
    const linear = (attrOf(ref, 'linear') ?? '').trim().toLowerCase()
    if (linear === 'no') continue
    const idref = (attrOf(ref, 'idref') ?? '').trim()
    if (!idref) continue
    const item = manifest.get(idref)
    if (!item) continue
    spineItems.push(item)
    if (spineItems.length > LIMITS.maxChapters) {
      throw new BookError('TOO_LARGE', '章节数量超出首版上限')
    }
  }
  if (spineItems.length === 0) {
    throw new BookError('EMPTY', '这本书没有可排版的正文内容')
  }

  // 6. 资源表（只收图片）
  const manifestMimeByPath = new Map<string, string>()
  for (const item of manifest.values()) {
    const mime = normalizeImageMime(item.mediaType) ?? imageMimeFromPath(item.href)
    if (mime) manifestMimeByPath.set(item.href, mime)
  }
  const resources = new Map<string, BookResource>()
  const addResource = (path: string): BookResource | null => {
    const existing = resources.get(path)
    if (existing) return existing
    const data = archive.get(path)
    if (!data) return null
    const mime = manifestMimeByPath.get(path) ?? imageMimeFromPath(path)
    if (!mime) return null
    const resource: BookResource = { bytes: data, mime }
    resources.set(path, resource)
    return resource
  }
  for (const path of archive.keys()) {
    if (manifestMimeByPath.has(path) || imageMimeFromPath(path)) addResource(path)
  }
  for (const item of manifest.values()) {
    if (manifestMimeByPath.has(item.href)) addResource(item.href)
  }

  // 7. 封面
  let coverPath: string | undefined
  const coverByProperty = [...manifest.values()].find((item) => item.properties.includes('cover-image'))
  if (coverByProperty) {
    addResource(coverByProperty.href)
    if (resources.has(coverByProperty.href)) coverPath = coverByProperty.href
  }
  if (!coverPath) {
    const coverMeta = metaNodes.find((meta) => (attrOf(meta, 'name') ?? '').trim().toLowerCase() === 'cover')
    const coverId = coverMeta ? (attrOf(coverMeta, 'content') ?? '').trim() : ''
    if (coverId) {
      const coverItem = manifest.get(coverId)
      if (coverItem) {
        addResource(coverItem.href)
        if (resources.has(coverItem.href)) coverPath = coverItem.href
      }
    }
  }

  // 第一个 spine 文档像封面页时，把它的图片作为封面（若无更优先来源）并从章节中剔除
  let dropFirstSpine = false
  const firstSpine = spineItems[0]
  if (firstSpine && spineItems.slice(1).some((item) => archive.has(item.href))) {
    const firstRaw = decodeEntryText(archive.get(firstSpine.href))
    if (firstRaw !== null) {
      const detected = detectCoverPageImage(firstRaw, firstSpine, coverPath, addResource)
      if (detected) {
        if (!coverPath) coverPath = detected
        dropFirstSpine = true
      }
    }
  }
  const chapterDocs = dropFirstSpine ? spineItems.slice(1) : spineItems

  // 8. 读取章节正文（缺失或无法解码的跳过）
  interface ChapterSource {
    item: ManifestItem
    raw: string
    index: number
  }
  const chapterSources: ChapterSource[] = []
  let skippedChapters = 0
  for (const item of chapterDocs) {
    const raw = decodeEntryText(archive.get(item.href))
    if (raw === null) {
      skippedChapters++
      continue
    }
    chapterSources.push({ item, raw, index: chapterSources.length })
  }
  if (chapterSources.length === 0) {
    throw new BookError('EMPTY', '这本书没有可排版的正文内容')
  }

  // 9. 目录（EPUB 3 nav 优先，其次 EPUB 2 NCX）
  let rawToc: RawTocNode[] = []
  const navItem = [...manifest.values()].find((item) => item.properties.includes('nav'))
  if (navItem) {
    const navHtml = decodeEntryText(archive.get(navItem.href))
    if (navHtml !== null) rawToc = parseNavDocument(navHtml, navItem.href)
  }
  if (rawToc.length === 0) {
    let ncxItem: ManifestItem | undefined
    const spineTocId = spineNode ? (attrOf(spineNode, 'toc') ?? '').trim() : ''
    if (spineTocId) ncxItem = manifest.get(spineTocId)
    if (!ncxItem) {
      ncxItem = [...manifest.values()].find((item) => item.mediaType === 'application/x-dtbncx+xml')
    }
    if (ncxItem) {
      const ncxText = decodeEntryText(archive.get(ncxItem.href))
      if (ncxText !== null) rawToc = parseNcxDocument(ncxText, ncxItem.href)
    }
  }

  const metadata: BookMetadata = { title }
  if (author) metadata.author = author
  if (language) metadata.language = language
  if (publisher) metadata.publisher = publisher
  if (description) metadata.description = description
  if (coverPath) metadata.coverPath = coverPath

  return assembleBook({
    ctx, format: 'epub', fingerprint: `epub-${hashBytes(bytes)}`,
    metadata, chapterSources, resources, archive, rawToc, skippedChapters
  })
}

interface ReflowableSource {
  ctx: ParseContext
  format: 'epub' | 'mobi' | 'azw3'
  fingerprint: string
  metadata: BookMetadata
  chapterSources: { item: { href: string }; raw: string; index: number }[]
  resources: Map<string, BookResource>
  archive: Map<string, Uint8Array>
  rawToc: RawTocNode[]
  skippedChapters?: number
}

/** EPUB 与 Kindle 统一在此清理 HTML、限定样式作用域并构建章节和目录锚点。 */
export function assembleBook(input: ReflowableSource): ParsedBook {
  const { ctx, format, fingerprint, metadata, resources, archive, chapterSources, rawToc, skippedChapters = 0 } = input
  const resolveResource = (path: string) => resources.has(path) ? toResourceUrl(ctx.bookId, path) : null
  const docToChapter = new Map<string, number>()
  for (const source of chapterSources) {
    if (!docToChapter.has(source.item.href)) docToChapter.set(source.item.href, source.index)
  }
  const tocStartTitles = new Map<string, string>()
  if (rawToc.length > 0) collectTocStartTitles(rawToc, tocStartTitles)

  const resolveLink = (targetPath: string, fragment: string | undefined): string | null => {
    const index = docToChapter.get(targetPath)
    if (index === undefined) return null
    if (fragment) return `#tp-ch-${index}--${fragment}`
    return `#tp-ch-${index}`
  }

  // 10. 逐章处理
  const chapterContents: ChapterContent[] = []
  const chapterSummaries: ChapterSummary[] = []
  const knownIdsByDoc = new Map<string, Set<string>>()
  let totalWords = 0
  let totalChars = 0
  let removedScriptsTotal = 0
  let removedRemoteTotal = 0
  let missingImagesTotal = 0
  let cssDropped = false
  let cssTruncated = false

  for (const source of chapterSources) {
    const index = source.index
    const docPath = source.item.href
    const knownIds = new Set<string>()
    const sanitized = sanitizeChapterHtml(source.raw, {
      bookId: ctx.bookId,
      chapterIndex: index,
      docPath,
      resolveResource,
      resolveLink,
      knownIds
    })
    const notes = sanitized.notes
    removedScriptsTotal += notes.removedScripts
    removedRemoteTotal += notes.removedRemote
    missingImagesTotal += notes.missingImages
    knownIdsByDoc.set(docPath, knownIds)

    // 收集本章 CSS：外部样式表按出现顺序（去重）→ 章节内 <style>
    interface CssSource {
      text: string
      cssPath: string
    }
    const cssSources: CssSource[] = []
    const seenCssPaths = new Set<string>()
    for (const href of notes.stylesheets) {
      const cssPath = resolveBookPath(docPath, href)
      if (!cssPath || seenCssPaths.has(cssPath)) continue
      seenCssPaths.add(cssPath)
      const text = decodeEntryText(archive.get(cssPath))
      if (text === null) continue
      cssSources.push({ text, cssPath })
    }
    for (const block of notes.cssBlocks) {
      if (block.trim() !== '') cssSources.push({ text: block, cssPath: docPath })
    }

    const chapterCss: string[] = []
    const chapterCssUnified: string[] = []
    let remainingKept = CSS_PER_CHAPTER_LIMIT
    let remainingUnified = CSS_PER_CHAPTER_LIMIT
    for (const cssSource of cssSources) {
      let scoped
      try {
        scoped = scopeChapterCss(cssSource.text, {
          chapterIndex: index,
          cssPath: cssSource.cssPath,
          resolveResource
        })
      } catch {
        cssDropped = true
        continue
      }
      if (scoped.notes.some((note) => note.includes('已忽略'))) cssDropped = true
      if (scoped.kept) {
        let keptOut = scoped.kept
        if (keptOut.length > remainingKept) {
          keptOut = truncateCssSafely(keptOut, remainingKept)
          cssTruncated = true
        }
        if (keptOut) {
          chapterCss.push(keptOut)
          remainingKept -= keptOut.length
        }
        let unifiedOut = scoped.unified
        if (unifiedOut) {
          if (unifiedOut.length > remainingUnified) {
            unifiedOut = truncateCssSafely(unifiedOut, remainingUnified)
            cssTruncated = true
          }
          if (unifiedOut) {
            chapterCssUnified.push(unifiedOut)
            remainingUnified -= unifiedOut.length
          }
        }
      }
    }

    // 标题、标题元素与统计
    const $ = cheerio.load(sanitized.html, null, false)
    const $section = $('section.tp-ch').first()
    const $firstHeading = $section.find('h1, h2, h3, h4, h5, h6').first()
    const firstHeadingText = $firstHeading.length > 0 ? collapseWhitespace($firstHeading.text()) : ''
    const tocStartTitle = tocStartTitles.get(docPath)
    let title = ''
    let titleSource: 'toc' | 'heading' | 'docTitle' | 'filename' = 'filename'
    if (tocStartTitle) {
      title = tocStartTitle
      titleSource = 'toc'
    } else if (firstHeadingText) {
      title = firstHeadingText
      titleSource = 'heading'
    } else {
      const docTitle = collapseWhitespace(extractDocumentTitle(source.raw))
      if (docTitle) {
        title = docTitle
        titleSource = 'docTitle'
      } else {
        title = fallbackTitleFromPath(docPath)
        titleSource = 'filename'
      }
    }
    title = title.slice(0, MAX_CHAPTER_TITLE_LENGTH) || '未命名章节'

    let titleEl: any = null
    // 目录已指向章首时，子目录中的锚点是小节，不能套用章标题样式。
    if (rawToc.length > 0 && !(tocStartTitle && $firstHeading.length)) {
      const fragment = findTocFragment(rawToc, docPath, knownIds)
      if (fragment) {
        const wantedId = `tp-ch-${index}--${fragment}`
        $section.find('[id]').each((_, el) => {
          if (titleEl === null && $(el).attr('id') === wantedId) titleEl = $(el)
        })
      }
    }
    if (titleEl === null && $firstHeading.length > 0 && (titleSource === 'toc' || titleSource === 'heading')) {
      titleEl = $firstHeading
    }
    if (titleEl !== null) {
      const classes = String(titleEl.attr('class') ?? '')
        .split(/\s+/)
        .filter((value: string) => value.length > 0)
      if (!classes.includes('tp-ch-title')) classes.push('tp-ch-title')
      titleEl.attr('class', classes.join(' '))
    }

    const innerHtml = $section.length > 0 ? ($section.html() ?? '') : ''
    const finalHtml = `<section class="tp-ch" data-ch="${index}" id="tp-ch-${index}">${innerHtml}</section>`

    const plainText = $section.text()
    const wordCount = countWords(plainText)
    const charCount = plainText.replace(/\s+/g, '').length
    const blockCount = $section.find(BLOCK_SELECTOR).length
    const $firstBlock = $section.find(BLOCK_SELECTOR).first()
    const firstBlockText = $firstBlock.length > 0 ? collapseWhitespace($firstBlock.text()) : ''
    const lead = (title || firstBlockText).slice(0, 40)

    chapterContents.push({
      index,
      title,
      html: finalHtml,
      css: chapterCss,
      cssUnified: chapterCssUnified,
      lead
    })
    chapterSummaries.push({
      index,
      id: `tp-ch-${index}`,
      title,
      href: docPath,
      wordCount,
      charCount,
      blockCount
    })
    totalWords += wordCount
    totalChars += charCount
  }

  // 11. 目录最终构建（需要各章 knownIds 判断片段是否存在）
  let toc: TocItem[]
  let tocGenerated = false
  if (rawToc.length > 0) {
    toc = convertTocNodes(rawToc, 0, { counter: 0 }, docToChapter, knownIdsByDoc)
  } else {
    toc = []
  }
  if (toc.length === 0) {
    tocGenerated = true
    toc = chapterSummaries.map((chapter, i) => ({
      id: `toc-${i + 1}`,
      title: chapter.title,
      chapterIndex: chapter.index,
      anchor: chapter.id,
      depth: 0,
      children: []
    }))
  }

  // 12. 汇总 warnings 与返回结果
  const warnings: BookWarning[] = []
  if (removedScriptsTotal > 0 || removedRemoteTotal > 0) {
    warnings.push({ code: 'SCRIPT_REMOVED', message: '已移除书内脚本与外部资源' })
  }
  if (missingImagesTotal > 0) {
    warnings.push({ code: 'IMAGE_MISSING', message: `有 ${missingImagesTotal} 张图片缺失或无法显示` })
  }
  if (cssDropped) {
    warnings.push({ code: 'CSS_DROPPED', message: '部分书内样式无法解析，已忽略' })
  }
  if (cssTruncated) {
    warnings.push({ code: 'CSS_TRUNCATED', message: '书内样式过大，已截断部分规则' })
  }
  if (skippedChapters > 0) {
    warnings.push({ code: 'CHAPTERS_SKIPPED', message: `有 ${skippedChapters} 个章节文件无法读取，已跳过` })
  }
  if (tocGenerated) {
    warnings.push({ code: 'TOC_GENERATED', message: '原书没有目录，已按标题生成' })
  }

  const summary: ParsedBook['summary'] = {
    format,
    metadata,
    toc,
    chapters: chapterSummaries,
    totalWords,
    totalChars,
    fingerprint,
    warnings
  }

  return { summary, chapters: chapterContents, resources }
}
