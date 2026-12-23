import { zipSync, strToU8 } from 'fflate'
import { resolveBookPath } from '@shared/util/path'

export type ZipInput = string | Uint8Array

export interface BuildZipOptions {
  /** 以 store（不压缩）方式写入的条目名；默认 ['mimetype'] */
  stored?: string[]
}

/** 把 { 路径: 字符串 | Uint8Array } 打成内存 ZIP；mimetype 不压缩放在最前 */
export function buildZip(entries: Record<string, ZipInput>, opts: BuildZipOptions = {}): Uint8Array {
  const stored = new Set(opts.stored ?? ['mimetype'])
  const keys = Object.keys(entries)
  const ordered = keys.includes('mimetype') ? ['mimetype', ...keys.filter((key) => key !== 'mimetype')] : keys
  const zippable: Record<string, [Uint8Array, { level: 0 | 6 }]> = {}
  for (const key of ordered) {
    const value = entries[key]!
    const bytes = typeof value === 'string' ? strToU8(value) : value
    zippable[key] = [bytes, { level: stored.has(key) ? 0 : 6 }]
  }
  return zipSync(zippable)
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]

/** 生成内容可区分的最小图片字节（仅用于解析测试，无需真实解码） */
export function imageBytes(marker = 'img'): Uint8Array {
  const suffix = strToU8(marker)
  const out = new Uint8Array(PNG_HEADER.length + suffix.length)
  out.set(PNG_HEADER, 0)
  out.set(suffix, PNG_HEADER.length)
  return out
}

export interface TocSpec {
  title: string
  /** 相对 nav/NCX 文档路径的 href */
  href?: string
  children?: TocSpec[]
}

export interface ChapterSpec {
  id?: string
  /** 相对 OPF 目录的 href，可含百分号编码，例如 'text/ch1.xhtml' */
  href: string
  title?: string
  /** 章节 body 内部 HTML */
  body?: string
  /** 完整 XHTML 文档；提供时忽略 body/title/cssLinks/inlineCss/headExtra */
  html?: string
  /** <link rel="stylesheet" href> 列表（相对章节文件） */
  cssLinks?: string[]
  /** 章节内 <style> 文本 */
  inlineCss?: string
  /** 额外放入 <head> 的原始标签 */
  headExtra?: string
  linear?: 'yes' | 'no'
  itemrefProperties?: string
  manifestProperties?: string
  mediaType?: string
  /** true 时不写入章节文件（模拟文件缺失） */
  missingFile?: boolean
}

export interface CoverImageSpec {
  /** 相对 OPF 目录的 href */
  href: string
  mediaType?: string
  bytes?: Uint8Array
  id?: string
  properties?: string
  inManifest?: boolean
  missingFile?: boolean
}

export interface EpubSpec {
  opfPath?: string
  title?: string
  authors?: string[]
  language?: string
  publisher?: string
  description?: string
  chapters?: ChapterSpec[]
  nav?: TocSpec[]
  navPath?: string
  ncx?: TocSpec[]
  ncxPath?: string
  coverImage?: CoverImageSpec
  coverMetaId?: string
  extraFiles?: Record<string, ZipInput>
  manifestExtra?: Array<{ id: string; href: string; mediaType: string; properties?: string }>
  metadataExtra?: string
  /** 覆盖自动生成的 spine itemref 列表 */
  spineItemrefs?: Array<{ idref: string; linear?: string; properties?: string }>
  prePaginatedMeta?: boolean
  omitContainer?: boolean
  encryption?: boolean
  rights?: boolean
}

