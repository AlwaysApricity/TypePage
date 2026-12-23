// node tests/e2e/layout.mjs [--exe=release/win-unpacked/TypePage.exe] [--immediate-quit]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, 'tests/e2e/artifacts/layout')
const exe = process.argv.find((arg) => arg.startsWith('--exe='))?.slice(6)
const immediate = process.argv.includes('--immediate-quit')
const preset = '小记 · 精装 16pt'
const pageMargins = { 上边距: 23, 下边距: 24, 左边距: 21, 右边距: 20, 装订留白: 3 }
const chapterTitles = ['第一章纸从何处来', '第二章折页与留白', '第三章书脊上的线', '第四章书签与归途']
const report = { ok: false, exe: exe ?? 'development', immediate, errors: [], exports: [] }
const sha = data => createHash('sha256').update(data).digest('hex')
const pt = mm => mm * 72 / 25.4
const toMm = points => Number((points / pt(1)).toFixed(2))
const compact = lines => lines.map(line => line.str).join('').replace(/\s/g, '')
await mkdir(output, { recursive: true })
const profile = await mkdtemp(path.join(tmpdir(), 'typepage-layout-'))
let app, page
const role = (type, name) => page.getByRole(type, { name, exact: true })
const button = name => role('button', name)
const field = name => role('textbox', name)
const snap = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
async function openSample() {
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + profile]
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => report.errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 880 })
  assert.equal(path.resolve(await app.evaluate(({ app }) => app.getPath('userData'))), profile)
  await button('打开示例书').click()
  await page.getByTestId('book-title').filter({ hasText: '纸上小记' }).waitFor()
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => { throw new Error('检测到重复导出') }
  })
}

async function number(name, value) {
  await field(name).fill(String(value))
  await field(name).press('Enter')
}

async function applyLayout() {
  await role('tab', '样式').click()
  await role('radio', '统一排版').click()
  await role('tab', '页面').click()
  for (const [name, value] of Object.entries(pageMargins)) await number(name, value)
  await role('switch', '显示页眉').click()
  await role('radiogroup', '页眉对齐').getByRole('radio', { name: '左' }).click()
  await role('group', '页脚内容').getByRole('button', { name: '作者' }).click()
  await role('radiogroup', '页脚对齐').getByRole('radio', { name: '右' }).click()
  await snap('running')
  await role('tab', '文字').click()
  await role('radio', '正文').click()
  await number('字号', 16)
}

// 每页的 PDF 坐标、正文点数、页眉页脚和汉字均从导出文件中提取。
async function analyze(name, bytes) {
  const pdf = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise
  const pages = []
  const text = []
  const sizes = new Map()
  const left = [], right = [], top = [], bottom = []
  const bounds = { left: Infinity, right: Infinity, top: Infinity, bottom: Infinity }
  try {
    const { info } = await pdf.getMetadata()
    assert.equal(info.Title, '纸上小记')
    assert.equal(info.Author, 'TypePage 示例')
    for (let n = 1; n <= pdf.numPages; n++) {
      const sheet = await pdf.getPage(n)
      const [, , width, height] = sheet.view
      assert.ok(Math.abs(width - pt(148)) < .5 && Math.abs(height - pt(210)) < .5, '纸张应为 A5')
      const items = (await sheet.getTextContent()).items.filter(v => v.str?.trim())
      pages.push(items.map(v => [v.str, v.width, v.height, v.transform]))
      sheet.cleanup()
      if (n === 1) {
        assert.ok(compact(items).includes('纸上小记'), '缺少封面')
        assert.ok(!items.some(v => v.height < 9), '封面不应包含页眉页脚')
        continue
      }
      const header = items.filter(v => v.transform[5] > height - pt(23))
      const footer = items.filter(v => v.transform[5] < pt(24))
      assert.equal(compact(header), '纸上小记', '第 ' + n + ' 页页眉错误')
      assert.equal(compact(footer), 'TypePage示例·' + n + '/' + pdf.numPages, '第 ' + n + ' 页页脚错误')
      left.push(toMm(Math.min(...header.map(v => v.transform[4]))))
      right.push(toMm(width - Math.max(...footer.map(v => v.transform[4] + v.width))))
      top.push(toMm(height - header[0].transform[5]))
      bottom.push(toMm(footer[0].transform[5]))
      const body = items.filter(v => !header.includes(v) && !footer.includes(v))
      text.push(compact(body))
      for (const item of body) {
        const size = Math.round(item.height * 10) / 10
        const count = item.str.match(/\p{Script=Han}/gu)?.length ?? 0
        sizes.set(size, (sizes.get(size) ?? 0) + count)
        if (count && Math.abs(size - 16) < .2) {
          const [, , , , x, y] = item.transform
          bounds.left = Math.min(bounds.left, toMm(x))
          bounds.right = Math.min(bounds.right, toMm(width - x - item.width))
          bounds.top = Math.min(bounds.top, toMm(height - y - item.height))
          bounds.bottom = Math.min(bounds.bottom, toMm(y))
        }
      }
    }
    const chapters = chapterTitles.map(title => text.findIndex(page => page.includes(title)) + 2)
    const [bodyPt, characters] = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0]
    const margins = { left: left[0], right: right[0], headerFromTop: top[0], footerFromBottom: bottom[0] }
    const metrics = { name, pages: pdf.numPages, chapters, bodyPt, characters, margins, bounds, sha256: sha(bytes), layout: sha(JSON.stringify(pages)) }
    console.log(metrics)
    report.exports.push(metrics)
    assert.ok(chapters.every((p, i) => p > (chapters[i - 1] ?? 1)), '章节应完整、顺序正确并另起一页')
    const full = text.join('')
    for (const phrase of ['清晨的雾气还没散尽', '一张全开的纸平铺在案上', '装订那天下着小雨', '原原本本地还给你']) {
      assert.ok(full.includes(phrase), '缺少可搜索的中文正文 ' + phrase)
    }
    assert.ok(Math.abs(bodyPt - 16) < .2 && characters > 1800, '正文未按最新的 16pt 设置排版')
    assert.ok(left.every(x => Math.abs(x - 24) < 1), '页眉应左对齐至 21mm 左边距加 3mm 装订留白')
    assert.ok(right.every(x => Math.abs(x - 20) < 1), '页脚应右对齐至 20mm 右边距')
    assert.ok(top.every(y => Math.abs(y - 17) < 1.5) && bottom.every(y => Math.abs(y - 18) < 1.5), '页眉与页脚应位于正文区外约 6mm')
    // 统一排版应移除章容器原有的 padding 和 max-width，避免叠加纸张边距。
    assert.ok(Math.abs(bounds.left - 24) < .8 && Math.abs(bounds.right - 20) < .8, '原书内边距影响统一排版')
    for (const [side, mm] of Object.entries({ left: 24, right: 20, top: 23, bottom: 24 })) {
      assert.ok(bounds[side] >= mm - .8, '正文超出纸张边距 ' + side)
    }
    return metrics
  } finally { await pdf.destroy() }
}

