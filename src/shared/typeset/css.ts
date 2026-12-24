import type { ChapterContent, FontInfo, FontPair, SettingsState, TextStyle } from '../types'
import { isExplicit } from '../settings/paths'
import { pageGeometry } from '../settings/validate'

export type StyleMode = 'print' | 'quick'

export interface StyleInput {
  settings: SettingsState
  /** 本次要带入的章节样式；快速预览只传当前章 */
  chapters: ReadonlyArray<Pick<ChapterContent, 'index' | 'css' | 'cssUnified'>>
  /** 用户选择的本地字体（需要 @font-face） */
  userFonts: readonly FontInfo[]
  mode: StyleMode
  /** none：不带封面；slot：正文文档里的封面占位页；full：单独的封面文档（@page 边距为 0） */
  cover?: 'none' | 'slot' | 'full'
}

const INK = '#202623'
const INK_2 = '#626B66'
const LINE = '#E2E6E3'
const LINE_STRONG = '#C9CFCB'

type Role = 'body' | 'heading' | 'quote'
type Key = 'font' | 'size' | 'weight' | 'italic' | 'align' | 'lineHeight' | 'letterSpacing' | 'indent' | 'spaceBefore' | 'spaceAfter'

interface RuleGroup {
  selector: string
  keys: Key[]
  /** 字号相对倍数（标题层级用） */
  factor?: number
}

const TEXT_BLOCKS = '.tp-ch p, .tp-ch li, .tp-ch dd, .tp-ch dt, .tp-ch td, .tp-ch th, .tp-ch pre, .tp-ch figcaption, .tp-ch caption, .tp-ch address'
const HEADINGS = '.tp-ch h1, .tp-ch h2, .tp-ch h3, .tp-ch h4, .tp-ch h5, .tp-ch h6, .tp-ch .tp-ch-title'

const GROUPS: Record<Role, RuleGroup[]> = {
  body: [
    { selector: '.tp-ch', keys: ['font', 'size', 'weight', 'italic', 'lineHeight', 'letterSpacing'] },
    { selector: TEXT_BLOCKS, keys: ['font', 'size', 'weight', 'italic', 'lineHeight', 'letterSpacing'] },
    { selector: '.tp-ch p', keys: ['align', 'indent', 'spaceBefore', 'spaceAfter'] }
  ],
  heading: [
    { selector: HEADINGS, keys: ['font', 'weight', 'italic', 'lineHeight', 'letterSpacing', 'align', 'indent', 'spaceBefore', 'spaceAfter'] },
    { selector: '.tp-ch h6', keys: ['size'], factor: 0.62 },
    { selector: '.tp-ch h5', keys: ['size'], factor: 0.66 },
    { selector: '.tp-ch h4', keys: ['size'], factor: 0.7 },
    { selector: '.tp-ch h3', keys: ['size'], factor: 0.78 },
    { selector: '.tp-ch h2', keys: ['size'], factor: 0.88 },
    { selector: '.tp-ch h1, .tp-ch .tp-ch-title', keys: ['size'], factor: 1 }
  ],
  quote: [
    { selector: '.tp-ch blockquote, .tp-ch blockquote p, .tp-ch blockquote li', keys: ['font', 'size', 'weight', 'italic', 'lineHeight', 'letterSpacing', 'align'] },
    { selector: '.tp-ch blockquote', keys: ['indent', 'spaceBefore', 'spaceAfter'] },
    { selector: '.tp-ch blockquote p', keys: ['indent'] }
  ]
}

const GENERIC: Record<Role, string> = { body: 'serif', heading: 'sans-serif', quote: 'serif' }

function num(value: number, digits = 2): string {
  return String(Math.round(value * 10 ** digits) / 10 ** digits)
}

export function quoteFamily(name: string): string {
  return `"${name.replace(/["\\]/g, '\\$&')}"`
}

/** 西文字体在前、中文字体在后；lang 为中文时 Chromium 会把引号、破折号等交给中文字体 */
export function fontStack(pair: FontPair, generic: string): string {
  return `${quoteFamily(pair.latin)}, ${quoteFamily(pair.cjk)}, ${generic}`
}

function declaration(role: Role, key: Key, style: TextStyle, factor: number): { prop: string; value: string } {
  switch (key) {
    case 'font':
      return { prop: 'font-family', value: fontStack(style.font, GENERIC[role]) }
    case 'size':
      return { prop: 'font-size', value: `${num(style.sizePt * factor)}pt` }
    case 'weight':
      return { prop: 'font-weight', value: String(style.weight) }
    case 'italic':
      return { prop: 'font-style', value: style.italic ? 'italic' : 'normal' }
    case 'align':
      return { prop: 'text-align', value: style.align }
    case 'lineHeight':
      return { prop: 'line-height', value: num(style.lineHeight) }
    case 'letterSpacing':
      return { prop: 'letter-spacing', value: `${num(style.letterSpacingEm)}em` }
    case 'indent':
      return { prop: 'text-indent', value: `${num(style.indentChars)}em` }
    case 'spaceBefore':
      return { prop: 'margin-top', value: `${num(style.spaceBeforePt)}pt` }
    case 'spaceAfter':
      return { prop: 'margin-bottom', value: `${num(style.spaceAfterPt)}pt` }
  }
}

