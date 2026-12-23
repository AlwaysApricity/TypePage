import { LIMITS, PAPER_SIZES, PT_PER_MM, PX_PER_MM, RANGES } from '../constants'
import { t } from '../i18n'
import type { Margins, PageSettings, RunningSettings, TextStyle, TypesetSettings } from '../types'
import { ALL_PATHS, DEFAULT_SETTINGS } from './defaults'
import { getByPath, setByPath } from './paths'

export interface ValidationIssue {
  path: string
  message: string
  /** adjust：系统已自动修正；error：需要用户处理 */
  level: 'adjust' | 'error'
}

interface Range {
  min: number
  max: number
  step?: number
}

const ROLES = ['body', 'heading', 'quote'] as const

function roleRanges(role: (typeof ROLES)[number]): Record<string, Range> {
  return {
    [`typography.${role}.sizePt`]: RANGES.sizePt,
    [`typography.${role}.lineHeight`]: RANGES.lineHeight,
    [`typography.${role}.letterSpacingEm`]: RANGES.letterSpacingEm,
    [`typography.${role}.indentChars`]: RANGES.indentChars,
    [`typography.${role}.spaceBeforePt`]: RANGES.spacePt,
    [`typography.${role}.spaceAfterPt`]: RANGES.spacePt,
    [`typography.${role}.weight`]: RANGES.weight
  }
}

const RANGE_BY_PATH: Record<string, Range> = {
  ...roleRanges('body'),
  ...roleRanges('heading'),
  ...roleRanges('quote'),
  'page.widthMm': { min: LIMITS.minPaperMm, max: LIMITS.maxPaperMm },
  'page.heightMm': { min: LIMITS.minPaperMm, max: LIMITS.maxPaperMm },
  'page.margins.top': { min: 0, max: LIMITS.maxMarginMm },
  'page.margins.right': { min: 0, max: LIMITS.maxMarginMm },
  'page.margins.bottom': { min: 0, max: LIMITS.maxMarginMm },
  'page.margins.left': { min: 0, max: LIMITS.maxMarginMm },
  'page.gutterMm': { min: 0, max: LIMITS.maxGutterMm },
  'style.imageMaxWidthPct': RANGES.imageMaxWidthPct
}

const ALIGNMENTS = new Set(['left', 'center', 'right', 'justify'])
const PAPERS = new Set(['A4', 'A5', 'B5', 'custom'])
const ORIENTATIONS = new Set(['portrait', 'landscape'])
const STRATEGIES = new Set(['keep', 'unify'])
const RUNNING_ALIGNS = new Set(['left', 'center', 'right'])
const RUNNING_FIELDS = new Set(['title', 'author', 'pageNumber', 'totalPages'])

function round(value: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}

function clampNumber(value: unknown, fallback: number, range: Range): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  const clamped = Math.min(range.max, Math.max(range.min, n))
  return range.step && range.step >= 1 ? Math.round(clamped / range.step) * range.step : round(clamped, 2)
}

function oneOf<T extends string>(value: unknown, allowed: Set<string>, fallback: T): T {
  return typeof value === 'string' && allowed.has(value) ? (value as T) : fallback
}

function normalizeTextStyle(style: TextStyle, fallback: TextStyle): TextStyle {
  const name = (value: unknown, defaultName: string): string =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : defaultName
  return {
    font: {
      cjk: name(style.font?.cjk, fallback.font.cjk),
      latin: name(style.font?.latin, fallback.font.latin)
    },
    sizePt: style.sizePt,
    weight: style.weight,
    italic: typeof style.italic === 'boolean' ? style.italic : fallback.italic,
    align: oneOf(style.align, ALIGNMENTS, fallback.align),
    lineHeight: style.lineHeight,
    letterSpacingEm: style.letterSpacingEm,
    indentChars: style.indentChars,
    spaceBeforePt: style.spaceBeforePt,
    spaceAfterPt: style.spaceAfterPt
  }
}

function normalizeRunningLine(line: unknown, fallback: TypesetSettings['running']['header']): TypesetSettings['running']['header'] {
  const value = (line ?? {}) as Partial<TypesetSettings['running']['header']>
  const fields = Array.isArray(value.fields) ? value.fields.filter((f): f is (typeof fallback.fields)[number] => typeof f === 'string' && RUNNING_FIELDS.has(f)) : fallback.fields
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : fallback.enabled,
    fields: fields.length > 0 ? [...new Set(fields)] : [...fallback.fields],
    align: oneOf(value.align, RUNNING_ALIGNS, fallback.align)
  }
}

/** 页眉页脚开启时需要的最小上下边距（毫米） */
export function runningMinMargins(running: RunningSettings): { top: number; bottom: number } {
  return {
    top: running.header.enabled ? LIMITS.headerMinMarginMm : 0,
    bottom: running.footer.enabled ? LIMITS.footerMinMarginMm : 0
  }
}

export interface PageGeometry {
  /** 实际纸张宽高（已考虑横竖方向），毫米 */
  widthMm: number
  heightMm: number
  /** 实际边距（左侧已含装订留白），毫米 */
  margins: Margins
  contentWidthMm: number
  contentHeightMm: number
  widthPx: number
  heightPx: number
  contentWidthPx: number
  contentHeightPx: number
  widthPt: number
  heightPt: number
}

