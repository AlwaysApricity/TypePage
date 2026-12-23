// npm run build && node tests/e2e/assistant.mjs [--exe="path/to/TypePage.exe"]
// 完全离线。使用临时配置、虚构密钥和主进程 fetch 替身，绝不转发请求。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const exe = process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
const artifacts = path.join(root, 'tests/e2e/artifacts/assistant')
const fakeKey = 'sk-' + '0123456789abcdef'.repeat(2)
const ask = '请将正文字号改成 16 磅，行高改成 2 倍。'
const followUp = '为什么刚才要这样排版？只解释，不要再改。'
const applied = '版式已更新'
const explanation = '行间留白增大，便于逐行阅读。'
const turns = [
  { prompt: ask, result: { reply: applied, changes: { 'typography.body.sizePt': 16, 'typography.body.lineHeight': 2 } } },
  { prompt: followUp, result: { reply: explanation, changes: {} } },
  { prompt: '将字号调整到 999 磅。', result: { reply: '无效字号', changes: { 'typography.body.sizePt': 999 } } },
  // 同一响应混有合法设置和非排版字段时，整轮都不能生效。
  { prompt: '试试其他排版建议。', result: { reply: '无效字段', changes: { 'typography.body.lineHeight': 1.25, 'book.metadata.title': '不应写入' } } },
  { prompt: '帮我重新排一下整本书。', result: null }
]

const results = []
const errors = []
const pass = name => { results.push(name); console.log('PASS', name) }
const env = { DEEPSEEK_API_KEY: '' }
for (const name of Object.keys(process.env)) {
  if (!/deepseek|api[_-]?key|secret|token|password/i.test(name)) env[name] = process.env[name]
}
await mkdir(artifacts, { recursive: true })
const userData = await mkdtemp(path.join(tmpdir(), 'typepage-assistant-'))
let app
let page

