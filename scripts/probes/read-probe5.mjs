// 读回探针五的产物：页数、尺寸、页码文本、章节标记所在页、书签与标签。
// 运行：node scripts/probes/read-probe5.mjs [目录]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'

const dir = process.argv[2] ?? path.join(os.tmpdir(), 'typepage-probe5')
const round = (n) => Math.round(n * 100) / 100
const toMm = (pt) => round((pt * 25.4) / 72)

for (const file of ['full.pdf', 'range2.pdf', 'cover.pdf', 'merged.pdf']) {
  const p = path.join(dir, file)
  if (!fs.existsSync(p)) {
    console.log(`\n=== ${file} === MISSING`)
    continue
  }
  const data = new Uint8Array(fs.readFileSync(p))
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, isEvalSupported: false }).promise
  console.log(`\n=== ${file} === pages=${doc.numPages}`)
  const tokens = ['章节标记1', '章节标记2', '章节标记3', '小节标记1', '小节标记2', '小节标记3', 'TypePage 示例封面']
  const found = {}
  const sizes = new Set()
  let cjk = 0
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const view = page.view
    sizes.add(`${toMm(view[2] - view[0])}x${toMm(view[3] - view[1])}`)
    const tc = await page.getTextContent()
    const text = tc.items.map((it) => it.str ?? '').join('')
    cjk += (text.match(/[\u4e00-\u9fff]/g) ?? []).length
    for (const t of tokens) if (text.includes(t) && !(t in found)) found[t] = n
    const m = text.match(/第\s*(\d+)\s*页\s*\/\s*共\s*(\d+)\s*页/)
    const head = text.slice(0, 26).replace(/\s+/g, ' ')
    const tail = text.slice(-22).replace(/\s+/g, ' ')
    console.log(`p${n}: ${m ? `页码=${m[1]}/${m[2]}` : '无页码'} | ${head} … ${tail}`)
  }
  console.log('sizes(mm):', [...sizes].join(', '), '| CJK chars:', cjk)
  console.log('tokens:', JSON.stringify(found))
  try {
    const outline = await doc.getOutline()
    if (!outline) console.log('outline: null')
    else {
      const flat = []
      const walk = async (items, depth) => {
        for (const it of items) {
          let pageIndex = null
          try {
            const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest
            if (Array.isArray(dest) && dest[0]) pageIndex = await doc.getPageIndex(dest[0])
          } catch (e) {
            pageIndex = `ERR ${e.message}`
          }
          flat.push(`${'  '.repeat(depth)}${it.title} → p${pageIndex === null ? '?' : pageIndex + 1}`)
          if (it.items?.length) await walk(it.items, depth + 1)
        }
      }
      await walk(outline, 0)
      console.log('outline:\n' + flat.join('\n'))
    }
  } catch (e) {
    console.log('outline error:', e.message)
  }
  const info = await doc.getMetadata()
  console.log('metadata:', JSON.stringify(info?.info ?? {}).slice(0, 300))
  await doc.destroy()
}
