/**
 * 书籍、版式与排版任务的核心类型。
 * 主进程、preload 与渲染进程共用，所有跨进程载荷都以这里的类型为准。
 */

import type { BookFormat } from './formats'
export type { BookFormat }

export type TxtEncoding = 'auto' | 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be'

export interface TxtOptions {
  /** 编码；auto 表示自动探测 */
  encoding: TxtEncoding
  /** 段落整理：把硬换行合并成自然段 */
  mergeLines: boolean
  /** 识别「第X章」「序言」「Chapter 1」等标题 */
  detectHeadings: boolean
}

export type CoverTheme = 'pine' | 'linen' | 'ink'
export type CoverChoice = 'original' | CoverTheme | 'image'

export type BookEdit =
  | { kind: 'chapter'; index: number; html: string }
  | { kind: 'details'; title: string; author: string; cover: CoverChoice; image?: string }
  | { kind: 'reset' }

export interface BookMetadata {
  coverTheme?: CoverTheme
  title: string
  author?: string
  language?: string
  publisher?: string
  description?: string
  /** 封面在资源表中的路径 */
  coverPath?: string
}

export interface TocItem {
  id: string
  title: string
  /** 对应章节下标；无法对应到章节时为 -1 */
  chapterIndex: number
  /** 章内锚点（已带章节前缀） */
  anchor?: string
  depth: number
  children: TocItem[]
}

export interface ChapterSummary {
  index: number
  /** 章节容器在文档中的 id，例如 tp-ch-3 */
  id: string
  title: string
  /** 书内原始路径 */
  href: string
  wordCount: number
  charCount: number
  blockCount: number
}

export interface BookWarning {
  code: string
  message: string
}

export interface TxtSourceInfo {
  options: TxtOptions
  detectedEncoding: string
  /** 探测结果是否确定；不确定时提示用户手动选择 */
  confident: boolean
}

export interface BookSummary {
  bookId: string
  format: BookFormat
  filePath: string
  fileName: string
  fileSize: number
  metadata: BookMetadata
  toc: TocItem[]
  chapters: ChapterSummary[]
  totalWords: number
  totalChars: number
  /** 内容指纹，参与排版缓存键 */
  fingerprint: string
  warnings: BookWarning[]
  txt?: TxtSourceInfo
  isSample?: boolean
  draft?: { chapters: number[]; cover: CoverChoice; originalCover?: string }
}

export interface ChapterContent {
  index: number
  title: string
  /** 形如 <section class="tp-ch" data-ch="3" id="tp-ch-3">…</section> */
  html: string
  /** 该章适用的书内样式（已清洗并限定作用域），保留原书样式时使用 */
  css: string[]
  /** 同一批样式去掉字体、字号、行距、颜色、对齐、缩进、边距等冲突声明后的版本，统一排版时使用 */
  cssUnified?: string[]
  /** 章节开头的纯文本（首个标题或首个段落的前 40 个字符），用于在 PDF 中定位章节起始页 */
  lead: string
}

export type TextAlign = 'left' | 'center' | 'right' | 'justify'

export interface FontPair {
  /** 中文字体族名 */
  cjk: string
  /** 西文字体族名 */
  latin: string
}

export interface TextStyle {
  font: FontPair
  sizePt: number
  /** 字重 100–900 */
  weight: number
  italic: boolean
  align: TextAlign
  lineHeight: number
  letterSpacingEm: number
  /** 首行缩进，单位为字符 */
  indentChars: number
  spaceBeforePt: number
  spaceAfterPt: number
}

export interface TypographySettings {
  body: TextStyle
  heading: TextStyle
  quote: TextStyle
}

export type PaperId = 'A4' | 'A5' | 'B5' | 'custom'

export interface Margins {
  top: number
  right: number
  bottom: number
  left: number
}

export interface PageSettings {
  paper: PaperId
  /** 纵向时的宽高，单位毫米；横向时渲染层负责交换 */
  widthMm: number
  heightMm: number
  orientation: 'portrait' | 'landscape'
  margins: Margins
  /** 四边联动 */
  linked: boolean
  /** 装订留白，叠加在左侧边距上 */
  gutterMm: number
}

export type RunningField = 'title' | 'author' | 'pageNumber' | 'totalPages'

export interface RunningLine {
  enabled: boolean
  fields: RunningField[]
  align: 'left' | 'center' | 'right'
}

export interface RunningSettings {
  header: RunningLine
  footer: RunningLine
}

/** keep：保留原书样式；unify：统一排版 */
export type StyleStrategy = 'keep' | 'unify'

export interface StyleSettings {
  strategy: StyleStrategy
  /** 每章另起一页 */
  chapterBreak: boolean
  imageCenter: boolean
  /** 图片最大宽度，百分比 */
  imageMaxWidthPct: number
  showCover: boolean
}

export interface TypesetSettings {
  typography: TypographySettings
  page: PageSettings
  style: StyleSettings
  running: RunningSettings
}

/**
 * 版式状态：数值 + 用户主动修改过的属性路径。
 * 保留原书样式时，只有 explicit 中的属性才会覆盖书内样式。
 */
export interface SettingsState {
  values: TypesetSettings
  explicit: string[]
}

export interface Preset {
  id: string
  name: string
  builtin: boolean
  description?: string
  settings: TypesetSettings
  /** 应用模板后应视为「用户主动修改」的属性路径；缺省时按模板覆盖的全部文字与样式路径处理 */
  explicit?: string[]
}

export interface FontInfo {
  /** sys:<族名> 或 user:<编号> */
  id: string
  /** CSS 中使用的族名 */
  family: string
  /** 界面显示名，优先中文名 */
  displayName: string
  /** 中英文别名，用于搜索 */
  names: string[]
  source: 'system' | 'user'
  /** 用户字体的读取地址（typepage://font/<id>） */
  url?: string
  filePath?: string
}

export interface TypesetRequest {
  bookId: string
  /** 单调递增的版本号；晚到的旧版本结果会被丢弃 */
  version: number
  settings: SettingsState
}

export interface TypesetResult {
  version: number
  /** 缓存键：书籍指纹 + 版式 + 字体 */
  key: string
  /** PDF 内容的 SHA-256，导出时用于确认保存的就是预览的那一份 */
  checksum: string
  bytes: Uint8Array
  elapsedMs: number
  warnings: string[]
}

export type ExportResult =
  | { canceled: true }
  | { canceled: false; filePath: string; bytes: number; checksum: string; version: number }

export interface RecentFile {
  path: string
  title: string
  format: BookFormat
  lastOpened: number
  exists: boolean
}

export interface AppInfo {
  version: string
  platform: 'win32' | 'darwin' | 'linux'
  arch: string
  electron: string
  chrome: string
  isPackaged: boolean
}

export interface ProgressEvent {
  stage: string
  message: string
  percent?: number
}

export type MenuAction =
  | 'open'
  | 'openSample'
  | 'batch'
  | 'export'
  | 'undo'
  | 'redo'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'fitWidth'
  | 'fitPage'
  | 'quickPreview'
  | 'pdfPreview'
  | 'toggleToc'
  | 'closeBook'
  | 'about'