try {
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({
    cwd: root, env,
    executablePath: exe ? path.resolve(exe) : undefined,
    args: [...(exe ? [] : [root]), '--user-data-dir=' + userData, '--host-resolver-rules=MAP api.deepseek.com ~NOTFOUND']
  })
  await app.evaluate((_, { key, turns }) => {
    const mock = globalThis.__typepageAssistantTest = { requests: [], aborted: false }
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init)
      const body = await request.json()
      const raw = JSON.stringify(body)
      const index = mock.requests.length
      const turn = turns[index]
      const messages = Array.isArray(body.messages) ? body.messages : []
      const includes = (m, role, text) => m.role === role && JSON.stringify(m.content ?? '').includes(text)
      const previous = messages.findIndex(m => includes(m, 'user', turns[0].prompt))
      const response = messages.findIndex(m => includes(m, 'assistant', turns[0].result.reply))
      // 不记录请求头、密钥、消息原文或书籍数据，只把断言的结果传回测试进程。
      const checks = {
        endpoint: request.url === 'https://api.deepseek.com/chat/completions',
        method: request.method === 'POST',
        contentType: request.headers.get('content-type')?.includes('application/json') === true,
        authorization: request.headers.get('authorization') === 'Bearer ' + key,
        model: typeof body.model === 'string' && body.model.length > 0,
        prompt: !!turn && includes(messages.at(-1) ?? {}, 'user', turn.prompt),
        context: index !== 1 || (previous >= 0 && response > previous && response < messages.length - 1),
        private: !raw.includes(key) && !/纸上小记|TypePage 示例|纸从何处来|清晨的雾气还没散尽|青檀枝|书签与归途|typepage-sample\.epub|typepage:\/\/book|data:image\//i.test(raw)
      }
      mock.requests.push(checks)
      if (!turn) throw new Error('未预期的额外请求')
      if (!turn.result) {
        return new Promise((_, reject) => {
          const stop = () => {
            mock.aborted = true
            reject(new DOMException('Canceled by test user', 'AbortError'))
          }
          if (request.signal.aborted) stop()
          else request.signal.addEventListener('abort', stop, { once: true })
        })
      }
      return Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(turn.result) }, finish_reason: 'stop' }]
      })
    }
  }, { key: fakeKey, turns })

  page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  page.on('pageerror', err => errors.push(err.message))
  await page.route(/^https?:\/\//, route => {
    errors.push('渲染进程试图直接联网')
    return route.abort()
  })
  const id = name => page.getByTestId('ai-' + name)
  const button = name => page.getByRole('button', { name, exact: true })
  const toolbar = name => page.locator('header').getByRole('button', { name, exact: true })
  const paragraph = page.frameLocator('iframe[title="快速预览"]').locator('.tp-ch p').first()
  const snapshot = () => app.evaluate(() => globalThis.__typepageAssistantTest)

  // 每次重排会重建 srcdoc。观察当前段落的实际 CSS，避免只看到控件值或助手回复。
  async function expectTypography(sizePt, lineHeight) {
    const deadline = Date.now() + 10000
    let actual
    while (Date.now() < deadline) {
      actual = await paragraph.evaluate(el => {
        const css = getComputedStyle(el)
        const size = Number.parseFloat(css.fontSize)
        return [size * 72 / 96, Number.parseFloat(css.lineHeight) / size]
      }, undefined, { timeout: 1200 }).catch(() => null)
      if (actual && Math.abs(actual[0] - sizePt) < .02 && Math.abs(actual[1] - lineHeight) < .02) return
      await page.waitForTimeout(70)
    }
    assert.fail('预期字号、行高 ' + JSON.stringify([sizePt, lineHeight]) + '，实际 ' + JSON.stringify(actual))
  }
  async function send(index) {
    await id('prompt').fill(turns[index].prompt)
    await id('send').click()
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      const { requests } = await snapshot()
      if (requests[index]) {
        assert.equal(requests.length, index + 1, '同一轮出现了多余的请求')
        for (const [check, ok] of Object.entries(requests[index])) assert.ok(ok, '第 ' + (index + 1) + ' 轮请求校验失败 ' + check)
        return
      }
      await page.waitForTimeout(60)
    }
    assert.fail('未收到第 ' + (index + 1) + ' 轮请求')
  }
  async function undoRedo() {
    await toolbar('撤销').click()
    await expectTypography(12, 1.8)
    await toolbar('重做').click()
    await expectTypography(16, 2)
  }

  await page.setViewportSize({ width: 1440, height: 880 })
  await button('打开示例书').click()
  await expectTypography(12, 1.8)
  assert.equal(await page.getByTestId('book-title').innerText(), '纸上小记')
  await button('AI 排版助手').click()
  await id('panel').waitFor()
  await id('key').fill(fakeKey)
  await id('save').click()
  await id('prompt').waitFor()
  assert.equal((await snapshot()).requests.length, 0, '输入密钥不应触发请求')
  pass('临时配置不继承真实密钥，手动提交前没有请求')

  await send(0)
  await id('panel').getByText(applied, { exact: false }).first().waitFor()
  await expectTypography(16, 2)
  await page.mouse.move(970, 300)
  await page.screenshot({ path: path.join(artifacts, 'applied.png'), animations: 'disabled' })
  await undoRedo()
  pass('首轮自动修改正文，字号和行高可以一起撤销、重做')

  await send(1)
  await id('panel').getByText(explanation, { exact: false }).first().waitFor()
  await expectTypography(16, 2)
  pass('第二轮保留上下文，仅回答问题')

  for (const index of [2, 3]) {
    await send(index)
    await id('cancel').waitFor({ state: 'hidden' })
    await id('error').waitFor()
    assert.ok((await id('error').innerText()).trim())
    await expectTypography(16, 2)
    assert.equal(await page.getByTestId('book-title').innerText(), '纸上小记')
    pass(index === 2 ? '拒绝越界字号' : '拒绝非排版字段及同批变更')
  }

  await send(4)
  await id('cancel').click()
  await id('cancel').waitFor({ state: 'hidden' })
  const log = await snapshot()
  assert.equal(log.aborted, true, '取消必须中止底层 fetch')
  assert.equal(log.requests.length, turns.length)
  await undoRedo()
  pass('取消请求生效，空变更、无效配置和取消均未污染撤销历史')
  pass('各轮请求的地址、鉴权和格式正确，未携带示例书名、正文、图片或本地书籍路径')

  assert.equal(await page.evaluate(key =>
    [document.body.innerText, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(value => value.includes(key)), fakeKey), false)
  await id('settings').click()
  await id('clear-key').click()
  await id('key').waitFor()
  assert.equal(await id('key').inputValue(), '')
  pass('清除本次密钥，页面和浏览器存储均未泄露密钥')

  if (process.platform === 'win32') {
    await id('key').fill(fakeKey)
    await id('panel').getByRole('switch', { name: '在本机加密保存' }).click()
    await id('save').click()
    await id('prompt').waitFor()
    const cipher = await readFile(path.join(userData, 'deepseek-key.bin'))
    assert.ok(cipher.length > 0 && !cipher.includes(Buffer.from(fakeKey)))
    const restored = await page.evaluate(() => window.typepage.assistantStatus())
    assert.deepEqual(restored, { configured:true, source:'system' })
    await id('settings').click()
    await id('clear-key').click()
    await id('key').waitFor()
    await assert.rejects(readFile(path.join(userData, 'deepseek-key.bin')), { code:'ENOENT' })
    pass('Windows 系统加密保存、读取与清除测试密钥')
  }
  assert.deepEqual(errors, [])
} catch (err) {
  errors.push(String(err))
  process.exitCode = 1
} finally {
  const report = JSON.stringify({ results, errors }, null, 2).replaceAll(fakeKey, '[REDACTED]')
  if (errors.length) console.error(report)
  try {
    await app?.close()
  } finally {
    await rm(userData, { recursive: true, force: true })
    await writeFile(path.join(artifacts, 'report.json'), report)
  }
}