function keyPaths(role: Role, key: Key): string[] {
  if (key === 'font') return [`typography.${role}.font.cjk`, `typography.${role}.font.latin`]
  const map: Record<Exclude<Key, 'font'>, string> = {
    size: 'sizePt',
    weight: 'weight',
    italic: 'italic',
    align: 'align',
    lineHeight: 'lineHeight',
    letterSpacing: 'letterSpacingEm',
    indent: 'indentChars',
    spaceBefore: 'spaceBeforePt',
    spaceAfter: 'spaceAfterPt'
  }
  return [`typography.${role}.${map[key]}`]
}

/** 生成某一类文字的规则；only 为空表示全部属性，否则只生成 explicit 中列出的属性 */
function roleRules(role: Role, style: TextStyle, explicit: readonly string[] | null, important: boolean): string {
  const out: string[] = []
  const bang = important ? ' !important' : ''
  for (const group of GROUPS[role]) {
    const decls: string[] = []
    for (const key of group.keys) {
      if (explicit && !keyPaths(role, key).some((p) => isExplicit(explicit, p))) continue
      const d = declaration(role, key, style, group.factor ?? 1)
      decls.push(`${d.prop}:${d.value}${bang}`)
    }
    if (decls.length > 0) out.push(`${group.selector}{${decls.join(';')}}`)
  }
  return out.join('\n')
}

function staticRules(values: SettingsState['values'], input: StyleInput): string {
  const { style } = values
  const g = pageGeometry(values.page)
  const rules: string[] = [
    `html,body{margin:0;padding:0}`,
    `body{background:${input.mode === 'print' ? '#fff' : 'transparent'};color:${INK}}`,
    `.tp-doc{margin:0;padding:0}`,
    `.tp-ch{display:block;margin:0;padding:0;line-break:strict;overflow-wrap:anywhere;text-autospace:normal;text-spacing-trim:space-first;orphans:2;widows:2;-webkit-text-size-adjust:none}`,
    `.tp-ch p{text-justify:auto}`,
    `.tp-ch img{max-width:100% !important;height:auto !important}`,
    // 以插图开头的段落可能还含图注。首行缩进加满宽图片会触发 Chromium 整本缩印。
    `.tp-ch p:has(> img:first-child){text-indent:0!important}`,
    `.tp-ch figure,.tp-ch .tp-figure{margin:1em 0;break-inside:avoid;page-break-inside:avoid;text-align:center}`,
    `.tp-ch figcaption{margin-top:.4em;font-size:.9em;color:${INK_2};text-align:center;text-indent:0}`,
    `.tp-ch a{color:inherit;text-decoration:underline;text-decoration-thickness:.5px;text-underline-offset:.15em;overflow-wrap:anywhere}`,
    `.tp-ch .tp-missing{display:inline-block;padding:.2em .5em;border:1px dashed ${LINE_STRONG};border-radius:4px;color:${INK_2};font-size:.85em;text-indent:0}`,
    `.tp-ch hr{border:0;border-top:1px solid ${LINE_STRONG};width:40%;margin:1.5em auto}`,
    `.tp-ch table{border-collapse:collapse;max-width:100%;margin:1em auto}`,
    `.tp-ch td,.tp-ch th{padding:.25em .5em;border:1px solid ${LINE};vertical-align:top}`,
    `.tp-ch pre{white-space:pre-wrap;overflow-wrap:anywhere}`,
    `.tp-ch ul,.tp-ch ol{margin:.6em 0;padding-inline-start:1.6em}`,
    `.tp-ch li{text-indent:0}`,
    `${HEADINGS}{break-after:avoid;page-break-after:avoid;break-inside:avoid}`
  ]
  if (style.imageMaxWidthPct < 100) {
    rules.push(`.tp-ch img{max-width:${num(style.imageMaxWidthPct, 0)}% !important}`)
  }
  if (style.imageCenter) {
    rules.push(`.tp-ch figure img,.tp-ch .tp-figure img{display:block;margin-left:auto;margin-right:auto}`)
  } else {
    rules.push(`.tp-ch figure img,.tp-ch .tp-figure img{display:block;margin-left:0;margin-right:auto}`)
  }
  if (style.chapterBreak) {
    rules.push(`.tp-ch + .tp-ch{break-before:page;page-break-before:always}`)
  }
  if (input.mode === 'print') {
    rules.push(`.tp-ch img{max-height:${num(g.contentHeightMm, 1)}mm !important}`)
  }
  return rules.join('\n')
}

