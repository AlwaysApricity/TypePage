import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookOpener, detectFormat } from '../../src/main/books/open'
import { closeAllBooks } from '../../src/main/books/registry'
import { AppStore, sanitizeState } from '../../src/main/store'
import { BOOK_FORMATS, formatFromFileName, isBookFormat } from '../../src/shared/formats'

const fork = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: {}, utilityProcess: { fork } }))

describe('书籍格式入口', () => {
  it('兼容大小写混合的扩展名及中文路径', () => {
    expect(formatFromFileName('D:\\书架\\旧书.第一卷.MoBi')).toBe('mobi')
    expect(formatFromFileName('/Users/书架/森の本.AZW3')).toBe('azw3')
    expect(formatFromFileName('sample.epub')).toBe('epub')
    expect(formatFromFileName('sample.TxT')).toBe('txt')
  })

  it('不把目录名、备份后缀、无扩展名和隐藏文件误判为书籍', () => {
    for (const name of ['mobi', '/books/.azw3', 'book.mobi.bak', 'books.epub/folder', 'x.kfx', 'empty.', '']) {
      expect(formatFromFileName(name)).toBeUndefined()
    }
    for (const value of [null, {}, 123, 'exe', 'MOBI', ['epub']]) expect(isBookFormat(value)).toBe(false)
  })

  it('无扩展名时识别 ZIP、PalmDB 类型及版本，坏记录偏移不会导致越界', () => {
    const bytes = Buffer.alloc(160).subarray(4)
    bytes.write('BOOKMOBI', 60)
    bytes.writeUInt32BE(90, 78)
    bytes.writeUInt32BE(6, 126)
    expect(detectFormat('book', bytes)).toBe('mobi')
    bytes.writeUInt32BE(8, 126)
    expect(detectFormat('book.bin', bytes)).toBe('azw3')
    expect(detectFormat('book.MOBI', bytes)).toBe('mobi')
    bytes.writeUInt32BE(0xffffffff, 78)
    expect(detectFormat('book', bytes)).toBe('mobi')
    expect(detectFormat('book', Buffer.from('PK'))).toBe('epub')
    expect(() => detectFormat('book', Buffer.from('x'))).toThrow(/EPUB、MOBI、AZW3 或 TXT/)
  })

  it('重启后保留全部支持的格式，并过滤无效的最近记录', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'typepage-recent-'))
    try {
      const state = sanitizeState({
        recent: ['epub', 'mobi', 'azw3', 'txt', 'bad'].map(format => ({
          path: path.join(dir, 'book.' + format), title: '试读', format
        }))
      })
      const store = new AppStore(dir)
      store.save(state)
      await store.flush()
      expect(new AppStore(dir).load().recent.map(item => item.format)).toEqual(BOOK_FORMATS)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

function mockWorker() {
  const child = Object.assign(new EventEmitter(), { kill: vi.fn(), postMessage: vi.fn() })
  fork.mockReturnValueOnce(child)
  return child
}

describe('Kindle 解析进程生命周期', () => {
  const bytes = new Uint8Array([1])
  let opener: BookOpener

  beforeEach(() => {
    vi.useFakeTimers()
    fork.mockReset()
    opener = new BookOpener()
  })
  afterEach(() => {
    opener.dispose()
    closeAllBooks()
    vi.useRealTimers()
  })

  it('90 秒超时后可以重试，旧进程延迟退出不影响新书', async () => {
    const first = mockWorker()
    const failed = expect(opener.openBytes('slow.MoBi', bytes)).rejects.toThrow('Kindle 电子书解析超时')
    vi.advanceTimersByTime(89_999)
    expect(first.kill).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await failed
    expect(first.kill).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)

    const second = mockWorker()
    const progress = vi.fn()
    const result = opener.openBytes('retry.AZW3', bytes, progress)
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: '正在解析 AZW3…' }))
    first.emit('exit', 1)
    second.emit('message', { id: 2, type: 'done', summary: {}, chapters: [], resources: [] })
    expect((await result).summary.format).toBe('azw3')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(100_000)
    expect(second.kill).not.toHaveBeenCalled()
  })

  it.each(['dispose', 'cancel'] as const)('%s 时结束进程并释放超时计时器', async action => {
    const child = mockWorker()
    const result = opener.openBytes('cancel.azw3', bytes)
    opener[action]()
    await expect(result).rejects.toMatchObject({ code: 'CANCELED' })
    expect(child.kill).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['message', 'exit', 'error', 'postMessage'])('%s 失败时释放超时计时器', async failure => {
    const child = mockWorker()
    if (failure === 'postMessage') child.postMessage.mockImplementationOnce(() => { throw new Error('failed') })
    const result = opener.openBytes('broken.mobi', bytes)
    if (failure === 'message') child.emit('message', { id: 1, type: 'error', code: 'CORRUPT', message: 'failed' })
    else if (failure !== 'postMessage') child.emit(failure, 1)
    await expect(result).rejects.toThrow(/failed|解析进程意外退出/)
    expect(vi.getTimerCount()).toBe(0)
  })
})
