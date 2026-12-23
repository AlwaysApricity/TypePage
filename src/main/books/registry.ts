import type { BookResource } from './parsed'
import type { BookSummary, ChapterContent } from '@shared/types'

/** 已打开并解析完成的一本书；资源只存在内存里，不落临时文件 */
export interface LoadedBook {
  bookId: string
  /** 拖入且拿不到路径的文件为 null */
  filePath: string | null
  fileName: string
  fileSize: number
  summary: BookSummary
  chapters: ChapterContent[]
  resources: Map<string, BookResource>
  /** TXT 原始字节（不超过 64 MB 时保留），用于切换编码或段落整理后重新解析 */
  rawBytes?: Uint8Array
  /** 统一排版时去掉冲突内联样式后的章节 HTML 缓存 */
  unifiedHtml: Map<number, string>
}

const books = new Map<string, LoadedBook>()

export function registerBook(book: LoadedBook): void {
  books.set(book.bookId, book)
}

export function getBook(bookId: string): LoadedBook | undefined {
  return books.get(bookId)
}

export function closeBook(bookId: string): boolean {
  return books.delete(bookId)
}

export function closeAllBooks(): void {
  books.clear()
}
