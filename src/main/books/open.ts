import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'
import { LIMITS } from '@shared/constants'
import type { BookFormat, BookSummary, ChapterContent, ProgressEvent, TxtOptions } from '@shared/types'
import { BookError } from './errors'
import { closeAllBooks, registerBook, type LoadedBook } from './registry'

export const DEFAULT_TXT_OPTIONS: TxtOptions = { encoding: 'auto', mergeLines: true, detectHeadings: true }

/** TXT 原始字节的保留上限；超过后重新解析时从磁盘重读 */
const KEEP_RAW_BYTES = 64 * 1024 * 1024

interface WorkerRequest {
  bookId: string
  fileName: string
  format: BookFormat
  bytes: Uint8Array
  txtOptions?: TxtOptions
}

type ParsedSummary = Omit<BookSummary, 'bookId' | 'filePath' | 'fileName' | 'fileSize'>

type WorkerResponse =
  | { id: number; type: 'done'; summary: ParsedSummary; chapters: ChapterContent[]; resources: Array<[string, string, Uint8Array]> }
  | { id: number; type: 'error'; code: string; message: string; detail?: string }

interface Pending {
  resolve: (response: Extract<WorkerResponse, { type: 'done' }>) => void
  reject: (error: Error) => void
}

export type ProgressHandler = (event: ProgressEvent) => void

export function detectFormat(fileName: string, bytes: Uint8Array): BookFormat {
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.txt') return 'txt'
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'epub'
  throw new BookError('UNSUPPORTED_FORMAT', '不支持的文件格式，请选择 EPUB 或 TXT 文件')
}

/**
 * 打开书籍：读文件 → 交给独立解析进程 → 注册到书籍表。
 * 解析期间主进程保持响应；cancel() 会直接结束解析进程。
 */
export class BookOpener {
  private worker: UtilityProcess | null = null
  private readonly pending = new Map<number, Pending>()
  private seq = 0

  async openFile(filePath: string, onProgress?: ProgressHandler): Promise<LoadedBook> {
    const resolved = path.resolve(filePath)
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(resolved)
    } catch {
      throw new BookError('IO', '找不到这个文件，可能已被移动或删除')
    }
    if (!info.isFile()) throw new BookError('IO', '这不是一个文件')
    if (info.size === 0) throw new BookError('EMPTY', '文件是空的，没有可排版的内容')
    if (info.size > LIMITS.maxFileBytes) throw new BookError('TOO_LARGE', '文件超过 256 MB，超出首版上限')
    onProgress?.({ stage: 'read', message: '正在读取文件…', percent: 5 })
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await readFile(resolved))
    } catch (error) {
      throw new BookError('IO', '无法读取文件，可能被其他程序占用或没有访问权限', String(error))
    }
    return this.parse(path.basename(resolved), bytes, resolved, info.size, undefined, onProgress)
  }

  async openBytes(fileName: string, bytes: Uint8Array, onProgress?: ProgressHandler): Promise<LoadedBook> {
    if (bytes.length === 0) throw new BookError('EMPTY', '文件是空的，没有可排版的内容')
    if (bytes.length > LIMITS.maxFileBytes) throw new BookError('TOO_LARGE', '文件超过 256 MB，超出首版上限')
    return this.parse(fileName, bytes, null, bytes.length, undefined, onProgress)
  }

  /** 切换编码或段落整理后重新解析同一份文本 */
  async reparse(book: LoadedBook, options: TxtOptions, onProgress?: ProgressHandler): Promise<LoadedBook> {
    let bytes = book.rawBytes
    if (!bytes) {
      if (!book.filePath) throw new BookError('IO', '找不到原始文本，无法重新解析')
      try {
        bytes = new Uint8Array(await readFile(book.filePath))
      } catch (error) {
        throw new BookError('IO', '无法重新读取原始文本', String(error))
      }
    }
    return this.parse(book.fileName, bytes, book.filePath, book.fileSize, options, onProgress)
  }

  private async parse(
    fileName: string,
    bytes: Uint8Array,
    filePath: string | null,
    fileSize: number,
    txtOptions: TxtOptions | undefined,
    onProgress?: ProgressHandler
  ): Promise<LoadedBook> {
    const format = detectFormat(fileName, bytes)
    const bookId = randomUUID().replace(/-/g, '')
    onProgress?.({ stage: 'parse', message: format === 'epub' ? '正在解析 EPUB…' : '正在整理文本…', percent: 25 })
    const result = await this.run({ bookId, fileName, format, bytes, txtOptions })
    onProgress?.({ stage: 'index', message: '正在载入章节…', percent: 85 })
    const summary: BookSummary = { bookId, filePath: filePath ?? '', fileName, fileSize, ...result.summary, format }
    const book: LoadedBook = {
      bookId,
      filePath,
      fileName,
      fileSize,
      summary,
      chapters: result.chapters,
      resources: new Map(result.resources.map(([resourcePath, mime, data]) => [resourcePath, { mime, bytes: data }])),
      rawBytes: format === 'txt' && bytes.length <= KEEP_RAW_BYTES ? bytes : undefined,
      unifiedHtml: new Map()
    }
    closeAllBooks()
    registerBook(book)
    onProgress?.({ stage: 'done', message: '导入完成', percent: 100 })
    return book
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker
    // 开发和打包后都从主入口旁启动。ASAR 中的相对 chunks 和外部依赖需保留同一解析根。
    const child = utilityProcess.fork(path.join(__dirname, 'book-worker.js'), [], { serviceName: 'typepage-book-parser' })
    child.on('message', (message) => this.handle(message as WorkerResponse))
    child.on('exit', (code) => {
      // 取消后立刻换书，旧进程可能晚于新进程退出。
      if (this.worker !== child) return
      this.worker = null
      this.rejectAll(new BookError('INTERNAL', '书籍解析进程意外退出', `exit code ${code}`))
    })
    this.worker = child
    return child
  }

  private handle(message: WorkerResponse): void {
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    if (message.type === 'done') {
      pending.resolve(message)
    } else {
      pending.reject(new BookError(message.code as BookError['code'], message.message, message.detail))
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
  }

  private run(request: WorkerRequest): Promise<Extract<WorkerResponse, { type: 'done' }>> {
    return new Promise((resolve, reject) => {
      const id = ++this.seq
      this.pending.set(id, { resolve, reject })
      this.ensureWorker().postMessage({ id, ...request })
    })
  }

  /** 取消正在进行的导入：结束解析进程并让对应的调用以「已取消」结束 */
  cancel(): void {
    if (this.worker) {
      this.worker.kill()
      this.worker = null
    }
    this.rejectAll(new BookError('CANCELED', '已取消导入'))
  }

  dispose(): void {
    if (this.worker) {
      this.worker.kill()
      this.worker = null
    }
    this.pending.clear()
  }
}
