import * as React from 'react'
import { ArrowUp, Check, CheckCheck, KeyRound, MessageSquarePlus, Settings2, ShieldCheck, Sparkles, Square, Undo2, X } from 'lucide-react'
import { assistantValues, validAssistantValue, type AssistantMessage, type AssistantModel, type AssistantStatus, type AssistantValues } from '@shared/assistant'
import { getLocale, t } from '@shared/i18n'
import { getByPath } from '@shared/settings/paths'
import { useAppStore } from '../store/app'
import { allFonts, fontStatus } from '../lib/format'
import { Button, Input, Spinner, Switch } from './ui/primitives'

const samples = ['正文用 14 磅，行高 1.8 倍', '改为 A4，四边留白 20 mm', '章标题居中并加粗']
const errors: Record<string, string> = {
  AI_KEY: '请检查 DeepSeek API 密钥。',
  AI_STORAGE: '系统加密存储不可用，请选择本次使用。',
  AI_INPUT: '输入过长或格式不正确。',
  AI_TIMEOUT: '请求超时，请重试。',
  AI_CANCELLED: '已取消请求',
  AI_RATE: '请求过于频繁，请稍后再试。',
  AI_BALANCE: '请检查 DeepSeek 账户余额。',
  AI_NETWORK: '暂时无法连接 DeepSeek，请检查网络。',
  AI_INVALID: '回复不符合排版规则，未应用任何修改。',
  AI_BUSY: '请等待上一次请求结束。'
}
const sources = { system: '已加密保存', session: '仅本次会话', env: '使用环境变量', none: '输入密钥后即可开始对话。' }
function errorText(error: unknown) {
  const code = String(error).match(/\bAI_[A-Z]+\b/)?.[0] ?? ''
  return t(errors[code] ?? errors.AI_NETWORK!)
}

interface Turn {
  prompt: string
  reply: string
  changes: { label: string; value: string }[]
  skipped: string[]
  appliedVersion?: number
  undone?: boolean
}

const labels: Record<string, string> = {
  body: '正文', heading: '章标题', quote: '引用', sizePt: '字号', lineHeight: '行高', weight: '字重', italic: '斜体',
  align: '对齐', indentChars: '首行缩进', spaceBeforePt: '段前留白', spaceAfterPt: '段后留白',
  'font.cjk': '中文', 'font.latin': '西文', letterSpacingEm: '字距', paper: '纸张', widthMm: '宽', heightMm: '高',
  orientation: '纸张方向', 'margins.top': '上边距', 'margins.right': '右边距', 'margins.bottom': '下边距',
  'margins.left': '左边距', linked: '四边联动', gutterMm: '装订留白', strategy: '排版策略',
  chapterBreak: '每章另起一页', imageCenter: '图片居中', imageMaxWidthPct: '图片最大宽度', showCover: '显示封面'
}
const options: Record<string, string> = {
  true: '开启', false: '停用', keep: '保留原书样式', unify: '统一排版', portrait: '纵向', landscape: '横向',
  left: '左对齐', right: '右对齐', center: '居中', justify: '两端对齐', custom: '自定义'
}

function describe(path: string, value: unknown) {
  const keys = path.split('.')
  const prefix = keys[0] === 'typography' ? t(labels[keys[1]!]!) + ' · ' : ''
  const field = keys.slice(prefix ? 2 : 1).join('.')
  const unit = field.endsWith('Pt') ? ' pt' : field.endsWith('Mm') || field.startsWith('margins.') ? ' mm'
    : field.endsWith('Pct') ? '%' : field.endsWith('Em') ? ' em' : field === 'lineHeight' ? ' ×' : ''
  const display = options[String(value)]
  return { label: prefix + t(labels[field] ?? field), value: display ? t(display) : String(value) + unit }
}

