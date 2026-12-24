import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, open, rm } from 'node:fs/promises'
import path from 'node:path'
import type { BatchEvent, BatchPreviewRequest, BatchPreviewResult, BatchRequest, BatchStage } from '@shared/batch'
import { toSafeFileName } from '@shared/util/text'
import { BookDraft } from './books/drafts'
import { BookError } from './books/errors'
import { BookOpener, type ProgressHandler } from './books/open'
import type { LoadedBook } from './books/registry'
import { TypesetEngine, TypesetError } from './typeset/engine'

const WRITE_ERROR = '写入 PDF 失败，请检查磁盘空间与文件夹权限后重试。'
const NO_HARD_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EINVAL', 'EACCES'])

function outputStem(source: string): string {
  const clean = toSafeFileName(path.parse(source).name)
  // 为文件系统的单文件名长度限制和重名后缀预留余量。按码点截断，保留完整字符。
  let stem = ''
  let size = 0
  for (const character of clean) {
    size += Buffer.byteLength(character)
    if (size > 224) break
    stem += character
  }
  stem = stem.replace(/[\ud800-\udbff]$/, '').replace(/[. ]+$/, '')
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(stem) ? '_' + stem : stem
}

/** 写完临时文件再独占发布。NTFS/APFS 上硬链接是原子操作，外接盘可回退到独占复制。 */
async function saveUnique(
  source: string, directory: string, bytes: Uint8Array, signal: AbortSignal, nextSuffix: Map<string, number>
): Promise<string> {
  const stem = outputStem(source)
  const temp = path.join(directory, '.typepage-' + randomUUID() + '.tmp')
  const file = await open(temp, 'wx')
  try {
    try {
      await file.writeFile(bytes, { signal })
    } finally {
      await file.close()
    }
    let copy = false
    let n = nextSuffix.get(stem) ?? 1
    for (;;) {
      signal.throwIfAborted()
      const target = path.join(directory, stem + (n > 1 ? ' (' + n + ')' : '') + '.pdf')
      try {
        if (copy) {
          await copyFile(temp, target, constants.COPYFILE_EXCL)
        } else {
          await link(temp, target)
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST') {
          n++
          continue
        }
        if (!copy && code && NO_HARD_LINK.has(code)) {
          copy = true
          continue
        }
        throw error
      }
      // 发布完成后，即使此时用户点了取消，也应保留并标记这份 PDF 为成功。
      nextSuffix.set(stem, n + 1)
      return target
    }
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

interface Run {
  opener: BookOpener
  engine: TypesetEngine
  controller: AbortController
}

interface Preview extends Run {
  path: string
  useDrafts: boolean
  book: Promise<LoadedBook>
  version: number
}

function warningsFor(book: LoadedBook, warnings: string[]): string[] {
  return [...new Set([...book.summary.warnings.map(w => w.message), ...warnings])]
}

/**
 * 单批串行转换，独立于工作台。每次只持有一本书和它的 PDF，
 * 复用本批次的解析进程和打印窗口，向渲染端只传进度与结果路径。
 */
export class BatchEngine {
  private active?: Run
  private previewSession?: Preview

  constructor(private readonly emit: (event: BatchEvent) => void, private readonly draftsDir: string) {}

  get running(): boolean {
    return !!this.active
  }

  getDocument(id: string): string | undefined {
    return this.active?.engine.getDocument(id) ?? this.previewSession?.engine.getDocument(id)
  }

  private async openBook(run: Run, input: string, useDrafts: boolean, progress?: ProgressHandler): Promise<LoadedBook> {
    const book = await run.opener.openFile(input, progress)
    run.controller.signal.throwIfAborted()
    if (useDrafts) await new BookDraft(book, this.draftsDir).restore()
    run.controller.signal.throwIfAborted()
    return book
  }

  /** 试排只读一本书。调整版式期间共享解析任务和草稿，换书时销毁旧窗口和解析进程。 */
  async preview(request: BatchPreviewRequest): Promise<BatchPreviewResult> {
    if (this.active) throw new BookError('IO', '已有批量任务正在运行')
    const { path, useDrafts, settings } = structuredClone(request)
    if (this.previewSession?.path !== path || this.previewSession.useDrafts !== useDrafts) {
      this.closePreview()
      const run = {
        opener: new BookOpener(), engine: new TypesetEngine(() => {}), controller: new AbortController()
      }
      this.previewSession = { ...run, path, useDrafts, version: 0, book: this.openBook(run, path, useDrafts) }
    }
    const session = this.previewSession
    // 同一本书可连续提交多个请求。即便它们命中同一缓存，也只把最后一份 PDF 发送给界面。
    const version = ++session.version
    const checkCurrent = () => {
      if (session !== this.previewSession) throw new TypesetError('CANCELED', '排版已取消')
      if (version !== session.version) throw new TypesetError('SUPERSEDED', '排版结果已被更新的设置取代')
    }
    try {
      const book = await session.book
      checkCurrent()
      const pdf = await session.engine.request({ bookId: book.bookId, settings, version })
      checkCurrent()
      return { bytes: pdf.bytes, warnings: warningsFor(book, pdf.warnings) }
    } catch (error) {
      checkCurrent()
      this.closePreview() // 允许修复源文件后直接重试
      throw error
    }
  }

  closePreview(): void {
    const session = this.previewSession
    if (!session) return
    this.previewSession = undefined
    session.controller.abort()
    session.engine.dispose()
    session.opener.dispose()
  }

  async run(request: BatchRequest): Promise<void> {
    if (this.active) throw new BookError('INTERNAL', '已有批量任务正在运行')
    this.closePreview()
    const { runId, paths, settings, directory, useDrafts } = structuredClone(request)
    const opener = new BookOpener()
    const controller = new AbortController()
    const { signal } = controller
    const nextSuffix = new Map<string, number>()
    let source = ''
    const progress = (stage: BatchStage, percent: number) => {
      if (!signal.aborted) this.emit({ runId, path: source, stage, percent })
    }
    const engine = new TypesetEngine(({ stage }) => {
      if (stage === 'typeset:print') progress('printing', 60)
      if (stage === 'typeset:merge') progress('printing', 84)
    })
    const run = { opener, engine, controller }
    this.active = run
    try {
      for (const [index, input] of paths.entries()) {
        if (signal.aborted) break
        source = input
        let saving = false
        try {
          progress('reading', 3)
          signal.throwIfAborted()
          const book = await this.openBook(run, input, useDrafts, ({ stage }) => {
            if (stage === 'parse') progress('parsing', 12)
            if (stage === 'index') progress('parsing', 23)
          })
          signal.throwIfAborted()
          progress('typesetting', 30)
          signal.throwIfAborted()
          const pdf = await engine.request({ bookId: book.bookId, settings, version: index + 1 })
          progress('saving', 95)
          signal.throwIfAborted()
          saving = true
          const outputPath = await saveUnique(input, directory, pdf.bytes, signal, nextSuffix)
          const warnings = warningsFor(book, pdf.warnings)
          this.emit({ runId, path: input, stage: 'done', percent: 100, outputPath, bytes: pdf.bytes.byteLength, warnings })
        } catch (error) {
          if (signal.aborted) {
            this.emit({ runId, path: input, stage: 'canceled', percent: 0 })
            break
          }
          const message = error instanceof BookError || error instanceof TypesetError
            ? error.message : saving ? WRITE_ERROR : '生成 PDF 失败'
          this.emit({ runId, path: input, stage: 'failed', percent: 100, error: message })
        } finally {
          engine.clearCache()
          opener.release()
        }
      }
    } finally {
      this.active = undefined
      opener.dispose()
      engine.dispose()
    }
  }

  cancel(): void {
    const run = this.active
    if (!run || run.controller.signal.aborted) return
    run.controller.abort()
    run.opener.cancel()
    run.engine.dispose()
  }

  dispose(): void {
    this.closePreview()
    this.cancel()
  }
}
