// 可选的真实书库测试。只读 EPUB，在独立的临时目录导出、验证并清理 PDF。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '../..')
const args = process.argv.slice(2)
const exe = args.find(arg => arg.startsWith('--exe='))?.slice(6)
const library = args.find(arg => !arg.startsWith('--'))
assert.ok(library, '请指定 EPUB 书库目录')
const books = (await readdir(path.resolve(library), { recursive: true, withFileTypes: true }))
  .filter(file => file.isFile() && /\.epub$/i.test(file.name))
  .map(file => path.join(file.parentPath, file.name))
assert.ok(books.length && books.length <= 5000)
const work = await mkdtemp(path.join(tmpdir(), 'typepage-library-'))
const destination = path.join(work, 'PDF')
const errors = []
let app
try {
  await mkdir(destination)
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + path.join(work, 'profile')]
  })
  const page = await app.firstWindow()
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button', { name, exact: true })
  await button('批量转换').click()
  await app.evaluate(({ dialog }, { books, destination }) => {
    dialog.showOpenDialog = async (...args) => ({
      canceled: false, filePaths: args.at(-1).properties.includes('openDirectory') ? [destination] : books
    })
  }, { books, destination })
  await button('添加书籍').click()
  await page.locator('footer').getByText('已处理 0 / ' + books.length, { exact: true }).waitFor()
  await button('选择导出目录').click()
  const start = Date.now()
  await button('开始转换').click()
  await button('取消转换').waitFor()
  while (await button('取消转换').isVisible()) {
    assert.ok(Date.now() - start < 1800000, '超时')
    await button('取消转换').waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {})
    console.log('Elapsed', Math.round((Date.now() - start) / 1000), 's', (await page.locator('footer').innerText()).split('\n').slice(1, 5))
  }
  const elapsed = (Date.now() - start) / 1000
  assert.deepEqual(errors, [])
  assert.equal(await button('全部重新转换').count(), 1)
  const files = await readdir(destination)
  assert.equal(files.length, books.length)
  let pages = 0
  for (const file of files) {
    assert.equal(path.extname(file), '.pdf')
    const bytes = await readFile(path.join(destination, file))
    assert.ok(bytes.subarray(-100).includes('%%EOF'))
    const document = await PDFDocument.load(bytes)
    const count = document.getPageCount()
    assert.ok(count > 0)
    const { width, height } = document.getPage(0).getSize()
    assert.ok(Math.abs(width - 419.53) < 0.5 && Math.abs(height - 595.28) < 0.5, '默认纸张应为 A5')
    pages += count
  }
  console.log('PASS', files.length, 'EPUB → PDF', pages, 'pages,', elapsed, 's')
} finally {
  await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
