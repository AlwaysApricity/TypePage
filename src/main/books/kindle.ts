import * as cheerio from 'cheerio'
import { LIMITS } from '@shared/constants'
import { hashBytes } from '@shared/util/hash'
import { collapseWhitespace } from '@shared/util/text'
import { assembleBook, type RawTocNode } from './epub'
import { BookError, isBookError } from './errors'
import { readClassic, readKf8, type KindleContent } from './kindle-content'
import { decodeHuff } from './kindle-huff'
import { corrupt, readKindle, tooLarge, type KindleContainer } from './kindle-records'
import { decodePalmDoc } from './palmdoc'
import type { BookResource, ParseContext, ParsedBook } from './parsed'

function imageType(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes[0] === 0x89 && bytes.toString('ascii', 1, 4) === 'PNG') return 'png'
  if (bytes.toString('ascii', 0, 3) === 'GIF') return 'gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (bytes.toString('ascii', 0, 2) === 'BM') return 'bmp'
  if (/<svg\b/i.test(bytes.toString('utf8', 0, 1024))) return 'svg'
  return undefined
}

function getResources(book: KindleContainer, text: Buffer) {
  const resources = new Map<string, BookResource>()
  const archive = new Map<string, Uint8Array>()
  const paths = new Map<string, string>()
  function add(key: string, bytes: Buffer) {
    if (paths.has(key)) return paths.get(key)
    const type = imageType(bytes)
    if (!type) return undefined
    if (bytes.length > LIMITS.maxSingleEntryBytes || resources.size >= LIMITS.maxZipEntries) tooLarge()
    const path = key + '.' + type
    // 独立的 backing store，避免进程间传图时反复复制整本书。
    resources.set(path, { bytes: new Uint8Array(bytes), mime: type === 'svg' ? 'image/svg+xml' : 'image/' + type })
    paths.set(key, path)
    return path
  }
  function embedded(offset?: number) {
    if (offset === undefined || !Number.isSafeInteger(offset) || offset < 0) return undefined
    const record = book.records[book.firstResource + offset]
    return record && add('image-' + offset, record)
  }
  function replaceUris(html: string) {
    return html.replace(/kindle:(flow|embed):([0-9a-v]+)(?:\?mime=[\w.+/-]+)?/gi, (uri, kind: string, value: string) => {
      const index = parseInt(value, 32)
      if (kind.toLowerCase() === 'embed') return embedded(index - 1) ?? uri
      return paths.get('flow-' + index) ?? uri
    })
  }
  // 先解析图形，再改写样式表内可前向引用的资源地址。
  for (let i = 1; i < book.flows.length; i++) {
    const [from, to] = book.flows[i]
    const key = 'flow-' + i
    if (!add(key, text.subarray(from, to))) paths.set(key, key + '.css')
  }
  for (let i = 1; i < book.flows.length; i++) {
    const path = paths.get('flow-' + i)
    if (!path?.endsWith('.css')) continue
    const [from, to] = book.flows[i]
    archive.set(path, Buffer.from(replaceUris(book.decoder.decode(text.subarray(from, to)))))
  }
  return { resources, archive, embedded, replaceUris }
}

function indexTitles(nodes: RawTocNode[], titles = new Map<string, RawTocNode[]>()) {
  for (const node of nodes) {
    if (node.targetPath) {
      const items = titles.get(node.targetPath) ?? []
      items.push(node)
      titles.set(node.targetPath, items)
    }
    indexTitles(node.children, titles)
  }
  return titles
}

// 旧版 MOBI 通常以加粗段落表示标题。利用目录恢复语义，保留小节级跳转。
function markTitles($: cheerio.CheerioAPI, titles: RawTocNode[]) {
  if (!titles.length) return
  const byTitle = new Map(titles.map((title, i) => [title.title, i]))
  $('h1,h2,h3,h4,h5,h6,p').each((_, element) => {
    const $el = $(element)
    const title = collapseWhitespace($el.text())
    const i = byTitle.get(title)
    if (i === undefined) return
    byTitle.delete(title)
    if (element.tagName === 'p') element.tagName = i === 0 ? 'h1' : 'h2'
    if (i > 0) {
      const id = $el.attr('id') || 'kindle-heading-' + i
      $el.attr('id', id)
      titles[i].fragment = id
    }
  })
}

function normalize(content: KindleContent, assets: ReturnType<typeof getResources>, book: KindleContainer) {
  const chapters: { item: { href: string }; raw: string; index: number }[] = []
  const titles = indexTitles(content.toc)
  let coverPath = assets.embedded(book.cover)
  for (const { href, raw } of content.documents) {
    const $ = cheerio.load(assets.replaceUris(raw))
    $('img[recindex]').each((_, image) => {
      const src = assets.embedded(Number($(image).attr('recindex')) - 1)
      if (src) $(image).attr('src', src)
      $(image).removeAttr('recindex')
    })
    $('a[filepos],a[href^="kindle:pos:"]').each((_, link) => {
      const target = content.resolve($(link).attr('filepos') ?? $(link).attr('href') ?? '')
      if (target) $(link).attr('href', target)
      $(link).removeAttr('filepos')
    })
    const body = $('body')
    const visible = body.text().trim()
    const images = body.find('img,svg image')
    if (!visible && !images.length && !body.find('hr,svg').length) continue
    if (!chapters.length && content.documents.length > 1 && images.length === 1 && !visible) {
      const image = images.first()
      const src = image.attr('src') ?? image.attr('href') ?? image.attr('xlink:href')
      if (src && assets.resources.has(src) && (!coverPath || coverPath === src) && !titles.has(href)) {
        coverPath = src
        continue
      }
    }
    // 仅在导航资源是独立的链接列表时去重；正文与目录共页时保留原文。
    if (href === content.tocPage && content.toc.length && !titles.has(href) && !images.length) {
      const clone = body.clone()
      clone.find('a').remove()
      if (/^(table of contents|contents|目[录錄次])?$/i.test(collapseWhitespace(clone.text()))) continue
    }
    markTitles($, titles.get(href) ?? [])
    chapters.push({ item: { href }, raw: $.html(), index: chapters.length })
  }
  return { chapters, coverPath: coverPath ?? assets.embedded(book.thumbnail) }
}

export async function parseKindle(bytes: Uint8Array, ctx: ParseContext, format: 'mobi' | 'azw3'): Promise<ParsedBook> {
  try {
    const book = readKindle(bytes)
    const text = book.compression === 17480 ? decodeHuff(book)
      : decodePalmDoc(book.textRecords, book.compression, book.flags, book.length)
    const content = book.kf8 ? readKf8(book, text) : readClassic(book, text)
    const assets = getResources(book, text)
    const { chapters, coverPath } = normalize(content, assets, book)
    if (!chapters.length) throw new BookError('EMPTY', '这本 Kindle 电子书没有可排版的正文')
    const metadata = book.metadata
    if (!metadata.title) metadata.title = ctx.fileName.replace(/\.[^.]+$/, '')
    if (coverPath) metadata.coverPath = coverPath
    return assembleBook({
      ctx, format, fingerprint: format + '-' + hashBytes(bytes), metadata,
      chapterSources: chapters, resources: assets.resources, archive: assets.archive, rawToc: content.toc
    })
  } catch (error) {
    if (isBookError(error)) throw error
    corrupt()
  }
}
