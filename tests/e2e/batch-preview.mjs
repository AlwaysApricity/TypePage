// npm run build && node tests/e2e/batch-preview.mjs [--exe=release/win-unpacked/TypePage.exe]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const root = path.resolve(import.meta.dirname, '../..')
const exe = process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
const artifacts = path.join(root, 'tests/e2e/artifacts/batch-preview')
const sources = new Map([
  ['Reading Notes.txt', Buffer.from('A handmade book starts with one folded sheet of paper. '.repeat(24))],
  ['纸上小记.epub', await readFile(path.join(root, 'resources/sample/typepage-sample.epub'))],
  ['书脊上的线.AZW3', await readFile(path.join(root, 'tests/fixtures/kindle/sample.azw3'))],
  ['折页与留白.mobi', await readFile(path.join(root, 'tests/fixtures/kindle/sample-old.mobi'))],
  ['损坏的书.mobi', Buffer.from('incomplete')]
])
const work = await mkdtemp(path.join(tmpdir(), 'typepage-batch-preview-'))
const output = path.join(work, '成品 PDF')
const errors = []
const previewCounts = new Map()
let app, page

const role = (type, name) => page.getByRole(type, { name, exact: true })
const button = name => role('button', name)
const snapshot = name => page.screenshot({ path: path.join(artifacts, name + '.png'), animations: 'disabled' })

async function choose(name, filePaths) {
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
  }, filePaths)
  await button(name).click()
}

async function editSize(pt) {
  const size = role('textbox', '字号')
  await size.fill(String(pt))
  await size.press('Enter')
}

// 等待实际 PDF 页面绘制成功，不能仅凭“预览”标题判断预览就绪。
async function ready(currentPage = 1) {
  const viewer = page.getByTestId('batch-pdf-viewer')
  await viewer.locator('canvas[data-rendered="true"][data-page="' + currentPage + '"]').waitFor()
  const count = Number(await viewer.getAttribute('data-page-count'))
  assert.ok(count >= currentPage)
  return count
}

async function checkOutput(name) {
  const file = path.parse(name).name + '.pdf'
  const bytes = await readFile(path.join(output, file))
  const doc = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise
  const english = name.endsWith('.txt')
  try {
    if (previewCounts.has(name)) assert.equal(doc.numPages, previewCounts.get(name), '预览和导出页数不一致 ' + file)
    let body = 0
    let text = ''
    for (let number = 1; number <= doc.numPages; number++) {
      const sheet = await doc.getPage(number)
      const { width, height } = sheet.getViewport({ scale: 1 })
      assert.ok(Math.abs(width - 595.28) < 0.5 && Math.abs(height - 841.89) < 0.5, '纸张应为 A4 ' + file)
      if (english) await sheet.getOperatorList()
      for (const item of (await sheet.getTextContent()).items) {
        if (!('str' in item)) continue
        text += item.str.replace(/\s+/gu, '')
        if (Math.abs(item.height - 16) > 0.2) continue
        if (english) {
          if (/arial/i.test(sheet.commonObjs.get(item.fontName).name)) body += item.str.match(/[a-z]/gi)?.length ?? 0
        } else body += item.str.match(/\p{Script=Han}/gu)?.length ?? 0
      }
      if (number === 1) assert.ok(text.includes(english ? 'Ahandmadebookstarts' : '清晨的雾气还没散尽'), '第一页应为正文 ' + file)
      sheet.cleanup()
    }
    assert.ok(body > (english ? 750 : 1800), '实际正文未应用指定字体或字号 ' + file)
    if (!english) assert.ok(text.includes('我的书里夹过很多东西'), '缺少第四章 ' + file)
    console.log('PASS', file, doc.numPages, '页，A4，16 pt 正文字数', body)
  } finally {
    await doc.destroy()
  }
}

