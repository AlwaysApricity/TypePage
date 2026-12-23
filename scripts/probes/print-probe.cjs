/*
 * 排版探针：用最小页面验证 printToPDF 的关键行为。
 * 运行：npx electron scripts/probes/print-probe.cjs
 * 产物：系统临时目录 typepage-probe/ 下的若干 PDF，再用 read-pdf.mjs 读回。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(os.tmpdir(), 'typepage-probe')
fs.mkdirSync(outDir, { recursive: true })

const PARA =
  '排版是把文字安放在页面上的手艺。字号、行距、页边距和每行的长度，决定了读者翻页时眼睛的节奏。' +
  'Too Long English Word: pneumonoultramicroscopicsilicovolcanoconiosis and a link https://example.com/a/very/long/path/that/should/wrap/somewhere 1234567890。' +
  '「引号」与（括号）不应出现在行首；中文、西文与数字 2026 混排时，间距应当自然。'

function body() {
  const paras = Array.from({ length: 40 }, (_, i) => `<p>${PARA}</p>`).join('\n')
  return `
<section class="chapter">
  <h1>第一章 纸张的呼吸</h1>
  ${paras}
  <blockquote>引用：好的版面让人忘记版面的存在。</blockquote>
  ${paras}
</section>
<section class="chapter">
  <h1>第二章 字与行</h1>
  ${paras}
</section>
<section class="chapter">
  <h1>第三章 页边与页眉</h1>
  ${paras}
</section>`
}

function html({ widthMm, heightMm, margin, cover }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<style>
@page { size: ${widthMm}mm ${heightMm}mm; margin: ${margin}; }
html, body { margin: 0; padding: 0; }
body { font-family: "SimSun", "宋体", serif; font-size: 12pt; line-height: 1.8; text-align: justify;
  line-break: strict; overflow-wrap: anywhere; text-autospace: normal; orphans: 2; widows: 2; }
p { text-indent: 2em; margin: 0; }
h1 { font-family: "SimHei", "黑体", sans-serif; font-size: 18pt; text-align: center; break-after: avoid; margin: 0 0 12pt; }
blockquote { font-family: "KaiTi", "楷体", serif; font-size: 11pt; margin: 6pt 1em; break-inside: avoid; }
.chapter { break-before: page; }
.tp-cover { height: calc(${heightMm}mm - 36mm); display: flex; align-items: center; justify-content: center; position: relative; break-after: page; }
.tp-cover .mask-top { position: absolute; top: -18mm; left: -16mm; right: -16mm; height: 15mm; background: #fff; }
.tp-cover .mask-bottom { position: absolute; bottom: -18mm; left: -16mm; right: -16mm; height: 15mm; background: #fff; }
</style></head>
<body>
${cover ? '<section class="tp-cover"><div style="font-size:24pt">封面</div><div class="mask-top"></div><div class="mask-bottom"></div></section>' : ''}
${body()}
</body></html>`
}

const header = `<div style="width:100%;font-size:8pt;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#626B66;padding:0 16mm;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-end;height:100%;"><span>排版探针</span><span style="margin:0 6px">·</span><span class="pageNumber"></span><span>&nbsp;/&nbsp;</span><span class="totalPages"></span></div>`
const footer = `<div style="width:100%;font-size:8pt;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#626B66;padding:0 16mm;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-start;height:100%;"><span class="pageNumber"></span></div>`

const scenarios = [
  {
    name: 'p1-css-page-no-running',
    html: { widthMm: 148, heightMm: 210, margin: '18mm 16mm', cover: false },
    opts: { preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } }
  },
  {
    name: 'p2-css-page-running',
    html: { widthMm: 148, heightMm: 210, margin: '18mm 16mm', cover: false },
    opts: {
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      displayHeaderFooter: true,
      headerTemplate: header,
      footerTemplate: footer
    }
  },
  {
    name: 'p3-small-margin-running',
    html: { widthMm: 148, heightMm: 210, margin: '5mm 5mm', cover: false },
    opts: {
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      displayHeaderFooter: true,
      headerTemplate: header,
      footerTemplate: footer
    }
  },
  {
    name: 'p4-cover-mask-running',
    html: { widthMm: 148, heightMm: 210, margin: '18mm 16mm', cover: true },
    opts: {
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      displayHeaderFooter: true,
      headerTemplate: header,
      footerTemplate: footer
    }
  },
  {
    name: 'p5-print-margins-running',
    html: { widthMm: 148, heightMm: 210, margin: '0', cover: false },
    opts: {
      preferCSSPageSize: false,
      pageSize: { width: 148000, height: 210000 },
      margins: { top: 18 / 25.4, bottom: 18 / 25.4, left: 16 / 25.4, right: 16 / 25.4 },
      displayHeaderFooter: true,
      headerTemplate: header,
      footerTemplate: footer
    }
  },
  {
    name: 'p6-outline-tagged',
    html: { widthMm: 176, heightMm: 250, margin: '20mm 18mm', cover: true },
    opts: {
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      generateTaggedPdf: true,
      generateDocumentOutline: true
    }
  }
]

app.whenReady().then(async () => {
  const report = { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, outDir, scenarios: [] }
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  for (const sc of scenarios) {
    const file = path.join(outDir, `${sc.name}.html`)
    fs.writeFileSync(file, html(sc.html), 'utf-8')
    const t0 = Date.now()
    await win.loadFile(file)
    const probe = await win.webContents.executeJavaScript(`(() => {
      const supports = (p, v) => { try { return CSS.supports(p, v) } catch { return false } }
      const first = document.querySelector('p')
      const r = first.getBoundingClientRect()
      return {
        textAutospace: supports('text-autospace', 'normal'),
        lineBreakStrict: supports('line-break', 'strict'),
        scope: supports('selector(:scope)'),
        contentWidthPx: document.documentElement.clientWidth,
        firstPTop: r.top,
        firstPLeft: r.left,
        fontsLoaded: document.fonts.status
      }
    })()`)
    const pdf = await win.webContents.printToPDF({ printBackground: true, ...sc.opts })
    const pdfPath = path.join(outDir, `${sc.name}.pdf`)
    fs.writeFileSync(pdfPath, pdf)
    report.scenarios.push({ name: sc.name, ms: Date.now() - t0, bytes: pdf.length, probe, pdfPath })
  }
  fs.writeFileSync(path.join(outDir, 'probe-report.json'), JSON.stringify(report, null, 2), 'utf-8')
  console.log(JSON.stringify(report, null, 2))
  win.destroy()
  app.quit()
})