/** 生成标准的 XHTML 章节文档 */
export function buildXhtml(options: {
  title?: string
  body: string
  head?: string
  cssLinks?: string[]
  inlineCss?: string
}): string {
  const headParts: string[] = ['<meta charset="utf-8"/>']
  if (options.title !== undefined) headParts.push(`<title>${escapeXml(options.title)}</title>`)
  for (const href of options.cssLinks ?? []) {
    headParts.push(`<link rel="stylesheet" type="text/css" href="${escapeXml(href)}"/>`)
  }
  if (options.inlineCss !== undefined) {
    headParts.push(`<style type="text/css">${options.inlineCss}</style>`)
  }
  if (options.head) headParts.push(options.head)
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
${headParts.join('\n')}
</head>
<body>
${options.body}
</body>
</html>`
}

function buildNavList(items: TocSpec[]): string {
  const lis = items.map((item) => {
    const hrefAttr = item.href !== undefined ? ` href="${escapeXml(item.href)}"` : ''
    const nested = item.children && item.children.length > 0 ? buildNavList(item.children) : ''
    return `<li><a${hrefAttr}>${escapeXml(item.title)}</a>${nested}</li>`
  })
  return `<ol>${lis.join('')}</ol>`
}

function buildNavDocument(items: TocSpec[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>目录</title></head>
<body>
<nav epub:type="toc" id="toc">
<h1>目录</h1>
${buildNavList(items)}
</nav>
</body>
</html>`
}

function buildNcxPoints(items: TocSpec[], state: { order: number }): string {
  return items
    .map((item) => {
      const order = ++state.order
      const content = item.href !== undefined ? `<content src="${escapeXml(item.href)}"/>` : ''
      const nested = item.children && item.children.length > 0 ? buildNcxPoints(item.children, state) : ''
      return `<navPoint id="np-${order}" playOrder="${order}"><navLabel><text>${escapeXml(item.title)}</text></navLabel>${content}${nested}</navPoint>`
    })
    .join('')
}

