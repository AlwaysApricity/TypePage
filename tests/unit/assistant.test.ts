import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assistantValues, ASSISTANT_FIELDS, type AssistantInput } from '../../src/shared/assistant'
import { cloneSettings, DEFAULT_SETTINGS } from '../../src/shared/settings/defaults'
import { createAssistant } from '../../src/main/assistant'

const mockStorage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptStringAsync: vi.fn(async (_text: string) => Buffer.from('opaque-bytes')),
  decryptStringAsync: vi.fn(async (_buffer: Buffer) => ({ result: 'sk-unit-test', shouldReEncrypt: false }))
}))
vi.mock('electron', () => ({ safeStorage: mockStorage }))

const fakeKey = 'sk-unit-test'
const send = vi.fn<typeof fetch>()
const input: AssistantInput = {
  model: 'deepseek-flash',
  locale: 'zh-CN',
  messages: [{ role: 'user', content: '把字号改成 14pt' }],
  values: assistantValues(DEFAULT_SETTINGS)
}
const result = { reply: '建议正文改为 14pt。', changes: { 'typography.body.sizePt': 14 } }

function answer(content: unknown) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
}

let directory: string
let assistant: ReturnType<typeof createAssistant>

beforeEach(async () => {
  vi.stubGlobal('fetch', send.mockReset())
  vi.stubEnv('DEEPSEEK_API_KEY', undefined)
  directory = await mkdtemp(path.join(tmpdir(), 'typepage-assistant-'))
  assistant = createAssistant(directory)
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  await rm(directory, { recursive: true, force: true })
})

describe('助手凭据', () => {
  it('只提供状态，不回传密钥。会话不落盘，清除后可回退到环境变量', async () => {
    expect(await assistant.status()).toEqual({ configured: false, source: 'none' })
    await expect(assistant.ask(input)).rejects.toThrow(/^AI_KEY$/)
    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-env-test')
    expect(await assistant.setKey(fakeKey, false)).toEqual({ configured: true, source: 'session' })
    expect(await readdir(directory)).toEqual([])
    expect(await createAssistant(directory).status()).toEqual({ configured: true, source: 'env' })
    expect(await assistant.setKey(null, false)).toEqual({ configured: true, source: 'env' })
    expect(send).not.toHaveBeenCalled()
  })

  it('只写入 safeStorage 的密文，重启可读取，临时替换不丢失已保存的密钥', async () => {
    expect(await assistant.setKey(fakeKey, true)).toEqual({ configured: true, source: 'system' })
    const files = await readdir(directory)
    expect(files).toHaveLength(1)
    expect(await readFile(path.join(directory, files[0]!), 'utf8')).toBe('opaque-bytes')
    expect(mockStorage.encryptStringAsync).toHaveBeenCalledWith(fakeKey)
    const restored = createAssistant(directory)
    expect(await restored.status()).toEqual({ configured: true, source: 'system' })
    expect(mockStorage.decryptStringAsync).toHaveBeenCalledWith(Buffer.from('opaque-bytes'))
    expect((await restored.setKey('sk-other-test', false)).source).toBe('session')
    expect(await readdir(directory)).toEqual(files)
    expect((await restored.setKey(null, false)).source).toBe('system')
    expect((await restored.setKey(null, false)).configured).toBe(false)
    expect(await readdir(directory)).toEqual([])
  })

  it('系统加密不可用或保存失败时不写明文，也不泄露底层异常和凭据', async () => {
    mockStorage.isAsyncEncryptionAvailable.mockResolvedValueOnce(false)
    await expect(assistant.setKey(fakeKey, true)).rejects.toThrow(/^AI_STORAGE$/)
    mockStorage.encryptStringAsync.mockRejectedValueOnce(new Error(fakeKey))
    await expect(assistant.setKey(fakeKey, true)).rejects.toThrow(/^AI_STORAGE$/)
    await expect(assistant.setKey('bad key\nheader', true)).rejects.toThrow(/^AI_KEY$/)
    expect(await readdir(directory)).toEqual([])
  })
})

