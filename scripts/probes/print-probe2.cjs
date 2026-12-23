/*
 * 定位 printToPDF 挂起的条件：每个变体单独运行，并带逐步日志与超时。
 * 运行：npx electron scripts/probes/print-probe2.cjs <变体名> [更多变体…]
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(os.tmpdir(), 'typepage-probe2')
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'log.txt')
fs.writeFileSync(logFile, '')
const log = (m) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`)
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT:${label}`)), ms))])

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@page { size: 148mm 210mm; margin: 0; }
html,body{margin:0;padding:0} body{font-family:"SimSun",serif;font-size:12pt;line-height:1.8}
p{text-indent:2em;margin:0}
</style></head><body>${'<p>排版探针：纸张尺寸、页边距与页眉页脚的行为。</p>'.repeat(120)}</body></html>`

const header = `<div style="width:100%;font-size:8pt;padding:0 16mm;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-end;height:100%;"><span>探针</span><span class="pageNumber"></span>/<span class="totalPages"></span></div>`
const footer = `<div style="width:100%;font-size:8pt;padding:0 16mm;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-start;height:100%;"><span class="pageNumber"></span></div>`
const M18 = 18 / 25.4
const M16 = 16 / 25.4
const zero = { top: 0, bottom: 0, left: 0, right: 0 }
const pageSize = { width: 148000, height: 210000 }

const variants = {
  'css-only': { preferCSSPageSize: true, margins: zero },
  'css-running': { preferCSSPageSize: true, margins: zero, displayHeaderFooter: true, headerTemplate: header, footerTemplate: footer },
  'size-zero-margin': { preferCSSPageSize: false, pageSize, margins: zero },
  'size-margins': { preferCSSPageSize: false, pageSize, margins: { top: M18, bottom: M18, left: M16, right: M16 } },
  'size-margins-running': {
    preferCSSPageSize: false,
    pageSize,
    margins: { top: M18, bottom: M18, left: M16, right: M16 },
    displayHeaderFooter: true,
    headerTemplate: header,
    footerTemplate: footer
  },
  'size-zero-margin-running': { preferCSSPageSize: false, pageSize, margins: zero, displayHeaderFooter: true, headerTemplate: header, footerTemplate: footer },
  'a4-name-margins': { preferCSSPageSize: false, pageSize: 'A5', margins: { top: M18, bottom: M18, left: M16, right: M16 } },
  'css-margins': { preferCSSPageSize: true, margins: { top: M18, bottom: M18, left: M16, right: M16 } }
}

const names = process.argv.slice(2).filter((a) => variants[a])
if (names.length === 0) names.push(...Object.keys(variants))

app.whenReady().then(async () => {
  const file = path.join(outDir, 'page.html')
  fs.writeFileSync(file, html, 'utf-8')
  for (const name of names) {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    try {
      await withTimeout(win.loadFile(file), 15000, 'loadFile')
      log(`${name} loaded`)
      const pdf = await withTimeout(win.webContents.printToPDF({ printBackground: true, ...variants[name] }), 20000, 'printToPDF')
      fs.writeFileSync(path.join(outDir, `${name}.pdf`), pdf)
      log(`${name} OK bytes=${pdf.length}`)
    } catch (e) {
      log(`${name} FAIL ${e.message}`)
    }
    win.destroy()
  }
  log('done')
  app.exit(0)
})
