// 构建示例书：读取 resources/sample/src 下的原创源码，生成 resources/sample/typepage-sample.epub
// 运行：node scripts/build-sample.mjs（在项目根目录执行）
// 输出是确定的：zip 条目顺序固定、mtime 固定、压缩级别固定，不依赖当前时间或随机数。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'resources', 'sample', 'src')
const OUT = path.join(ROOT, 'resources', 'sample', 'typepage-sample.epub')
const OEBPS = 'OEBPS'

// 固定为本地时间 2026-01-01 00:00:00：fflate 用本地时间字段写 DOS 时间，这样在任何时区都得到同一串字节
const ZIP_MTIME = new Date(2026, 0, 1, 0, 0, 0)
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')

const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8')

function fail(message) {
  console.error(`[build-sample] 失败：${message}`)
  process.exit(1)
}

function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** 对 href 的每一段做百分号编码，保留 / 与 # 片段 */
function encodeHref(href) {
  const hashAt = href.indexOf('#')
  const pathPart = hashAt >= 0 ? href.slice(0, hashAt) : href
  const fragment = hashAt >= 0 ? href.slice(hashAt + 1) : ''
  const encoded = pathPart
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return fragment ? `${encoded}#${encodeURIComponent(fragment)}` : encoded
}

/** 去掉标签后的可见文字里汉字个数（不含属性值） */
function hanCount(html) {
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&[a-z]+;/g, ' ')
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length
}

function chapterPage(book, chapter, body) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(book.language)}" lang="${esc(book.language)}">
<head>
  <meta charset="utf-8"/>
  <title>${esc(chapter.title)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>
</head>
<body>
${body.trim()}
</body>
</html>
`
}

function coverPage(book) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${esc(book.language)}" lang="${esc(book.language)}">
<head>
  <meta charset="utf-8"/>
  <title>${esc(book.cover.title)}</title>
  <style type="text/css">
    html, body { margin: 0; padding: 0; height: 100%; }
    img.cover-image { display: block; width: 100%; height: 100%; object-fit: contain; }
  </style>
</head>
<body>
  <img class="cover-image" src="${esc(book.cover.href)}" alt="${esc(book.cover.alt)}"/>
</body>
</html>
`
}