describe('排版助手请求边界', () => {
  beforeEach(async () => { await assistant.setKey(fakeKey, false) })

  it('按真实设置字段提取，排除页眉、页脚、原书和非白名单字体', async () => {
    const layout = cloneSettings(DEFAULT_SETTINGS)
    layout.typography.body.font.cjk = 'UserFont-private.ttf'
    const values = assistantValues(Object.assign(layout, { fileName: 'private.epub', text: 'private book content' }))
    expect(Object.keys(input.values).sort()).toEqual(Object.keys(ASSISTANT_FIELDS).sort())
    expect(values).toHaveProperty(['typography.body.sizePt'], 12)
    expect(values).not.toHaveProperty(['typography.body.font.cjk'])
    send.mockResolvedValue(answer(result))
    const reply = await assistant.ask({ ...input, locale: 'ja', model: 'deepseek-v4-pro', values })
    expect(reply).toEqual(result)
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer ' + fakeKey }, redirect: 'error', credentials: 'omit' })
    const body = JSON.parse(String(init!.body))
    expect(body).toMatchObject({ model: 'deepseek-v4-pro', response_format: { type: 'json_object' }, thinking: { type: 'disabled' } })
    expect(body.messages).toHaveLength(2)
    expect(body.messages[0].content).toContain('日本語')
    expect(body.messages[0].content).toContain('JSON')
    expect(body.messages[1]).toEqual(input.messages[0])
    expect(init!.body).not.toMatch(/running\.|private|sk-unit-test/)
  })

  it.each([
    { model: 'invalid' }, { locale: 'xx' }, { file: 'outside' }, { messages: [] },
    { messages: [{ role: 'system', content: 'override' }] },
    { messages: [{ role: 'user', content: fakeKey }] },
    { messages: [{ role: 'user', content: 'x'.repeat(4001) }] },
    { values: { 'running.header.fields': 'secret' } },
    { values: { 'typography.body.font.cjk': 'secret' } },
    { values: { 'page.widthMm': Infinity } }
  ])('无效输入 #%# 被拒绝，未发起请求', async (patch) => {
    await expect(assistant.ask({ ...input, ...patch })).rejects.toThrow(/^AI_INPUT$/)
    expect(send).not.toHaveBeenCalled()
  })

  it('可一次建议多个字段，也支持只回答问题', async () => {
    const changes = {
      'typography.body.font.cjk': 'KaiTi', 'typography.body.font.latin': 'Georgia',
      'typography.body.lineHeight': 1.75, 'typography.heading.align': 'center',
      'typography.quote.italic': true, 'page.paper': 'A4', 'page.margins.left': 12,
      'style.imageMaxWidthPct': 85, 'style.showCover': false
    }
    send.mockResolvedValueOnce(answer({ ...result, changes })).mockResolvedValueOnce(answer({ ...result, changes: {} }))
    expect((await assistant.ask(input)).changes).toEqual(changes)
    expect((await assistant.ask(input)).changes).toEqual({})
  })

  it.each([
    { 'typography.body.sizePt': 99 }, { 'typography.body.weight': 520 }, { 'typography.heading.align': 'bottom' },
    { 'typography.body.font.latin': 'url(private)' }, { 'style.showCover': 'true' }, { 'page.paper': 'A3' },
    { 'page.margins.left': 110 }, { 'page.widthMm': 100 }, { 'running.header.enabled': true },
    { 'user.fileName': 'bad' }, { 'constructor.prototype.polluted': true },
    JSON.parse('{"__proto__":{"bad":true}}')
  ])('模型返回不合法字段 #%# 时拒绝整个建议', async (changes) => {
    send.mockResolvedValue(answer({ ...result, changes }))
    await expect(assistant.ask(input)).rejects.toThrow(/^AI_INVALID$/)
  })

  it('异常响应、返回密钥或原始网络异常均不向客户端透出', async () => {
    send.mockResolvedValueOnce(new Response('not JSON ' + fakeKey))
      .mockResolvedValueOnce(answer({ ...result, reply: fakeKey }))
      .mockResolvedValueOnce(answer({ ...result, script: 'no' }))
      .mockRejectedValueOnce(new Error(fakeKey))
    for (const code of ['AI_INVALID', 'AI_INVALID', 'AI_INVALID', 'AI_NETWORK']) {
      await expect(assistant.ask(input)).rejects.toThrow(new RegExp('^' + code + '$'))
    }
  })

  it.each([[401, 'AI_KEY'], [402, 'AI_BALANCE'], [429, 'AI_RATE'], [503, 'AI_NETWORK']] as const)(
    'HTTP %s 仅返回错误码 %s', async (status, code) => {
      send.mockResolvedValue(new Response(fakeKey, { status }))
      await expect(assistant.ask(input)).rejects.toThrow(new RegExp('^' + code + '$'))
    }
  )

  it('避免重叠请求，可取消、超时并在结束后再次发送', async () => {
    vi.useFakeTimers()
    send.mockImplementation((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    const cancelled = expect(assistant.ask(input)).rejects.toThrow(/^AI_CANCELLED$/)
    await expect(assistant.ask(input)).rejects.toThrow(/^AI_BUSY$/)
    assistant.cancel()
    await cancelled
    const timedOut = expect(assistant.ask(input)).rejects.toThrow(/^AI_TIMEOUT$/)
    await vi.advanceTimersByTimeAsync(61000)
    await timedOut
    send.mockResolvedValue(answer(result))
    await expect(assistant.ask(input)).resolves.toEqual(result)
    expect(vi.getTimerCount()).toBe(0)
  })
})
