/** 文本统计与字符判断，纯函数，主进程与渲染进程共用。 */

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/
const WORD_RE = /[A-Za-z0-9\u00c0-\u024f]+(?:['’\-][A-Za-z0-9\u00c0-\u024f]+)*/g

export function isCjkChar(ch: string): boolean {
  return CJK_RE.test(ch)
}

/** 字数：汉字与假名逐字计数，西文按单词计数。 */
export function countWords(text: string): number {
  let cjk = 0
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk++
  }
  const latin = text.match(WORD_RE)?.length ?? 0
  return cjk + latin
}

/** 去掉标签后的纯文本（用于字数统计与标题提取，输入必须已清洗）。 */
export function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
}

/** 把连续空白压成单个空格并去掉首尾空白 */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** 截断过长的书名，界面显示用 */
export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const keep = Math.max(2, Math.floor((max - 1) / 2))
  return `${text.slice(0, keep)}…${text.slice(text.length - keep)}`
}

/** 把任意字符串变成安全的文件名（Windows/macOS 通用），保留中文 */
export function toSafeFileName(name: string, fallback = '未命名'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!cleaned) return fallback
  // Windows 保留设备名
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) return `_${cleaned}`
  return cleaned.length > 120 ? cleaned.slice(0, 120).trim() : cleaned
}