try {
  await mkdir(artifacts, { recursive: true })
  await mkdir(output)
  for (const [name, bytes] of sources) await writeFile(path.join(work, name), bytes)
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + path.join(work, 'profile')]
  })
  await app.evaluate(({ dialog }) => {
    globalThis.__saveCalls = 0
    dialog.showSaveDialog = async () => {
      globalThis.__saveCalls++
      return { canceled: true }
    }
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  const viewer = page.getByTestId('batch-pdf-viewer')
  const apply = button('应用到全部')
  const pending = page.locator('[data-testid="batch-row"][data-stage="pending"]')
  await page.setViewportSize({ width: 1360, height: 820 })
  await button('批量转换').click()
  await choose('添加书籍', [...sources.keys()].map(name => path.join(work, name)))
  await pending.nth(4).waitFor()
  await choose('选择导出目录', [output])

  // 任选队列中间的一本，检查翻页、缩放、连续调整和返回时的撤销语义。
  await button('预览「纸上小记.epub」').click()
  const initial = await ready(2)
  assert.ok(initial > 3)
  await button('查看封面').click()
  assert.equal(await viewer.getAttribute('data-page'), '1')
  await button('查看正文').click()
  assert.equal(await viewer.getAttribute('data-page'), '2')
  const jump = role('textbox', '跳转到页码')
  await jump.fill('3')
  await jump.press('Enter')
  await page.locator('[data-testid="batch-pdf-viewer"][data-page="3"]').waitFor()
  await ready(3)
  const zoom = Number(await viewer.getAttribute('data-zoom'))
  await button('放大').click()
  await page.waitForFunction(previous => Number(document.querySelector('[data-testid="batch-pdf-viewer"]')?.dataset.zoom) > previous, zoom)
  const enlarged = await viewer.getAttribute('data-zoom')
  await editSize(17)
  await editSize(22)
  await page.waitForFunction(previous => Number(document.querySelector('[data-testid="batch-pdf-viewer"]')?.dataset.pageCount) > previous, initial)
  const larger = await ready(3)
  assert.equal(await viewer.getAttribute('data-page'), '3', '重排应保留当前页')
  assert.equal(await viewer.getAttribute('data-zoom'), enlarged, '重排应保留手动缩放')
  await snapshot('01-live')
  await button('返回队列').click()
  await pending.nth(4).waitFor()
  assert.equal(await role('textbox', '字号').inputValue(), '12')
  assert.deepEqual(await readdir(output), [])
  console.log('PASS 任选、翻页、缩放、字号实时重排', initial, '→', larger, '页，返回队列恢复 12 pt')

  // 无效书不影响队列或之后的有效预览。快速切换时最后选中的书应生效。
  await button('预览「损坏的书.mobi」').click()
  const error = page.getByTestId('batch-preview-error')
  await error.waitFor()
  assert.ok((await error.innerText()).trim())
  assert.equal(await viewer.count(), 0)
  assert.equal(await apply.isEnabled(), false)
  await button('上一本').click()
  await ready(2)
  assert.equal(await error.count(), 0)
  await button('选择预览书籍').click()
  await page.getByLabel('搜索队列', { exact: true }).fill('Reading')
  await button('切换到「Reading Notes.txt」').click()
  await button('下一本').click()
  assert.equal(await ready(2), initial)
  console.log('PASS 损坏文件隔离、上一本、搜索队列及快速切换')

  // 调整整套版式并在第二本书上复核。保留未预览的 AZW3，用其验证应用范围。
  await role('tab', '样式').click()
  assert.equal(await role('radio', '统一排版').getAttribute('aria-checked'), 'true')
  await role('switch', '显示封面').click()
  await role('tab', '页面').click()
  await role('combobox', '纸张尺寸').click()
  await page.getByRole('option', { name: /A4/ }).click()
  await role('tab', '文字').click()
  await button('正文西文字体').click()
  await role('textbox', '搜索字体').fill('Arial')
  await role('option', 'Arial').click()
  await editSize(16)
  await apply.click({ trial: true })
  previewCounts.set('纸上小记.epub', await ready())
  await page.getByTestId('appearance').click()
  await button('深色').click()
  await button('蔷薇').click()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark')
  await jump.fill('1')
  await jump.press('Enter')
  await ready(1)
  assert.equal(await viewer.getAttribute('data-page'), '1')
  await page.mouse.move(1, 1)
  await snapshot('02-epub')
  await button('上一本').click()
  await apply.click({ trial: true })
  previewCounts.set('Reading Notes.txt', await ready())
  assert.equal(await role('textbox', '字号').inputValue(), '16')
  await page.setViewportSize({ width: 740, height: 500 })
  await ready()
  await snapshot('03-narrow')
  await apply.click()
  await page.setViewportSize({ width: 1360, height: 820 })
  await pending.nth(4).waitFor()
  await role('tab', '文字').click()
  assert.equal(await role('textbox', '字号').inputValue(), '16')
  await button('撤销').click()
  assert.equal(await role('textbox', '字号').inputValue(), '12')
  await role('tab', '页面').click()
  assert.match(await role('combobox', '纸张尺寸').innerText(), /A5/)
  await role('tab', '样式').click()
  assert.equal(await role('switch', '显示封面').getAttribute('aria-checked'), 'true')
  await button('重做').click()
  await role('tab', '页面').click()
  assert.match(await role('combobox', '纸张尺寸').innerText(), /A4/)
  await role('tab', '样式').click()
  assert.equal(await role('switch', '显示封面').getAttribute('aria-checked'), 'false')
  assert.deepEqual(await readdir(output), [], '预览和应用设置都不应写入目标目录')
  await button('移除「损坏的书.mobi」').click()
  await button('开始转换').click()
  await page.locator('[data-testid="batch-row"][data-stage="done"]').nth(3).waitFor({ timeout: 90000 })
  await button('全部重新转换').waitFor()
  assert.equal((await readdir(output)).length, 4)
  for (const [name, source] of sources) {
    assert.ok(source.equals(await readFile(path.join(work, name))), '原书字节变化 ' + name)
    if (name !== '损坏的书.mobi') await checkOutput(name)
  }
  console.log('PASS 应用到全部，预览与成品分页一致，未预览的书同步应用版式，原书未变')

  // 已转换的书也能作为下一次的试排样本。应用新设置本身不应覆盖旧输出。
  const files = new Map()
  for (const name of await readdir(output)) files.set(name, await readFile(path.join(output, name)))
  await button('预览「书脊上的线.AZW3」').click()
  await ready()
  await role('tab', '文字').click()
  await editSize(14)
  await apply.click()
  await pending.nth(3).waitFor()
  assert.equal((await readdir(output)).length, files.size)
  for (const [name, bytes] of files) assert.ok(bytes.equals(await readFile(path.join(output, name))))
  assert.equal(await app.evaluate(() => globalThis.__saveCalls), 0)
  assert.deepEqual(errors, [])
  console.log('PASS 重新试排后全队列重置为待转换，已有输出字节不变')
} catch (error) {
  if (page && !page.isClosed()) {
    await snapshot('failure').catch(() => {})
    console.error(await page.locator('body').innerText({ timeout: 2000 }).catch(() => ''), errors)
  }
  throw error
} finally {
  await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
