// 生成可重复的测试书与中文 TXT：tests/fixtures/generated/**
// 运行：node scripts/make-fixtures.mjs（在项目根目录执行）
// 输出是确定的：zip 条目顺序、mtime、压缩级别固定，文本由固定句库确定性拼接，不使用随机数与当前时间。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, unzipSync } from 'fflate'
import iconv from 'iconv-lite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'tests', 'fixtures', 'generated')

// 固定为本地时间 2026-01-01 00:00:00：fflate 用本地时间字段写 DOS 时间，保证任何时区下字节一致
const ZIP_MTIME = new Date(2026, 0, 1, 0, 0, 0)
const encoder = new TextEncoder()
const LANG = 'zh-CN'
const MODIFIED = '2026-01-01T00:00:00Z'
const OEBPS = 'OEBPS'
const OPF_PATH = `${OEBPS}/content.opf`

function fail(message) {
  console.error(`[make-fixtures] 失败：${message}`)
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

/** 对 href 每一段做百分号编码，保留 / 与 # 片段 */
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

function countHan(text) {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length
}

// ---------- zip 工具 ----------

/** entries: { name, data: string | Uint8Array, store?: boolean }[]（顺序即 zip 条目顺序） */
function zipEntries(entries) {
  const zippable = {}
  for (const entry of entries) {
    const bytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
    zippable[entry.name] = [bytes, { level: entry.store ? 0 : 6, mtime: ZIP_MTIME }]
  }
  return Buffer.from(zipSync(zippable, { mtime: ZIP_MTIME }))
}

function containerXml(opfPath = OPF_PATH) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${esc(opfPath)}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`
}

/** 组包：mimetype（存储、无 extra）→ META-INF/container.xml → 其余条目 */
function packEpub(entries, { container = true, opfPath = OPF_PATH } = {}) {
  const list = [{ name: 'mimetype', data: 'application/epub+zip', store: true }]
  if (container) list.push({ name: 'META-INF/container.xml', data: containerXml(opfPath) })
  for (const [name, data] of entries) list.push({ name, data })
  return zipEntries(list)
}

function assertMimetypeFirst(bytes, label) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buf.length < 58 || buf.readUInt32LE(0) !== 0x04034b50) fail(`${label}: 第一个条目不是本地文件头`)
  if (buf.readUInt16LE(8) !== 0) fail(`${label}: mimetype 必须是存储（不压缩）`)
  if (buf.readUInt16LE(26) !== 8 || buf.toString('utf8', 30, 38) !== 'mimetype') fail(`${label}: 第一个条目必须是 mimetype`)
  if (buf.readUInt16LE(28) !== 0) fail(`${label}: mimetype 不能带 extra field`)
  if (buf.toString('utf8', 38, 58) !== 'application/epub+zip') fail(`${label}: mimetype 内容不正确`)
}

function unzip(bytes) {
  return unzipSync(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
}

function textOf(zipped, name) {
  const data = zipped[name]
  if (!data) fail(`zip 中缺少条目 ${name}`)
  return Buffer.from(data).toString('utf8')
}

// ---------- XHTML 工具 ----------

function xhtmlPage({ title, lang = LANG, head = '', body, epubNs = false }) {
  const ns = epubNs ? ' xmlns:epub="http://www.idpf.org/2007/ops"' : ''
  const headLines = ['  <meta charset="utf-8"/>', `  <title>${esc(title)}</title>`]
  if (head.trim()) headLines.push(head.replace(/\s+$/, ''))
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml"${ns} xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head>
${headLines.join('\n')}
</head>
<body>
${body.trim()}
</body>
</html>
`
}

/** EPUB 3 两级目录：章 → 节（href 做百分号编码） */
function navXhtml(chapters, lang = LANG) {
  const items = chapters
    .map((chapter) => {
      const sub = chapter.sections?.length
        ? `\n      <ol>\n${chapter.sections
            .map(
              (section) =>
                `        <li><a href="${esc(encodeHref(`${chapter.href}#${section.anchor}`))}">${esc(section.title)}</a></li>`,
            )
            .join('\n')}\n      </ol>\n    `
        : ''
      return `    <li><a href="${esc(encodeHref(chapter.href))}">${esc(chapter.title)}</a>${sub}</li>`
    })
    .join('\n')
  return xhtmlPage({
    title: '目录',
    lang,
    epubNs: true,
    body: `  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${items}
    </ol>
  </nav>`,
  })
}

function coverXhtml({ imageHref, alt, title = '封面', lang = LANG }) {
  return xhtmlPage({
    title,
    lang,
    head: `  <style type="text/css">
    html, body { margin: 0; padding: 0; height: 100%; }
    img.cover-image { display: block; width: 100%; height: 100%; object-fit: contain; }
  </style>`,
    body: `  <img class="cover-image" src="${esc(imageHref)}" alt="${esc(alt)}"/>`,
  })
}

// ---------- 原创 SVG 插图（基础图形，不引用外部资源） ----------

function svgShell({ w, h, label, bg, inner }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
  <title>${esc(label)}</title>
  <rect x="0" y="0" width="${w}" height="${h}" fill="${bg}"/>
${inner}
</svg>
`
}

/** 绿色书签（images/fig1.svg） */
function svgBookmark() {
  return svgShell({
    w: 480,
    h: 320,
    label: '书签',
    bg: '#eef5f1',
    inner: `  <rect x="40" y="26" width="400" height="236" rx="10" fill="#ffffff" stroke="#202623" stroke-width="4"/>
  <line x1="92" y1="86" x2="172" y2="86" stroke="#b9c4be" stroke-width="4" stroke-linecap="round"/>
  <line x1="92" y1="116" x2="156" y2="116" stroke="#b9c4be" stroke-width="4" stroke-linecap="round"/>
  <line x1="92" y1="146" x2="166" y2="146" stroke="#b9c4be" stroke-width="4" stroke-linecap="round"/>
  <line x1="308" y1="86" x2="388" y2="86" stroke="#b9c4be" stroke-width="4" stroke-linecap="round"/>
  <line x1="324" y1="116" x2="388" y2="116" stroke="#b9c4be" stroke-width="4" stroke-linecap="round"/>
  <path d="M204 52 H276 V238 L240 204 L204 238 Z" fill="#176b55" stroke="#0f4a3a" stroke-width="4" stroke-linejoin="round"/>
  <circle cx="240" cy="80" r="8" fill="#eef5f1" stroke="#0f4a3a" stroke-width="3"/>
  <text x="240" y="296" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="16" fill="#626b66">书签 · images/fig1.svg</text>`,
  })
}

/** 橙色折纸（appendix/fig1.svg，与 images/fig1.svg 同名但画面不同） */
function svgPaper() {
  return svgShell({
    w: 480,
    h: 320,
    label: '纸张',
    bg: '#fdf3e7',
    inner: `  <rect x="142" y="30" width="196" height="226" fill="#ffffff" stroke="#202623" stroke-width="4" stroke-linejoin="round"/>
  <polygon points="278,30 338,90 278,90" fill="#c9772b" stroke="#8f5218" stroke-width="4" stroke-linejoin="round"/>
  <line x1="172" y1="118" x2="308" y2="118" stroke="#c9772b" stroke-width="4" stroke-linecap="round"/>
  <line x1="172" y1="148" x2="300" y2="148" stroke="#dcb48c" stroke-width="4" stroke-linecap="round"/>
  <line x1="172" y1="178" x2="304" y2="178" stroke="#dcb48c" stroke-width="4" stroke-linecap="round"/>
  <line x1="172" y1="208" x2="252" y2="208" stroke="#dcb48c" stroke-width="4" stroke-linecap="round"/>
  <rect x="172" y="228" width="96" height="8" fill="#c9772b" opacity="0.5"/>
  <text x="240" y="296" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="16" fill="#626b66">纸张 · appendix/fig1.svg</text>`,
  })
}

/** 摊开的书（images/ok.svg，hostile.epub 的本地正常图片） */
function svgOpenBook() {
  return svgShell({
    w: 480,
    h: 320,
    label: '摊开的书',
    bg: '#eef2f8',
    inner: `  <path d="M64 92 Q152 66 240 98 Q328 66 416 92 V236 Q328 210 240 242 Q152 210 64 236 Z" fill="#ffffff" stroke="#202623" stroke-width="4" stroke-linejoin="round"/>
  <line x1="240" y1="98" x2="240" y2="242" stroke="#3f6ea8" stroke-width="4"/>
  <line x1="96" y1="124" x2="212" y2="114" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <line x1="96" y1="152" x2="204" y2="144" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <line x1="96" y1="180" x2="208" y2="172" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <line x1="268" y1="114" x2="384" y2="124" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <line x1="276" y1="144" x2="384" y2="152" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <line x1="272" y1="172" x2="384" y2="180" stroke="#b6c3d6" stroke-width="4" stroke-linecap="round"/>
  <circle cx="386" cy="96" r="10" fill="#3f6ea8"/>
  <text x="240" y="294" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="16" fill="#626b66">本地插图 · 摊开的书</text>`,
  })
}

/** 封面（600×800，纯基本图形 + 书名） */
function svgCover(title, accent = '#176b55') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800" role="img" aria-label="${esc(title)}封面">
  <title>${esc(title)}</title>
  <rect x="0" y="0" width="600" height="800" fill="#f4f0e6"/>
  <rect x="28" y="28" width="544" height="744" fill="none" stroke="${accent}" stroke-width="5"/>
  <rect x="44" y="44" width="512" height="712" fill="none" stroke="${accent}" stroke-width="2" stroke-dasharray="8 8"/>
  <rect x="170" y="150" width="260" height="210" rx="8" fill="#fbfaf6" stroke="#202623" stroke-width="4"/>
  <polygon points="370,150 430,210 370,210" fill="#e6e1d3" stroke="#202623" stroke-width="4" stroke-linejoin="round"/>
  <line x1="200" y1="250" x2="350" y2="250" stroke="#9aa39e" stroke-width="4" stroke-linecap="round"/>
  <line x1="200" y1="284" x2="380" y2="284" stroke="#9aa39e" stroke-width="4" stroke-linecap="round"/>
  <line x1="200" y1="318" x2="320" y2="318" stroke="#9aa39e" stroke-width="4" stroke-linecap="round"/>
  <path d="M392 250 H452 V430 L422 396 L392 430 Z" fill="${accent}" stroke="${accent}" stroke-width="4" stroke-linejoin="round"/>
  <text x="300" y="560" text-anchor="middle" font-family="'SimSun', 'Songti SC', 'Noto Serif CJK SC', serif" font-size="64" font-weight="700" fill="#202623" letter-spacing="10">${esc(title)}</text>
  <line x1="190" y1="608" x2="410" y2="608" stroke="${accent}" stroke-width="3"/>
  <text x="300" y="668" text-anchor="middle" font-family="'Microsoft YaHei', sans-serif" font-size="26" fill="#626b66" letter-spacing="4">TypePage 测试书</text>
</svg>
`
}