function pageRules(values: SettingsState['values'], fullCover: boolean): string {
  const g = pageGeometry(values.page)
  const m = fullCover ? { top: 0, right: 0, bottom: 0, left: 0 } : g.margins
  return `@page{size:${num(g.widthMm, 3)}mm ${num(g.heightMm, 3)}mm;margin:${num(m.top, 3)}mm ${num(m.right, 3)}mm ${num(m.bottom, 3)}mm ${num(m.left, 3)}mm}`
}

function coverRules(values: SettingsState['values'], full: boolean): string {
  const g = pageGeometry(values.page)
  const heading = values.typography.heading
  const rules: string[] = [`.tp-cover-slot{height:${num(Math.max(1, g.contentHeightMm - 1), 3)}mm;break-after:page}`]
  if (full) {
    rules.push(
      `.tp-cover{width:${num(g.widthMm, 3)}mm;height:${num(g.heightMm, 3)}mm;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#fff}`,
      `.tp-cover img{width:100%;height:100%;object-fit:contain}`,
      `.tp-cover-text{text-align:center;padding:0 12%}`,
      `.tp-cover-title{font-family:${fontStack(heading.font, 'sans-serif')};font-size:${num(Math.max(22, heading.sizePt * 1.5))}pt;font-weight:700;line-height:1.4;letter-spacing:.08em;margin:0}`,
      `.tp-cover-rule{width:24mm;height:1px;background:${INK};opacity:.35;margin:6mm auto}`,
      `.tp-cover-author{font-size:12pt;color:${INK_2};letter-spacing:.2em;margin:0}`
    )
  }
  return rules.join('\n')
}

function userFontFaces(values: SettingsState['values'], userFonts: readonly FontInfo[]): string {
  const used = new Set<string>()
  for (const role of ['body', 'heading', 'quote'] as const) {
    used.add(values.typography[role].font.cjk)
    used.add(values.typography[role].font.latin)
  }
  return userFonts
    .filter((f) => f.source === 'user' && f.url && used.has(f.family))
    .map((f) => `@font-face{font-family:${quoteFamily(f.family)};src:url("${f.url}");font-display:block}`)
    .join('\n')
}

/**
 * 生成整份样式表。快速预览与正式排版共用：
 * - 保留原书样式：基础规则（普通优先级）→ 书内样式 → 用户显式修改的属性（!important）
 * - 统一排版：书内去冲突样式 → 全部用户规则（!important）
 */
export function buildStylesheet(input: StyleInput): string {
  const { values, explicit } = input.settings
  const unify = values.style.strategy === 'unify'
  const parts: string[] = []

  const faces = userFontFaces(values, input.userFonts)
  if (faces) parts.push(faces)

  const userRules = (['body', 'heading', 'quote'] as const)
    .map((role) => roleRules(role, values.typography[role], null, unify))
    .join('\n')

  const bookCss = input.chapters
    .map((ch) => (unify ? (ch.cssUnified ?? ch.css) : ch.css).join('\n'))
    .filter((css) => css.trim().length > 0)
    .join('\n')

  if (unify) {
    if (bookCss) parts.push(bookCss)
    // EPUB body is mapped to the chapter wrapper. In uniform mode the user's
    // margins define the text area. Preserve nested quote, list and table padding.
    parts.push('.tp-ch[data-ch]{padding:0!important;margin:0!important;width:auto!important;min-width:0!important;max-width:none!important}')
    parts.push(userRules)
  } else {
    parts.push(userRules)
    if (bookCss) parts.push(bookCss)
    const explicitRules = (['body', 'heading', 'quote'] as const)
      .map((role) => roleRules(role, values.typography[role], explicit, true))
      .filter((css) => css.length > 0)
      .join('\n')
    if (explicitRules) parts.push(explicitRules)
  }

  parts.push(staticRules(values, input))
  if (input.cover && input.cover !== 'none') parts.push(coverRules(values, input.cover === 'full'))
  if (input.mode === 'print') parts.push(pageRules(values, input.cover === 'full'))

  if (input.mode === 'quick') {
    const g = pageGeometry(values.page)
    // iframe 的高度由外部按内容高度设置；文档自身不滚动，避免出现滚动条
    parts.push(`html,body{overflow:hidden}`)
    parts.push(`body{width:${num(g.contentWidthPx, 2)}px;margin:0 auto}`)
  }

  return parts.join('\n').replace(/<\/style/gi, '<\\/style')
}

/** 本书当前设置引用到的用户字体编号（参与排版缓存键） */
export function usedUserFontIds(values: SettingsState['values'], userFonts: readonly FontInfo[]): string[] {
  const used = new Set<string>()
  for (const role of ['body', 'heading', 'quote'] as const) {
    used.add(values.typography[role].font.cjk)
    used.add(values.typography[role].font.latin)
  }
  return userFonts.filter((f) => f.source === 'user' && used.has(f.family)).map((f) => `${f.id}@${f.filePath ?? ''}`)
}
