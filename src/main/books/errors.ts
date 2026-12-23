export type BookErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT'
  | 'DRM'
  | 'FIXED_LAYOUT'
  | 'TOO_LARGE'
  | 'EMPTY'
  | 'IO'
  | 'CANCELED'
  | 'INTERNAL'

/** 面向用户的书籍错误：message 为简体中文提示，detail 供日志与「详细信息」使用 */
export class BookError extends Error {
  readonly code: BookErrorCode
  readonly detail?: string

  constructor(code: BookErrorCode, message: string, detail?: string) {
    super(message)
    this.name = 'BookError'
    this.code = code
    this.detail = detail
  }
}

export function isBookError(value: unknown): value is BookError {
  return value instanceof BookError
}

/** 把任意异常转成可展示的中文提示 */
export function toUserMessage(error: unknown): string {
  if (isBookError(error)) return error.message
  if (error instanceof Error) return `处理失败：${error.message}`
  return '处理失败：未知错误'
}