const BOOK_CSS = `@charset "UTF-8";
:root {
  --ink: #202623;
  --accent: #176b55;
  --paper: #fbfaf6;
}

html {
  background-color: #eceee9;
}

body {
  margin: 0 auto;
  padding: 1.2em 1.4em;
  max-width: 44em;
  color: var(--ink);
  background-color: var(--paper);
  background-image: url(../images/fig1.svg);
  background-repeat: no-repeat;
  background-position: right 12px top 12px;
  background-size: 64px 64px;
  font-family: "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif;
  line-height: 1.8;
}

.title {
  margin: 0.6em 0 1em;
  font-size: 1.6em;
  font-weight: 700;
  text-align: center;
  color: var(--accent);
}

h2 {
  margin: 1.3em 0 0.5em;
  font-size: 1.15em;
  color: var(--accent);
}

p {
  margin: 0 0 0.7em;
}

blockquote {
  margin: 1em 1.4em;
  padding: 0.5em 0.9em;
  border-left: 3px solid var(--accent);
  background-color: #eef3f0;
}

figure {
  margin: 1.2em auto;
  text-align: center;
}

figure img {
  max-width: 60%;
  height: auto;
}

figcaption {
  font-size: 0.85em;
  color: #626b66;
}

.note {
  font-size: 0.85em;
  color: #626b66;
}

a {
  color: var(--accent);
}
`

// 不带背景图的同款基础样式：给包内没有 images/fig1.svg 的测试书使用，避免引用不存在的资源
const SIMPLE_CSS = BOOK_CSS.replace(
  `  background-image: url(../images/fig1.svg);
  background-repeat: no-repeat;
  background-position: right 12px top 12px;
  background-size: 64px 64px;
`,
  '',
)

// ============================================================
// 1. epub3-nav.epub
// ============================================================

const E3_SUBDIR_HREF = 'text/第三章 空格/ch3.xhtml'
const E3_SUBDIR_ENCODED = encodeHref(E3_SUBDIR_HREF)

const e3NavChapters = [
  {
    id: 'ch1',
    href: 'text/ch1.xhtml',
    title: '第一章　墨线与折角',
    sections: [
      { anchor: 'sec1', title: '一、纸面上的第一条线' },
      { anchor: 'sec2', title: '二、折角留下的记号' },
    ],
    html: `    <h2 id="sec1">一、纸面上的第一条线</h2>
    <p>清晨的书桌上摊着一张白纸，纸角微微翘起。<span style="font-size: 16pt; color: #176b55">这一句被原书放大到了十六磅</span>，其余文字仍是正文大小，用来验证内联字号能否被保留与覆盖。</p>
    <p>折页之前，先用铅笔在纸面上轻轻画一条线。<a href="ch2.xhtml#sec2">翻到第二章第二节，看看折角之后的记号</a>；也可以<a href="#note">直接跳到本章末尾的注记</a>。</p>
    <blockquote>
      <p>“先把一条线画直，再谈一本书的模样。”</p>
      <footer>——装订师傅的口头禅</footer>
    </blockquote>
    <h2 id="sec2">二、折角留下的记号</h2>
    <p>纸页的一角被折成三角形，像给这一页别上了一枚安静的图钉。下一次翻开时，折痕会把目光准确地带回原处。</p>
    <p id="note" class="note">注：本段在每一章里都使用同一个元素 id（note），用于验证跨章合并时的重复 ID 处理。</p>`,
  },
  {
    id: 'ch2',
    href: 'text/ch2.xhtml',
    title: '第二章　书脊的骨架',
    sections: [
      { anchor: 'sec1', title: '一、装订之前的排序' },
      { anchor: 'sec2', title: '二、一本小书的骨架' },
    ],
    html: `    <h2 id="sec1">一、装订之前的排序</h2>
    <p>折好的书帖要按页码顺序码放。偶数页在左，奇数页在右，一帖压着一帖，像屋檐下的瓦片。</p>
    <p><a href="#sec2">跳到本章第二节</a>，可以看到书脊是怎么把这些散页拢在一起的。</p>
    <figure>
      <img src="../images/fig1.svg" alt="绿色书签夹在白色书页之间"/>
      <figcaption>图 1　书签（来自 images/fig1.svg）</figcaption>
    </figure>
    <h2 id="sec2">二、一本小书的骨架</h2>
    <p><em>书脊是一本书的脊梁</em>，它要承受翻阅时的拉扯，也要让书页在摊开时自然服帖。<strong>订线松紧合适，书才翻得开、合得拢。</strong></p>
    <blockquote>
      <p>“既然要读很多年，就该把它装得结实一点。”</p>
    </blockquote>
    <p id="note" class="note">注：本章的 id 为 note，与第一章同名，但内容不同。</p>`,
  },
  {
    id: 'ch3',
    href: E3_SUBDIR_HREF,
    title: '第三章　空格里的书页',
    sections: [
      { anchor: 'sec1', title: '一、目录里的空格' },
      { anchor: 'sec2', title: '二、路径上的汉字' },
    ],
    html: `    <h2 id="sec1">一、目录里的空格</h2>
    <p>本章文件放在一个同时含有中文与空格的子目录里。在 OPF 与 nav 中，路径被写成百分号编码；解压之后，它仍是普通的文件夹名。</p>
    <figure>
      <img src="../../images/fig1.svg" alt="从子目录引用的绿色书签插图"/>
      <figcaption>图 2　子目录里引用同一张 images/fig1.svg</figcaption>
    </figure>
    <h2 id="sec2">二、路径上的汉字</h2>
    <p>“第三章 空格”这几个字，编码之后会变成一串以百分号开头的字符。<a href="../ch1.xhtml">回到第一章</a>时，相对路径要先从子目录往上走一级。</p>
    <p id="note" class="note">注：第三章同样带有 id 为 note 的段落，且文件位于含中文与空格的子目录。</p>`,
  },
  {
    id: 'ch4',
    href: 'text/ch4.xhtml',
    title: '第四章　页边的批注',
    sections: [
      { anchor: 'sec1', title: '一、写在空白处的话' },
      { anchor: 'sec2', title: '二、批注与正文的对话' },
    ],
    html: `    <h2 id="sec1">一、写在空白处的话</h2>
    <p>有人读书喜欢在页边写字。铅笔的痕迹很浅，却把一个下午的疑问留在了纸上。</p>
    <p>页边的批注通常比正文短：有时是一个问号，有时是半句话，有时只是随手画下的一道波浪线。</p>
    <blockquote>
      <p>“空白不是没有内容，而是等着被回应的地方。”</p>
    </blockquote>
    <h2 id="sec2">二、批注与正文的对话</h2>
    <p>批注与正文之间隔着一小段页边，却常常隔着许多年。后来的人翻开这本书，会先看见铅笔字，再回头去读正文。</p>
    <p id="note" class="note">注：第四章的 id 为 note，记录的是页边批注，而不是正文。</p>`,
  },
  {
    id: 'ch5',
    href: 'text/ch5.xhtml',
    title: '第五章　附录里的图样',
    sections: [
      { anchor: 'sec1', title: '一、附录里的两张图' },
      { anchor: 'sec2', title: '二、对照着看细节' },
    ],
    html: `    <h2 id="sec1">一、附录里的两张图</h2>
    <p>附录收录了与正文同名的另一张插图：它也位于 appendix/fig1.svg，文件名与 images/fig1.svg 完全一样，画面却是一张纸。</p>
    <figure>
      <img src="../appendix/fig1.svg" alt="橙色折纸示意图"/>
      <figcaption>图 3　纸张（来自 appendix/fig1.svg，与 images/fig1.svg 同名不同图）</figcaption>
    </figure>
    <h2 id="sec2">二、对照着看细节</h2>
    <p>把两张图并排放在一起，会发现颜色、图形和题注都不一样。合并章节时，如果只按文件名取图，很容易让书签与纸张互相串位。</p>
    <p id="note" class="note">注：第五章的 id 为 note，用来提醒读者对照两张同名插图。</p>`,
  },
  {
    id: 'ch6',
    href: 'text/ch6.xhtml',
    title: '第六章　合卷之后',
    sections: [
      { anchor: 'sec1', title: '一、把书合上' },
      { anchor: 'sec2', title: '二、下一次打开' },
    ],
    html: `    <h2 id="sec1">一、把书合上</h2>
    <p>读完最后一页，把书轻轻合上。封面与封底碰在一起，发出很轻的一声。</p>
    <p>书签还夹在原来的那一页，像一枚小小的路标，等下一次被翻开。</p>
    <h2 id="sec2">二、下一次打开</h2>
    <p>一本旧书总会被重新打开。纸页的颜色深了一些，折角还在，页边的批注也还在。</p>
    <p id="note" class="note">注：第六章的 id 为 note，是全书的最后一处同名 id。</p>`,
  },
]

