// Test a Chinese path and a missing font in a private profile. No system font changes.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const exe = process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
const userData = await mkdtemp(path.join(tmpdir(), 'typepage-compatibility-'))
const file = path.join(userData, '测试样书 版本一.txt')
const missing = 'TypePage Missing Font 03281'
const start = '这里有一段混排的中文和 English，日语の本文以及繁體中文。'
const end = '本段到此结束。'
let app
try {
  await writeFile(file, '第一章 开头\n\n' + start + '这是一段长文字。'.repeat(800) + end + '\n\n第二章 结尾\n\n一行结语。')
  await writeFile(path.join(userData, 'typepage-store.json'), JSON.stringify({
    version: 1, settings: {
      values: { typography: { body: { font: { cjk: missing, latin: 'Arial' } } } },
      explicit: ['typography.body.font.cjk']
    }
  }))
  app = await electron.launch({
    cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + userData]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(14000)
  const errors = []
  page.on('pageerror', err => errors.push(String(err)))
  await app.evaluate(({ dialog }, filename) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] })
  }, file)
  const button = name => page.getByRole('button', { name, exact:true })
  await button('打开电子书').click()
  const chapter = page.frameLocator('iframe[title="快速预览"]').locator('section.tp-ch')
  await chapter.waitFor()
  const text = await chapter.textContent()
  assert.ok(text.includes(start) && text.includes(end))
  console.log('PASS 中文路径、UTF-8、空行、多语混排、超过六千字的长段落')
  const warning = page.getByText('这台电脑上没有安装这个字体', { exact: false }).first()
  await warning.waitFor()
  await button('恢复默认').first().click()
  await warning.waitFor({ state:'hidden' })
  await button('下一章').click()
  await page.frameLocator('iframe[title="快速预览"]').getByText('一行结语。').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS 缺失字体提示、恢复默认及章节切换')
} finally {
  await app?.close()
  await rm(userData, { recursive:true, force:true, maxRetries:5 })
}
