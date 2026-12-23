import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { safeStorage } from 'electron'
import { z } from 'zod'
import {
  ASSISTANT_FIELDS, validAssistantValue,
  type AssistantInput, type AssistantResult, type AssistantStatus, type AssistantValues
} from '@shared/assistant'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import { setByPath } from '@shared/settings/paths'
import { normalizeSettings } from '@shared/settings/validate'

const endpoint = 'https://api.deepseek.com/chat/completions'
const timeoutMs = 60000
const keySchema = z.string().trim().regex(/^[a-zA-Z0-9._-]{8,512}$/)
const language = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', ja: '日本語', en: 'English' }

function valuesSchema(changes: boolean) {
  return z.custom<AssistantValues>((v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false
    const prototype = Object.getPrototypeOf(v)
    if (prototype !== Object.prototype && prototype !== null) return false
    return Object.entries(v).every(([key, value]) => validAssistantValue(key, value, changes))
  })
}
const inputSchema = z.strictObject({
  model: z.enum(['deepseek-flash', 'deepseek-v4-pro']),
  locale: z.enum(['zh-CN', 'zh-TW', 'en', 'ja']),
  messages: z.array(z.strictObject({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(4000)
  })).min(1).max(20).refine((messages) => messages.at(-1)?.role === 'user'),
  values: valuesSchema(false)
})
const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().max(32000) }) })).min(1)
})
const outputSchema = z.strictObject({
  reply: z.string().trim().min(1).max(4000),
  changes: valuesSchema(true)
})

// 三类文字共用同样的选项。只把静态规则传给模型，不枚举用户安装的字体。
const rules = Object.entries(ASSISTANT_FIELDS)
  .filter(([key]) => !/^typography\.(heading|quote)\./.test(key))
  .map(([key, rule]) => {
    const type = rule.kind === 'enum' ? rule.options.join('|') :
      rule.kind === 'boolean' ? 'boolean' : [rule.min, rule.max, rule.step].filter((n) => n != null).join(',')
    return key.replace('typography.body.', 'typography.<role>.') + ': ' + type
  }).join('\n')

function buildBody(input: AssistantInput & { locale: keyof typeof language }): string {
  const system = [
    'You are the TypePage book layout assistant. Answer in ' + language[input.locale] + '.',
    'Return only a JSON object with reply (short plain text) and changes (flat object).',
    'Example JSON: {"reply":"Suggested body size: 14 pt.","changes":{"typography.body.sizePt":14}}',
    'Suggest only changes requested by the reader. For questions, ambiguity or unrelated requests use changes {}.',
    'The app automatically applies valid changes in one undoable step. Describe the changes concisely. Never claim to have seen the book.',
    'Do not output code, scripts, URLs, commands, nested keys or fields outside the following list.',
    'Replace <role> with body, heading or quote. Font families must match an option exactly.',
    'Numbers are min,max[,step]. Margins and paper dimensions are mm, indent is characters, line height is a multiplier.',
    'For custom width or height set page.paper to custom. Keep at least 40 mm wide and 50 mm tall for text.',
    rules, 'Current layout: ' + JSON.stringify(input.values)
  ].join('\n')
  return JSON.stringify({
    model: input.model,
    messages: [{ role: 'system', content: system }, ...input.messages],
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    stream: false,
    max_tokens: 1800
  })
}

function parseResult(payload: unknown, values: AssistantValues, key: string): AssistantResult {
  const text = completionSchema.parse(payload).choices[0]!.message.content
  const result = outputSchema.parse(JSON.parse(text))
  if (result.reply.includes(key)) throw new Error('AI_INVALID')
  let settings = DEFAULT_SETTINGS
  for (const [field, value] of Object.entries({ ...values, ...result.changes })) settings = setByPath(settings, field, value)
  if (('page.widthMm' in result.changes || 'page.heightMm' in result.changes) && settings.page.paper !== 'custom') {
    throw new Error('AI_INVALID')
  }
  if (normalizeSettings(settings).issues.some((issue) => issue.level === 'error')) throw new Error('AI_INVALID')
  return result
}

