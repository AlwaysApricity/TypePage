import { EventEmitter } from 'node:events'
import { link, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BatchEvent, BatchRequest, BatchStage } from '@shared/batch'
import { makeSettingsState } from '@shared/settings/defaults'
import { BatchEngine } from '../../src/main/batch'
import { BookDraft } from '../../src/main/books/drafts'
import { BookOpener, DEFAULT_TXT_OPTIONS } from '../../src/main/books/open'
import type { ParseContext } from '../../src/main/books/parsed'
import { closeAllBooks, getBook } from '../../src/main/books/registry'
import { parseTxt } from '../../src/main/books/txt'

// 只模拟 Electron 进程与窗口。保留实际文本解析、草稿、排版文档、PDF 后处理及磁盘写入。
const electron = vi.hoisted(() => ({
  fork: vi.fn(), created: vi.fn(), destroyed: vi.fn(), killed: vi.fn(),
  print: vi.fn<() => Promise<Buffer>>(), load: vi.fn<(url: string) => void>()
}))
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, link: vi.fn(fs.link) }
})
vi.mock('electron', () => ({
  utilityProcess: { fork: electron.fork },
  BrowserWindow: class {
    constructor() { electron.created() }
    webContents = {
      on: vi.fn(), setWindowOpenHandler: vi.fn(),
      printToPDF: electron.print,
      executeJavaScript: async () => JSON.stringify({ ready: true, fonts: [], missingImages: [] })
    }
    on() {}
    loadURL = async (url: string) => electron.load(url)
    isDestroyed = () => false
    destroy = electron.destroyed
  }
}))

