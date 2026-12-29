// npm run build && node tests/e2e/appearance.mjs [--exe="path/to/TypePage.exe"]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const artifacts = path.join(root, 'tests/e2e/artifacts/themes')
const exe = process.argv.find((arg) => arg.startsWith('--exe='))?.slice(6)
const userData = await mkdtemp(path.join(os.tmpdir(), 'typepage-e2e-appearance-'))
const results = []
const errors = []
await mkdir(artifacts, { recursive: true })

// 独立期望值，避免直接读取应用词典导致漏译也能通过。
const languages = {
  en: {
    menu: 'File', open: 'Open book…', tabs: ['Text', 'Page', 'Style'], size: 'Paper size', custom: 'Custom…',
    weight: 'Weight', bold: 'Bold 700', style: 'Uniform styles', export: 'Export PDF',
    presets: 'Choose a preset', classic: 'Classic', modes: ['Light', 'Dark', 'System']
  },
  ja: {
    menu: 'ファイル', open: '電子書籍を開く…', tabs: ['文字', 'ページ', 'スタイル'], size: '用紙サイズ', custom: 'カスタム…',
    weight: '太さ', bold: '太字 700', style: '書式を統一', export: 'PDF 出力',
    presets: 'プリセットを選択', classic: 'クラシック', modes: ['ライト', 'ダーク', '自動']
  },
  'zh-TW': {
    menu: '檔案', open: '開啟電子書…', tabs: ['文字', '頁面', '樣式'], size: '紙張大小', custom: '自訂…',
    weight: '字重', bold: '粗體 700', style: '統一排版', export: '匯出 PDF',
    presets: '選擇排版範本', classic: '經典書刊', modes: ['淺色', '深色', '跟隨系統']
  },
  'zh-CN': {
    menu: '文件', open: '打开电子书…', tabs: ['文字', '页面', '样式'], size: '纸张尺寸', custom: '自定义…',
    weight: '字重', bold: '粗体 700', style: '统一排版', export: '导出 PDF',
    presets: '选择排版模板', classic: '经典书刊', modes: ['浅色', '深色', '跟随系统']
  }
}
const accents = ['pine', 'amber', 'ocean', 'iris', 'rose', 'slate']
const app = await electron.launch({
  cwd: root,
  executablePath: exe ? path.resolve(exe) : undefined,
  args: [...(exe ? [] : [root]), '--user-data-dir=' + userData]
})
const page = await app.firstWindow()
page.setDefaultTimeout(10000)
page.on('pageerror', (error) => errors.push(error.message))
const role = (type, name) => page.getByRole(type, { name, exact: true })
const screenshot = (name) => page.screenshot({ path: path.join(artifacts, name + '.png'), animations: 'disabled' })
const appearance = page.getByTestId('appearance')
const langSelect = role('combobox', 'Language')

// 在设置模拟视口前检查真实窗口，避免模拟宽度与 Windows 控件坐标系不同。
async function checkWindowsHome() {
  if (process.platform !== 'win32') return
  await appearance.waitFor()
  await page.waitForFunction(() => navigator.windowControlsOverlay?.visible)
  for (const [label, color] of [['浅色', 'rgb(237, 240, 239)'], ['深色', 'rgb(15, 15, 17)']]) {
    await appearance.click()
    await role('button', label).click()
    await page.keyboard.press('Escape')
    const frame = await page.locator('.tp-titlebar').evaluate(bar => {
      const area = navigator.windowControlsOverlay.getTitlebarAreaRect()
      const button = bar.querySelector('button')
      return {
        title: bar.innerText.trim(),
        background: getComputedStyle(bar.parentElement).backgroundColor,
        transparent: getComputedStyle(bar).backgroundColor === 'rgba(0, 0, 0, 0)',
        drag: getComputedStyle(bar).getPropertyValue('-webkit-app-region'),
        clickable: getComputedStyle(button).getPropertyValue('-webkit-app-region') === 'no-drag',
        aligned: area.height > 0 && bar.getBoundingClientRect().top === area.top &&
          button.getBoundingClientRect().right < area.right && area.right < innerWidth
      }
    })
    assert.deepEqual(frame, {
      title: 'TypePage', background: color, transparent: true, drag: 'drag', clickable: true, aligned: true
    })
  }
  const menuOpened = await app.evaluate(async ({ BrowserWindow, Menu }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.isVisible())
    const menu = Menu.getApplicationMenu()
    const shown = new Promise(resolve => {
      const timeout = setTimeout(() => resolve(false), 2000)
      menu.once('menu-will-show', () => { clearTimeout(timeout); resolve(true) })
    })
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt' })
    const opened = await shown
    menu.closePopup(win)
    return opened
  })
  assert.ok(menuOpened, 'Windows 左 Alt 未打开应用菜单')
  console.log('PASS Windows 顶栏融合、窗口按钮避让与 Alt 菜单')
}

