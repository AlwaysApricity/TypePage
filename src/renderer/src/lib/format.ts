import type { FontInfo } from '@shared/types'

/** 跨平台字体别名：首选字体未安装时按顺序寻找替代（主要用于 Windows 字体名在 macOS 上的对应） */
const ALIASES: Record<string, string[]> = {
  SimSun: ['Songti SC', 'STSong', 'Noto Serif CJK SC', 'Source Han Serif SC', 'Noto Serif SC'],
  SimHei: ['Heiti SC', 'STHeiti', 'PingFang SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'Microsoft YaHei'],
  KaiTi: ['Kaiti SC', 'STKaiti', 'AR PL UKai CN'],
  FangSong: ['STFangsong', 'FangSong'],
  'Microsoft YaHei': ['PingFang SC', 'Heiti SC', 'Noto Sans CJK SC', 'Source Han Sans SC', 'Microsoft YaHei UI'],
  'Times New Roman': ['Times', 'Georgia', 'Cambria'],
  Arial: ['Helvetica Neue', 'Helvetica', 'Arial Unicode MS'],
  'Segoe UI': ['Helvetica Neue', 'Helvetica', 'Arial']
}

export interface FontStatus {
  /** ok：已安装；alias：未安装但有可用替代；missing：未安装 */
  status: 'ok' | 'alias' | 'missing'
  substitute?: string
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase()
}

/** 用族名或任一别名（中文名、英文名）判断字体是否可用 */
export function isFontAvailable(family: string, fonts: readonly FontInfo[]): boolean {
  const target = normalizeName(family)
  return fonts.some((font) => font.family.toLowerCase() === target || font.names.some((name) => normalizeName(name) === target))
}

export function fontStatus(family: string, fonts: readonly FontInfo[]): FontStatus {
  if (isFontAvailable(family, fonts)) return { status: 'ok' }
  const substitute = (ALIASES[family] ?? []).find((candidate) => isFontAvailable(candidate, fonts))
  return substitute ? { status: 'alias', substitute } : { status: 'missing' }
}

/** 找到可用的替代字体名；没有则返回 null */
export function findSubstitute(family: string, fonts: readonly FontInfo[]): string | null {
  const status = fontStatus(family, fonts)
  return status.status === 'alias' ? (status.substitute ?? null) : null
}

export function allFonts(list: { system: FontInfo[]; user: FontInfo[] }): FontInfo[] {
  return [...list.user, ...list.system]
}

/** 按中文名或英文名搜索 */
export function filterFonts(fonts: readonly FontInfo[], query: string): FontInfo[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...fonts]
  return fonts.filter(
    (font) => font.displayName.toLowerCase().includes(q) || font.family.toLowerCase().includes(q) || font.names.some((name) => name.toLowerCase().includes(q))
  )
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatCount(n: number): string {
  return n.toLocaleString('zh-CN')
}

/** 数值显示：去掉多余的 0 */
export function formatNumber(value: number, digits = 2): string {
  return String(Math.round(value * 10 ** digits) / 10 ** digits)
}