function buildNcxDocument(items: TocSpec[], title: string): string {
  const points = buildNcxPoints(items, { order: 0 })
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:uuid:typepage-test"/></head>
<docTitle><text>${escapeXml(title)}</text></docTitle>
<navMap>${points}</navMap>
</ncx>`
}

/** 生成一本内嵌测试用 EPUB */
export function buildEpub(spec: EpubSpec = {}): Uint8Array {
  const opfPath = spec.opfPath ?? 'OEBPS/content.opf'
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
  const resolveFull = (relative: string): string => {
    const resolved = resolveBookPath(opfPath, relative)
    return resolved ?? (opfDir ? `${opfDir}/${relative}` : relative)
  }

  const files: Record<string, ZipInput> = {}
  if (!spec.omitContainer) {
    files['META-INF/container.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="${escapeXml(opfPath)}" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  }
  if (spec.encryption) files['META-INF/encryption.xml'] = '<?xml version="1.0"?><encryption/>'
  if (spec.rights) files['META-INF/rights.xml'] = '<?xml version="1.0"?><rights/>'

  const chapters = spec.chapters ?? []
  const manifestItems: string[] = []
  const spineRefs: string[] = []

  chapters.forEach((chapter, index) => {
    const id = chapter.id ?? `ch${index + 1}`
    const mediaType = chapter.mediaType ?? 'application/xhtml+xml'
    const propsAttr = chapter.manifestProperties
      ? ` properties="${escapeXml(chapter.manifestProperties)}"`
      : ''
    manifestItems.push(
      `<item id="${escapeXml(id)}" href="${escapeXml(chapter.href)}" media-type="${escapeXml(mediaType)}"${propsAttr}/>`
    )
    if (!chapter.missingFile) {
      const html =
        chapter.html ??
        buildXhtml({
          title: chapter.title ?? `Chapter ${index + 1}`,
          body: chapter.body ?? '',
          cssLinks: chapter.cssLinks,
          inlineCss: chapter.inlineCss,
          head: chapter.headExtra
        })
      files[resolveFull(chapter.href)] = html
    }
  })

  if (spec.spineItemrefs) {
    for (const ref of spec.spineItemrefs) {
      const attrs = [`idref="${escapeXml(ref.idref)}"`]
      if (ref.linear) attrs.push(`linear="${escapeXml(ref.linear)}"`)
      if (ref.properties) attrs.push(`properties="${escapeXml(ref.properties)}"`)
      spineRefs.push(`<itemref ${attrs.join(' ')}/>`)
    }
  } else {
    chapters.forEach((chapter, index) => {
      const id = chapter.id ?? `ch${index + 1}`
      const attrs = [`idref="${escapeXml(id)}"`]
      if (chapter.linear === 'no') attrs.push('linear="no"')
      if (chapter.itemrefProperties) attrs.push(`properties="${escapeXml(chapter.itemrefProperties)}"`)
      spineRefs.push(`<itemref ${attrs.join(' ')}/>`)
    })
  }

  if (spec.nav !== undefined) {
    const navPath = spec.navPath ?? 'nav.xhtml'
    manifestItems.push(
      `<item id="nav" href="${escapeXml(navPath)}" media-type="application/xhtml+xml" properties="nav"/>`
    )
    files[resolveFull(navPath)] = buildNavDocument(spec.nav)
  }

  if (spec.ncx !== undefined) {
    const ncxPath = spec.ncxPath ?? 'toc.ncx'
    manifestItems.push(
      `<item id="ncx" href="${escapeXml(ncxPath)}" media-type="application/x-dtbncx+xml"/>`
    )
    files[resolveFull(ncxPath)] = buildNcxDocument(spec.ncx, spec.title ?? 'Test Book')
  }

  if (spec.coverImage) {
    const cover = spec.coverImage
    const id = cover.id ?? 'cover-image'
    const mediaType = cover.mediaType ?? 'image/png'
    if (cover.inManifest !== false) {
      const propsAttr = cover.properties ? ` properties="${escapeXml(cover.properties)}"` : ''
      manifestItems.push(
        `<item id="${escapeXml(id)}" href="${escapeXml(cover.href)}" media-type="${escapeXml(mediaType)}"${propsAttr}/>`
      )
    }
    if (!cover.missingFile) {
      files[resolveFull(cover.href)] = cover.bytes ?? imageBytes(cover.href)
    }
  }

  for (const item of spec.manifestExtra ?? []) {
    const propsAttr = item.properties ? ` properties="${escapeXml(item.properties)}"` : ''
    manifestItems.push(
      `<item id="${escapeXml(item.id)}" href="${escapeXml(item.href)}" media-type="${escapeXml(item.mediaType)}"${propsAttr}/>`
    )
  }

  const metadataParts: string[] = [
    '<dc:identifier id="bookid">urn:uuid:typepage-test</dc:identifier>',
    `<dc:title>${escapeXml(spec.title ?? 'Test Book')}</dc:title>`
  ]
  for (const author of spec.authors ?? []) {
    metadataParts.push(`<dc:creator>${escapeXml(author)}</dc:creator>`)
  }
  if (spec.language !== undefined) metadataParts.push(`<dc:language>${escapeXml(spec.language)}</dc:language>`)
  if (spec.publisher !== undefined) metadataParts.push(`<dc:publisher>${escapeXml(spec.publisher)}</dc:publisher>`)
  if (spec.description !== undefined) {
    metadataParts.push(`<dc:description>${escapeXml(spec.description)}</dc:description>`)
  }
  if (spec.coverMetaId) {
    metadataParts.push(`<meta name="cover" content="${escapeXml(spec.coverMetaId)}"/>`)
  }
  if (spec.prePaginatedMeta) {
    metadataParts.push('<meta property="rendition:layout">pre-paginated</meta>')
  }
  if (spec.metadataExtra) metadataParts.push(spec.metadataExtra)

  const tocAttr = spec.ncx !== undefined ? ' toc="ncx"' : ''
  files[opfPath] = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metadataParts.join('\n')}
</metadata>
<manifest>
${manifestItems.join('\n')}
</manifest>
<spine${tocAttr}>
${spineRefs.join('\n')}
</spine>
</package>`

  for (const [path, value] of Object.entries(spec.extraFiles ?? {})) {
    files[path] = value
  }
  files['mimetype'] = 'application/epub+zip'
  return buildZip(files)
}