function navPage(book) {
  const items = book.chapters
    .map((chapter) => {
      const children = chapter.sections
        .map(
          (section) =>
            `        <li><a href="${esc(encodeHref(`${chapter.href}#${section.anchor}`))}">${esc(section.title)}</a></li>`,
        )
        .join('\n')
      return `    <li>
      <a href="${esc(encodeHref(chapter.href))}">${esc(chapter.title)}</a>
      <ol>
${children}
      </ol>
    </li>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(book.language)}" lang="${esc(book.language)}">
<head>
  <meta charset="utf-8"/>
  <title>目录</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${items}
    </ol>
  </nav>
</body>
</html>
`
}

function opf(book, chapterFiles) {
  const manifestChapters = book.chapters
    .map(
      (chapter, i) =>
        `    <item id="${chapter.id}" href="${esc(encodeHref(chapter.href))}" media-type="application/xhtml+xml"/>`,
      // 说明：章节条目顺序与 book.json 一致
    )
    .join('\n')
  const manifestImages = book.images
    .map((image) => `    <item id="${image.id}" href="${esc(encodeHref(image.href))}" media-type="image/svg+xml"/>`)
    .join('\n')
  const spine = book.chapters.map((chapter) => `    <itemref idref="${chapter.id}"/>`).join('\n')

  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${esc(book.language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${esc(book.identifier)}</dc:identifier>
    <dc:title id="title">${esc(book.title)}</dc:title>
    <dc:creator id="creator">${esc(book.author)}</dc:creator>
    <dc:language>${esc(book.language)}</dc:language>
    <dc:publisher>${esc(book.publisher)}</dc:publisher>
    <dc:description>${esc(book.description)}</dc:description>
    <meta property="dcterms:modified">${esc(book.modified)}</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="${esc(encodeHref(book.css))}" media-type="text/css"/>
    <item id="cover-page" href="${esc(encodeHref(book.cover.page))}" media-type="application/xhtml+xml"/>
    <item id="cover-image" href="${esc(encodeHref(book.cover.href))}" media-type="image/svg+xml" properties="cover-image"/>
${manifestChapters}
${manifestImages}
  </manifest>
  <spine>
    <itemref idref="cover-page"/>
${spine}
  </spine>
</package>
`
}

const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${OEBPS}/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`

// ---------- 读取源码并做一致性检查 ----------

const book = JSON.parse(read('book.json'))
for (const key of ['title', 'author', 'language', 'publisher', 'description', 'identifier', 'modified', 'css', 'cover', 'images', 'chapters']) {
  if (!(key in book)) fail(`book.json 缺少字段 ${key}`)
}
if (!Array.isArray(book.chapters) || book.chapters.length !== 4) fail('示例书应为 4 章')
if (!Array.isArray(book.images) || book.images.length < 3) fail('示例书至少需要 3 张插图文件')

const chapterFragments = new Map()
const chapterStats = []
const imageHrefs = new Set(book.images.map((image) => image.href))
imageHrefs.add(book.cover.href)

let quoteChapters = 0
let figureCount = 0
let hasInlineFontSize = false
let hasEm = false
let hasStrong = false

for (const chapter of book.chapters) {
  const fragment = read(chapter.source)
  if (/<script\b/i.test(fragment)) fail(`${chapter.source} 不应包含脚本`)
  if (/\b(?:src|href)\s*=\s*["']https?:/i.test(fragment)) fail(`${chapter.source} 不应引用远程资源`)
  if (!/<h1\b/i.test(fragment)) fail(`${chapter.source} 缺少 h1 标题`)
  if (chapter.sections.length !== 2) fail(`${chapter.id} 应有 2 个小节`)
  for (const section of chapter.sections) {
    if (!fragment.includes(`id="${section.anchor}"`)) fail(`${chapter.source} 缺少小节锚点 ${section.anchor}`)
    if (!fragment.includes(section.title)) fail(`${chapter.source} 缺少小节标题「${section.title}」`)
  }
  for (const match of fragment.matchAll(/src="\.\.\/([^"]+)"/g)) {
    if (!imageHrefs.has(match[1])) fail(`${chapter.source} 引用了未登记的图片 ${match[1]}`)
  }

  const han = hanCount(fragment)
  if (han < 600 || han > 1500) fail(`${chapter.id} 汉字数 ${han} 不在 600–1500 之间`)
  if (/<blockquote\b/i.test(fragment)) quoteChapters += 1
  figureCount += (fragment.match(/<figure\b/g) ?? []).length
  if (/style="[^"]*font-size\s*:/i.test(fragment)) hasInlineFontSize = true
  if (/<em\b/i.test(fragment)) hasEm = true
  if (/<strong\b/i.test(fragment)) hasStrong = true

  // 检查章节里引用的图片文件确实存在且内容不同（同名不同目录不允许复用同一份）
  chapterFragments.set(chapter.id, fragment.trim())
  chapterStats.push({ id: chapter.id, title: chapter.title, han })
}

if (quoteChapters < 2) fail('至少两章需要包含 blockquote 引用')
if (figureCount < 3) fail('至少需要 3 处 figure 插图')
if (!hasInlineFontSize) fail('至少需要一处内联 font-size 样式')
if (!hasEm || !hasStrong) fail('至少需要一处 em 与一处 strong')

const imageBytes = new Map()
for (const image of book.images) {
  imageBytes.set(image.href, read(image.source))
}
for (const href of imageBytes.keys()) {
  if (imageBytes.get(href).includes('http://') && !imageBytes.get(href).includes('http://www.w3.org/2000/svg')) {
    fail(`${href} 含有可疑的外部引用`)
  }
}
const sameNameA = imageBytes.get('images/fig1.svg')
const sameNameB = imageBytes.get('images/appendix/fig1.svg')
if (!sameNameA || !sameNameB) fail('示例书需要 images/fig1.svg 与 images/appendix/fig1.svg')
if (sameNameA === sameNameB) fail('同名插图 images/fig1.svg 与 images/appendix/fig1.svg 内容必须不同')

const css = read(book.css)
if (/@import|https?:\/\//i.test(css)) fail('示例书 CSS 不应引用外部资源')
const coverSvg = read(book.cover.source)
if (/(?:href|src)\s*=\s*["']https?:/i.test(coverSvg)) fail('封面 SVG 不应引用外部资源')

// ---------- 组装 EPUB 条目（顺序固定） ----------

/** @type {{ name: string, data: string | Uint8Array, store?: boolean }[]} */
const entries = [
  { name: 'mimetype', data: 'application/epub+zip', store: true },
  { name: 'META-INF/container.xml', data: containerXml },
  { name: `${OEBPS}/content.opf`, data: opf(book, chapterFragments) },
  { name: `${OEBPS}/nav.xhtml`, data: navPage(book) },
  { name: `${OEBPS}/styles/book.css`, data: css },
  { name: `${OEBPS}/cover.xhtml`, data: coverPage(book) },
]
for (const chapter of book.chapters) {
  entries.push({
    name: `${OEBPS}/${chapter.href}`,
    data: chapterPage(book, chapter, chapterFragments.get(chapter.id)),
  })
}
entries.push({ name: `${OEBPS}/${book.cover.href}`, data: read(book.cover.source) })
for (const image of book.images) {
  entries.push({ name: `${OEBPS}/${image.href}`, data: read(image.source) })
}

const zippable = {}
for (const entry of entries) {
  const bytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
  zippable[entry.name] = [bytes, { level: entry.store ? 0 : 6, mtime: ZIP_MTIME }]
}
const zip = zipSync(zippable, { mtime: ZIP_MTIME })

// 自检：EPUB 规范要求第一个条目为未压缩、无 extra field 的 mimetype
const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
const firstSig = view.getUint32(0, true)
const firstMethod = view.getUint16(8, true)
const firstNameLen = view.getUint16(26, true)
const firstExtraLen = view.getUint16(28, true)
const firstName = decoder.decode(zip.subarray(30, 30 + firstNameLen))
const firstBody = decoder.decode(zip.subarray(30 + firstNameLen + firstExtraLen, 30 + firstNameLen + firstExtraLen + 20))
if (firstSig !== 0x04034b50) fail('zip 第一个条目不是本地文件头')
if (firstName !== 'mimetype') fail(`zip 第一个条目应为 mimetype，实际为 ${firstName}`)
if (firstMethod !== 0) fail('mimetype 必须存储（不压缩）')
if (firstExtraLen !== 0) fail('mimetype 不能带 extra field')
if (firstBody !== 'application/epub+zip') fail('mimetype 内容不正确')

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, zip)

const rel = path.relative(ROOT, OUT).replaceAll('\\', '/')
console.log(`[build-sample] 已生成 ${rel}（${zip.byteLength} 字节）`)
console.log(`[build-sample] 书名：${book.title}　作者：${book.author}　语言：${book.language}`)
console.log(`[build-sample] 章节：${book.chapters.length} 章 / ${book.chapters.reduce((n, c) => n + c.sections.length, 0)} 节；引用章节 ${quoteChapters} 个；插图 ${figureCount} 处；zip 条目 ${entries.length} 个`)
for (const stat of chapterStats) {
  console.log(`[build-sample]   ${stat.title}：${stat.han} 汉字`)
}