function buildEpub3Nav() {
  const title = '墨线与折角'
  const chapterEntries = e3NavChapters.map((chapter) => {
    const depth = chapter.href.split('/').length - 1
    const root = '../'.repeat(depth)
    return [
      `${OEBPS}/${chapter.href}`,
      xhtmlPage({
        title: chapter.title,
        head: `  <link rel="stylesheet" type="text/css" href="${esc(`${root}styles/book.css`)}"/>`,
        body: `    <h1 class="title" id="title">${esc(chapter.title)}</h1>\n${chapter.html}`,
      }),
    ]
  })

  const manifestChapters = e3NavChapters
    .map((chapter) => `    <item id="${chapter.id}" href="${esc(encodeHref(chapter.href))}" media-type="application/xhtml+xml"/>`)
    .join('\n')

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:epub3-nav</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>TypePage 测试</dc:creator>
    <dc:language>${LANG}</dc:language>
    <dc:publisher>TypePage</dc:publisher>
    <dc:description>EPUB 3 综合测试书：封面、六章、两级目录、引用、内联字号、同名插图、中文空格路径与内部链接。</dc:description>
    <meta property="dcterms:modified">${MODIFIED}</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-image" href="images/cover.svg" media-type="image/svg+xml" properties="cover-image"/>
    <item id="img-fig1" href="images/fig1.svg" media-type="image/svg+xml"/>
    <item id="img-appendix-fig1" href="appendix/fig1.svg" media-type="image/svg+xml"/>
${manifestChapters}
  </manifest>
  <spine>
    <itemref idref="cover-page"/>
${e3NavChapters.map((chapter) => `    <itemref idref="${chapter.id}"/>`).join('\n')}
  </spine>
</package>
`

  return packEpub([
    [`${OEBPS}/content.opf`, opf],
    [`${OEBPS}/nav.xhtml`, navXhtml(e3NavChapters)],
    [`${OEBPS}/styles/book.css`, BOOK_CSS],
    [`${OEBPS}/cover.xhtml`, coverXhtml({ imageHref: 'images/cover.svg', alt: `《${title}》封面` })],
    ...chapterEntries,
    [`${OEBPS}/images/cover.svg`, svgCover(title, '#176b55')],
    [`${OEBPS}/images/fig1.svg`, svgBookmark()],
    [`${OEBPS}/appendix/fig1.svg`, svgPaper()],
  ])
}

// ============================================================
// 2. epub2-ncx.epub
// ============================================================

const e2Chapters = [
  {
    id: 'chapter1',
    file: 'chapter1.html',
    title: '第一章　裁纸',
    sections: [
      { anchor: 'sec1-1', title: '一、量好第一刀' },
      { anchor: 'sec1-2', title: '二、纸边要直' },
    ],
    body: `    <h1 id="title">第一章　裁纸</h1>
    <h2 id="sec1-1">一、量好第一刀</h2>
    <p>裁纸刀沿着尺边慢慢推过去，纸面先微微鼓起，再顺从地分开。<span style="font-size: 15pt">这一行在原书里略大一些</span>，用来检查 EPUB 2 的内联字号。</p>
    <p>第一刀决定整本书的尺寸，师傅量了两遍才肯下刀。</p>
    <blockquote>
      <p>“刀要稳，心要静，纸才不会歪。”</p>
    </blockquote>
    <h2 id="sec1-2">二、纸边要直</h2>
    <p>裁好的纸边对着光看，应该是一条笔直的线。纸边直了，折页与装订才有准头。</p>
    <p id="note" class="note">注：第一章的注记，EPUB 2 测试书的第一处同名 id。</p>`,
  },
  {
    id: 'chapter2',
    file: 'chapter2.html',
    title: '第二章　折页',
    sections: [
      { anchor: 'sec2-1', title: '一、对折三次' },
      { anchor: 'sec2-2', title: '二、页码的顺序' },
    ],
    body: `    <h1 id="title">第二章　折页</h1>
    <h2 id="sec2-1">一、对折三次</h2>
    <p>一张全开纸对折三次，得到八页。折痕要用骨刀压实，否则书帖会鼓起来。</p>
    <figure>
      <img src="images/fig1.svg" alt="折页时夹在纸间的绿色书签"/>
      <figcaption>图 1　折页时夹在纸间的书签</figcaption>
    </figure>
    <h2 id="sec2-2">二、页码的顺序</h2>
    <p>对折之后，页码并不是从左到右排的。<strong>先排好版心，再算页码</strong>，这是折页师傅的顺序。</p>
    <p id="note" class="note">注：第二章的注记，id 与第一章重复。</p>`,
  },
  {
    id: 'chapter3',
    file: 'chapter3.html',
    title: '第三章　穿线',
    sections: [
      { anchor: 'sec3-1', title: '一、四个针孔' },
      { anchor: 'sec3-2', title: '二、棉线的松紧' },
    ],
    body: `    <h1 id="title">第三章　穿线</h1>
    <h2 id="sec3-1">一、四个针孔</h2>
    <p>书脊上量出四个孔位，间距相等，用锥子扎透。针带着棉线穿过纸页，留下一排整齐的线脚。</p>
    <h2 id="sec3-2">二、棉线的松紧</h2>
    <p><em>太紧会勒皱纸页，太松会散开书脊</em>，师傅每穿一针都要在掌心压一压线。一本 32 开的小书，书脊大约 18 mm。</p>
    <p id="note" class="note">注：第三章的注记，用来与前一章的 id 对照。</p>`,
  },
  {
    id: 'chapter4',
    file: 'chapter4.html',
    title: '第四章　上架',
    sections: [
      { anchor: 'sec4-1', title: '一、题签与书名' },
      { anchor: 'sec4-2', title: '二、书脊朝外' },
    ],
    body: `    <h1 id="title">第四章　上架</h1>
    <h2 id="sec4-1">一、题签与书名</h2>
    <p>题签贴在书脊偏上的位置，写着书名与册次。墨色要稳，字不必多。</p>
    <h2 id="sec4-2">二、书脊朝外</h2>
    <p>书放回架上时，书脊朝外。一排书脊在灯下站好，像一条安静的小街。</p>
    <p id="note" class="note">注：第四章的注记，也是全书最后一处同名的 id。</p>`,
  },
]

function ncxXml({ identifier, title, author, chapters }) {
  let order = 0
  const points = chapters
    .map((chapter, ci) => {
      order += 1
      const parentOrder = order
      const children = chapter.sections
        .map((section, si) => {
          order += 1
          return `      <navPoint id="np-${ci + 1}-${si + 1}" playOrder="${order}">
        <navLabel><text>${esc(section.title)}</text></navLabel>
        <content src="${esc(encodeHref(`${chapter.file}#${section.anchor}`))}"/>
      </navPoint>`
        })
        .join('\n')
      return `    <navPoint id="np-${ci + 1}" playOrder="${parentOrder}">
      <navLabel><text>${esc(chapter.title)}</text></navLabel>
      <content src="${esc(encodeHref(chapter.file))}"/>
${children}
    </navPoint>`
    })
    .join('\n')
  const maxOrder = order

  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${esc(identifier)}"/>
    <meta name="dtb:depth" content="2"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${esc(title)}</text></docTitle>
  <docAuthor><text>${esc(author)}</text></docAuthor>
  <navMap>
${points}
  </navMap>
</ncx>
`
}

