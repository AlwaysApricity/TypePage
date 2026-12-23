/*
 * 排版探针五：PDF 书签、标签化、pdf-lib 合并与改尺寸、页码语义、@scope、避头尾支持。
 * 运行：npx electron scripts/probes/print-probe5.cjs
 * 读回：node scripts/probes/read-probe5.mjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const outDir = path.join(os.tmpdir(), 'typepage-probe5')
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'log.txt')
fs.writeFileSync(logFile, '')
const log = (m) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${m}\n`)
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`TIMEOUT:${label}`)), ms))])

const para = (n, token) =>
  Array.from({ length: n }, (_, i) =>
    `<p>${i === 0 ? `<strong>${token}</strong>` : ''}排版是把文字安放在页面上的手艺。字号、行距、页边距和每行的长度，决定了读者翻页时眼睛的节奏。第 ${i + 1} 段：A5 paper 148×210mm，页边距 18/16mm。</p>`
  ).join('\n')

const chapter = (i, title, sub) => `<section class="tp-ch" data-ch="${i}" id="tp-ch-${i}">
<h1>${title}</h1>
${para(28, `章节标记${i}`)}
<h2>${sub}</h2>
${para(20, `小节标记${i}`)}
<blockquote><p>引用一段：好的版面让人忘记版面的存在。</p></blockquote>
</section>`

const style = (coverOnly) => `<style>
@page { size: 148mm 210mm; margin: ${coverOnly ? '0' : '18mm 16mm'}; }
html,body{margin:0;padding:0}
body{font-family:"SimSun","宋体",serif;font-size:12pt;line-height:1.8;text-align:justify}
.tp-cover{break-after:page;height:210mm;display:flex;align-items:center;justify-content:center;font-size:28pt}
.tp-ch{break-before:page}
h1{font-size:20pt;text-align:center}
h2{font-size:15pt}
@scope (.tp-ch[data-ch="1"]) { p { color: #176B55 } }
@scope (.tp-ch[data-ch="2"]) { p { font-size: 18pt } }
${coverOnly ? '.tp-ch{display:none}' : ''}
</style>`

const body = `<section class="tp-cover" id="tp-cover">TypePage 示例封面</section>
${chapter(1, '第一章 起点', '第一节 纸与墨')}
${chapter(2, '第二章 节奏', '第二节 行与页')}
${chapter(3, '第三章 留白', '第三节 边与界')}`

const html = (coverOnly) =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">${style(coverOnly)}</head><body>${body}</body></html>`

const font = "font-size:8pt;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#626B66;"
const headerTemplate = `<div style="width:100%;height:100%;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-end;padding-bottom:29.7pt;${font}"><span>页眉书名</span></div>`
const footerTemplate = `<div style="width:100%;height:100%;box-sizing:border-box;display:flex;justify-content:center;align-items:flex-start;padding-top:22.8pt;${font}"><span>第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页</span></div>`
const zero = { top: 0, bottom: 0, left: 0, right: 0 }

app.whenReady().then(async () => {
  try {
    let dec = 'ERR'
    try {
      dec = new TextDecoder('gb18030').decode(Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4]))
    } catch (e) {
      dec = `ERR ${e.message}`
    }
    log(`TextDecoder gb18030 => ${dec}`)

    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    const fullFile = path.join(outDir, 'full.html')
    fs.writeFileSync(fullFile, html(false), 'utf-8')
    await withTimeout(win.loadFile(fullFile), 15000, 'loadFile full')

    const supports = await win.webContents.executeJavaScript(`JSON.stringify({
      autospace: CSS.supports('text-autospace', 'normal'),
      spacingTrim: CSS.supports('text-spacing-trim', 'space-first'),
      lineBreakStrict: CSS.supports('line-break', 'strict'),
      hanging: CSS.supports('hanging-punctuation', 'allow-end'),
      pretty: CSS.supports('text-wrap', 'pretty'),
      anywhere: CSS.supports('overflow-wrap', 'anywhere'),
      scope: typeof CSSScopeRule !== 'undefined'
    })`)
    log(`supports => ${supports}`)

    await win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' })
    const computed = await win.webContents.executeJavaScript(`JSON.stringify({
      ch1Color: getComputedStyle(document.querySelector('.tp-ch[data-ch="1"] p')).color,
      ch2Size: getComputedStyle(document.querySelector('.tp-ch[data-ch="2"] p')).fontSize,
      ch3Size: getComputedStyle(document.querySelector('.tp-ch[data-ch="3"] p')).fontSize
    })`)
    log(`print-media computed => ${computed}`)
    await win.webContents.debugger.detach()

    const base = { preferCSSPageSize: true, margins: zero, printBackground: true }
    const withHF = { ...base, displayHeaderFooter: true, headerTemplate, footerTemplate }

    const full = await withTimeout(win.webContents.printToPDF({ ...withHF, generateDocumentOutline: true, generateTaggedPdf: true }), 40000, 'print full')
    fs.writeFileSync(path.join(outDir, 'full.pdf'), full)
    log(`full OK bytes=${full.length}`)

    const range = await withTimeout(win.webContents.printToPDF({ ...withHF, pageRanges: '2-' }), 40000, 'print range')
    fs.writeFileSync(path.join(outDir, 'range2.pdf'), range)
    log(`range2 OK bytes=${range.length}`)

    const coverFile = path.join(outDir, 'cover.html')
    fs.writeFileSync(coverFile, html(true), 'utf-8')
    await withTimeout(win.loadFile(coverFile), 15000, 'loadFile cover')
    const cover = await withTimeout(win.webContents.printToPDF(base), 25000, 'print cover')
    fs.writeFileSync(path.join(outDir, 'cover.pdf'), cover)
    log(`cover OK bytes=${cover.length}`)

    // pdf-lib：改尺寸 + 去掉首页 + 插入封面
    const { PDFDocument, PDFName } = require('pdf-lib')
    const t0 = Date.now()
    const doc = await PDFDocument.load(full)
    const pages = doc.getPageCount()
    const mb = doc.getPage(0).getMediaBox()
    const hasStruct = doc.catalog.has(PDFName.of('StructTreeRoot'))
    const hasOutlines = doc.catalog.has(PDFName.of('Outlines'))
    log(`pdf-lib load pages=${pages} mediaBox=${mb.width}x${mb.height} struct=${hasStruct} outlines=${hasOutlines}`)
    const W = (148 * 72) / 25.4
    const H = (210 * 72) / 25.4
    for (let i = 0; i < pages; i++) doc.getPage(i).setMediaBox(0, 0, W, H)
    doc.removePage(0)
    const coverDoc = await PDFDocument.load(cover)
    coverDoc.getPage(0).setMediaBox(0, 0, W, H)
    const [coverPage] = await doc.copyPages(coverDoc, [0])
    doc.insertPage(0, coverPage)
    const merged = await doc.save()
    const mb2 = doc.getPage(0).getMediaBox()
    log(`after merge pages=${doc.getPageCount()} p1=${mb2.width}x${mb2.height} p2=${doc.getPage(1).getMediaBox().width}x${doc.getPage(1).getMediaBox().height}`)
    fs.writeFileSync(path.join(outDir, 'merged.pdf'), merged)
    log(`merged OK bytes=${merged.length} elapsed=${Date.now() - t0}ms`)
  } catch (e) {
    log(`FAIL ${e && e.stack ? e.stack : e}`)
  }
  log('done')
  app.exit(0)
})
