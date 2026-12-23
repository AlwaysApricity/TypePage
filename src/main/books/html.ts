import * as cheerio from 'cheerio'
import sanitizeHtml from 'sanitize-html'
import postcss from 'postcss'
import { hrefFragment, isExternalUrl, resolveBookPath } from '@shared/util/path'

export interface HtmlRewriteContext {
  bookId: string
  chapterIndex: number
  /** 章节文档在书内的规范路径 */
  docPath: string
  /** 资源是否存在：传入规范路径，返回 typepage:// 地址或 null */
  resolveResource: (path: string) => string | null
  /** 内部链接：传入目标文档规范路径与片段，返回改写后的 href（如 '#tp-ch-2--sec'）或 null */
  resolveLink: (targetPath: string, fragment: string | undefined) => string | null
  /** 本章已存在的原始 id 集合（改写后用于判断片段是否存在），可由调用方在改写过程中填充 */
  knownIds?: Set<string>
}

export interface SanitizeNotes {
  /** 被移除的脚本、事件属性与嵌入对象等危险内容的数量 */
  removedScripts: number
  /** 被移除的远程图片、远程样式表等外部资源的数量 */
  removedRemote: number
  /** 因条目不存在而显示为缺失占位的图片数量 */
  missingImages: number
  /** 被整体丢弃的无法处理元素数量（如非单图的 svg） */
  droppedElements: number
  /** 章节内 <style> 的原始文本（按出现顺序） */
  cssBlocks: string[]
  /** 章节内 <link rel="stylesheet"> 的原始 href（按出现顺序；远程地址同时计入 removedRemote） */
  stylesheets: string[]
}

const MAX_DATA_IMAGE_BYTES = 2 * 1024 * 1024

