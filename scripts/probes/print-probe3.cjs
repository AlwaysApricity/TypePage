/*
 * 排版探针三：纸张尺寸精度、页眉页脚在页边距内的定位、printToPDF 参数路径是否挂起。
 * 运行：npx electron scripts/probes/print-probe3.cjs
 * 产物在系统临时目录 typepage-probe3/，用 read-pdf.mjs 读回。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(os.tmpdir(), 'typepage-probe3')
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'log.txt')
fs.writeFileSync(logFile, '')
const log = (m) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`)
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT:${label}`)), ms))])

const para = '<p>排版是把文字安放在页面上的手艺。字号、行距、页边距和每行的长度，决定了读者翻页时眼睛的节奏。</p>'
const body = para.repeat(90)

function page(size, margin, extraCss = '', extraBody = '') {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@page { size: ${size}; margin: ${margin}; }
${extraCss}
html,body{margin:0;padding:0}
body{font-family:"SimSun","宋体",serif;font-size:12pt;line-height:1.8;text-align:justify}
p{text-indent:2em;margin:0}
h1{font-family:"SimHei",sans-serif;font-size:18pt;text-align:center;margin:0 0 12pt}
</style></head><body><h1>第一章 纸张的呼吸</h1>${body}${extraBody}</body></html>`
}

const font = "font-size:8pt;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#626B66;"
const headerBand = (topMm, sideMm) =>
  `<div style="width:100%;height:100%;box-sizing:border-box;padding:${topMm}mm ${sideMm}mm 0 ${sideMm}mm;display:flex;justify-content:center;align-items:flex-start;${font}"><span>探针书名</span><span style="margin:0 6px">·</span><span class="pageNumber"></span><span>&nbsp;/&nbsp;</span><span class="totalPages"></span></div>`
const footerBand = (bottomMm, sideMm) =>
  `<div style="width:100%;height:100%;box-sizing:border-box;padding:0 ${sideMm}mm ${bottomMm}mm ${sideMm}mm;display:flex;justify-content:center;align-items:flex-end;${font}"><span class="pageNumber"></span></div>`

const zero = { top: 0, bottom: 0, left: 0, right: 0 }
const inMm = (mm) => mm / 25.4

const scenarios = [
  { name: 's1-css-a5-running-band', html: page('148mm 210mm', '18mm 16mm'), opts: { preferCSSPageSize: true, margins: zero, displayHeaderFooter: true, headerTemplate: headerBand(6, 16), footerTemplate: footerBand(6, 16) } },
  { name: 's2-css-a4', html: page('210mm 297mm', '20mm'), opts: { preferCSSPageSize: true, margins: zero } },
  { name: 's3-css-b5', html: page('176mm 250mm', '20mm 18mm'), opts: { preferCSSPageSize: true, margins: zero } },
  { name: 's4-css-100x150', html: page('100mm 150mm', '10mm'), opts: { preferCSSPageSize: true, margins: zero } },
  { name: 's5-css-120x170', html: page('120mm 170mm', '12mm 10mm'), opts: { preferCSSPageSize: true, margins: zero } },
  { name: 's6-css-200x200', html: page('200mm 200mm', '15mm'), opts: { preferCSSPageSize: true, margins: zero } },
  { name: 's7-size-a5-margins', html: page('148mm 210mm', '0'), opts: { preferCSSPageSize: false, pageSize: { width: 148000, height: 210000 }, margins: { top: inMm(18), bottom: inMm(18), left: inMm(16), right: inMm(16) } } },
  { name: 's8-size-a5-margins-running', html: page('148mm 210mm', '0'), opts: { preferCSSPageSize: false, pageSize: { width: 148000, height: 210000 }, margins: { top: inMm(18), bottom: inMm(18), left: inMm(16), right: inMm(16) }, displayHeaderFooter: true, headerTemplate: headerBand(6, 16), footerTemplate: footerBand(6, 16) } },
  {
    name: 's9-css-counter-page',
    html: page('148mm 210mm', '18mm 16mm', '.fixed{position:fixed;left:16mm;right:16mm;top:-10mm;font-size:8pt;color:#626B66}.fixed::after{content:counter(page) " / " counter(pages)}', '<div class="fixed">CSS 计数器</div>'),
    opts: { preferCSSPageSize: true, margins: zero }
  },
  {
    name: 's10-css-first-page',
    html: page('148mm 210mm', '18mm 16mm', '@page :first { margin: 0; }'),
    opts: { preferCSSPageSize: true, margins: zero }
  }
]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  for (const sc of scenarios) {
    const file = path.join(outDir, `${sc.name}.html`)
    fs.writeFileSync(file, sc.html, 'utf-8')
    try {
      await withTimeout(win.loadFile(file), 15000, 'loadFile')
      const info = await withTimeout(
        win.webContents.executeJavaScript(`(() => { const h1 = document.querySelector('h1').getBoundingClientRect(); return { top: h1.top, left: h1.left, width: document.documentElement.clientWidth, scrollH: document.documentElement.scrollHeight } })()`),
        10000,
        'evaluate'
      )
      const pdf = await withTimeout(win.webContents.printToPDF({ printBackground: true, ...sc.opts }), 25000, 'printToPDF')
      fs.writeFileSync(path.join(outDir, `${sc.name}.pdf`), pdf)
      log(`${sc.name} OK bytes=${pdf.length} layout=${JSON.stringify(info)}`)
    } catch (e) {
      log(`${sc.name} FAIL ${e.message}`)
    }
  }
  log('done')
  app.exit(0)
})