// 可选的 Windows 11 实测。直接读取本测试窗口的原生标题栏深色属性。
async function checkNativeFrame(instance, mode) {
  if (process.platform !== 'win32' || !process.argv.includes('--native')) return
  const handle = await instance.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find(w => w.isVisible()).getNativeWindowHandle().readUInt32LE())
  const code = `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class TPWindow {
  [DllImport("dwmapi.dll")]
  public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
}
'@
$dark = 0
$hr = [TPWindow]::DwmGetWindowAttribute([IntPtr]${handle}, 20, [ref]$dark, 4)
if ($hr -ne 0) { throw "DwmGetWindowAttribute HRESULT $hr" }
$dark`
  const actual = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', code],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 }).trim()
  assert.equal(actual, mode === 'dark' ? '1' : '0', 'Windows 原生标题栏颜色未同步')
  console.log('PASS Windows DWM', mode)
}

async function checkLayout(width) {
  const bad = await page.evaluate(() => {
    const issues = []
    for (const el of document.querySelectorAll('header,footer,aside,[role="tabpanel"],[role="dialog"],[role="listbox"]')) {
      if (!el.clientWidth) continue
      if (el.scrollWidth > el.clientWidth + 2) issues.push(el.tagName + ' overflow by ' + (el.scrollWidth - el.clientWidth))
      const rect = el.getBoundingClientRect()
      if (rect.left < -1 || rect.right > innerWidth + 1) issues.push(el.tagName + ' out of view')
    }
    const controls = [...document.querySelectorAll('header button,aside button,[role="dialog"] button')]
      .filter((b) => b.clientWidth && !b.closest('[hidden]'))
    for (const control of controls) {
      const { left, right } = control.getBoundingClientRect()
      if (left < 0 || right > innerWidth + 1 || control.scrollWidth > control.clientWidth + 2) {
        issues.push('clipped ' + (control.innerText || control.getAttribute('aria-label')))
      }
    }
    const buttons = controls.filter((el) => el.closest('header')).map((el) => el.getBoundingClientRect()).sort((a, b) => a.left - b.left)
    if (buttons.some((b, i) => i > 0 && buttons[i - 1].right > b.left + 1)) issues.push('overlapping toolbar buttons')
    return issues
  })
  assert.deepEqual(bad, [], width + 'px 发现控件溢出或重叠 ' + bad.join(', '))
}

async function changeLanguage(locale, labels) {
  await appearance.click()
  await langSelect.selectOption(locale)
  await langSelect.waitFor({ state: 'hidden' })
  await page.waitForFunction((code) => document.documentElement.lang === code, locale)
  assert.equal(await page.getByTestId('book-title').innerText(), '纸上小记', '切换语言不应改写原书名')
  await role('button', labels.export).waitFor()
  const menuUpdated = await app.evaluate(async ({ Menu }, { menu, open }) => {
    for (let i = 0; i < 30; i++) {
      const file = Menu.getApplicationMenu()?.items.find((item) => item.label === menu)
      if (file?.submenu?.items.some((item) => item.label === open)) return true
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return false
  }, labels)
  assert.ok(menuUpdated, '原生菜单语言未更新 ' + locale)
  await appearance.click()
  const popover = page.getByRole('dialog').filter({ has: langSelect })
  for (const label of labels.modes) await popover.getByRole('button', { name: label, exact: true }).waitFor()
  assert.equal(await langSelect.inputValue(), locale)
  await checkLayout(1360)
  await page.keyboard.press('Escape')
  await role('button', labels.presets).click()
  await page.getByRole('option').filter({ hasText: labels.classic }).first().waitFor()
  // 用户模板的名称即便与词典中的键相同也不得翻译。
  await role('option', '页边距').waitFor()
  await checkLayout(1360)
  await page.keyboard.press('Escape')
}

async function checkTheme(mode, labels, allColors) {
  await appearance.click()
  const popover = page.getByRole('dialog').filter({ has: langSelect })
  const modeName = labels.modes[mode === 'light' ? 0 : 1]
  await popover.getByRole('button', { name: modeName, exact: true }).click()
  await page.waitForFunction((target) => document.documentElement.dataset.mode === target, mode)
  const native = await app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors])
  assert.deepEqual(native, [mode, mode === 'dark'], '系统窗口与应用配色应一致')
  if (allColors) await checkNativeFrame(app, mode)
  const colors = new Set()
  const palette = popover.locator('button[aria-pressed]')
  assert.equal(await palette.count(), 3 + accents.length)
  for (const id of allColors ? accents : [mode === 'dark' ? 'amber' : 'pine']) {
    await palette.nth(3 + accents.indexOf(id)).click()
    await page.waitForFunction((target) => document.documentElement.dataset.accent === target, id)
    colors.add(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tp-brand')))
  }
  assert.equal(colors.size, allColors ? 6 : 1)
  await checkLayout(mode === 'light' ? 1360 : 1024)
  if (allColors) await screenshot('palette-' + mode)
  await page.keyboard.press('Escape')
  const background = await page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor)
  const red = Number(background.match(/\d+/)?.[0])
  assert.ok(mode === 'dark' ? red < 100 : red > 150, '深浅切换未应用到标题栏 ' + background)
}

