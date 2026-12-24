// 运行 npm run build 后，以一个或多个英文电子书 的本地路径为参数。
// node tests/e2e/real.mjs "path/to/book.epub" [--exe="path/to/TypePage.exe"]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const exe = args.find((arg) => arg.startsWith('--exe='))?.slice(6)
const books = args.filter((arg) => !arg.startsWith('--')).map((arg) => path.resolve(arg))
assert.ok(books.length, '请指定至少一本含英文正文的书籍')
const artifacts = path.join(root, 'tests/e2e/artifacts', books.some(file => /\.(mobi|azw3)$/i.test(file)) ? 'real-kindle' : 'real')
await mkdir(artifacts, { recursive: true })

// 从每个文本对象提取字体和点数，按实际排出的英文字母数统计。
// 只检查 PDF 资源列表会被标题、页脚和未使用字形误导。
async function measurePdf(file) {
  const doc = await getDocument({ data: new Uint8Array(await readFile(file)), isEvalSupported: false, verbosity: 0 }).promise
  const counts = new Map()
  let letters = 0
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      await page.getOperatorList()
      const content = await page.getTextContent()
      for (const item of content.items) {
        if (!('str' in item)) continue
        const count = item.str.replace(/[^a-z]/gi, '').length
        if (!count) continue
        const font = page.commonObjs.get(item.fontName).name.replace(/^[A-Z]{6}\+/, '')
        const size = Math.round(item.height * 10) / 10
        const key = font + ' ' + size
        const entry = counts.get(key) ?? { font, size, count: 0 }
        entry.count += count
        counts.set(key, entry)
        letters += count
      }
      page.cleanup()
    }
    const body = [...counts.values()].sort((a, b) => b.count - a.count)[0]
    return { pages: doc.numPages, letters, body }
  } finally {
    await doc.destroy()
  }
}

async function run(file, index) {
  const original = await readFile(file)
  const userData = await mkdtemp(path.join(os.tmpdir(), 'typepage-e2e-real-'))
  const record = { file: path.basename(file), versions: [], errors: [] }
  let app
  try {
    app = await electron.launch({
      cwd: root,
      executablePath: exe ? path.resolve(exe) : undefined,
      args: [...(exe ? [] : [root]), '--user-data-dir=' + userData]
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30000)
    page.on('pageerror', (error) => record.errors.push(error.message))
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
      dialog.showSaveDialog = async () => { throw new Error('重复请求保存') }
    }, file)
    await page.getByRole('button', { name: '打开电子书', exact: true }).click()
    await page.getByTestId('book-title').waitFor()
    await page.getByRole('tab', { name: '样式' }).click()
    await page.getByRole('radio', { name: '统一排版' }).click()
    await page.getByRole('tab', { name: '文字' }).click()
    await page.getByRole('radio', { name: '正文', exact: true }).click()

    for (const [family, size] of [['Georgia', 12], ['Arial', 18]]) {
      await page.getByRole('button', { name: '正文西文字体' }).click()
      await page.getByRole('textbox', { name: '搜索字体' }).fill(family)
      await page.getByRole('option', { name: family, exact: true }).click()
      const input = page.getByRole('textbox', { name: '字号', exact: true })
      await input.fill(String(size))
      await input.press('Enter')
      const prefix = [index, family, size + 'pt'].join('-')
      const target = path.join(artifacts, prefix + '.pdf')
      await app.evaluate(({ dialog }, filePath) => {
        const fallback = dialog.showSaveDialog
        dialog.showSaveDialog = async () => {
          dialog.showSaveDialog = fallback
          return { canceled: false, filePath }
        }
      }, target)

      // 无需等后台排版结束，用户刚改完参数就点击导出也要得到最新版本。
      await page.getByRole('button', { name: '导出 PDF', exact: true }).click()
      await page.getByText('已导出 ' + path.basename(target)).waitFor({ timeout: 180000 })
      const metrics = await measurePdf(target)
      record.versions.push(metrics)
      assert.ok(metrics.letters > 100, '导出的 PDF 没有可搜索的英文正文')
      assert.ok(metrics.body.font.toLowerCase().includes(family.toLowerCase()), 'PDF 正文字体不匹配 ' + family)
      assert.ok(Math.abs(metrics.body.size - size) < 0.2, 'PDF 正文字号不匹配 ' + size)
      await page.getByRole('radio', { name: 'PDF 预览' }).click()
      await page.getByRole('status').filter({ hasText: '已排版 · ' + metrics.pages + ' 页' }).waitFor({ timeout: 30000 })
      await page.getByRole('radio', { name: '快速预览' }).click()
    }
    const [small, large] = record.versions
    assert.ok(large.pages >= small.pages, '调大字号后页数异常减少')
    assert.ok(Math.abs(large.letters - small.letters) <= Math.ceil(small.letters * 0.01), '重排前后英文字母总数差异过大')
    assert.deepEqual(record.errors, [], '有未处理的页面错误')
  } catch (error) {
    record.errors.push(String(error))
  } finally {
    await app?.close()
    await rm(userData, { recursive: true, force: true })
    record.sourceUnchanged = original.equals(await readFile(file))
    if (!record.sourceUnchanged) record.errors.push('原书被修改')
  }
  return record
}

const report = []
for (const [index, file] of books.entries()) {
  const result = await run(file, index + 1)
  report.push(result)
  console.log(JSON.stringify(result))
  if (result.errors.length) process.exitCode = 1
}
await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2))