/** 编辑器和草稿中的资源、链接和章节 ID 已在导入时规范化，不能再次加前缀。 */
export function cleanEditedHtml(raw: string, index: number, bookId: string, images: Set<string>): string {
  const $ = cheerio.load(raw, null, false)
  const section = $.root().children('section.tp-ch')
  if (section.length !== 1 || section.attr('data-ch') !== String(index)) throw new Error('章节结构无效，请重新打开编辑器')
  const inner = sanitizeHtml(section.html() ?? '', {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedSchemes: [],
    allowedSchemesByTag: { img: ['typepage', 'data'], a: ['https', 'http', 'mailto'] },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    transformTags: {
      '*': (tagName, attrs) => {
        if (attrs.style) attrs.style = sanitizeInlineStyle(attrs.style)
        if (attrs.id && !attrs.id.startsWith(`tp-ch-${index}--`)) delete attrs.id
        if (tagName === 'img') {
          const src = (attrs.src ?? '').replace(/^typepage:\/\/book\/[a-f0-9]+\//, `typepage://book/${bookId}/`)
          if (images.has(src) || (/^data:image\//i.test(src) && src.length <= MAX_DATA_IMAGE_BYTES)) attrs.src = src
          else delete attrs.src
        }
        if (tagName === 'a' && !/^(#tp-ch-\d+|https?:\/\/|mailto:)/i.test(attrs.href ?? '')) delete attrs.href
        return { tagName, attribs: attrs }
      }
    }
  })
  return `<section class="tp-ch" data-ch="${index}" id="tp-ch-${index}">${inner}</section>`
}

/** sanitize-html 允许的标签：正文常见标签 + MathML 子集 */
const ALLOWED_TAGS = [
  'a', 'abbr', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code',
  'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main',
  'mark', 'nav', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'section', 'small', 'span',
  'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u',
  'ul', 'var', 'wbr',
  // MathML 子集
  'math', 'mi', 'mn', 'mo', 'mrow', 'msup', 'msub', 'mfrac', 'msqrt', 'mtext', 'mspace', 'mstyle',
  'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd', 'semantics'
]

type AllowedAttribute = string | { name: string; multiple?: boolean; values: string[] }

const ALLOWED_ATTRIBUTES: Record<string, AllowedAttribute[]> = {
  '*': ['id', 'class', 'style', 'lang', 'dir', 'title'],
  a: ['href', 'rel', 'data-tp-external'],
  img: ['src', 'alt', 'width', 'height'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
  ol: ['start', 'type', 'reversed'],
  li: ['value'],
  col: ['span'],
  colgroup: ['span'],
  time: ['datetime'],
  details: ['open'],
  span: ['data-tp-href']
}

const DANGEROUS_ELEMENTS =
  'script, noscript, iframe, frame, frameset, object, embed, applet, form, input, button, select, textarea, template'

const DANGEROUS_STYLE_VALUE_RE = /url\s*\(|expression\s*\(|javascript:|behavior|-moz-binding|@import/i

/** 清洗内联 style 属性里的声明；无法解析或全被丢弃时返回空串 */
export function sanitizeInlineStyle(style: string): string {
  let root: postcss.Root
  try {
    root = postcss.parse(style)
  } catch {
    return ''
  }
  const kept: string[] = []
  root.each((node) => {
    if (node.type !== 'decl') return
    const prop = node.prop
    const propLower = prop.toLowerCase()
    const value = node.value
    if (
      propLower === 'behavior' ||
      propLower === '-moz-binding' ||
      DANGEROUS_STYLE_VALUE_RE.test(value) ||
      DANGEROUS_STYLE_VALUE_RE.test(propLower)
    ) {
      return
    }
    if (propLower === 'position' && value.trim().toLowerCase() === 'fixed') return
    kept.push(`${prop}: ${value}${node.important ? ' !important' : ''}`)
  })
  return kept.join('; ')
}

function imageFileName(rawSrc: string, resolvedPath: string | null): string {
  if (resolvedPath) {
    const base = resolvedPath.split('/').pop()
    if (base) return base
  }
  const cut = rawSrc.split(/[?#]/)[0] ?? ''
  let decoded = cut
  try {
    decoded = decodeURIComponent(cut)
  } catch {
    decoded = cut
  }
  const base = decoded.split('/').pop()
  return (base ?? '').trim() || '未知图片'
}

/** 清洗并改写一章正文，返回 <section class="tp-ch" data-ch="N" id="tp-ch-N">…</section> */
export function sanitizeChapterHtml(
  html: string,
  ctx: HtmlRewriteContext
): { html: string; notes: SanitizeNotes } {
  const notes: SanitizeNotes = {
    removedScripts: 0,
    removedRemote: 0,
    missingImages: 0,
    droppedElements: 0,
    cssBlocks: [],
    stylesheets: []
  }
  const knownIds = ctx.knownIds ?? new Set<string>()
  const prefix = `tp-ch-${ctx.chapterIndex}--`

  // ---------- 预处理：提取 <style>/<link>，移除危险元素与 svg，收集 id ----------
  const $ = cheerio.load(html)

  // 事件属性：在预处理阶段统一移除并计数（包括之后会被替换/丢弃的元素上的事件属性）
  $('*').each((_, el) => {
    const attribs = (el as unknown as { attribs?: Record<string, string> }).attribs
    if (!attribs) return
    for (const key of Object.keys(attribs)) {
      if (key.length >= 2 && key[0]!.toLowerCase() === 'o' && key[1]!.toLowerCase() === 'n') {
        delete attribs[key]
        notes.removedScripts++
      }
    }
  })

  $('style').each((_, el) => {
    notes.cssBlocks.push($(el).text())
    $(el).remove()
  })

  $('link').each((_, el) => {
    const $el = $(el)
    const rel = ($el.attr('rel') ?? '').toLowerCase()
    const href = ($el.attr('href') ?? '').trim()
    if (rel.split(/\s+/).includes('stylesheet') && href) {
      if (isExternalUrl(href)) {
        notes.removedRemote++
      }
      notes.stylesheets.push(href)
    }
    $el.remove()
  })

  $('title, meta, base').remove()
  $('head').remove()

  $(DANGEROUS_ELEMENTS).each((_, el) => {
    notes.removedScripts++
    $(el).remove()
  })

  // svg：仅含单个指向书内图片的 <image> 时转成 <img>，否则丢弃
  $('svg').each((_, el) => {
    const $svg = $(el)
    const $images = $svg.find('image')
    let converted = false
    if ($images.length === 1) {
      const $image = $images.first()
      const hrefRaw = ($image.attr('href') ?? $image.attr('xlink:href') ?? '').trim()
      if (hrefRaw) {
        const isDataImage = /^data:image\//i.test(hrefRaw)
        const isRemote = /^(https?:)?\/\//i.test(hrefRaw)
        const resolved = isDataImage ? null : resolveBookPath(ctx.docPath, hrefRaw)
        if (isDataImage || resolved) {
          const newImg = $('<img>')
          newImg.attr('src', hrefRaw)
          const alt = ($image.attr('alt') ?? $svg.attr('aria-label') ?? '').trim()
          if (alt) newImg.attr('alt', alt)
          const width = $image.attr('width') ?? $svg.attr('width')
          const height = $image.attr('height') ?? $svg.attr('height')
          if (width && width.trim()) newImg.attr('width', width.trim())
          if (height && height.trim()) newImg.attr('height', height.trim())
          $svg.replaceWith(newImg)
          converted = true
        } else if (isRemote) {
          notes.removedRemote++
        }
      }
    }
    if (!converted) {
      notes.droppedElements++
      $svg.remove()
    }
  })

  // 收集原始 id 与 <a name> 锚点，供本章内片段链接判断
  $('[id]').each((_, el) => {
    const id = $(el).attr('id')
    if (id) knownIds.add(id)
  })
  $('a[name]').each((_, el) => {
    const name = $(el).attr('name')
    if (name) knownIds.add(name)
  })

  const $body = $('body')
  const prepared = $body.length > 0 ? ($body.html() ?? '') : ($.root().html() ?? '')

  // ---------- 使用 sanitize-html 做白名单清洗与改写 ----------
  const makeMissingSpan = (originalSrc: string, text: string): { tagName: string; attribs: Record<string, string>; text: string } => ({
    tagName: 'span',
    attribs: { class: 'tp-missing', 'data-tp-href': originalSrc },
    text
  })

  const transformImage = (
    tagName: string,
    attribs: Record<string, string>
  ): { tagName: string; attribs: Record<string, string>; text?: string } => {
    const attrs: Record<string, string> = { ...attribs }
    const originalSrc = attrs.src ?? ''
    const src = originalSrc.trim()
    delete attrs.srcset
    delete attrs.loading
    delete attrs.decoding
    delete attrs.usemap
    delete attrs.ismap
    delete attrs.longdesc

    if (!src) {
      notes.missingImages++
      return makeMissingSpan(originalSrc, '图片缺失：未知图片')
    }
    if (/^(https?:)?\/\//i.test(src)) {
      notes.removedRemote++
      return makeMissingSpan(originalSrc, '外部图片已移除')
    }
    if (/^data:image\//i.test(src)) {
      if (src.length <= MAX_DATA_IMAGE_BYTES) {
        attrs.src = src
        return { tagName: 'img', attribs: attrs }
      }
      notes.droppedElements++
      return { tagName: 'tp-removed', attribs: {} }
    }
    if (isExternalUrl(src)) {
      // javascript:、vbscript:、file:、data:text/html 等一律丢弃
      notes.droppedElements++
      return { tagName: 'tp-removed', attribs: {} }
    }
    const resolvedPath = resolveBookPath(ctx.docPath, src)
    const resolvedUrl = resolvedPath ? ctx.resolveResource(resolvedPath) : null
    if (resolvedUrl) {
      attrs.src = resolvedUrl
      return { tagName: tagName, attribs: attrs }
    }
    notes.missingImages++
    return makeMissingSpan(originalSrc, `图片缺失：${imageFileName(src, resolvedPath)}`)
  }

  const transformGlobal = (
    rawTagName: string,
    attribs: Record<string, string>
  ): { tagName: string; attribs: Record<string, string>; text?: string } => {
    let name = rawTagName.toLowerCase()
    const attrs: Record<string, string> = { ...attribs }

    // on* 事件属性
    for (const key of Object.keys(attrs)) {
      if (key.length >= 2 && key[0]!.toLowerCase() === 'o' && key[1]!.toLowerCase() === 'n') {
        delete attrs[key]
        notes.removedScripts++
      }
    }

    // 标签映射
    if (name === 'strike') name = 's'
    else if (name === 'tt') name = 'code'
    else if (name === 'center') name = 'div'

    if (name === 'a') {
      if (attrs.name !== undefined) {
        if (attrs.id === undefined || attrs.id === '') attrs.id = attrs.name
        delete attrs.name
      }
      delete attrs.target
      delete attrs.download
      delete attrs.ping
      delete attrs.rel
      delete attrs['data-tp-external']

      const rawHref = attrs.href
      delete attrs.href
      if (rawHref !== undefined && rawHref.trim() !== '') {
        const href = rawHref.trim()
        if (href.startsWith('#')) {
          const fragment = hrefFragment(href)
          if (fragment && knownIds.has(fragment)) {
            attrs.href = `#${prefix}${fragment}`
          }
        } else if (/^(https?:|mailto:)/i.test(href)) {
          attrs.href = href
          attrs.rel = 'noreferrer noopener'
          attrs['data-tp-external'] = '1'
        } else if (!isExternalUrl(href)) {
          const targetPath = resolveBookPath(ctx.docPath, href)
          if (targetPath) {
            const rewritten = ctx.resolveLink(targetPath, hrefFragment(href))
            if (rewritten) attrs.href = rewritten
          }
        }
      }
    }

    // id 改写
    if (attrs.id !== undefined) {
      const originalId = attrs.id
      if (originalId !== '') {
        knownIds.add(originalId)
        attrs.id = prefix + originalId
      } else {
        delete attrs.id
      }
    }

    // style 属性清洗
    if (attrs.style !== undefined) {
      const cleaned = sanitizeInlineStyle(attrs.style)
      if (cleaned) attrs.style = cleaned
      else delete attrs.style
    }

    return { tagName: name, attribs: attrs }
  }

  const cleaned = sanitizeHtml(prepared, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedSchemes: [],
    allowedSchemesByTag: {
      a: ['http', 'https', 'mailto'],
      img: ['typepage', 'data']
    },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    parseStyleAttributes: false,
    selfClosing: ['img', 'br', 'hr', 'col', 'wbr'],
    transformTags: {
      img: transformImage,
      '*': transformGlobal
    }
  })

  // 独立图片：p/div 里只有一个 img（可含空白与 <br>）且没有文字 → 换成 <figure class="tp-figure">
  const finalBody = wrapStandaloneImages(cleaned)

  return {
    html: `<section class="tp-ch" data-ch="${ctx.chapterIndex}" id="tp-ch-${ctx.chapterIndex}">${finalBody}</section>`,
    notes
  }
}

function wrapStandaloneImages(html: string): string {
  if (!html.includes('<img')) return html
  let $: cheerio.CheerioAPI
  try {
    $ = cheerio.load(html, null, false)
  } catch {
    return html
  }
  $('p, div').each((_, el) => {
    const $el = $(el)
    const children = $el.contents().toArray()
    if (children.length === 0) return
    let imageCount = 0
    let valid = true
    for (const child of children) {
      const node = child as unknown as { type: string; name?: string; data?: string }
      if (node.type === 'text') {
        if ((node.data ?? '').trim() !== '') {
          valid = false
          break
        }
      } else if (node.type === 'tag') {
        const name = (node.name ?? '').toLowerCase()
        if (name === 'img') imageCount++
        else if (name !== 'br') {
          valid = false
          break
        }
      } else {
        valid = false
        break
      }
    }
    if (!valid || imageCount !== 1) return
    const $img = $el.children('img').first()
    if ($img.length === 0) return
    const $figure = $('<figure class="tp-figure"></figure>')
    $figure.append($img)
    $el.replaceWith($figure)
  })
  return $.root().html() ?? html
}