async function storageReady(): Promise<boolean> {
  if (!await safeStorage.isAsyncEncryptionAvailable()) return false
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

export function createAssistant(userData: string) {
  const file = path.join(userData, 'deepseek-key.bin')
  let sessionKey: string | undefined
  let pending: AbortController | undefined
  let saving = false

  async function credentials() {
    if (sessionKey) return { source: 'session', key: sessionKey } as const
    const env = keySchema.safeParse(process.env.DEEPSEEK_API_KEY).data
    try {
      const encrypted = await readFile(file)
      if (!await storageReady()) throw new Error()
      const { result } = await safeStorage.decryptStringAsync(encrypted)
      return { source: 'system', key: keySchema.parse(result) } as const
    } catch (error) {
      if (env) return { source: 'env', key: env } as const
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw new Error('AI_STORAGE')
      return { source: 'none', key: undefined } as const
    }
  }

  async function status(): Promise<AssistantStatus> {
    const { source } = await credentials()
    return { configured: source !== 'none', source }
  }

  function cancel(): void {
    pending?.abort()
  }

  async function setKey(key: string | null, remember: boolean): Promise<AssistantStatus> {
    const value = keySchema.nullable().safeParse(key)
    if (!value.success || typeof remember !== 'boolean') throw new Error('AI_KEY')
    if (saving) throw new Error('AI_BUSY')
    saving = true
    cancel()
    try {
      if (value.data && remember) {
        if (!await storageReady()) throw new Error()
        const encrypted = await safeStorage.encryptStringAsync(value.data)
        await mkdir(userData, { recursive: true })
        const temp = file + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 })
          await rename(temp, file)
        } finally {
          await rm(temp, { force: true }).catch(() => undefined)
        }
        sessionKey = undefined
        return { configured: true, source: 'system' }
      }
      // A temporary override must not remove an existing encrypted credential.
      // Clearing the override restores that credential until explicitly cleared.
      if (value.data === null && !sessionKey) await rm(file, { force: true })
      sessionKey = value.data ?? undefined
      return await status()
    } catch {
      throw new Error('AI_STORAGE')
    } finally {
      saving = false
    }
  }

  async function ask(input: unknown): Promise<AssistantResult> {
    if (pending || saving) throw new Error('AI_BUSY')
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) throw new Error('AI_INPUT')
    const controller = new AbortController()
    pending = controller
    let timeout = false
    const timer = setTimeout(() => { timeout = true; controller.abort() }, timeoutMs)
    try {
      const { key } = await credentials()
      if (!key) throw new Error('AI_KEY')
      if (parsed.data.messages.some((message) => message.content.includes(key))) throw new Error('AI_INPUT')
      controller.signal.throwIfAborted()
      let response: Response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: buildBody(parsed.data),
          signal: controller.signal,
          redirect: 'error',
          credentials: 'omit'
        })
      } catch {
        throw new Error('AI_NETWORK')
      }
      if (response.status === 401 || response.status === 403) throw new Error('AI_KEY')
      if (response.status === 402) throw new Error('AI_BALANCE')
      if (response.status === 429) throw new Error('AI_RATE')
      if (!response.ok || response.redirected) throw new Error('AI_NETWORK')
      try {
        const payload: unknown = await response.json()
        controller.signal.throwIfAborted()
        return parseResult(payload, parsed.data.values, key)
      } catch {
        throw new Error('AI_INVALID')
      }
    } catch (error) {
      if (controller.signal.aborted) throw new Error(timeout ? 'AI_TIMEOUT' : 'AI_CANCELLED')
      throw error
    } finally {
      clearTimeout(timer)
      pending = undefined
    }
  }
  return { status, setKey, ask, cancel }
}