function buildEpub2Ncx() {
  const title = '线装书记'
  const author = 'TypePage 示例'
  const identifier = 'urn:typepage:fixture:epub2-ncx'

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>${esc(title)}</dc:title>
    <dc:creator opf:role="aut">${esc(author)}</dc:creator>
    <dc:language>${LANG}</dc:language>
    <dc:identifier id="BookId">${esc(identifier)}</dc:identifier>
    <dc:publisher>TypePage</dc:publisher>
    <dc:description>EPUB 2 测试书：meta name="cover"、guide 封面引用与两级 NCX 目录。</dc:description>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="cover-page" href="cover.html" media-type="application/xhtml+xml"/>
    <item id="cover-img" href="images/cover.svg" media-type="image/svg+xml"/>
    <item id="img-fig1" href="images/fig1.svg" media-type="image/svg+xml"/>
${e2Chapters.map((chapter) => `    <item id="${chapter.id}" href="${chapter.file}" media-type="application/xhtml+xml"/>`).join('\n')}
  </manifest>
  <spine toc="ncx">
    <itemref idref="cover-page"/>
${e2Chapters.map((chapter) => `    <itemref idref="${chapter.id}"/>`).join('\n')}
  </spine>
  <guide>
    <reference type="cover" title="封面" href="cover.html"/>
    <reference type="text" title="正文" href="chapter1.html"/>
  </guide>
</package>
`

  const e2Css = `@charset "UTF-8";

body {
  margin: 0 auto;
  padding: 1em 1.2em;
  max-width: 40em;
  color: #202623;
  font-family: "Noto Serif CJK SC", "SimSun", serif;
  line-height: 1.8;
}

h1 {
  margin: 0.8em 0 1em;
  font-size: 1.6em;
  text-align: center;
  color: #176b55;
}

h2 {
  margin: 1.2em 0 0.5em;
  font-size: 1.15em;
  color: #176b55;
}

p {
  margin: 0 0 0.7em;
}

blockquote {
  margin: 1em 1.4em;
  padding: 0.5em 0.9em;
  border-left: 3px solid #176b55;
  background-color: #eef3f0;
}

figure {
  margin: 1.2em auto;
  text-align: center;
}

figure img {
  max-width: 60%;
  height: auto;
}

figcaption,
.note {
  font-size: 0.85em;
  color: #626b66;
}
`

  const chapterEntries = e2Chapters.map((chapter) => [
    `${OEBPS}/${chapter.file}`,
    xhtmlPage({
      title: chapter.title,
      head: `  <link rel="stylesheet" type="text/css" href="styles/book.css"/>`,
      body: chapter.body,
    }),
  ])

  return packEpub([
    [`${OEBPS}/content.opf`, opf],
    [`${OEBPS}/toc.ncx`, ncxXml({ identifier, title, author, chapters: e2Chapters })],
    [`${OEBPS}/styles/book.css`, e2Css],
    [`${OEBPS}/cover.html`, coverXhtml({ imageHref: 'images/cover.svg', alt: `《${title}》封面` })],
    ...chapterEntries,
    [`${OEBPS}/images/cover.svg`, svgCover(title, '#8f5218')],
    [`${OEBPS}/images/fig1.svg`, svgBookmark()],
  ])
}

// ============================================================
// 3. no-toc.epub（无 nav、无 NCX，章节里有 h1/h2）
// ============================================================

function buildNoToc() {
  const title = '无目录的散页'
  const chapters = [
    {
      id: 'ch1',
      file: 'text/ch1.xhtml',
      title: '第一章　晨读',
      sections: ['一、窗边', '二、茶杯'],
      html: `    <h2 id="s1">一、窗边</h2>
    <p>清晨的光落在窗台上，书页被照得微微发亮。没有目录的书，也可以从第一行慢慢读起。</p>
    <p>风从半开的窗子吹进来，把书角掀起又放下。</p>
    <h2 id="s2">二、茶杯</h2>
    <p>茶杯放在手边，热气在光里慢慢升起来。读上几页，茶香就混进了纸页的味道。</p>`,
    },
    {
      id: 'ch2',
      file: 'text/ch2.xhtml',
      title: '第二章　午后的书桌',
      sections: ['一、铅笔', '二、便笺'],
      html: `    <h2 id="s1">一、铅笔</h2>
    <p>铅笔削得很尖，放在书页旁边。遇到喜欢的句子，就轻轻画一道线。</p>
    <p>午后的屋子里很静，只听见笔尖划过纸面的沙沙声。</p>
    <h2 id="s2">二、便笺</h2>
    <p>便笺贴在书桌上方，记着借书的日期和要还的书名。字迹潦草，却每一张都舍不得撕掉。</p>`,
    },
    {
      id: 'ch3',
      file: 'text/ch3.xhtml',
      title: '第三章　夜灯',
      sections: ['一、台灯', '二、合卷'],
      html: `    <h2 id="s1">一、台灯</h2>
    <p>台灯只照亮桌面这一小块地方，四周的夜色显得更安静了。</p>
    <p>书翻到一半，灯光落在字里行间，像替读者把路照清楚。</p>
    <h2 id="s2">二、合卷</h2>
    <p>夜深了，合上书，把书签夹回原处。明天再打开时，还能接着今晚的地方读下去。</p>`,
    },
  ]

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:no-toc</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>TypePage 测试</dc:creator>
    <dc:language>${LANG}</dc:language>
    <meta property="dcterms:modified">${MODIFIED}</meta>
  </metadata>
  <manifest>
    <item id="css" href="styles/book.css" media-type="text/css"/>
${chapters.map((chapter) => `    <item id="${chapter.id}" href="${chapter.file}" media-type="application/xhtml+xml"/>`).join('\n')}
  </manifest>
  <spine>
${chapters.map((chapter) => `    <itemref idref="${chapter.id}"/>`).join('\n')}
  </spine>
</package>
`

  return packEpub([
    [`${OEBPS}/content.opf`, opf],
    [`${OEBPS}/styles/book.css`, SIMPLE_CSS],
    ...chapters.map((chapter) => [
      `${OEBPS}/${chapter.file}`,
      xhtmlPage({
        title: chapter.title,
        head: `  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>`,
        body: `    <h1 class="title" id="title">${esc(chapter.title)}</h1>\n${chapter.html}`,
      }),
    ]),
  ])
}

// ============================================================
// 4. hostile.epub（脚本、事件属性、嵌入对象、远程资源 + 正常正文与本地图片）
// ============================================================

