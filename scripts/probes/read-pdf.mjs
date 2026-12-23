// 读回探针产物：页数、页面尺寸、文字坐标；加 --full 时附带书签与首页绘制顺序。
// 运行：node scripts/probes/read-pdf.mjs [目录] [--full]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'

const args = process.argv.slice(2)
const full = args.includes('--full')
const dir = args.find((a) => !a.startsWith('--')) ?? path.join(os.tmpdir(), 'typepage-probe')
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.pdf'))
  .sort()

const round = (n) => Math.round(n * 100) / 100
const toMm = (pt) => round((pt * 25.4) / 72)

for (const file of files) {
  const data = new Uint8Array(fs.readFileSync(path.join(dir, file)))
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, isEvalSupported: false }).promise
  const view = (await doc.getPage(1)).view
  const wPt = view[2] - view[0]
  const hPt = view[3] - view[1]

  const summarize = async (n, head, tail) => {
    const p = await doc.getPage(n)
    const tc = await p.getTextContent()
    const items = tc.items
      .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0)
      .map((it) => ({ str: it.str.slice(0, 16), x: round(it.transform[4]), top: round(view[3] - it.transform[5]) }))
    return { page: n, items: items.length, head: items.slice(0, head), tail: items.slice(-tail) }
  }

  console.log(`\n=== ${file} ===`)
  console.log(`pages=${doc.numPages} size=${toMm(wPt)}x${toMm(hPt)}mm (${round(wPt)}x${round(hPt)}pt)`)
  console.log('p1:', JSON.stringify(await summarize(1, 5, 2)))
  if (doc.numPages > 1) console.log(`p${doc.numPages}:`, JSON.stringify(await summarize(doc.numPages, 2, 3)))

  if (full) {
    let outline = null
    try {
      const ol = await doc.getOutline()
      outline = ol ? ol.map((o) => o.title) : null
    } catch {
      outline = 'error'
    }
    const ops = await (await doc.getPage(1)).getOperatorList()
    const names = Object.fromEntries(Object.entries(pdfjs.OPS).map(([k, v]) => [v, k]))
    const seq = []
    for (let i = 0; i < ops.fnArray.length && seq.length < 40; i++) {
      const name = names[ops.fnArray[i]]
      if (name === 'showText' || name === 'showSpacedText') {
        const arg = ops.argsArray[i]?.[0]
        const text = Array.isArray(arg) ? arg.map((g) => (g && typeof g === 'object' && 'unicode' in g ? g.unicode : '')).join('') : ''
        seq.push(`T:${text.slice(0, 12)}`)
      } else if (name === 'constructPath') {
        seq.push('R:path')
      } else if (name === 'setFillRGBColor') {
        seq.push(`C:${ops.argsArray[i].map((v) => round(v)).join(',')}`)
      }
    }
    console.log('outline:', JSON.stringify(outline))
    console.log('p1 order:', JSON.stringify(seq))
  }
}