async function exportPdf(name, beforeClick) {
  const target = path.join(output, name)
  await app.evaluate(({ dialog }, filePath) => {
    const fallback = dialog.showSaveDialog
    dialog.showSaveDialog = async () => {
      dialog.showSaveDialog = fallback
      return { canceled: false, filePath }
    }
  }, target)
  await beforeClick?.()
  // 刚改完版式便点击导出，不等待后台预排版。
  await button('导出 PDF').click()
  await page.getByText('已导出 ' + name).waitFor({ timeout: 90000 })
  return analyze(name, await readFile(target))
}

async function zoom(pages) {
  await page.getByRole('radio', { name: 'PDF 预览' }).click()
  await page.getByRole('status').filter({ hasText: '已排版 · ' + pages + ' 页' }).waitFor()
  await number('跳转到页码', 2)
  const canvas = role('img', '第 2 页')
  await canvas.waitFor()
  await button('整页显示').click()
  const scale = async () => parseInt(await button('恢复实际大小').innerText(), 10)
  const from = await scale()
  const width = await canvas.evaluate(el => el.clientWidth)
  await button('放大').click()
  await button('放大').click()
  const to = await scale()
  assert.ok(to > from && await canvas.evaluate(el => el.clientWidth) > width, '缩放未作用于 PDF 画布')
  report.zoom = { from, to }
  await snap('zoom')
}

async function savePreset() {
  await button('选择排版模板').click()
  await button('保存当前为模板').click()
  await field('新模板名称').fill(preset)
  await button('保存').click()
  await role('option', preset).waitFor()
  if (!immediate) {
    await snap('saved')
    await page.keyboard.press('Escape')
    await button('回到首页').click()
    await button('打开示例书').waitFor()
  }
}

async function restorePreset() {
  await button('选择排版模板').click()
  await role('listbox', '排版模板').waitFor()
  assert.equal(await role('option', preset).count(), 1, '正常退出并重启后模板丢失')
  // 切换为内置模板，确认再次应用自定义模板时实际恢复了参数。
  await page.getByRole('option').filter({ hasText: '经典书刊' }).click()
  await page.keyboard.press('Escape')
  await role('tab', '文字').click()
  assert.equal(await field('字号').inputValue(), '12')
  await button('选择排版模板').click()
  await role('option', preset).click()
  await page.keyboard.press('Escape')
  assert.equal(await field('字号').inputValue(), '16')
  await role('tab', '页面').click()
  for (const [name, value] of Object.entries(pageMargins)) assert.equal(await field(name).inputValue(), String(value))
  for (const name of ['显示页眉', '显示页脚']) assert.equal(await role('switch', name).getAttribute('aria-checked'), 'true')
  await snap('restored')
}

try {
  await openSample()
  const original = await exportPdf('layout.pdf', applyLayout)
  await zoom(original.pages)
  const zoomed = await exportPdf('zoomed.pdf')
  assert.equal(zoomed.sha256, original.sha256, '仅改变预览缩放不应影响导出的 PDF 字节')
  await savePreset()
  await app.close()
  app = null
  await openSample()
  await restorePreset()
  const restored = await exportPdf('restored.pdf')
  assert.equal(restored.layout, original.layout, '重新应用模板后，每页文本及其位置和字号应一致')
  assert.deepEqual(report.errors, [])
  report.ok = true
  console.log('PASS', report.zoom, 'zoom, export and preset restart')
} catch (error) {
  report.errors.push(String(error))
  if (page && !page.isClosed()) await snap('failure').catch(() => {})
  throw error
} finally {
  await app?.close()
  await writeFile(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  await rm(profile, { recursive: true, force: true, maxRetries: 4 })
}