function applyChanges(changes: AssistantValues): Pick<Turn, 'changes' | 'skipped' | 'appliedVersion'> {
  const state = useAppStore.getState()
  const fonts = allFonts(state.fonts)
  const skipped = new Set<string>()
  const patches: [string, string | number | boolean][] = []
  for (const [path, value] of Object.entries(changes)) {
    if (!validAssistantValue(path, value, true)) throw new Error('AI_INVALID')
    let resolved = value
    if (path.includes('.font.') && typeof value === 'string') {
      const status = fontStatus(value, fonts)
      if (status.status === 'missing') {
        skipped.add(value)
        continue
      }
      resolved = status.substitute ?? value
    }
    if (getByPath(state.settings.values, path) !== resolved || !state.settings.explicit.includes(path)) {
      patches.push([path, resolved])
    }
  }
  // One model response is a single history entry, even if it touches multiple panels.
  if (patches.length) state.setSettings(patches)
  const next = useAppStore.getState()
  const applied = next.settingsVersion !== state.settingsVersion
  return {
    skipped: [...skipped],
    changes: applied ? patches.map(([path]) => describe(path, getByPath(next.settings.values, path))) : [],
    appliedVersion: applied ? next.settingsVersion : undefined
  }
}

/** Kept mounted while switching sidebar tabs, but scoped to one book and never persisted. */
export function AssistantPanel({ active, floating, onClose }: { active: boolean; floating: boolean; onClose: () => void }) {
  const version = useAppStore(s => s.settingsVersion)
  const [status, setStatus] = React.useState<AssistantStatus>()
  const [configure, setConfigure] = React.useState(false)
  const [key, setKey] = React.useState('')
  const [remember, setRemember] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [model, setModel] = React.useState<AssistantModel>(() => localStorage.getItem('ai-model') === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash')
  const [turns, setTurns] = React.useState<Turn[]>([])
  const [prompt, setPrompt] = React.useState('')
  const [pending, setPending] = React.useState('')
  const [error, setError] = React.useState('')
  const input = React.useRef<HTMLTextAreaElement>(null)
  const log = React.useRef<HTMLDivElement>(null)
  const request = React.useRef(0)
  const sending = React.useRef(false)
  const settings = configure || !status?.configured

  React.useEffect(() => {
    if (!active) return
    let current = true
    setKey('')
    setError('')
    setPending('')
    setSaving(false)
    void window.typepage.assistantStatus().then(result => {
      if (current) setStatus(result)
    }, cause => {
      if (current) {
        setStatus({ configured: false, source: 'none' })
        setError(errorText(cause))
      }
    })
    return () => {
      current = false
      request.current++
      if (sending.current) void window.typepage.assistantCancel()
      sending.current = false
    }
  }, [active])

  React.useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, pending, settings, active, error])

  if (!active) return null

  async function saveKey(value: string | null) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const result = await window.typepage.assistantKey(value, remember)
      setKey('')
      setStatus(result)
      setConfigure(!result.configured)
    } catch (cause) {
      setError(errorText(cause))
    } finally { setSaving(false) }
  }

  async function send() {
    const content = prompt.trim()
    if (!content || sending.current || !status?.configured) return
    const state = useAppStore.getState()
    const messages: AssistantMessage[] = turns.slice(-9).flatMap<AssistantMessage>(turn => [
      { role: 'user', content: turn.prompt }, { role: 'assistant', content: turn.reply }
    ])
    messages.push({ role: 'user', content })
    const seq = ++request.current
    sending.current = true
    setPending(content)
    setError('')
    setPrompt('')
    try {
      const result = await window.typepage.assistantAsk({ model, messages, locale: getLocale(), values: assistantValues(state.settings.values) })
      if (request.current !== seq) return
      const latest = useAppStore.getState()
      if (latest.book !== state.book || latest.settingsVersion !== state.settingsVersion) {
        setError(t('版式已更改，请重新发送。'))
        setPrompt(content)
        return
      }
      const turn = { prompt: content, reply: result.reply, ...applyChanges(result.changes) }
      setTurns(previous => [...previous.slice(-29), turn])
    } catch (cause) {
      if (request.current !== seq) return
      setPrompt(content)
      setError(errorText(cause))
    } finally {
      if (request.current === seq) {
        setPending('')
        sending.current = false
        window.requestAnimationFrame(() => input.current?.focus())
      }
    }
  }

  function undo(turn: Turn) {
    if (turn.appliedVersion !== useAppStore.getState().settingsVersion) return
    useAppStore.getState().undo()
    setTurns(list => list.map(entry => entry === turn ? { ...turn, undone: true } : entry))
  }

  const alert = error && <p data-testid="ai-error" role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">{error}</p>
  const disclosure = t('发送时，DeepSeek 会收到本次对话和版式参数。不会自动发送书籍正文。API 可能产生费用。')
  return (
    <aside data-testid="ai-panel" aria-label={t('AI 排版助手')}
      className={'flex w-[304px] shrink-0 flex-col border-r border-line bg-toolbar text-sm text-ink ' + (floating ? 'absolute inset-y-0 left-12 z-20 shadow-pop' : '')}>
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-line px-3">
        <Sparkles size={17} className="mr-1 shrink-0 text-brand"/>
        <h2 className="mr-auto truncate font-semibold">{t('AI 排版助手')}</h2>
        {!settings && <Button variant="ghost" size="icon" aria-label={t('清空对话')} title={t('清空对话')}
          disabled={!!pending || !turns.length} onClick={() => { setTurns([]); setError('') }}><MessageSquarePlus size={16}/></Button>}
        {status?.configured && <Button variant="ghost" size="icon" data-testid="ai-settings" aria-label={t('连接设置')}
          title={t('连接设置')} aria-pressed={settings} disabled={!!pending}
          onClick={() => { setConfigure(!configure); setError(''); setKey('') }}><Settings2 size={17}/></Button>}
        <Button variant="ghost" size="icon" aria-label={t('关闭')} onClick={onClose}><X size={16}/></Button>
      </div>
      {!status ? <Spinner className="m-auto text-brand"/> : settings ? (
        <form className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4"
          onSubmit={e => { e.preventDefault(); if (key.trim()) void saveKey(key.trim()) }}>
          <div>
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand"><KeyRound size={20}/></div>
            <h3 className="font-semibold">{t('连接 DeepSeek')}</h3>
            <p className="mt-1 text-xs leading-5 text-ink-2">{t(sources[status.source])}</p>
          </div>
          <label className="grid gap-2 text-xs font-medium">{t('API 密钥')}
            <Input data-testid="ai-key" type="password" autoComplete="off" spellCheck={false} maxLength={512}
              placeholder="sk-…" value={key} onChange={event => setKey(event.target.value)}/>
          </label>
          <label className="flex items-center justify-between gap-2 text-xs">
            {t('在本机加密保存')}<Switch aria-label={t('在本机加密保存')} checked={remember} onCheckedChange={setRemember} />
          </label>
          <Button type="submit" data-testid="ai-save" size="md" variant="primary" disabled={!key.trim() || saving}>
            {saving ? <Spinner/> : <Check size={16}/>}{t(remember ? '保存密钥' : '本次使用')}
          </Button>
          {status.configured && <div className="flex flex-wrap items-center justify-between gap-1">
            <Button variant="ghost" disabled={saving} onClick={() => { setConfigure(false); setKey(''); setError('') }}>{t('返回对话')}</Button>
            {status.source !== 'env' && <Button data-testid="ai-clear-key" variant="danger" disabled={saving} onClick={() => void saveKey(null)}>{t('清除密钥')}</Button>}
          </div>}
          {alert}
          <p className="border-t border-line pt-3 text-xs leading-5 text-ink-2">{disclosure}</p>
        </form>
      ) : (
        <>
          <div ref={log} role="log" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 [overflow-wrap:anywhere]">
            {!turns.length && !pending && <div className="space-y-4 pt-2">
              <div>
                <h3 className="text-base font-semibold">{t('想怎样调整版式？')}</h3>
                <p className="mt-1.5 text-xs leading-5 text-ink-2">{t('输入要求后自动应用，可一键撤销。')}</p>
              </div>
              <div className="space-y-2">
                {samples.map(sample => <Button key={sample} className="h-auto min-h-9 w-full justify-start whitespace-normal px-3 py-2 text-left text-xs"
                  onClick={() => { setPrompt(t(sample)); input.current?.focus() }}>{t(sample)}</Button>)}
              </div>
              <p className="text-xs leading-5 text-ink-2">{disclosure}</p>
            </div>}
            {turns.map((turn, i) => <div key={i} className="space-y-3">
              <p className="ml-5 select-text whitespace-pre-wrap rounded-xl rounded-tr-sm bg-brand-soft px-3 py-2 leading-6">{turn.prompt}</p>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-brand"><Sparkles size={14}/>DeepSeek</p>
              <p className="select-text whitespace-pre-wrap leading-6">{turn.reply}</p>
              {turn.changes.length > 0 && <div className="rounded-lg border border-line bg-paper p-2.5 text-xs">
                <dl className="mb-2 space-y-1.5 border-b border-line pb-2">
                  {turn.changes.map(({ label, value }) => <div key={label} className="flex justify-between gap-2">
                    <dt className="text-ink-2">{label}</dt><dd className="text-right font-semibold tabular-nums">{value}</dd>
                  </div>)}
                </dl>
                <div className="flex flex-wrap items-center gap-1">
                <CheckCheck size={15} className="text-brand"/>{turn.undone ? t('已撤销') : t('已应用 {0} 项修改', turn.changes.length)}
                {turn.appliedVersion === version && !pending && <Button className="ml-auto h-7 px-1.5 text-xs" variant="ghost" onClick={() => undo(turn)}>
                  <Undo2 size={13}/>{t('撤销此次修改')}
                </Button>}
                </div>
              </div>}
              {turn.skipped.length > 0 && <p className="text-xs leading-5 text-warn">{t('已跳过未安装的字体 {0}', turn.skipped.join(', '))}</p>}
            </div>)}
            {pending && <><p className="ml-5 whitespace-pre-wrap rounded-xl bg-brand-soft px-3 py-2 leading-6">{pending}</p>
              <p className="flex items-center gap-2 text-xs text-ink-2"><Spinner/>{t('正在等待回复…')}</p></>}
            {alert}
          </div>
          <div className="shrink-0 p-3">
            <div className="rounded-xl border border-line bg-paper p-2 shadow-sm focus-within:border-brand/70">
              <textarea data-testid="ai-prompt" rows={3} maxLength={4000} ref={input} value={prompt} disabled={!!pending}
                placeholder={t('输入排版要求或问题…')} aria-label={t('输入排版要求或问题…')}
                className="block w-full resize-none bg-transparent p-1 leading-5 placeholder:text-ink-2 focus:outline-none"
                onChange={event => setPrompt(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void send()
                  }
                }} />
              <div className="mt-1 flex items-center justify-between">
                <select aria-label={t('切换模型')} value={model} disabled={!!pending} className="h-8 rounded-lg bg-canvas px-2 text-xs"
                  onChange={e => { setModel(e.target.value as AssistantModel); localStorage.setItem('ai-model', e.target.value) }}>
                  <option value="deepseek-flash">DeepSeek Flash</option>
                  <option value="deepseek-v4-pro">DeepSeek V4 Pro</option>
                </select>
                {pending ? <Button data-testid="ai-cancel" size="icon" aria-label={t('停止生成')} title={t('停止生成')}
                  onClick={() => void window.typepage.assistantCancel()}><Square size={13} fill="currentColor"/></Button> :
                  <Button data-testid="ai-send" size="icon" variant="primary" aria-label={t('发送')} title={t('发送')}
                    disabled={!prompt.trim()} onClick={() => void send()}><ArrowUp size={18}/></Button>}
              </div>
            </div>
            <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-ink-2" title={disclosure}><ShieldCheck size={13}/>{t('仅发送对话与版式参数')}</p>
          </div>
        </>
      )}
    </aside>
  )
}
