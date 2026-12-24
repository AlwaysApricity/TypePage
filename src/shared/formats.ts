/** 同时用于文件选择器、拖放、最近记录和解析入口。值也是不带点的文件扩展名。 */
export const BOOK_FORMATS = ['epub', 'mobi', 'azw3', 'txt'] as const
export type BookFormat = (typeof BOOK_FORMATS)[number]

export function isBookFormat(value: unknown): value is BookFormat {
  return BOOK_FORMATS.some(format => format === value)
}

/** 只识别文件名末尾的扩展名，文件内容由解析进程验证。 */
export function formatFromFileName(fileName: string): BookFormat | undefined {
  const dot = fileName.lastIndexOf('.')
  if (dot <= Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1) return undefined
  const extension = fileName.slice(dot + 1).toLowerCase()
  return isBookFormat(extension) ? extension : undefined
}
