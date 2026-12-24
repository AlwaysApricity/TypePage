// npm run build && node tests/e2e/batch.mjs [--exe=release/win-unpacked/TypePage.exe]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const artifacts = path.join(root, 'tests/e2e/artifacts/batch')
const exe = process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
const work = await mkdtemp(path.join(tmpdir(), 'typepage-batch-'))
const directory = path.join(work, '成品 PDF')
const library = path.join(work, '书籍')
const input = name => path.join(library, /\.azw3$/i.test(name) ? 'Kindle 读物' : '', name)
const output = name => path.join(directory, name)
const names = ['纸上小记.epub', '折页与留白.mobi', '纸上小记.mobi', '书脊上的线.AZW3', 'Reading Notes.txt']
const source = [
  await readFile(path.join(root, 'resources/sample/typepage-sample.epub')),
  Buffer.from('incomplete'),
  await readFile(path.join(root, 'tests/fixtures/kindle/sample-old.mobi')),
  await readFile(path.join(root, 'tests/fixtures/kindle/sample.azw3')),
  Buffer.from('A handmade book starts with one folded sheet of paper. '.repeat(24))
]
const existing = Buffer.from('Previously exported. Never replace this file.')
const sentinel = '纸上小记.pdf'
const errors = []
const report = { files: [], errors }
const pt = 16
let app, page

const role = (type, name) => page.getByRole(type, { name, exact: true })
const button = name => role('button', name)
const rows = stage => page.locator('[data-testid=batch-row]' + (stage ? '[data-stage=' + stage + ']' : ''))
const screenshot = name => page.screenshot({ path: path.join(artifacts, name + '.png'), animations: 'disabled' })

// 仅模拟系统文件对话框。导入、排版、异常分支和写盘全部走客户端自己的实现。
async function choose(name, files) {
  await app.evaluate(({ dialog }, paths) => {
    globalThis.__batchPicker = null
    dialog.showOpenDialog = async (...args) => {
      globalThis.__batchPicker = args.at(-1).properties
      return { canceled: false, filePaths: paths }
    }
  }, files)
  await button(name).click()
  const properties = await app.evaluate(() => globalThis.__batchPicker)
  if (name === '添加书籍') {
    assert.ok(properties.includes('openFile') && properties.includes('multiSelections'), '文件对话框应支持多选')
  } else {
    assert.ok(properties.includes('openDirectory'), '输出位置应选择目录')
  }
}

async function readSnapshot() {
  const files = new Map()
  for (const file of await readdir(directory)) {
    assert.match(file, /\.pdf$/i, '任务结束后不应有临时文件')
    files.set(file, await readFile(output(file)))
  }
  assert.ok(existing.equals(files.get(sentinel)), '不得覆盖用户原有的文件')
  return files
}

function assertRetained(before, after) {
  for (const [name, bytes] of before) assert.ok(bytes.equals(after.get(name)), '不应重复写入 ' + name)
}

async function checkPdf(name, bytes, record = true) {
  const doc = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise
  const english = name === 'Reading Notes.pdf'
  const phrase = english ? 'Ahandmadebookstarts' : '清晨的雾气还没散尽'
  let body = 0
  let text = ''
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const sheet = await doc.getPage(n)
      const { width, height } = sheet.getViewport({ scale: 1 })
      assert.ok(Math.abs(width - 595.28) < .5 && Math.abs(height - 841.89) < .5, '全书应为 A4 ' + name)
      if (english) await sheet.getOperatorList()
      for (const item of (await sheet.getTextContent()).items) {
        if (!('str' in item)) continue
        text += item.str.replace(/\s+/gu, '')
        if (Math.abs(item.height - pt) >= .2) continue
        if (english) {
          if (/arial/i.test(sheet.commonObjs.get(item.fontName).name)) body += item.str.match(/[a-z]/gi)?.length ?? 0
        } else {
          body += item.str.match(/\p{Script=Han}/gu)?.length ?? 0
        }
      }
      if (n === 1) assert.ok(text.includes(phrase), '关闭封面后第一页应为正文 ' + name)
      sheet.cleanup()
    }
    assert.ok(body > (english ? 750 : 1800), '实际正文未使用批量指定的字号或字体 ' + name)
    if (!english) {
      assert.equal(text.indexOf(phrase), text.lastIndexOf(phrase), '整本书重复 ' + name)
      assert.ok(text.includes('我的书里夹过很多东西'), '缺失第四章 ' + name)
    }
    if (record) report.files.push({ name, pages: doc.numPages, paper: 'A4', bodyAt16pt: body, bytes: bytes.length })
  } finally {
    await doc.destroy()
  }
}

async function finish(done, failed) {
  await page.waitForFunction(([success, failures]) => {
    const count = stage => document.querySelectorAll('[data-testid=batch-row][data-stage=' + stage + ']').length
    return count('done') === success && count('failed') === failures &&
      document.querySelector('[data-testid=batch-progress]')?.getAttribute('aria-valuenow') === '100'
  }, [done, failed], { timeout: 120000 })
  await button('取消转换').waitFor({ state: 'hidden' })
}