async function checkPanels(width, labels) {
  const tabs = page.locator('aside').getByRole('tab')
  assert.deepEqual(await tabs.allInnerTexts(), labels.tabs)
  for (const [index, label] of labels.tabs.entries()) {
    await role('tab', label).click()
    if (index === 2) {
      await role('radio', labels.style).waitFor()
      await checkLayout(width)
      continue
    }
    const dropdown = index === 0 ? labels.weight : labels.size
    const option = index === 0 ? labels.bold : labels.custom
    await role('combobox', dropdown).click()
    await role('option', option).waitFor()
    await checkLayout(width)
    await page.keyboard.press('Escape')
  }
  await role('tab', labels.tabs[0]).click()
}

try {
  await checkWindowsHome()
  await page.setViewportSize({ width: 1360, height: 800 })
  await role('button', '打开示例书').click()
  await page.getByTestId('book-title').waitFor()
  await role('button', '选择排版模板').click()
  await role('button', '保存当前为模板').click()
  await role('textbox', '新模板名称').fill('页边距')
  await role('button', '保存').click()
  await page.keyboard.press('Escape')
  await role('button', '关闭提示').first().click()
  for (const [locale, labels] of Object.entries(languages)) {
    await page.setViewportSize({ width: 1360, height: 800 })
    await changeLanguage(locale, labels)
    for (const [width, height, mode] of [[1360, 800, 'light'], [1024, 700, 'dark']]) {
      await page.setViewportSize({ width, height })
      await checkTheme(mode, labels, locale === 'en')
      await checkPanels(width, labels)
      await page.locator('iframe').first().waitFor()
      await page.mouse.move(1, 1)
      await screenshot([locale, mode, width].join('-'))
      results.push({ locale, mode, width })
      console.log('PASS', locale, mode, width)
    }
  }
  await appearance.click()
  await role('button', '跟随系统').click()
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system')
  await checkNativeFrame(app, await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors ? 'dark' : 'light'))
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.waitForFunction((mode) => document.documentElement.dataset.mode === mode, colorScheme)
  }
  console.log('PASS 系统深浅模式同步')
  await role('button', '深色').click()
  await page.keyboard.press('Escape')
  await app.close()
  const restart = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + userData]
  })
  try {
    const home = await restart.firstWindow()
    await home.getByTestId('appearance').waitFor({ timeout: 10000 })
    assert.equal(await home.locator('html').getAttribute('data-mode'), 'dark')
    assert.equal(await restart.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark')
    await checkNativeFrame(restart, 'dark')
    console.log('PASS 重启后界面和原生主题均保持深色')
  } finally {
    await restart.close()
  }
  assert.deepEqual(errors, [])
} catch (error) {
  errors.push(String(error))
  if (!page.isClosed()) await screenshot('failed').catch(() => undefined)
  console.error(error)
  process.exitCode = 1
} finally {
  await writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ results, errors }, null, 2))
  if (!page.isClosed()) await app.close()
  await rm(userData, { recursive: true, force: true })
}
