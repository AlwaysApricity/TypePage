/*
 * 书籍解析进程（Electron utilityProcess）。
 * 解析可能耗时较久，放到独立进程里做，主进程与界面不会被阻塞，也便于真正取消。
 */
import type { BookFormat, TxtOptions } from '@shared/types'
import { BookError, isBookError } from './books/errors'
import type { ParseContext, ParsedBook } from './books/parsed'
import { parseEpub } from './books/epub'
import { parseKindle } from './books/kindle'
import { parseTxt } from './books/txt'

interface ParseRequest {
  id: number
  bookId: string
  fileName: string
  format: BookFormat
  bytes: Uint8Array
  txtOptions?: TxtOptions
}

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

const port = (process as unknown as { parentPort: ParentPort }).parentPort

const DEFAULT_TXT_OPTIONS: TxtOptions = { encoding: 'auto', mergeLines: true, detectHeadings: true }

function toMessage(id: number, parsed: ParsedBook): unknown {
  return {
    id,
    type: 'done',
    summary: parsed.summary,
    chapters: parsed.chapters,
    resources: [...parsed.resources].map(([path, resource]) => [path, resource.mime, resource.bytes])
  }
}

port.on('message', async (event) => {
  const request = event.data as ParseRequest
  const ctx: ParseContext = { bookId: request.bookId, fileName: request.fileName }
  try {
    let parsed: ParsedBook
    switch (request.format) {
      case 'epub':
        parsed = parseEpub(request.bytes, ctx)
        break
      case 'txt':
        parsed = parseTxt(request.bytes, ctx, request.txtOptions ?? DEFAULT_TXT_OPTIONS)
        break
      case 'mobi':
      case 'azw3':
        parsed = await parseKindle(request.bytes, ctx, request.format)
        break
    }
    port.postMessage(toMessage(request.id, parsed))
  } catch (error) {
    if (isBookError(error)) {
      port.postMessage({ id: request.id, type: 'error', code: error.code, message: error.message, detail: error.detail })
    } else {
      const message = error instanceof Error ? error.message : String(error)
      port.postMessage({
        id: request.id,
        type: 'error',
        code: new BookError('INTERNAL', message).code,
        message: `解析失败：${message}`
      })
    }
  }
})
