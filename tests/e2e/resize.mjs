// npm run build && npm run test:resize [-- --exe=release/win-unpacked/TypePage.exe]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '../..')
const out = path.join(root, 'tests/e2e/artifacts/resize')
const exe = process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
const work = await mkdtemp(path.join(tmpdir(), 'typepage-resize-'))
const issues = []
const sizes = [[740,500],[768,1024],[899,580],[900,500],[979,1024],[980,640],[1089,640],[1090,575],
  [1119,600],[1120,720],[1210,620],[1211,720],[1279,700],[1280,500],[1920,1080],[2560,720],[740,500]]
let app
let checks = 0
try {
  await mkdir(out, { recursive: true })
  // 首页同时覆盖长书名、长路径、多种格式和完整的五条最近记录。
  const profile = path.join(work, 'profile')
  await mkdir(profile)
  const sample = path.join(root, 'resources/sample/typepage-sample.epub')
  const recent = [
    { path: sample, title: '纸上小记', format: 'epub' },
    ...['mobi', 'azw3', 'txt', 'epub'].map(format => ({
      path: path.join(work, '长目录'.repeat(40), 'book.' + format),
      title: format + ' / ' + '长书名'.repeat(40), format, exists: format !== 'txt'
    }))
  ]
  await writeFile(path.join(profile, 'typepage-store.json'), JSON.stringify({ recent }))
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + profile]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => issues.push(e.message))
  const role = (type, name) => page.getByRole(type, { name, exact: true })
  const button = name => role('button', name)
  const snap = name => page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' })
  async function locale(lang) {
    await page.getByTestId('appearance').click()
    await role('combobox', 'Language').selectOption(lang)
    await page.waitForFunction(code => document.documentElement.lang === code, lang)
    await page.keyboard.press('Escape')
  }
  async function check(name, dimensions = sizes) {
    for (const [width, height] of dimensions) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))))
      const bad = await page.evaluate(() => {
        const errors = []
        const area = navigator.windowControlsOverlay?.getTitlebarAreaRect()
        if (area?.height) {
          // 模拟视口不会改变原生窗口尺寸，按 Windows 三个系统按钮占用的宽度检查。
          for (const control of document.querySelectorAll('.tp-titlebar button, .tp-modal button')) {
            const box = control.getBoundingClientRect()
            if (box.top < area.height && box.right > innerWidth - 138) {
              errors.push('overlaps window controls: ' + (control.getAttribute('aria-label') || control.textContent))
            }
          }
        }
        const root = document.querySelector('[role="dialog"]') || document
        const controls = Array.from(root.querySelectorAll('button,[role="radio"],[role="tab"]'))
          .filter(el => el.clientWidth && !el.closest('[hidden]'))
        for (const el of root.querySelectorAll('header,footer,main,aside,[role="tabpanel"],[data-testid="batch-row"],.tp-queue-controls,.tp-start-tools,.tp-start-recent li')) {
          if (!el.clientWidth) continue
          const box = el.getBoundingClientRect()
          if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2) {
            errors.push(el.tagName + ' overflow ' + (el.scrollWidth - el.clientWidth))
          }
        }
        const toolbar = []
        for (const el of controls) {
          const box = el.getBoundingClientRect()
          const label = el.getAttribute('aria-label') || el.textContent.slice(0, 24)
          if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2) errors.push('clipped ' + label)
          if (el.closest('header, footer, .tp-queue-controls') && (box.bottom > innerHeight + 1 || box.top < -1)) errors.push('offscreen ' + label)
          if (el.closest('header,footer,.tp-queue-controls')) {
            for (const [b, other] of toolbar) {
              if (Math.min(b.right, box.right) - Math.max(b.left, box.left) > 1 &&
                  Math.min(b.bottom, box.bottom) - Math.max(b.top, box.top) > 1) errors.push('overlap ' + label + ' / ' + other)
            }
            toolbar.push([box, label])
          }
        }
        const queue = document.querySelector('.tp-batch ul')
        if (queue && queue.clientHeight < 66) errors.push('no visible book row')
        return errors
      })
      checks++
      if (bad.length) issues.push({ name, width, height, bad })
      if (width === 740 || (bad.length && issues.length <= 3)) await snap(name + '-' + width)
    }
  }
  await button('打开示例书').waitFor()
  const native = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.isVisible())
    win.setSize(...win.getMinimumSize())
    return [win.getSize(), win.getContentSize()]
  })
  console.log('Native minimum', native)
  const compact = [[1920,600],[740,500],[900,500],[740,1024]]
  await check('start', compact)
  for (const lang of ['en','ja','zh-TW']) {
    await locale(lang)
    await check('start-' + lang, compact)
  }
  await locale('zh-CN')
  const history = role('region', '最近打开')
  assert.equal(await history.locator('li').count(), 5)
  await history.locator('button[title]').first().click()
  await page.getByTestId('book-title').waitFor()
  await button('回到首页').click()
  await button('移除「纸上小记」的记录').click()
  assert.equal(await history.locator('li').count(), 4)
  await button('清空记录').click()
  await history.waitFor({ state: 'hidden' })
  await check('start-empty', compact)
  await button('打开示例书').click()
  await button('编辑章节').waitFor()
  await check('reader')
  await button('版式设置').click()
  await role('tab', '页面').click()
  await check('reader-drawer', [[740,500],[980,640],[740,500]])
  await button('书籍与封面').click()
  await check('cover', compact)
  await button('取消').click()
  await button('编辑章节').click()
  await page.locator('iframe[name="typepage-editor"]').waitFor()
  await check('editor', compact)
  await button('分栏预览').click()
  await button('查找替换').click()
  await role('textbox', '查找文字').fill('清晨')
  await check('find', compact)
  await button('关闭查找').click()
  await page.getByRole('radio', { name: '源码' }).click()
  await check('source', compact)
  await button('取消').click()
  await page.getByRole('radio', { name: 'PDF 预览' }).click()
  await page.locator('footer').getByText(/已排版 · \d+ 页/).waitFor()
  for (const lang of ['en','ja','zh-TW','zh-CN']) {
    await locale(lang)
    await check('pdf-' + lang)
  }
  const number = role('textbox', '跳转到页码')
  await number.waitFor()
  await number.fill('8')
  await number.press('Enter')
  await page.waitForFunction(() => document.querySelector('[aria-label="预览画布"]').scrollTop > 1500)
  for (const size of [[1360,820],[740,500],[1100,900],[1920,640],[740,1024]]) {
    await check('page-eight', [size])
    assert.equal(await number.inputValue(), '8', '拉伸后 PDF 应保持在第 8 页')
  }
  await button('批量转换').click()
  await check('batch-empty', compact)
  await app.evaluate(({ dialog }, books) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: books })
  }, ['sample.azw3', 'sample-old.mobi'].map(file => path.join(root, 'tests/fixtures/kindle', file)))
  await button('添加书籍').click()
  await page.getByTestId('batch-row').nth(1).waitFor()
  await button('版式设置').click()
  const size = role('textbox', '字号')
  await size.fill('17')
  await size.press('Enter')
  await check('batch-drawer', [[740,500],[900,600]])
  assert.equal(await size.inputValue(), '17')
  for (const lang of ['en','ja','zh-TW','zh-CN']) {
    await locale(lang)
    await check('batch-' + lang)
  }
  await button('版式设置').click()
  assert.equal(await size.inputValue(), '17')
  await page.keyboard.press('Escape')
  await button('按格式选择').click()
  await role('checkbox', 'MOBI').waitFor()
  await snap('formats')
  await page.keyboard.press('Escape')
  await button('预览「sample.azw3」').click()
  const viewer = page.getByTestId('batch-pdf-viewer')
  for (const lang of ['en','ja','zh-TW','zh-CN']) {
    await locale(lang)
    await viewer.locator('canvas[data-page="2"][data-rendered="true"]').waitFor()
    await check('preview-' + lang, [[740,500],[899,560],[900,600],[1360,820],[1920,650],[768,1024],[740,500]])
    assert.equal(await viewer.getAttribute('data-page'), '2')
    assert.equal(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  }
  await button('返回队列').click()
  await button('返回工作台').click()
  await button('导出 PDF').waitFor()
  console.log('Checked', checks, 'layouts. Issues', issues.length)
  assert.deepEqual(issues.slice(0, 4), [])
} finally {
  await writeFile(path.join(out, 'report.json'), JSON.stringify({ checks, issues }, null, 2))
  await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
