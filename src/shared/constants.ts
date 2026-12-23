import type { PaperId } from './types'

/** 1 英寸 = 25.4 毫米；CSS 中 1 英寸 = 96px，PDF 中 1 英寸 = 72pt */
export const MM_PER_INCH = 25.4
export const PX_PER_INCH = 96
export const PT_PER_INCH = 72
export const PX_PER_MM = PX_PER_INCH / MM_PER_INCH
export const PT_PER_MM = PT_PER_INCH / MM_PER_INCH

export const PAPER_SIZES: Record<Exclude<PaperId, 'custom'>, { widthMm: number; heightMm: number; label: string }> = {
  A4: { widthMm: 210, heightMm: 297, label: 'A4' },
  A5: { widthMm: 148, heightMm: 210, label: 'A5' },
  B5: { widthMm: 176, heightMm: 250, label: 'B5' }
}

/** 导入与排版的各项上限 */
export const LIMITS = {
  /** 单个书籍文件最大 256 MB */
  maxFileBytes: 256 * 1024 * 1024,
  /** 压缩包内条目数上限 */
  maxZipEntries: 6000,
  /** 解压后总量上限 512 MB */
  maxUncompressedBytes: 512 * 1024 * 1024,
  /** 单个条目上限 96 MB */
  maxSingleEntryBytes: 96 * 1024 * 1024,
  /** 章节数上限 */
  maxChapters: 4000,
  /** 正文区域最小宽高（毫米） */
  minContentWidthMm: 40,
  minContentHeightMm: 50,
  /** 页眉、页脚各自需要的最小上下边距（毫米） */
  headerMinMarginMm: 15,
  footerMinMarginMm: 15,
  /** 纸张与边距的允许范围（毫米） */
  minPaperMm: 50,
  maxPaperMm: 500,
  maxMarginMm: 120,
  maxGutterMm: 60,
  /** 等待字体与图片就绪的上限 */
  readinessTimeoutMs: 90_000,
  /** 排版整体超时 */
  typesetTimeoutMs: 180_000
} as const

/** 字号等数值设置的范围，界面与校验共用 */
export const RANGES = {
  sizePt: { min: 8, max: 48, step: 0.5 },
  lineHeight: { min: 1.0, max: 3.0, step: 0.05 },
  letterSpacingEm: { min: -0.05, max: 0.3, step: 0.01 },
  indentChars: { min: 0, max: 4, step: 0.5 },
  spacePt: { min: 0, max: 36, step: 1 },
  weight: { min: 100, max: 900, step: 100 },
  imageMaxWidthPct: { min: 10, max: 100, step: 5 }
} as const

/** 预览时两端保留的画布留白（像素） */
export const CANVAS_PADDING_PX = 40

/** 停止调整后多久开始后台排版 */
export const TYPESET_DEBOUNCE_MS = 750

/** 超过这个字数的书不自动排版，等用户进入 PDF 预览或导出时再排 */
export const LONG_BOOK_WORDS = 120_000
