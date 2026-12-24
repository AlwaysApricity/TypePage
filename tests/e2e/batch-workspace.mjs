// 先打开单书，再从常规文件选择器进入批量模式。可附加真实书库路径，仅扫描文件名。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '../..')
const output = path.join(root, 'tests/e2e/artifacts/batch')
const args = process.argv.slice(2)
const exe = args.find(arg => arg.startsWith('--exe='))?.slice(6)
const library = args.find(arg => !arg.startsWith('--'))
const work = await mkdtemp(path.join(tmpdir(), 'typepage-workspace-'))
const save = path.join(work, 'pdf')
const errors = []
let app
try {
  await mkdir(output, { recursive: true })
  await mkdir(save)
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + path.join(work, 'profile')]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  const role = (type, name) => page.getByRole(type, { name, exact: true })
  const btn = name => role('button', name)
  const rows = page.getByTestId('batch-row')
  const choose = async (name, items) => {
    await app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
    }, items)
    await btn(name).click()
  }
  await page.setViewportSize({ width: 1360, height: 820 })
  await btn('打开示例书').click()
  const size = role('textbox', '字号')
  await size.fill('14')
  await size.press('Enter')
  await page.getByRole('radio', { name: 'PDF 预览' }).click()
  const ready = page.locator('footer').getByText(/已排版 · \d+ 页/)
  await ready.waitFor()
  const check = async name => {
    const file = path.join(work, name)
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
    }, file)
    await btn('导出 PDF').click()
    await page.getByText('已导出 ' + name).waitFor()
    return readFile(file)
  }
  const before = await check('before.pdf')
  await choose('打开电子书', ['sample-old.mobi', 'sample.azw3'].map(file => path.join(root, 'tests/fixtures/kindle', file)))
  await rows.nth(1).waitFor()
  assert.equal(await size.inputValue(), '14')
  assert.equal(await page.getByText('已导出 before.pdf').count(), 0)
  await size.fill('15')
  await size.press('Enter')
  await choose('选择导出目录', [save])
  await btn('开始转换').click()
  await page.locator('[data-stage="done"]').nth(1).waitFor()
  await btn('全部重新转换').waitFor()
  assert.equal((await readdir(save)).length, 2)
  await btn('返回工作台').click()
  await ready.waitFor()
  assert.equal(await size.inputValue(), '14')
  assert.deepEqual(await check('after.pdf'), before)
  console.log('PASS 多选进入批量转换，返回后单书字号与 PDF 字节不变')
  await btn('批量转换').click()
  await rows.nth(1).waitFor()
  assert.equal(await size.inputValue(), '15')
  if (library) {
    await btn('清空列表').click()
    await choose('添加文件夹', [path.resolve(library)])
    const list = role('list', '转换队列')
    await list.waitFor({ timeout: 60000 })
    const height = await list.evaluate(el => el.scrollHeight)
    const total = Number((await page.locator('footer').innerText()).match(/\/\s*(\d+)/)?.[1])
    const count = await rows.count()
    assert.ok(total > 0 && count <= Math.min(total, 80))
    await list.evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.waitForFunction(n => document.querySelector('[data-testid=batch-row]:last-child > span')?.textContent === String(n), total)
    assert.ok(height >= total * 66)
    console.log('PASS 文件夹扫描', total, '本，首屏挂载', count, '行，可滚动至末行')
    if (await btn('按格式选择').count()) {
      await btn('按格式选择').click()
      const formats = page.getByRole('checkbox')
      const keep = await formats.first().getAttribute('aria-label')
      const expected = Number(await formats.first().locator('..').locator('span').innerText())
      for (let i = 1; i < await formats.count(); i++) await formats.nth(i).uncheck()
      await btn('只保留所选格式').click()
      await page.locator('footer').getByText('已处理 0 / ' + expected, { exact: true }).waitFor()
      await rows.first().waitFor()
      console.log('PASS 格式筛选', keep, expected, '本')
    }
    if (args.includes('--preview')) {
      const n = Number((await page.locator('footer').innerText()).match(/\/\s*(\d+)/)?.[1])
      const target = (n - 1) * 66
      await list.evaluate((el, pos) => { el.scrollTop = pos }, target)
      await page.waitForFunction(count => document.querySelector('[data-testid=batch-row]:last-child > span')?.textContent === String(count), n)
      await rows.last().getByRole('button', { name: /^预览「/ }).click()
      const current = page.getByTestId('batch-pdf-viewer')
      await current.locator('canvas[data-rendered="true"][data-page="2"]').waitFor({ timeout: 90000 })
      assert.ok((await btn('选择预览书籍').innerText()).includes(n + ' / ' + n))
      await btn('选择预览书籍').click()
      const selected = page.locator('button[aria-current=true]')
      await selected.waitFor()
      assert.ok(await selected.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight))
      await page.keyboard.press('Escape')
      await btn('返回队列').click()
      await page.waitForFunction(count => document.querySelector('[data-testid=batch-row]:last-child > span')?.textContent === String(count), n)
      const last = await rows.last().boundingBox()
      assert.ok(last && last.y + last.height <= (await list.boundingBox()).y + (await list.boundingBox()).height + 1)
      assert.equal((await readdir(save)).length, 2)
      console.log('PASS 队尾书籍试排、切换列表定位和返回时保留位置')
    }
  }
  await page.setViewportSize({ width: 900, height: 640 })
  const appearance = page.getByTestId('appearance')
  await appearance.click()
  await role('button', '深色').click()
  await page.keyboard.press('Escape')
  for (const [code, label] of [['en','Batch convert'], ['ja','一括変換'], ['zh-TW','批次轉換'], ['zh-CN','批量转换']]) {
    await appearance.click()
    await role('combobox','Language').selectOption(code)
    await role('heading',label).waitFor()
    await rows.first().waitFor()
    const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('button,footer,header,aside,main'))
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 3 && !el.closest('[hidden]'))
      .map(el => [el.tagName, el.textContent.slice(0, 30)]))
    assert.deepEqual(clipped, [], code + ' 控件溢出 ' + JSON.stringify(clipped))
    assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark')
    if (code === 'en' && !library) await page.screenshot({ path: path.join(output, '07-dark-en.png') })
  }
  assert.equal(await size.inputValue(), '15')
  assert.deepEqual(errors, [])
  console.log('PASS 最小窗口、深色及四种语言切换，队列和版式保留')
} finally {
  await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