function buildHostile() {
  const title = '混合内容的测试书'
  const chapters = [
    {
      id: 'ch1',
      href: 'text/ch1.xhtml',
      title: '第一章　干净的正文',
      sections: [
        { anchor: 'sec1', title: '一、普通段落' },
        { anchor: 'sec2', title: '二、普通引用' },
      ],
    },
    {
      id: 'ch2',
      href: 'text/ch2.xhtml',
      title: '第二章　混合内容',
      sections: [
        { anchor: 'sec1', title: '一、看起来正常的段落' },
        { anchor: 'sec2', title: '二、清洗之后' },
      ],
    },
  ]

  const ch1 = xhtmlPage({
    title: chapters[0].title,
    head: `  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>`,
    body: `    <h1 class="title" id="title">${esc(chapters[0].title)}</h1>
    <h2 id="sec1">一、普通段落</h2>
    <p>这是一章完全干净的正文，用来确认同一本书里的正常内容不会被误删。</p>
    <p>纸页、折痕、书签和灯光，都是普通读者熟悉的东西。<strong>把书打开，字就在那里。</strong></p>
    <figure>
      <img src="../images/ok.svg" alt="摊开的蓝色线条书"/>
      <figcaption>图 1　本地插图：摊开的书（images/ok.svg）</figcaption>
    </figure>
    <h2 id="sec2">二、普通引用</h2>
    <blockquote>
      <p>“干净的内容应当完整地留下来。”</p>
    </blockquote>
    <p>本章不含任何脚本、事件属性、嵌入对象或远程资源。</p>
    <p id="note" class="note">注：第一章的注记，内容正常。</p>`,
  })

  const ch2 = xhtmlPage({
    title: chapters[1].title,
    head: `  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>
  <link rel="stylesheet" type="text/css" href="../styles/hostile.css"/>
  <link rel="stylesheet" type="text/css" href="https://example.com/a.css"/>
  <script src="https://example.com/x.js"></script>`,
    body: `    <h1 class="title" id="title">${esc(chapters[1].title)}</h1>
    <h2 id="sec1">一、看起来正常的段落</h2>
    <p onclick="alert('点击事件')">这一段文字本身是正常的，只是标签上带了一个点击事件属性。</p>
    <p>下面是一段被脚本夹在中间的正文，清洗后应当保留。<script>alert('xss')</script>句号在这里。</p>
    <p>危险链接：<a href="javascript:alert(1)">点我会执行脚本</a>；普通链接：<a href="ch1.xhtml">回到第一章</a>。</p>
    <p onmouseover="alert('移入事件')">这一段带有鼠标移入事件属性，文字同样应当保留。</p>
    <ul>
      <li><iframe src="https://example.com/embed" width="320" height="180"></iframe>嵌入框架不应出现。</li>
      <li><object data="https://example.com/movie.swf" type="application/x-shockwave-flash"></object>嵌入对象不应出现。</li>
      <li><embed src="https://example.com/sound.swf" type="application/x-shockwave-flash"/>嵌入插件不应出现。</li>
    </ul>
    <form action="https://example.com/submit" method="post">
      <input type="text" name="q" value="搜索"/>
      <button type="submit">提交</button>
    </form>
    <figure>
      <img src="https://example.com/a.png" alt="远程图片" onerror="alert('远程图片加载失败')"/>
      <figcaption>这张图来自远程地址，不应被加载。</figcaption>
    </figure>
    <p>下面这段内联 SVG 里藏着一个脚本，方框本身是普通图形。</p>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 44" width="140" height="44">
      <script>alert('svg-xss')</script>
      <rect x="2" y="2" width="136" height="40" fill="none" stroke="#176b55" stroke-width="2"/>
      <text x="70" y="27" text-anchor="middle" font-size="14">内联 SVG</text>
    </svg>
    <p id="note" class="note">注：本章混合了正常正文与危险内容，id 与第一章重复。</p>
    <h2 id="sec2">二、清洗之后</h2>
    <p>清洗之后，这一节仍然应当可读。危险标签与远程资源消失，正文段落保留下来。</p>`,
  })

  const hostileCss = `@charset "UTF-8";
@import url(https://example.com/x.css);

body {
  color: #202623;
}

.evil {
  width: expression(alert('xss'));
  behavior: url(https://example.com/evil.htc);
  background-image: url(javascript:alert('css'));
}

.note {
  font-size: 0.85em;
  color: #626b66;
}
`

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:hostile</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>TypePage 测试</dc:creator>
    <dc:language>${LANG}</dc:language>
    <dc:description>包含脚本、事件属性、嵌入对象、危险链接、远程资源与恶意 CSS 的测试书，同时保留正常正文与本地图片。</dc:description>
    <meta property="dcterms:modified">${MODIFIED}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="css-hostile" href="styles/hostile.css" media-type="text/css"/>
    <item id="img-ok" href="images/ok.svg" media-type="image/svg+xml"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>
`

  return packEpub([
    [`${OEBPS}/content.opf`, opf],
    [`${OEBPS}/nav.xhtml`, navXhtml(chapters)],
    [`${OEBPS}/styles/book.css`, SIMPLE_CSS],
    [`${OEBPS}/styles/hostile.css`, hostileCss],
    [`${OEBPS}/text/ch1.xhtml`, ch1],
    [`${OEBPS}/text/ch2.xhtml`, ch2],
    [`${OEBPS}/images/ok.svg`, svgOpenBook()],
  ])
}

// ============================================================
// 6. drm.epub（META-INF/encryption.xml + rights.xml）
// ============================================================

function buildDrm() {
  const title = '受保护的书'
  const chapters = [
    {
      id: 'ch1',
      href: 'text/ch1.xhtml',
      title: '第一章　上锁的纸页',
      sections: [
        { anchor: 'sec1', title: '一、看不清的正文' },
        { anchor: 'sec2', title: '二、加密的标记' },
      ],
      body: `    <h1 class="title" id="title">第一章　上锁的纸页</h1>
    <h2 id="sec1">一、看不清的正文</h2>
    <p>这一章只是为了保持书籍结构完整。真正的内容被加密声明挡在了外面。</p>
    <h2 id="sec2">二、加密的标记</h2>
    <p>META-INF/encryption.xml 里的 EncryptedData 告诉阅读器：正文受到 DRM 保护。</p>`,
    },
    {
      id: 'ch2',
      href: 'text/ch2.xhtml',
      title: '第二章　权利声明',
      sections: [
        { anchor: 'sec1', title: '一、rights.xml' },
        { anchor: 'sec2', title: '二、无法直接打开' },
      ],
      body: `    <h1 class="title" id="title">第二章　权利声明</h1>
    <h2 id="sec1">一、rights.xml</h2>
    <p>META-INF/rights.xml 同样是 DRM 识别的重要线索，阅读器应当据此给出明确提示。</p>
    <h2 id="sec2">二、无法直接打开</h2>
    <p>遇到这样的书，TypePage 应当提示受 DRM 保护，而不是当作损坏文件处理。</p>`,
    },
  ]

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:drm</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>TypePage 测试</dc:creator>
    <dc:language>${LANG}</dc:language>
    <meta property="dcterms:modified">${MODIFIED}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>
`

  const encryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/text/ch1.xhtml"/>
    </enc:CipherData>
  </enc:EncryptedData>
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/text/ch2.xhtml"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>
`

  const rightsXml = `<?xml version="1.0" encoding="UTF-8"?>
<rights xmlns="http://ns.adobe.com/adept">
  <license token="typepage-fixture-drm-token">本文件仅用于验证 DRM 识别，不包含任何真实受保护内容。</license>
</rights>
`

  // 合规顺序：mimetype → container.xml → encryption.xml → rights.xml → OPF → 导航 → 正文
  return zipEntries([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: containerXml() },
    { name: 'META-INF/encryption.xml', data: encryptionXml },
    { name: 'META-INF/rights.xml', data: rightsXml },
    { name: `${OEBPS}/content.opf`, data: opf },
    { name: `${OEBPS}/nav.xhtml`, data: navXhtml(chapters) },
    { name: `${OEBPS}/styles/book.css`, data: SIMPLE_CSS },
    ...chapters.map((chapter) => ({
      name: `${OEBPS}/${chapter.href}`,
      data: xhtmlPage({
        title: chapter.title,
        head: `  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>`,
        body: chapter.body,
      }),
    })),
  ])
}

// ============================================================
// 7. fixed-layout.epub（rendition:layout=pre-paginated + viewport）
// ============================================================

function buildFixedLayout() {
  const title = '固定版式的画册'
  const chapters = [
    {
      id: 'page1',
      href: 'text/page1.xhtml',
      title: '第一页　山间的早晨',
      body: `  <h1 class="title" id="title">第一页　山间的早晨</h1>
  <p>这是一本固定版式的书：页面尺寸由 viewport 写死，不会随窗口大小重排。</p>
  <p>清晨的山间飘着薄雾，石阶从村口一直延伸到半山腰。</p>`,
    },
    {
      id: 'page2',
      href: 'text/page2.xhtml',
      title: '第二页　傍晚的渡口',
      body: `  <h1 class="title" id="title">第二页　傍晚的渡口</h1>
  <p>傍晚的渡口停着一条小船，水面被晚霞染成了橘红色。</p>
  <p>固定版式的页面应当触发提示，而不是被当作可重排的正文处理。</p>`,
    },
  ]

  const pageHead = `  <meta name="viewport" content="width=800, height=1200"/>
  <style type="text/css">
    html, body { margin: 0; padding: 0; width: 800px; height: 1200px; }
    body { padding: 64px; font-family: "Noto Serif CJK SC", "SimSun", serif; line-height: 1.8; }
    .title { font-size: 40px; text-align: center; margin: 80px 0 48px; }
    p { font-size: 26px; margin: 0 0 24px; }
  </style>`

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}" prefix="rendition: http://www.idpf.org/vocab/rendition/#">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:fixed-layout</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>TypePage 测试</dc:creator>
    <dc:language>${LANG}</dc:language>
    <meta property="dcterms:modified">${MODIFIED}</meta>
    <meta property="rendition:layout">pre-paginated</meta>
    <meta property="rendition:orientation">auto</meta>
    <meta property="rendition:spread">none</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="page1" href="text/page1.xhtml" media-type="application/xhtml+xml"/>
    <item id="page2" href="text/page2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="page1"/>
    <itemref idref="page2"/>
  </spine>
</package>
`

  return packEpub([
    [`${OEBPS}/content.opf`, opf],
    [`${OEBPS}/nav.xhtml`, navXhtml(chapters)],
    ...chapters.map((chapter) => [`${OEBPS}/${chapter.href}`, xhtmlPage({ title: chapter.title, head: pageHead, body: chapter.body })]),
  ])
}

// ============================================================
// 8. not-a-book.epub（合法 zip，但没有 META-INF/container.xml）
// ============================================================