try {
  await mkdir(artifacts, { recursive: true })
  await mkdir(path.join(library, 'Kindle 读物'), { recursive: true })
  await writeFile(path.join(library, 'Kindle 读物', '说明.md'), '非电子书，转换队列应忽略')
  await mkdir(directory)
  for (const [i, name] of names.entries()) await writeFile(input(name), source[i])
  await writeFile(output(sentinel), existing)
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + path.join(work, 'profile')]
  })
  await app.evaluate(({ dialog }) => {
    globalThis.__singleSaveCalls = 0
    dialog.showSaveDialog = async () => {
      globalThis.__singleSaveCalls++
      return { canceled: true }
    }
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1360, height: 800 })
  await button('批量转换').click()
  await button('添加书籍').waitFor()
  await screenshot('01-empty')
  await choose('添加书籍', names.map(input))
  await rows().nth(names.length - 1).waitFor()
  await choose('添加书籍', [input(names[0])])
  await choose('选择导出目录', [directory])
  assert.equal(await rows().count(), names.length, '相同路径只能进入队列一次')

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
  await role('textbox', '字号').fill(String(pt))
  await role('textbox', '字号').press('Enter')
  await screenshot('02-ready')

  await button('开始转换').click()
  await page.waitForFunction(() => {
    const progress = Number(document.querySelector('[data-testid=batch-progress]')?.getAttribute('aria-valuenow'))
    return progress > 0 && progress < 100 && !!document.querySelector('[data-testid=batch-row][data-stage=done]')
  }, undefined, { timeout: 60000 })
  await screenshot('03-progress')
  await page.setViewportSize({ width: 740, height: 500 })
  await finish(4, 1)
  const failed = await rows('failed').innerText()
  assert.ok(failed.includes('折页与留白') && !/TypeError|undefined/.test(failed), '错误应展示在对应书籍上')
  await screenshot('04-partial')
  await page.setViewportSize({ width: 1360, height: 800 })
  await button('只看失败').click()
  assert.equal(await rows().count(), 1)
  await button('显示全部').click()
  assert.equal(await rows().count(), 5)
  const first = await readSnapshot()
  assert.deepEqual([...first.keys()].sort(), [sentinel, '纸上小记 (2).pdf', '纸上小记 (3).pdf', '书脊上的线.pdf', 'Reading Notes.pdf'].sort())
  for (const [name, bytes] of first) if (name !== sentinel) await checkPdf(name, bytes)
  assert.ok((await readFile(input(names[1]))).equals(source[1]), '损坏的原书不得被改写')

  // 只替换隔离副本，模拟用户修复损坏的文件。
  source[1] = await readFile(path.join(root, 'tests/fixtures/kindle/sample-cover.mobi'))
  await writeFile(input(names[1]), source[1])
  await button('重试失败项').click()
  await finish(5, 0)
  const retried = await readSnapshot()
  assertRetained(first, retried)
  assert.equal(retried.size, first.size + 1)
  await checkPdf('折页与留白.pdf', retried.get('折页与留白.pdf'))
  await screenshot('05-complete')
  console.log('PASS 批量导入、去重、进度、保留同名文件、错误继续、重试，PDF 实测', report.files)

  // 保留一个已完成结果，取消后再继续，只生成余下的文件。
  await button('清空列表').click()
  await rows().first().waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1024, height: 700 })
  await choose('添加文件夹', [library])
  await rows().nth(names.length - 1).waitFor()
  assert.equal(await rows().count(), names.length, '递归导入时应忽略非书籍文件')
  assert.ok((await rows().allInnerTexts()).some(text => text.includes('书脊上的线')), '应导入子目录中的 AZW3')
  await choose('选择导出目录', [directory])
  await button('开始转换').click()
  await rows('done').first().waitFor({ timeout: 60000 })
  await button('取消转换').click()
  await button('继续转换').waitFor()
  const partial = await readSnapshot()
  const completed = await rows('done').count()
  assert.ok(completed >= 1 && completed < names.length)
  assert.equal(await rows('canceled').count(), names.length - completed)
  assert.equal(partial.size, retried.size + completed)
  assertRetained(retried, partial)
  await screenshot('06-canceled')
  await page.getByTestId('appearance').click()
  await button('深色').click()
  await page.keyboard.press('Escape')
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors), true)
  await button('继续转换').click()
  await finish(names.length, 0)
  const final = await readSnapshot()
  assertRetained(partial, final)
  assert.equal(final.size, retried.size + names.length)
  for (const [name, bytes] of final) {
    if (!partial.has(name)) await checkPdf(name.replace(/ \(\d+\)(?=\.pdf$)/, ''), bytes, false)
  }
  for (const [i, name] of names.entries()) assert.ok((await readFile(input(name))).equals(source[i]), '原书被改写 ' + name)
  assert.equal(await app.evaluate(() => globalThis.__singleSaveCalls), 0)
  assert.deepEqual(errors, [])
  report.resumed = names.length - completed
  console.log('PASS 文件夹递归导入，取消保留', completed, '本，继续完成', report.resumed, '本，原书及已有 PDF 未变')

  // 系统关闭先保留队列，再确认退出。只允许完整的成品文件留在目录。
  await button('全部重新转换').click()
  await button('取消转换').waitFor()
  const kept = await app.evaluate(({ BrowserWindow, dialog }) => {
    const win = BrowserWindow.getAllWindows().find(window => window.isVisible())
    let prompted = false
    dialog.showMessageBoxSync = () => { prompted = true; return 0 }
    win.close()
    return prompted && !win.isDestroyed()
  })
  assert.ok(kept)
  const closed = app.waitForEvent('close', { timeout: 15000 })
  await app.evaluate(({ dialog, app }) => {
    dialog.showMessageBoxSync = () => 1
    setImmediate(() => app.quit())
  })
  await closed
  app = null
  const exited = await readSnapshot()
  assertRetained(final, exited)
  for (const [name, data] of exited) if (!final.has(name)) assert.ok(data.subarray(-100).includes('%%EOF'))
  console.log('PASS 关闭确认、退出清理与已完成文件保护')
} catch (error) {
  errors.push(String(error))
  if (page && !page.isClosed()) {
    await screenshot('failure').catch(() => {})
    console.error(await page.locator('body').innerText({ timeout: 2000 }).catch(() => ''))
  }
  throw error
} finally {
  await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2))
  await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
