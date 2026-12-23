// node tests/e2e/edit.mjs [--exe=path/to/TypePage.exe] [path/to/book.epub]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const args = process.argv.slice(2)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = path.join(root, 'tests/e2e/artifacts/edit')
const original = path.resolve(args.find((arg) => !arg.startsWith('--')) || path.join(root, 'resources/sample/typepage-sample.epub'))
const fileBytes = await readFile(original)
const exe = args.find((arg) => arg.startsWith('--exe='))?.slice(6)
const userData = await mkdtemp(path.join(tmpdir(), 'typepage-edit-'))
await mkdir(output, { recursive: true })
const errors = []
const app = await electron.launch({ cwd: root, executablePath: exe ? path.resolve(exe) : undefined, args: [...(exe ? [] : [root]), '--user-data-dir=' + userData] })
const page = await app.firstWindow()
page.setDefaultTimeout(12000)
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', msg => { if (msg.type() === 'error') console.log(msg.text().slice(0, 300)) })
const button = (name) => page.getByRole('button', { name, exact:true })
const snap = async (id) => {
  await page.waitForTimeout(220)
  await page.screenshot({path:path.join(output, id + '.png')})
}
const open = async () => {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, original)
  await button('打开电子书').click()
  await page.frameLocator('iframe[title="快速预览"]').locator('section.tp-ch').waitFor()
}
const save = async (name) => {
  const target = path.join(output, name)
  await app.evaluate(({dialog}, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled:false, filePath })
  }, target)
  await button('导出 PDF').click()
  await page.getByText('已导出 ' + name).waitFor({timeout:90000})
  const pdf = await getDocument({ data: new Uint8Array(await readFile(target)), isEvalSupported:false, verbosity:0 }).promise
  try {
    const {info} = await pdf.getMetadata()
    assert.equal(info.Title, '山海笔记')
    assert.equal(info.Author, 'TypePage Studio')
    let text = ''
    for(let n=1; n<=pdf.numPages; n++){
      const sheet = await pdf.getPage(n)
      text += (await sheet.getTextContent()).items.map(v=>v.str||'').join('').replace(/\s/g, '')
      if(n===1 && name==='cover.pdf') assert.ok(text.includes('山海笔记'))
      if(n===1 && name==='image.pdf') assert.equal(text, '')
      sheet.cleanup()
    }
    assert.ok(text.includes('TypePage2026'), 'missing edited text')
    assert.ok(text.includes('纸页记得树的年轮'), 'missing HTML revision')
    console.log('PASS',name,pdf.numPages,'pages', info.Title,info.Author)
  } finally { await pdf.destroy() }
}
try {
  await page.setViewportSize({ width: 1440, height: 880 })
  await open()
  await page.getByTestId('appearance').click()
  await button('深色').click()
  await button('琥珀').click()
  await page.keyboard.press('Escape')
  await page.mouse.move(820, 228)
  await page.locator('header').first().click({ position: { x: 265, y: 36 } })
  await page.mouse.move(820, 228)
  await snap('dark')
  await button('编辑章节').click()
  const editor = page.frameLocator('iframe[title="章节编辑器"]').locator('section.tp-ch')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('TypePage 2026 · 手记')
  await page.waitForTimeout(550)
  await snap('editor')
  await app.evaluate(({ dialog, BrowserWindow }) => {
    globalThis.__unsavedGuard = false
    dialog.showMessageBoxSync = (_window, options) => {
      globalThis.__unsavedGuard = options.message === '放弃本次修改？' && options.cancelId === 0
      return 0
    }
    BrowserWindow.getAllWindows().find(w => w.isVisible()).close()
  })
  for (let i = 0; i < 40; i++) {
    if (await app.evaluate(() => globalThis.__unsavedGuard)) break
    await page.waitForTimeout(50)
  }
  assert.equal(await app.evaluate(() => globalThis.__unsavedGuard), true)
  assert.ok(!page.isClosed(), 'cancel close should preserve edits')
  console.log('PASS unsaved changes protected')
  const preview = page.frameLocator('[data-testid="chapter-preview"]')
  await preview.getByText('TypePage 2026', {exact:false}).last().waitFor({ state:'attached' })
  await page.getByRole('radio',{name:'源码'}).click()
  const source = page.getByTestId('chapter-source')
  await source.waitFor()
  await snap('source')
  await source.fill(await source.inputValue() + '\n<p><em>纸页记得树的年轮，书脊记得翻阅的次数。</em></p>')
  await preview.getByText('纸页记得树的年轮，书脊记得翻阅的次数。').waitFor({ state:'attached' })
  await button('应用修改').click()
  await page.getByTestId('chapter-editor').waitFor({state:'hidden'})
  await page.frameLocator('iframe[title="快速预览"]').getByText('TypePage 2026', {exact:false}).last().waitFor({state:'attached'})
  console.log('PASS chapter changed')
  await button('全书搜索').click()
  await page.getByRole('textbox',{name:'搜索正文'}).fill('TypePage 2026')
  await page.locator('mark').first().click()
  await page.frameLocator('iframe[title="快速预览"]').locator('[style*="background-color"]').filter({hasText:'TypePage 2026'}).first().waitFor()
  await snap('search')
  await button('图片资源').click()
  await page.getByText('书籍封面',{exact:true}).waitFor()
  await snap('pictures')
  await button('书籍与封面').click()
  await page.getByLabel('书名',{exact:true}).fill('山海笔记')
  await page.getByLabel('作者',{exact:true}).fill('TypePage Studio')
  await button('松林').click()
  await snap('cover')
  await button('保存修改').click()
  await page.getByTestId('book-title').filter({hasText:'山海笔记'}).waitFor()
  await save('cover.pdf')
  await button('回到首页').click()
  await open()
  assert.equal(await page.getByTestId('book-title').innerText(),'山海笔记')
  await page.frameLocator('iframe[title="快速预览"]').getByText('TypePage 2026', {exact:false}).last().waitFor({state:'attached'})
  assert.ok(await page.frameLocator('iframe[title="快速预览"]').locator('img').evaluateAll(images=>images.every(img=>img.naturalWidth>0)))
  console.log('PASS draft restored')
  await button('书籍与封面').click()
  await page.locator('input[type=file]').setInputFiles(path.join(root,'build/icon.png'))
  await page.locator('img[alt="封面预览"]').waitFor()
  await button('保存修改').click()
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await save('image.pdf')
  await button('书籍与封面').click()
  await button('恢复原书').click()
  await button('删除草稿').click()
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.querySelector('[data-testid=book-title]')?.textContent !== '山海笔记')
  assert.ok((await readFile(original)).equals(fileBytes))
  console.log('PASS restored original, bytes identical')
  assert.deepEqual(errors, [])
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ ok:true, original:path.basename(original), errors }, null, 2))
} catch(error) {
  await snap('failure')
  console.error(errors, (await page.locator('body').innerText()).slice(-650))
  throw error
} finally {
  await app.evaluate(({dialog}) => { dialog.showMessageBoxSync = () => 1 }).catch(() => undefined)
  await app.close()
  await rm(userData, { recursive: true, force: true })
}