describe('批量排版后台', () => {
  let work: string
  let out: string
  let input: string
  let drafts: string
  let batch: BatchEngine
  let events: BatchEvent[]
  let ids: string[]
  let documents: string[]
  let pdf: Buffer

  function request(paths: string[] = [input]): BatchRequest {
    return { runId: 'test', paths, directory: out, settings: makeSettingsState(), useDrafts: false }
  }

  beforeEach(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'typepage-batch-'))
    out = path.join(work, '输出')
    drafts = path.join(work, 'drafts')
    input = path.join(work, '样书.txt')
    await mkdir(out)
    await writeFile(input, '这里是原书内容。')
    const doc = await PDFDocument.create()
    doc.addPage()
    pdf = Buffer.from(await doc.save())

    events = []
    ids = []
    documents = []
    batch = new BatchEngine(e => events.push(e), drafts)
    electron.fork.mockImplementation(() => {
      const child = new EventEmitter()
      return Object.assign(child, {
        kill: electron.killed,
        postMessage: (data: ParseContext & { id: number; bytes: Uint8Array }) => {
          ids.push(data.bookId)
          if (data.fileName === '阻塞.txt') return
          const parsed = parseTxt(data.bytes, data, DEFAULT_TXT_OPTIONS)
          parsed.summary.warnings.push({ code: 'TEST', message: '提示' })
          child.emit('message', { id: data.id, type: 'done', ...parsed, resources: [] })
        }
      })
    })
    electron.load.mockImplementation(url => {
      if (url === 'about:blank') return
      documents.push(batch.getDocument(new URL(url).pathname.slice(1)) ?? '')
    })
    electron.print.mockResolvedValue(pdf)
  })

  afterEach(async () => {
    batch.dispose()
    closeAllBooks()
    vi.resetAllMocks()
    await rm(work, { recursive: true, force: true, maxRetries: 3 })
  })

  it('统一设置在开始时快照，依次排版并保留重名文件，失败不阻塞后续书籍', async () => {
    const folder = path.join(work, '第二本')
    const second = path.join(folder, '样书.txt')
    const missing = path.join(work, '不存在.txt')
    const existing = path.join(out, '样书.pdf')
    await mkdir(folder)
    await writeFile(second, '这是第二本。')
    await writeFile(existing, '不可覆盖')
    const req = request([input, missing, second])
    req.settings.values.typography.body.sizePt = 17
    const operation = batch.run(req)
    req.settings.values.typography.body.sizePt = 19
    await operation

    expect(events.filter(e => e.percent === 100).map(e => e.stage)).toEqual(['done', 'failed', 'done'])
    expect(events.find(e => e.path === missing)?.stage).toBe('reading')
    expect(events.filter(e => e.stage === 'done').map(e => path.basename(e.outputPath!)))
      .toEqual(['样书 (2).pdf', '样书 (3).pdf'])
    expect(events.filter(e => e.stage === 'done').every(e => !!e.bytes && e.warnings?.includes('提示'))).toBe(true)
    expect(events.filter(e => e.path === input).map(e => e.percent)).toEqual([3, 12, 23, 30, 60, 84, 95, 100])
    expect(documents).toHaveLength(4)
    expect(documents[0]).toContain('这里是原书内容。')
    expect(documents[2]).toContain('这是第二本。')
    expect(documents.every(html => html.includes('font-size:17pt'))).toBe(true)
    expect(await readFile(existing, 'utf8')).toBe('不可覆盖')
    expect(await readFile(input, 'utf8')).toBe('这里是原书内容。')
    expect(await readdir(out)).toHaveLength(3)
    expect(electron.created).toHaveBeenCalledOnce()
    expect(electron.killed).toHaveBeenCalledOnce()
    expect(electron.destroyed).toHaveBeenCalledOnce()
    expect(ids.map(getBook)).toEqual([undefined, undefined])
  })

  it('单书与批量独立，草稿按选项读取且不改变输出文件名', async () => {
    const foreground = new BookOpener()
    const original = await foreground.openFile(input)
    const draft = new BookDraft(original, drafts)
    await draft.edit({ kind: 'details', title: '改过的书名', author: '作者', cover: 'pine' })
    await draft.edit({ kind: 'chapter', index: 0, html: '<section class="tp-ch" data-ch="0"><p>改过的正文</p></section>' })
    await batch.run({ ...request(), useDrafts: true })
    expect(documents[0]).toContain('改过的正文')
    const edited = await PDFDocument.load(await readFile(path.join(out, '样书.pdf')))
    expect(edited.getTitle()).toBe('改过的书名')
    expect(edited.getAuthor()).toBe('作者')
    await batch.run(request())
    expect(documents[2]).toContain('这里是原书内容。')
    expect(documents[2]).not.toContain('改过的正文')
    expect(getBook(original.bookId)).toBe(original)
    foreground.dispose()
    expect(getBook(original.bookId)).toBeUndefined()
  })

  it('拒绝重入，解析中取消释放 worker，下一批可正常启动', async () => {
    const hanging = path.join(work, '阻塞.txt')
    await writeFile(hanging, '未返回的响应')
    const running = batch.run(request([hanging, input]))
    await vi.waitFor(() => expect(ids).toHaveLength(1))
    await expect(batch.run(request())).rejects.toThrow('已有批量任务正在运行')
    batch.cancel()
    await running
    expect(batch.running).toBe(false)
    expect(electron.killed).toHaveBeenCalledOnce()
    expect(events.at(-1)?.stage).toBe('canceled')
    expect(await readdir(out)).toEqual([])
    await batch.run(request())
    expect(events.at(-1)?.stage).toBe('done')
  })

  it('正文打印返回晚于取消时不会再开封面窗口，也不会发布 PDF', async () => {
    let finish!: (value: Buffer) => void
    electron.print.mockReturnValueOnce(new Promise<Buffer>(resolve => { finish = resolve }))
    const pending = batch.run(request())
    await vi.waitFor(() => expect(electron.print).toHaveBeenCalledOnce())
    batch.dispose()
    await pending
    finish(pdf)
    await new Promise(resolve => setImmediate(resolve))
    expect(await readdir(out)).toEqual([])
    expect(events.at(-1)?.stage).toBe('canceled')
    expect(electron.created).toHaveBeenCalledOnce()
    expect(electron.destroyed).toHaveBeenCalledOnce()
  })

  it.each<BatchStage>(['reading', 'parsing', 'typesetting', 'printing', 'saving'])('%s 期间取消不遗留任务或临时文件', async stage => {
    batch = new BatchEngine(event => {
      events.push(event)
      if (event.stage === stage) batch.cancel()
    }, drafts)
    await batch.run(request([input, path.join(work, '下一本.txt')]))
    expect(events.at(-1)?.stage).toBe('canceled')
    expect(events.every(e => e.path === input)).toBe(true)
    expect(await readdir(out)).toEqual([])
    expect(ids.every(id => !getBook(id))).toBe(true)
  })

  it('写入失败返回友好提示，不暴露系统异常或写回原书', async () => {
    await batch.run({ ...request(), directory: input })
    expect(events.at(-1)).toMatchObject({ stage: 'failed', error: '写入 PDF 失败，请检查磁盘空间与文件夹权限后重试。' })
    expect(await readFile(input, 'utf8')).toBe('这里是原书内容。')
  })

  it('不支持硬链接的目标目录也不会覆盖同名文件', async () => {
    vi.mocked(link).mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOTSUP' }))
    await writeFile(path.join(out, '样书.pdf'), '保留')
    await batch.run(request())
    expect(events.at(-1)).toMatchObject({ stage: 'done', outputPath: path.join(out, '样书 (2).pdf') })
    expect(await readFile(path.join(out, '样书.pdf'), 'utf8')).toBe('保留')
    expect(await readdir(out)).toHaveLength(2)
  })

  it('发布前遇到其他程序刚创建的文件也会保留并重新编号', async () => {
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(link).mockImplementationOnce(async (temp, dest) => {
      await writeFile(dest, '其他程序', { flag: 'wx' })
      await fs.link(temp, dest)
    })
    await batch.run(request())
    expect(events.at(-1)).toMatchObject({ stage: 'done', outputPath: path.join(out, '样书 (2).pdf') })
    expect(await readFile(path.join(out, '样书.pdf'), 'utf8')).toBe('其他程序')
    expect(await readdir(out)).toHaveLength(2)
  })
})
