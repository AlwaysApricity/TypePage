import type { BookSummary, ChapterContent } from '@shared/types'

/** 书籍资源（图片等），只存在于主进程内存，经 typepage://book/<bookId>/<path> 只读提供 */
export interface BookResource {
  bytes: Uint8Array
  mime: string
}

/** 解析结果：注册到书籍表之前的全部内容 */
export interface ParsedBook {
  /** BookSummary 中由解析器负责的字段；bookId / filePath / fileName / fileSize 由打开流程补齐 */
  summary: Omit<BookSummary, 'bookId' | 'filePath' | 'fileName' | 'fileSize'>
  chapters: ChapterContent[]
  /** 键为书根目录下的规范路径（/ 分隔、已百分号解码） */
  resources: Map<string, BookResource>
}

export interface ParseContext {
  /** 书籍编号，用于生成 typepage://book/<bookId>/<path> 资源地址 */
  bookId: string
  fileName: string
}
