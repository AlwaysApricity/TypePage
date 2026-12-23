// npm run test:packaged [-- 书籍或目录]。先生成本机安装包，再从项目之外的隔离副本启动。
import assert from 'node:assert/strict'
import { access, cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright-core'

const root = fileURLToPath(new URL('../../', import.meta.url))
const mac = process.platform === 'darwin'
const macFolder = process.arch === 'arm64' ? 'mac-arm64' : 'mac'
const bundle = path.resolve(process.env.TYPEPAGE_BUNDLE ??
  path.join(root, 'release', mac ? path.join(macFolder, 'TypePage.app') : 'win-unpacked'))
await access(bundle)
const input = process.argv[2] && path.resolve(process.argv[2])
let corpus = []
if (input && (await stat(input)).isDirectory()) {
  corpus = (await readdir(input, { recursive: true, withFileTypes: true }))
    .filter((item) => item.isFile() && /\.epub$/i.test(item.name))
    .map((item) => path.join(item.parentPath, item.name))
    .sort()
  assert.ok(corpus.length, '指定目录下没有 EPUB')
}
const extraBook = corpus[0] ?? input
const work = await mkdtemp(path.join(tmpdir(), 'typepage-package-'))
const copy = path.join(work, mac ? 'TypePage.app' : 'TypePage')
const executablePath = path.join(copy, mac ? 'Contents/MacOS/TypePage' : 'TypePage.exe')
const userData = path.join(work, 'profile')
let app
let page

// 批量验证解析进程与 IPC，逐本释放内存。只对示例书和语料中的第一本执行完整 PDF 检查。
async function verifyCorpus() {
  const result = await page.evaluate(async (files) => {
    const counts = { opened: 0, chapters: 0, text: 0, cover: 0, warnings: 0, failures: [] }
    for (const file of files) {
      try {
        const book = await window.typepage.openPath(file)
        counts.opened++
        if (book.chapters.length) counts.chapters++
        if (book.totalChars) counts.text++
        if (book.metadata.coverPath) counts.cover++
        counts.warnings += book.warnings.length
        await window.typepage.closeBook(book.bookId)
      } catch (error) {
        counts.failures.push({ file, message: String(error) })
      }
    }
    return counts
  }, corpus)
  console.log('EPUB import', result)
  assert.equal(result.failures.length, 0)
  assert.equal(result.chapters, corpus.length)
}

async function verifyPdf(stem) {
  await page.getByRole('radio', { name: 'PDF 预览' }).click()
  const status = page.locator('footer').getByText(/已排版 · \d+ 页/)
  await status.waitFor({ timeout: 120000 })
  const expectedPages = Number(/已排版 · (\d+) 页/.exec(await status.innerText())[1])
  assert.ok(expectedPages > 0)
  await page.waitForFunction(() => Array.from(document.querySelectorAll('canvas')).some((el) => el.width > 320 && el.height > 320))
  const filename = stem + '.pdf'
  const target = path.join(work, filename)
  await app.evaluate(({ dialog }, output) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: output })
  }, target)
  await page.getByRole('button', { name: '导出 PDF' }).click()
  await page.getByText('已导出 ' + filename).waitFor({ timeout: 120000 })
  const bytes = await readFile(target)
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  assert.equal(pdf.getPageCount(), expectedPages)
  console.log('PASS', await page.getByTestId('book-title').innerText(), expectedPages, 'pages,', bytes.length, 'bytes')
}

try {
  // 让 book-worker 从 ASAR 内查找依赖，防止项目 node_modules 掩盖安装包缺件。
  await cp(bundle, copy, { recursive: true, verbatimSymlinks: true })
  app = await electron.launch({ executablePath, args: ['--user-data-dir=' + userData], cwd: work })
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true)
  page = await app.firstWindow()
  page.setDefaultTimeout(30000)
  if (corpus.length) await verifyCorpus()
  await page.getByRole('button', { name: '打开示例书' }).click()
  await page.getByTestId('book-title').waitFor()
  const originalTitle = await page.getByTestId('book-title').innerText()
  await verifyPdf('sample')
  if (extraBook) {
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, extraBook)
    await page.getByRole('button', { name: '打开电子书' }).click()
    await page.waitForFunction((title) => {
      const next = document.querySelector('[data-testid="book-title"]')?.textContent
      return next && next !== title
    }, originalTitle)
    await verifyPdf('external')
  }
} catch (error) {
  if (page) console.error(await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''))
  throw error
} finally {
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