function buildNotABook() {
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${LANG}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:typepage:fixture:not-a-book</dc:identifier>
    <dc:title>没有 container.xml 的压缩包</dc:title>
    <dc:language>${LANG}</dc:language>
    <meta property="dcterms:modified">${MODIFIED}</meta>
  </metadata>
  <manifest>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>
`
  const ch1 = xhtmlPage({
    title: '第一章　找不到入口',
    body: `  <h1 id="title">第一章　找不到入口</h1>
  <p>这个 zip 里什么都有，偏偏缺少 META-INF/container.xml，阅读器找不到 OPF 的路径。</p>`,
  })

  // 故意不写 META-INF/container.xml
  return packEpub(
    [
      [`${OEBPS}/content.opf`, opf],
      [`${OEBPS}/text/ch1.xhtml`, ch1],
    ],
    { container: false },
  )
}

// ============================================================
// TXT 生成
// ============================================================

const UTF8_TEXT = `序言

这是一份用来验证中文 TXT 解析的原创测试文本。它没有封面，也没有插图，只有标题和段落。

第一卷　风从海上来

第一章　渡口

清晨的渡口很安静，只有水声和远处的汽笛。老船工把缆绳在木桩上绕了两圈，抬头看了看天色。

第二章　旧船票

抽屉里还留着几张旧船票，票面上的日期已经模糊。数字“1998”和英文“Ticket”仍然隐约可见。

Chapter 1 The Long Road

This chapter mixes English and 中文。It checks that heading detection works for both languages at the same time.

第十二章　归途

汽车驶过最后一个隧道，窗外的山色慢慢亮起来。同行的朋友说，走了这么远，最想念的还是家里那盏灯。
`

const UTF8_BOM_TEXT = `小引

窗台上放着一只旧茶杯，杯沿有一道细小的缺口。

每次读书读到出神，总会伸手去摸那道缺口，像是摸到一段旧时光。
`

const GB18030_TEXT = `序言

这是一段用 GB18030 编码保存的中文测试文本，用来检查编码探测与手动切换。

第一章　纸的温度

冬天写字，墨迹干得慢，纸页却显得格外温润。桌上摊着一本旧书，页码停在 42 页。

Chapter 2 Night Reading

夜里读书，灯光落在纸面上，英文单词和中文句子交错出现，比如“paper”“bookmark”和“书签”。

第二章　灯下

合上书的时候，窗外已经全黑了。
`

const GB18030_SHORT_TEXT = '灯下'

const UTF16LE_TEXT = `序言

这是一份 UTF-16LE 编码的测试文本，开头带有字节顺序标记。

第一章　清晨

天刚亮，楼下的早餐铺子已经冒起了白气。
`

const NO_HEADING_TEXT = `这是一段没有任何章节标题的普通文本开篇。它用来确认阅读器在没有目录线索时，会把整份文件当作一篇文章展示。窗外的雨下了一整夜，屋檐下的水声断断续续，像有人在很远的地方翻动书页。

第二段故意写得很长，中间只用逗号和顿号停顿，没有换行，也没有编号，目的是看看段落整理和换行算法能不能把这一整块文字安稳地放进版心：清晨的菜市场总是醒得很早，卖豆腐的推着三轮车从巷口进来，车铃响了两声，卖青菜的老太太把沾着露水的菠菜一把把码齐，旁边的鱼摊已经开始刮鳞，水花溅到青石板上，又被早起的风慢慢吹干；上学的孩子背着书包跑过，鞋底拍在地面上，发出清脆的声响；早点铺的蒸笼冒出白气，把半条街都熏得暖烘烘的，老板一边收钱一边吆喝，声音穿过人群，一直飘到桥头。这些细碎的动静叠在一起，就成了小城每天最初的模样，谁也不觉得吵，反倒觉得踏实。

第三段混入 English words、数字 2026、时间 08:30 和网址片段 typepage.example.com，看看中英文混排时字距是否自然，行尾是否整齐。

第四段较短，只有一句话。

最后一段收尾，同样不含任何标题格式，用来验证整篇文档只有一节时目录与正文仍然可以正常显示。
`

const MIXED_SENTENCES = [
  '清晨六点半，闹钟响了两遍，窗外的天色刚刚泛白。',
  '桌上的旧书翻到第 128 页，页边写着一行小字：“再读一遍”。',
  'TypePage 把 EPUB 与 TXT 排成可搜索的 PDF，这句话里混着 English 和数字 2026。',
  '楼下的早点铺子冒着白气，豆浆 2 元一杯，油条 3 元一根，排队的人已经站到了巷口。',
  '雨停以后，青石板路上还留着一层薄薄的水光，倒映着屋檐和半盏路灯。',
  '朋友从远方寄来一张明信片，背面只有一句话：“见字如面，纸短情长。”',
  '书架最上层放着 12 本旧杂志，其中 7 本的封面已经泛黄，书脊却依然整齐。',
  '夜读的时候，台灯的光落在纸面上，Word 与汉字在同一行里安静地并排走着。',
  '秋天来得很快，银杏叶在一夜之间铺满了小路，踩上去沙沙作响。',
  '周六上午 09:45，图书馆刚开门，靠窗的第三个位置还空着。',
  '书签是一小截棉布，边缘起了毛，却比任何折角都更懂得分寸。',
  '远处的汽笛响了一声，渡船慢慢离岸，水面被划开一道长长的白线。',
]

const CLOSING_PUNCT = new Set([...'，。、；：！？”’》）…'])

/** 按固定宽度硬换行；行首避免出现收尾标点（最多多带一个字符） */
function wrapHard(text, width) {
  const lines = []
  let line = ''
  for (const ch of text) {
    if (line.length >= width && !CLOSING_PUNCT.has(ch)) {
      lines.push(line)
      line = ''
    }
    line += ch
  }
  if (line) lines.push(line)
  return lines.join('\n')
}

function buildMixedText() {
  const paragraphs = []
  let cursor = 0
  for (let p = 0; p < 9; p += 1) {
    const sentenceCount = 5 + (p % 2) // 5 或 6 句，略有变化
    const sentences = []
    for (let s = 0; s < sentenceCount; s += 1) {
      sentences.push(MIXED_SENTENCES[cursor % MIXED_SENTENCES.length])
      cursor += 1
    }
    paragraphs.push(wrapHard(sentences.join(''), 35))
  }
  return `${paragraphs.join('\n\n')}\n`
}

const LONG_NUMS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const LONG_TITLES = [
  '晨光里的窗',
  '巷口的早点铺',
  '旧书与新纸',
  '河边的长椅',
  '雨天的图书馆',
  '灯下的书桌',
  '远行的车票',
  '秋天的银杏路',
  '冬夜的一杯茶',
  '山间的邮差',
  '海边的灯塔',
  '归途与灯火',
]

const LONG_SENTENCES = [
  '清晨的光从窗缝里斜斜地照进来，落在摊开的书页上，把一行行铅字照得温暖而清晰。',
  '巷口的早点铺子早早支起了蒸笼，白气顺着屋檐往上飘，混着豆浆和油条的香气。',
  '他习惯在天刚亮的时候读几页书，屋子里很静，只听得见翻页时纸张轻微的沙沙声。',
  '旧书的纸边已经泛黄，书脊上留着一道道折痕，那是许多年前某个读者留下的记号。',
  '河边的长椅上坐着一位老人，手里捧着一本厚厚的书，脚边卧着一只打盹的花猫。',
  '雨下了一整天，图书馆的窗玻璃上挂满水珠，窗外的梧桐叶被雨水洗得发亮。',
  '夜里的台灯只照亮桌面这一小块地方，笔尖在纸上慢慢移动，影子跟着轻轻晃动。',
  '车站的钟敲了七下，候车室里的人们各自低头看着手里的书，偶尔抬头望向门口。',
  '秋天的风一阵紧似一阵，银杏叶铺满了小路，踩上去发出细碎而清脆的声响。',
  '冬天的夜里，一杯热茶放在手边，书读到会心处，茶凉了也顾不上喝一口。',
  '山路弯弯曲曲，邮差推着自行车慢慢地走，车筐里装着几封写满字的信和一份报纸。',
  '海边的灯塔每隔几秒亮一次，光柱扫过漆黑的海面，也扫过礁石上静坐的人影。',
  '他把读过的书一本本放回架上，指尖在书脊上停了一下，像是同老朋友道别。',
  '书页之间夹着一张旧车票，票面上的字迹已经有些模糊，却还能看出出发的日子。',
  '午后的阳光移过桌面，从书页的左边挪到右边，读书的人却一直没有抬头。',
  '窗台上的茶杯冒着细细的热气，杯沿有一道小小的缺口，是很多年前不小心磕出来的。',
  '她喜欢在页边写下自己的疑问，有时是一个问号，有时是半句话，有时只是一道线。',
  '街角的书店亮着暖黄的灯，橱窗里摆着几本新书，封面在夜色里显得格外安静。',
  '渡船靠岸的时候，天边刚泛起鱼肚白，早起的乘客提着行李，脚步轻轻踏上了跳板。',
  '纸页翻动的声音很轻，像有人在很远的地方慢慢说着话，又像细雨落在屋檐上。',
  '书架一排排立在墙边，书脊上的字在灯下忽明忽暗，每一道都像一扇窄窄的门。',
  '合上书以后，屋子里安静下来，刚才读过的句子却还在心里慢慢地回荡。',
  '清晨的露水沾在草叶上，小路两旁的野花开了又谢，季节就这样不声不响地往前走。',
  '他把台灯拧亮了一些，继续读下去，窗外的夜色越来越深，钟表的指针悄悄越过了午夜。',
]

/** 约 15 万汉字、12 章：确定性拼接固定句库 */
function buildLongText() {
  const TOTAL_HAN = 150000
  const PER_CHAPTER = 12500
  const parts = []
  let cursor = 0
  let totalHan = 0
  let paragraphCount = 0

  for (let ci = 0; ci < LONG_TITLES.length; ci += 1) {
    const heading = `第${LONG_NUMS[ci]}章　${LONG_TITLES[ci]}`
    parts.push(heading)
    totalHan += countHan(heading)

    // 前 11 章各写约 12500 个汉字；最后一章补齐到 150000 左右
    const chapterStartHan = totalHan
    const goal = ci === LONG_TITLES.length - 1 ? TOTAL_HAN - totalHan : PER_CHAPTER
    let chapterHan = 0
    let paraIndex = 0
    while (chapterHan < goal) {
      const sentenceCount = 4 + ((ci + paraIndex) % 3)
      const sentences = []
      for (let s = 0; s < sentenceCount; s += 1) {
        sentences.push(LONG_SENTENCES[cursor % LONG_SENTENCES.length])
        cursor += 1
      }
      const para = sentences.join('')
      const han = countHan(para)
      parts.push(para)
      chapterHan += han
      totalHan += han
      paragraphCount += 1
      paraIndex += 1
    }
    void chapterStartHan
  }

  return { text: `${parts.join('\n\n')}\n`, han: totalHan, paragraphCount }
}

// ============================================================
// 主流程：生成、登记、自检
// ============================================================

fs.rmSync(OUT_DIR, { recursive: true, force: true })
fs.mkdirSync(OUT_DIR, { recursive: true })

/** @type {{ file: string, kind: 'epub' | 'txt', purpose: string, expect: string }[]} */
const manifest = []
const outputs = []

function emit(file, bytes, { kind, purpose, expect }) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  fs.writeFileSync(path.join(OUT_DIR, file), data)
  manifest.push({ file, kind, purpose, expect })
  outputs.push({ file, bytes: data.length, expect })
  return data
}

// 先构建各 EPUB，再统一写出，便于自检与复制
const epub3Nav = buildEpub3Nav()
const epub2Ncx = buildEpub2Ncx()
const noToc = buildNoToc()
const hostile = buildHostile()
const drm = buildDrm()
const fixedLayout = buildFixedLayout()
const notABook = buildNotABook()

// 1. epub3-nav.epub
emit('epub3-nav.epub', epub3Nav, {
  kind: 'epub',
  purpose: 'EPUB 3 综合测试书：封面图（cover-image）、6 章两级 nav、blockquote、内联字号、同名不同图（images/fig1.svg 与 appendix/fig1.svg）、含中文与空格的子目录、章内锚点与跨章链接、重复 id="note"、全章共用的 styles/book.css。',
  expect: 'ok',
})

// 2. epub2-ncx.epub
emit('epub2-ncx.epub', epub2Ncx, {
  kind: 'epub',
  purpose: 'EPUB 2 测试书：meta name="cover" + guide 封面引用、两级 toc.ncx 目录、chapter1.html 这类章节命名。',
  expect: 'ok',
})

// 3. no-toc.epub
emit('no-toc.epub', noToc, {
  kind: 'epub',
  purpose: '没有 nav 也没有 NCX 的 EPUB 3，章节内只有 h1/h2 标题；用于验证按标题与章节顺序生成目录。',
  expect: 'ok',
})

// 4. hostile.epub
emit('hostile.epub', hostile, {
  kind: 'epub',
  purpose: '第一章为正常正文与本地图片；第二章含 script、onclick/onerror、iframe、object、embed、form、javascript: 链接、远程图片与远程样式表、内联 SVG 脚本；样式含 @import、expression()、behavior:。用于验证内容清洗与外部请求隔离。',
  expect: 'ok',
})

// 5. broken.epub：合法 EPUB 从中间截断并追加乱码
{
  const base = epub3Nav
  const cut = Math.floor(base.length / 2)
  const garbage = Buffer.concat([
    Buffer.from('——以下为截断后追加的乱码，不属于原压缩包——', 'utf8'),
    Buffer.alloc(96, 0x5a),
  ])
  const broken = Buffer.concat([base.subarray(0, cut), garbage])
  emit('broken.epub', broken, {
    kind: 'epub',
    purpose: '把一个合法 EPUB 从中间截断并追加乱码，解压必然失败；用于验证损坏文件提示。',
    expect: 'CORRUPT',
  })
}

// 6. drm.epub
emit('drm.epub', drm, {
  kind: 'epub',
  purpose: '结构合法的 zip，含 META-INF/encryption.xml（EncryptedData）与 META-INF/rights.xml；用于验证 DRM 提示。',
  expect: 'DRM',
})

// 7. fixed-layout.epub
emit('fixed-layout.epub', fixedLayout, {
  kind: 'epub',
  purpose: 'OPF 声明 rendition:layout=pre-paginated，章节 head 带 viewport；用于验证固定版式提示。',
  expect: 'FIXED_LAYOUT',
})

// 8. not-a-book.epub
emit('not-a-book.epub', notABook, {
  kind: 'epub',
  purpose: '合法 zip，但没有 META-INF/container.xml，阅读器找不到 OPF 入口。',
  expect: 'CORRUPT',
})

// 9. not-a-zip.epub
emit('not-a-zip.epub', Buffer.from('这不是一个 EPUB 压缩包，只是一段普通文本。\nTypePage fixture: not-a-zip.epub\n', 'utf8'), {
  kind: 'epub',
  purpose: '纯文本字节伪装成 .epub，不含 zip 魔数；用于验证不支持的格式提示。',
  expect: 'UNSUPPORTED_FORMAT',
})

// 10. TXT 编码组
emit('utf8.txt', Buffer.from(UTF8_TEXT, 'utf8'), {
  kind: 'txt',
  purpose: 'UTF-8 无 BOM；含「序言」「第一卷」「第一章」「Chapter 1」「第十二章」等标题与中英混排段落。',
  expect: 'ok',
})
emit('utf8-bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(UTF8_BOM_TEXT, 'utf8')]), {
  kind: 'txt',
  purpose: '带 UTF-8 BOM 的短文，用于验证 BOM 剥离与正常解码。',
  expect: 'ok',
})
emit('gb18030.txt', iconv.encode(GB18030_TEXT, 'gb18030'), {
  kind: 'txt',
  purpose: 'GB18030 编码的中文文本，含「序言」「第一章」「Chapter 2」「第二章」与少量英文；用于验证编码探测与手动切换。',
  expect: 'ok',
})
emit('gb18030-short.txt', iconv.encode(GB18030_SHORT_TEXT, 'gb18030'), {
  kind: 'txt',
  purpose: '只有两个汉字（“灯下”）的极短 GB18030 文件；用于验证编码探测不确定时的提示与手动选择。',
  expect: 'ok',
})
{
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(UTF16LE_TEXT, 'utf16le')])
  emit('utf16le.txt', bytes, {
    kind: 'txt',
    purpose: '带 BOM 的 UTF-16LE 文本，含「序言」「第一章」与两段正文。',
    expect: 'ok',
  })
}

// 11. no-heading.txt
emit('no-heading.txt', Buffer.from(NO_HEADING_TEXT, 'utf8'), {
  kind: 'txt',
  purpose: '没有任何章节标题；含空行、超长段落、短段落与中英文数字混排，用于验证按单篇文档展示。',
  expect: 'ok',
})

// 12. mixed.txt
const mixedText = buildMixedText()
emit('mixed.txt', Buffer.from(mixedText, 'utf8'), {
  kind: 'txt',
  purpose: '每行约 35 字的硬换行文本，段落之间空行分隔，中英文数字混排；用于验证段落整理（合并硬换行）。',
  expect: 'ok',
})

// 13. long.txt
const longBook = buildLongText()
emit('long.txt', Buffer.from(longBook.text, 'utf8'), {
  kind: 'txt',
  purpose: '约 15 万汉字、12 章标题的长篇中文文本；用于把正文从 12pt 调到 18pt 后重新分页与界面响应性测试。',
  expect: 'ok',
})

// 14. 中文与空格路径、超长文件名
const SPACE_PATH_NAME = '中文 书名 测试（带空格）.epub'
emit(SPACE_PATH_NAME, epub3Nav, {
  kind: 'epub',
  purpose: 'epub3-nav.epub 的副本，文件名含中文、全角括号与空格；用于验证中文与空格路径。',
  expect: 'ok',
})

const LONG_FILE_NAME = `长文件名${'测试'.repeat(50)}.epub`
if (LONG_FILE_NAME.length < 100) fail('超长文件名长度不足 100 个字符')
emit(LONG_FILE_NAME, epub3Nav, {
  kind: 'epub',
  purpose: 'epub3-nav.epub 的副本，文件名由「长文件名」加重复的「测试」组成（长度 ≥ 100 个字符）；用于验证长文件名路径。',
  expect: 'ok',
})

// ---------- 自检 ----------

// epub3-nav：条目顺序、同名不同图、中文空格目录条目、百分号编码
assertMimetypeFirst(epub3Nav, 'epub3-nav.epub')
{
  const z = unzip(epub3Nav)
  const names = Object.keys(z)
  if (names[0] !== 'mimetype' || names[1] !== 'META-INF/container.xml') fail('epub3-nav: 前两个条目顺序不正确')
  if (!names.includes(`${OEBPS}/text/第三章 空格/ch3.xhtml`)) fail('epub3-nav: 缺少中文空格子目录章节条目')
  const opfText = textOf(z, `${OEBPS}/content.opf`)
  if (!opfText.includes(E3_SUBDIR_ENCODED)) fail('epub3-nav: OPF 中缺少百分号编码的中文空格路径')
  if (!opfText.includes('properties="cover-image"')) fail('epub3-nav: OPF 缺少 cover-image 声明')
  if (!opfText.includes('properties="nav"')) fail('epub3-nav: OPF 缺少 nav 声明')
  const navText = textOf(z, `${OEBPS}/nav.xhtml`)
  if (!navText.includes('text/ch2.xhtml#sec2') || !navText.includes(E3_SUBDIR_ENCODED)) fail('epub3-nav: nav 链接不符合预期')
  if (E3_SUBDIR_ENCODED !== 'text/%E7%AC%AC%E4%B8%89%E7%AB%A0%20%E7%A9%BA%E6%A0%BC/ch3.xhtml') {
    fail(`epub3-nav: 中文空格路径编码异常 ${E3_SUBDIR_ENCODED}`)
  }
  const figA = textOf(z, `${OEBPS}/images/fig1.svg`)
  const figB = textOf(z, `${OEBPS}/appendix/fig1.svg`)
  if (figA === figB) fail('epub3-nav: 同名插图内容不应相同')
  const cssText = textOf(z, `${OEBPS}/styles/book.css`)
  for (const token of ['body', 'html', ':root', '.title', 'url(../images/fig1.svg)']) {
    if (!cssText.includes(token)) fail(`epub3-nav: book.css 缺少 ${token}`)
  }
  const allChapters = e3NavChapters.map((c) => textOf(z, `${OEBPS}/${c.href}`)).join('\n')
  if (!allChapters.includes('ch2.xhtml#sec2')) fail('epub3-nav: 缺少跨章内部链接 ch2.xhtml#sec2')
  if (!allChapters.includes('href="#note"')) fail('epub3-nav: 缺少章内锚点链接')
  if ((allChapters.match(/id="note"/g) ?? []).length !== 6) fail('epub3-nav: 每章都应有重复的 id="note"')
  for (const ch of e3NavChapters) {
    const html = textOf(z, `${OEBPS}/${ch.href}`)
    if (!html.includes('styles/book.css')) fail(`epub3-nav: ${ch.href} 未引用 styles/book.css`)
  }
}

// epub2-ncx
assertMimetypeFirst(epub2Ncx, 'epub2-ncx.epub')
{
  const z = unzip(epub2Ncx)
  const opfText = textOf(z, `${OEBPS}/content.opf`)
  if (!opfText.includes('<meta name="cover" content="cover-img"/>')) fail('epub2-ncx: 缺少 meta name="cover"')
  if (!opfText.includes('type="cover"')) fail('epub2-ncx: guide 缺少封面引用')
  if (!opfText.includes('version="2.0"')) fail('epub2-ncx: 不是 OPF 2.0')
  const ncxText = textOf(z, `${OEBPS}/toc.ncx`)
  const navPoints = (ncxText.match(/<navPoint\b/g) ?? []).length
  if (navPoints !== 12) fail(`epub2-ncx: navPoint 数量应为 12，实际 ${navPoints}`)
  if (!ncxText.includes('chapter1.html#sec1-1')) fail('epub2-ncx: NCX 缺少章节锚点链接')
  if (!Object.keys(z).includes(`${OEBPS}/chapter1.html`)) fail('epub2-ncx: 缺少 chapter1.html')
}

// no-toc
assertMimetypeFirst(noToc, 'no-toc.epub')
{
  const z = unzip(noToc)
  const names = Object.keys(z)
  if (names.some((n) => /nav\.xhtml$|toc\.ncx$|\.ncx$/i.test(n))) fail('no-toc: 不应包含 nav 或 NCX')
  const opfText = textOf(z, `${OEBPS}/content.opf`)
  if (opfText.includes('properties="nav"')) fail('no-toc: OPF 不应有 nav 声明')
  const ch1Text = textOf(z, `${OEBPS}/text/ch1.xhtml`)
  if (!/<h1\b/.test(ch1Text) || !/<h2\b/.test(ch1Text)) fail('no-toc: 章节里应有 h1/h2 标题')
}

// hostile：必须确实含有危险内容与正常内容
assertMimetypeFirst(hostile, 'hostile.epub')
{
  const z = unzip(hostile)
  const ch1 = textOf(z, `${OEBPS}/text/ch1.xhtml`)
  const ch2 = textOf(z, `${OEBPS}/text/ch2.xhtml`)
  const css = textOf(z, `${OEBPS}/styles/hostile.css`)
  const requiredInCh2 = [
    '<script>',
    'onclick=',
    'onerror=',
    '<iframe',
    '<object',
    '<embed',
    '<form',
    'href="javascript:alert(1)"',
    'src="https://example.com/a.png"',
    'href="https://example.com/a.css"',
    '<svg',
    "alert('svg-xss')",
  ]
  for (const token of requiredInCh2) {
    if (!ch2.includes(token)) fail(`hostile: 第二章缺少危险内容 ${token}`)
  }
  for (const token of ['@import url(https://example.com/x.css);', 'expression(', 'behavior:']) {
    if (!css.includes(token)) fail(`hostile: hostile.css 缺少 ${token}`)
  }
  if (!ch1.includes('src="../images/ok.svg"') || !ch1.includes('这是一章完全干净的正文')) {
    fail('hostile: 第一章应包含正常正文与本地图片')
  }
  if (!Object.keys(z).includes(`${OEBPS}/images/ok.svg`)) fail('hostile: 缺少本地图片条目')
}

// broken：解压必须失败
{
  let threw = false
  try {
    unzipSync(new Uint8Array(fs.readFileSync(path.join(OUT_DIR, 'broken.epub'))))
  } catch {
    threw = true
  }
  if (!threw) fail('broken.epub 应当无法解压')
}

// drm
assertMimetypeFirst(drm, 'drm.epub')
{
  const z = unzip(drm)
  const names = Object.keys(z)
  if (!names.includes('META-INF/encryption.xml') || !names.includes('META-INF/rights.xml')) fail('drm: 缺少 META-INF DRM 文件')
  if (!textOf(z, 'META-INF/encryption.xml').includes('EncryptedData')) fail('drm: encryption.xml 缺少 EncryptedData')
}

// fixed-layout
assertMimetypeFirst(fixedLayout, 'fixed-layout.epub')
{
  const z = unzip(fixedLayout)
  const opfText = textOf(z, `${OEBPS}/content.opf`)
  if (!opfText.includes('<meta property="rendition:layout">pre-paginated</meta>')) fail('fixed-layout: 缺少 rendition:layout')
  const page1 = textOf(z, `${OEBPS}/text/page1.xhtml`)
  if (!page1.includes('<meta name="viewport"')) fail('fixed-layout: 章节缺少 viewport')
}

// not-a-book：合法 zip 但没有 container.xml
assertMimetypeFirst(notABook, 'not-a-book.epub')
{
  const names = Object.keys(unzip(notABook))
  if (names.includes('META-INF/container.xml')) fail('not-a-book: 不应含 container.xml')
  if (!names.includes(`${OEBPS}/content.opf`)) fail('not-a-book: 应保留 content.opf')
}

// not-a-zip：不是 zip
{
  const bytes = fs.readFileSync(path.join(OUT_DIR, 'not-a-zip.epub'))
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) fail('not-a-zip: 不应以 PK 开头')
  let threw = false
  try {
    unzipSync(new Uint8Array(bytes))
  } catch {
    threw = true
  }
  if (!threw) fail('not-a-zip: 不应能解压')
}

// TXT 编码回读
{
  const gb = fs.readFileSync(path.join(OUT_DIR, 'gb18030.txt'))
  if (iconv.decode(gb, 'gb18030') !== GB18030_TEXT) fail('gb18030.txt 回读内容不一致')
  if (iconv.decode(fs.readFileSync(path.join(OUT_DIR, 'gb18030-short.txt')), 'gb18030') !== GB18030_SHORT_TEXT) {
    fail('gb18030-short.txt 回读内容不一致')
  }
  const u8 = fs.readFileSync(path.join(OUT_DIR, 'utf8.txt'))
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) fail('utf8.txt 不应带 BOM')
  const u8bom = fs.readFileSync(path.join(OUT_DIR, 'utf8-bom.txt'))
  if (!(u8bom[0] === 0xef && u8bom[1] === 0xbb && u8bom[2] === 0xbf)) fail('utf8-bom.txt 应带 BOM')
  const u16 = fs.readFileSync(path.join(OUT_DIR, 'utf16le.txt'))
  if (!(u16[0] === 0xff && u16[1] === 0xfe)) fail('utf16le.txt 应带 UTF-16LE BOM')
  if (u16.toString('utf16le', 2) !== UTF16LE_TEXT) fail('utf16le.txt 回读内容不一致')
  for (const heading of ['序言', '第一卷', 'Chapter 1', '第十二章']) {
    if (!UTF8_TEXT.includes(heading)) fail(`utf8.txt 缺少标题「${heading}」`)
  }
}

// mixed.txt：硬换行后除段末行外每行约 35 字
{
  const paragraphs = mixedText.trimEnd().split('\n\n').filter((p) => p.trim().length > 0)
  if (paragraphs.length < 5) fail('mixed.txt 段落过少')
  const nonFinalLengths = []
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n')
    for (const line of lines.slice(0, -1)) nonFinalLengths.push(line.length)
  }
  const minLen = Math.min(...nonFinalLengths)
  const maxLen = Math.max(...nonFinalLengths)
  if (minLen < 35 || maxLen > 37) fail(`mixed.txt 非段末行行长应约 35 字，实际 ${minLen}–${maxLen}`)
}

// long.txt：约 15 万汉字、12 章
{
  const han = countHan(longBook.text)
  if (han < 149000 || han > 152000) fail(`long.txt 汉字数应在 15 万左右，实际 ${han}`)
  for (let i = 0; i < LONG_TITLES.length; i += 1) {
    const heading = `第${LONG_NUMS[i]}章　${LONG_TITLES[i]}`
    if (!longBook.text.includes(heading)) fail(`long.txt 缺少章节标题 ${heading}`)
  }
}

// 副本应与 epub3-nav 逐字节一致
assertMimetypeFirst(fs.readFileSync(path.join(OUT_DIR, SPACE_PATH_NAME)), '中文空格文件名副本')
{
  const copyA = fs.readFileSync(path.join(OUT_DIR, SPACE_PATH_NAME))
  const copyB = fs.readFileSync(path.join(OUT_DIR, LONG_FILE_NAME))
  if (!copyA.equals(epub3Nav) || !copyB.equals(epub3Nav)) fail('中文/空格与长文件名副本应与 epub3-nav.epub 逐字节相同')
}

// 写 manifest.json
fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

// 输出摘要
console.log(`[make-fixtures] 已生成 ${manifest.length} 个测试文件 + manifest.json → ${path.relative(ROOT, OUT_DIR).replaceAll('\\', '/')}/`)
for (const item of outputs) {
  console.log(`[make-fixtures]   ${item.file}（${item.bytes} 字节，expect=${item.expect}）`)
}
console.log(`[make-fixtures] long.txt：${longBook.han} 汉字，${longBook.paragraphCount} 段，12 章`)
console.log(`[make-fixtures] mixed.txt：${mixedText.split('\n').filter((l) => l.length > 0).length} 行`)
console.log('[make-fixtures] 自检全部通过')
