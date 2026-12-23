import type { TypesetSettings } from './types'
import { LIMITS, RANGES } from './constants'
import { getByPath } from './settings/paths'

export type AssistantModel = 'deepseek-flash' | 'deepseek-v4-pro'
export interface AssistantStatus {
  configured: boolean
  source: 'system' | 'session' | 'env' | 'none'
}
export interface AssistantMessage {
  role: 'user' | 'assistant'
  content: string
}
export type AssistantValues = Record<string, string | number | boolean>
export interface AssistantInput {
  model: AssistantModel
  locale: string
  messages: AssistantMessage[]
  values: AssistantValues
}
export interface AssistantResult {
  reply: string
  changes: AssistantValues
}

type Rule =
  | { kind: 'boolean' }
  | { kind: 'enum'; options: readonly string[] }
  | { kind: 'number'; min: number; max: number; step?: number }

const bool = { kind: 'boolean' } as const
const choice = (...options: string[]): Rule => ({ kind: 'enum', options })
const range = (bounds: { min: number; max: number; step?: number }): Rule => ({ kind: 'number', ...bounds })

// 只传预定义的字体族，不发送本机字体清单、字体文件名或用户字体标识。
const typography: Record<string, Rule> = {
  'font.cjk': choice('SimSun', 'SimHei', 'KaiTi', 'FangSong', 'Microsoft YaHei', 'Microsoft JhengHei', 'MingLiU',
    'PingFang SC', 'Songti SC', 'Kaiti SC', 'Heiti SC', 'PingFang TC', 'Songti TC',
    'Source Han Sans SC', 'Source Han Serif SC', 'Noto Sans CJK SC', 'Noto Serif CJK SC',
    'Noto Sans SC', 'Noto Serif SC', 'Yu Mincho', 'Yu Gothic', 'Meiryo', 'Hiragino Sans'),
  'font.latin': choice('Times New Roman', 'Arial', 'Georgia', 'Times', 'Segoe UI', 'Calibri', 'Cambria',
    'Helvetica', 'Helvetica Neue', 'Verdana', 'Garamond', 'Baskerville', 'Palatino', 'Courier New', 'Consolas'),
  sizePt: range(RANGES.sizePt),
  weight: range(RANGES.weight),
  italic: bool,
  align: choice('left', 'center', 'right', 'justify'),
  lineHeight: range(RANGES.lineHeight),
  letterSpacingEm: range(RANGES.letterSpacingEm),
  indentChars: range(RANGES.indentChars),
  spaceBeforePt: range(RANGES.spacePt),
  spaceAfterPt: range(RANGES.spacePt)
}
const paperSize = range({ min: LIMITS.minPaperMm, max: LIMITS.maxPaperMm })
const margin = range({ min: 0, max: LIMITS.maxMarginMm })

export const ASSISTANT_FIELDS: Readonly<Record<string, Rule>> = Object.freeze({
  ...Object.fromEntries(['body', 'heading', 'quote'].flatMap((role) =>
    Object.entries(typography).map(([key, rule]) => ['typography.' + role + '.' + key, rule]))),
  'page.paper': choice('A4', 'A5', 'B5', 'custom'),
  'page.widthMm': paperSize,
  'page.heightMm': paperSize,
  'page.orientation': choice('portrait', 'landscape'),
  'page.margins.top': margin,
  'page.margins.right': margin,
  'page.margins.bottom': margin,
  'page.margins.left': margin,
  'page.gutterMm': range({ min: 0, max: LIMITS.maxGutterMm }),
  'page.linked': bool,
  'style.strategy': choice('keep', 'unify'),
  'style.chapterBreak': bool,
  'style.imageCenter': bool,
  'style.imageMaxWidthPct': range(RANGES.imageMaxWidthPct),
  'style.showCover': bool
})

export function validAssistantValue(key: string, value: unknown, checkStep = false): value is string | number | boolean {
  if (!Object.hasOwn(ASSISTANT_FIELDS, key)) return false
  const rule = ASSISTANT_FIELDS[key]!
  if (rule.kind === 'boolean') return typeof value === 'boolean'
  if (rule.kind === 'enum') return typeof value === 'string' && rule.options.includes(value)
  if (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > rule.max) return false
  if (!checkStep || !rule.step) return true
  const steps = (value - rule.min) / rule.step
  return Math.abs(steps - Math.round(steps)) < 1e-7
}

/** 逐项构造传输对象，新增的书籍或版式字段默认不出本机。 */
export function assistantValues(values: TypesetSettings): AssistantValues {
  const result: AssistantValues = {}
  for (const key of Object.keys(ASSISTANT_FIELDS)) {
    const value = getByPath(values, key)
    if (validAssistantValue(key, value)) result[key] = value
  }
  return result
}