export function pageGeometry(page: PageSettings): PageGeometry {
  const w = page.orientation === 'landscape' ? page.heightMm : page.widthMm
  const h = page.orientation === 'landscape' ? page.widthMm : page.heightMm
  const margins: Margins = { ...page.margins, left: page.margins.left + page.gutterMm }
  const contentWidthMm = Math.max(0, w - margins.left - margins.right)
  const contentHeightMm = Math.max(0, h - margins.top - margins.bottom)
  return {
    widthMm: w,
    heightMm: h,
    margins,
    contentWidthMm,
    contentHeightMm,
    widthPx: w * PX_PER_MM,
    heightPx: h * PX_PER_MM,
    contentWidthPx: contentWidthMm * PX_PER_MM,
    contentHeightPx: contentHeightMm * PX_PER_MM,
    widthPt: w * PT_PER_MM,
    heightPt: h * PT_PER_MM
  }
}

/** 正文区域不可用时给出调整建议 */
export function contentAreaError(page: PageSettings): string | null {
  const g = pageGeometry(page)
  if (g.contentWidthMm < LIMITS.minContentWidthMm || g.contentHeightMm < LIMITS.minContentHeightMm) {
    return t(
      '正文区域只有 {0} × {1} mm，至少需要 {2} × {3} mm。请减小页边距或换用更大的纸张。',
      round(g.contentWidthMm, 1), round(g.contentHeightMm, 1), LIMITS.minContentWidthMm, LIMITS.minContentHeightMm
    )
  }
  return null
}

/**
 * 校验并规整一份设置：数值越界会被夹到范围内，非法值回退到默认值。
 * 页眉页脚开启时自动把上下边距抬到最小值，并记录一条 adjust 级提示。
 */
export function normalizeSettings(input: TypesetSettings): { values: TypesetSettings; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const source = (input ?? {}) as TypesetSettings
  let values = structuredClone(DEFAULT_SETTINGS)

  // 数值：先整体夹取
  for (const path of ALL_PATHS) {
    const range = RANGE_BY_PATH[path]
    if (!range) continue
    const fallback = getByPath(DEFAULT_SETTINGS, path) as number
    const next = clampNumber(getByPath(source, path), fallback, range)
    values = setByPath(values, path, next)
    if (next !== getByPath(source, path)) {
      issues.push({ path, message: t('输入值超出范围，已调整为 {0}', next), level: 'adjust' })
    }
  }

  // 枚举与结构
  const typography = source.typography ?? ({} as TypesetSettings['typography'])
  for (const role of ROLES) {
    const raw = (typography[role] ?? {}) as Partial<TextStyle>
    const clamped = values.typography[role]
    values = setByPath(
      values,
      `typography.${role}`,
      normalizeTextStyle(
        {
          ...raw,
          sizePt: clamped.sizePt,
          weight: clamped.weight,
          lineHeight: clamped.lineHeight,
          letterSpacingEm: clamped.letterSpacingEm,
          indentChars: clamped.indentChars,
          spaceBeforePt: clamped.spaceBeforePt,
          spaceAfterPt: clamped.spaceAfterPt
        } as TextStyle,
        DEFAULT_SETTINGS.typography[role]
      )
    )
  }

  const p = source.page ?? ({} as PageSettings)
  const paper = oneOf(p.paper, PAPERS, DEFAULT_SETTINGS.page.paper)
  values = setByPath(values, 'page.paper', paper)
  values = setByPath(values, 'page.orientation', oneOf(p.orientation, ORIENTATIONS, DEFAULT_SETTINGS.page.orientation))
  values = setByPath(values, 'page.linked', typeof p.linked === 'boolean' ? p.linked : DEFAULT_SETTINGS.page.linked)
  if (paper !== 'custom') {
    const size = PAPER_SIZES[paper]
    values = setByPath(values, 'page.widthMm', size.widthMm)
    values = setByPath(values, 'page.heightMm', size.heightMm)
  }

  const s = source.style ?? ({} as TypesetSettings['style'])
  values = setByPath(values, 'style.strategy', oneOf(s.strategy, STRATEGIES, DEFAULT_SETTINGS.style.strategy))
  for (const key of ['chapterBreak', 'imageCenter', 'showCover'] as const) {
    values = setByPath(values, `style.${key}`, typeof s[key] === 'boolean' ? s[key] : DEFAULT_SETTINGS.style[key])
  }

  const r = source.running ?? ({} as RunningSettings)
  values = setByPath(values, 'running.header', normalizeRunningLine(r.header, DEFAULT_SETTINGS.running.header))
  values = setByPath(values, 'running.footer', normalizeRunningLine(r.footer, DEFAULT_SETTINGS.running.footer))

  // 页眉页脚需要的最小边距
  const need = runningMinMargins(values.running)
  if (values.page.margins.top < need.top) {
    values = setByPath(values, 'page.margins.top', need.top)
    issues.push({ path: 'page.margins.top', message: t('已为页眉保留至少 {0} mm 的上边距', need.top), level: 'adjust' })
  }
  if (values.page.margins.bottom < need.bottom) {
    values = setByPath(values, 'page.margins.bottom', need.bottom)
    issues.push({ path: 'page.margins.bottom', message: t('已为页脚保留至少 {0} mm 的下边距', need.bottom), level: 'adjust' })
  }

  const areaError = contentAreaError(values.page)
  if (areaError) issues.push({ path: 'page', message: areaError, level: 'error' })

  return { values, issues }
}

/** 纸张的可读描述，例如「A5 纵向 148 × 210 mm」 */
export function describePaper(page: PageSettings): string {
  const g = pageGeometry(page)
  const name = page.paper === 'custom' ? t('自定义') : page.paper
  return `${name} ${page.orientation === 'landscape' ? t('横向') : t('纵向')} ${round(g.widthMm, 1)} × ${round(g.heightMm, 1)} mm`
}
