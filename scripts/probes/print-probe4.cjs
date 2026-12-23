/*
 * 排版探针四：纸张尺寸的写法对精度的影响；页眉页脚框的几何范围。
 * 运行：npx electron scripts/probes/print-probe4.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(os.tmpdir(), 'typepage-probe4')
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'log.txt')
fs.writeFileSync(logFile, '')
const log = (m) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`)
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT:${label}`)), ms))])

const page = (size, margin) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@page { size: ${size}; margin: ${margin}; }
html,body{margin:0;padding:0}
body{font-family:"SimSun","宋体",serif;font-size:12pt;line-height:1.8}
p{text-indent:2em;margin:0}
</style></head><body><p>排版是把文字安放在页面上的手艺。字号、行距、页边距和每行的长度，决定了读者翻页时眼睛的节奏。</p></body></html>`

const font = "font-size:8pt;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#626B66;"
const hdr = (inner, style = '') =>
  `<div style="width:100%;height:100%;box-sizing:border-box;display:flex;justify-content:center;${font}${style}">${inner}</div>`
const ftr = (inner, style = '') =>
  `<div style="width:100%;height:100%;box-sizing:border-box;display:flex;justify-content:center;${font}${style}">${inner}</div>`
const H = '<span>HDR</span><span class="pageNumber"></span>'
const F = '<span>FTR</span><span class="pageNumber"></span>'
const zero = { top: 0, bottom: 0, left: 0, right: 0 }

const scenarios = [
  { name: 'v1-mm', html: page('148mm 210mm', '18mm 16mm') },
  { name: 'v2-mm-px-margin', html: page('148mm 210mm', '68px 60px') },
  { name: 'v3-mm-zero-margin', html: page('148mm 210mm', '0') },
  { name: 'v4-inch', html: page('5.8268in 8.2677in', '0.7087in 0.6299in') },
  { name: 'v5-pt', html: page('419.53pt 595.28pt', '51.02pt 45.35pt') },
  { name: 'v6-px-exact', html: page('559.375px 793.6875px', '68.03125px 60.46875px') },
  { name: 'v7-named-a5', html: page('A5', '18mm 16mm') },
  { name: 'v8-a4-mm', html: page('210mm 297mm', '20mm') },
  { name: 'v9-a4-pt', html: page('595.28pt 841.89pt', '56.69pt') },
  { name: 'h1-top0-m18', html: page('148mm 210mm', '18mm 16mm'), header: hdr(H, 'align-items:flex-start;') },
  { name: 'h2-top0-m30', html: page('148mm 210mm', '30mm 16mm'), header: hdr(H, 'align-items:flex-start;') },
  { name: 'h3-top0-m5', html: page('148mm 210mm', '5mm 16mm'), header: hdr(H, 'align-items:flex-start;') },
  { name: 'h4-end-translate30', html: page('148mm 210mm', '18mm 16mm'), header: hdr(`<div style="transform:translateY(-30pt)">${H}</div>`, 'align-items:flex-end;') },
  { name: 'h5-end-pad29.7-m18', html: page('148mm 210mm', '18mm 16mm'), header: hdr(H, 'align-items:flex-end;padding-bottom:29.7pt;') },
  { name: 'h6-end-pad29.7-m15', html: page('148mm 210mm', '15mm 16mm'), header: hdr(H, 'align-items:flex-end;padding-bottom:29.7pt;') },
  { name: 'h7-end-pad29.7-m25', html: page('148mm 210mm', '25mm 16mm'), header: hdr(H, 'align-items:flex-end;padding-bottom:29.7pt;') },
  { name: 'f1-top0-m18', html: page('148mm 210mm', '18mm 16mm'), footer: ftr(F, 'align-items:flex-start;') },
  { name: 'f2-top0-m30', html: page('148mm 210mm', '30mm 16mm'), footer: ftr(F, 'align-items:flex-start;') },
  { name: 'f3-pad10.8-m18', html: page('148mm 210mm', '18mm 16mm'), footer: ftr(F, 'align-items:flex-start;padding-top:10.8pt;') },
  { name: 'f4-pad10.8-m15', html: page('148mm 210mm', '15mm 16mm'), footer: ftr(F, 'align-items:flex-start;padding-top:10.8pt;') }
]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  for (const sc of scenarios) {
    const file = path.join(outDir, `${sc.name}.html`)
    fs.writeFileSync(file, sc.html, 'utf-8')
    try {
      await withTimeout(win.loadFile(file), 15000, 'loadFile')
      const opts = { preferCSSPageSize: true, margins: zero, printBackground: true }
      if (sc.header || sc.footer) {
        opts.displayHeaderFooter = true
        opts.headerTemplate = sc.header ?? '<div></div>'
        opts.footerTemplate = sc.footer ?? '<div></div>'
      }
      const pdf = await withTimeout(win.webContents.printToPDF(opts), 25000, 'printToPDF')
      fs.writeFileSync(path.join(outDir, `${sc.name}.pdf`), pdf)
      log(`${sc.name} OK bytes=${pdf.length}`)
    } catch (e) {
      log(`${sc.name} FAIL ${e.message}`)
    }
  }
  log('done')
  app.exit(0)
})
