import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { BrowserWindow, type PrintToPDFOptions } from 'electron'
import { LIMITS } from '@shared/constants'
import { normalizeSettings, pageGeometry } from '@shared/settings/validate'
import { usedUserFontIds } from '@shared/typeset/css'
import { buildTypesetDocument, type FontCheck } from '@shared/typeset/document'
import type { ProgressEvent, SettingsState, TypesetRequest, TypesetResult } from '@shared/types'
import { hashString, stableStringify } from '@shared/util/hash'
import { toResourceUrl } from '@shared/util/path'
import { getBook, type LoadedBook } from '../books/registry'
import { listUserFonts } from '../fonts'
import { finalizePdf } from './postprocess'
import { buildRunningTemplates } from './running'

/** 排版管线版本：样式或文档生成逻辑变化时递增，使旧缓存失效 */
const ENGINE_VERSION = 1

export type TypesetErrorCode = 'SUPERSEDED' | 'CANCELED' | 'FAILED' | 'TIMEOUT' | 'NO_BOOK'

export class TypesetError extends Error {
  readonly code: TypesetErrorCode
  readonly detail?: string

  constructor(code: TypesetErrorCode, message: string, detail?: string) {
    super(message)
    this.name = 'TypesetError'
    this.code = code
    this.detail = detail
  }
}

interface Cached {
  bookId: string
  key: string
  bytes: Uint8Array
  checksum: string
  warnings: string[]
  elapsedMs: number
}

interface Waiter {
  request: TypesetRequest
  key: string
  resolve: (result: TypesetResult) => void
  reject: (error: Error) => void
}

interface ReadinessState {
  ready: boolean
  missingImages: string[]
  fonts: Array<{ role: string; family: string; applied: boolean }>
  error: string | null
}

const ROLE_LABELS = { body: '正文', heading: '章标题', quote: '引用' } as const

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TypesetError('TIMEOUT', message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function fontChecks(settings: SettingsState): FontCheck[] {
  const checks: FontCheck[] = []
  for (const role of ['body', 'heading', 'quote'] as const) {
    const pair = settings.values.typography[role].font
    checks.push({ role: `${ROLE_LABELS[role]}（中文）`, family: pair.cjk })
    if (pair.latin !== pair.cjk) checks.push({ role: `${ROLE_LABELS[role]}（西文）`, family: pair.latin })
  }
  return checks
}

function coverUrl(book: LoadedBook): string | undefined {
  const coverPath = book.summary.metadata.coverPath
  return coverPath ? toResourceUrl(book.bookId, coverPath) : undefined
}

/**
 * 排版引擎：用一个隐藏的隔离窗口加载整本书的 HTML，调用 Chromium 的 printToPDF 生成文本型 PDF。
 * - 同一时刻只跑一个任务；新请求到来时排队中的旧请求被取代，完成后的旧结果直接丢弃。
 * - 只保留最新一份 PDF，导出时保存的就是预览用的同一份数据。
 */
export class TypesetEngine {
  private win: BrowserWindow | null = null
  private readonly docs = new Map<string, string>()
  private cached: Cached | null = null
  private latest: { request: TypesetRequest; key: string } | null = null
  private waiters: Waiter[] = []
  private active: Promise<unknown> | null = null
  private cancelled = false
  private generation = 0

  constructor(private readonly emit: (event: ProgressEvent) => void) {}

  /** 提交一次排版请求；结果是缓存键与当前最新请求一致的那一份 */
  request(request: TypesetRequest): Promise<TypesetResult> {
    const key = this.keyOf(request)
    if (key === null) return Promise.reject(new TypesetError('NO_BOOK', '书籍已关闭，无法排版'))
    this.latest = { request, key }
    this.cancelled = false
    if (this.cached && this.cached.bookId === request.bookId && this.cached.key === key) {
      return Promise.resolve(this.toResult(this.cached, request.version))
    }
    return new Promise<TypesetResult>((resolve, reject) => {
      this.waiters.push({ request, key, resolve, reject })
      this.pump()
    })
  }

  /** 仅允许写出渲染端已经收到的那一份 PDF，文件对话框关闭后再次核对。 */
  exportReady(request: TypesetRequest & { checksum: string }): TypesetResult {
    const cached = this.cached
    if (!cached || cached.bookId !== request.bookId || cached.checksum !== request.checksum ||
        this.latest?.request.version !== request.version || this.latest.key !== cached.key ||
        this.keyOf(request) !== cached.key) {
      throw new TypesetError('SUPERSEDED', '书籍或版式已更改，请重新确认预览并导出')
    }
    return this.toResult(cached, request.version)
  }

  /** 取消排队中的请求；正在进行的任务完成后结果会被丢弃 */
  cancel(): void {
    this.cancelled = true
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.reject(new TypesetError('CANCELED', '排版已取消'))
  }

  /** 关闭书籍时释放缓存的 PDF */
  clearCache(): void {
    this.cached = null
    this.latest = null
    this.cancel()
  }

  /** 供 typepage://typeset/<id> 协议读取本次任务的 HTML */
  getDocument(id: string): string | undefined {
    return this.docs.get(id)
  }

  dispose(): void {
    this.generation++
    this.clearCache()
    this.docs.clear()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
  }

  private keyOf(request: TypesetRequest): string | null {
    const book = getBook(request.bookId)
    if (!book) return null
    const { values } = normalizeSettings(request.settings.values)
    const fonts = usedUserFontIds(values, listUserFonts())
    return hashString(
      stableStringify({
        engine: ENGINE_VERSION,
        bookId: book.bookId,
        fingerprint: book.summary.fingerprint,
        values,
        explicit: [...request.settings.explicit].sort(),
        fonts
      })
    )
  }

  private toResult(cached: Cached, version: number): TypesetResult {
    return { version, key: cached.key, checksum: cached.checksum, bytes: cached.bytes, elapsedMs: cached.elapsedMs, warnings: cached.warnings }
  }

  private pump(): void {
    if (this.active || this.waiters.length === 0) return
    const newest = this.waiters[this.waiters.length - 1]!
    const key = newest.key
    const job = this.run(newest.request, key)
    this.active = job
    void job.then(
      (result) => this.settle(result, key, null),
      (error: unknown) => this.settle(null, key, error instanceof Error ? error : new Error(String(error)))
    )
  }

  private settle(result: Cached | null, key: string, error: Error | null): void {
    this.active = null
    const latestKey = this.latest?.key ?? null
    const accepted = result !== null && !this.cancelled && result.key === latestKey
    if (accepted) this.cached = result
    const remaining: Waiter[] = []
    for (const waiter of this.waiters) {
      if (accepted && waiter.key === key) {
        waiter.resolve(this.toResult(result!, waiter.request.version))
      } else if (error && waiter.key === key) {
        waiter.reject(error)
      } else if (waiter.key === latestKey && !this.cancelled) {
        remaining.push(waiter)
      } else {
        waiter.reject(new TypesetError(this.cancelled ? 'CANCELED' : 'SUPERSEDED', this.cancelled ? '排版已取消' : '排版结果已被更新的设置取代'))
      }
    }
    this.waiters = remaining
    this.pump()
  }

  private async run(request: TypesetRequest, key: string): Promise<Cached> {
    // 已发出的打印调用可能在销毁窗口后才返回。旧任务不能重新创建封面窗口。
    const generation = this.generation
    const checkActive = () => {
      if (generation !== this.generation) throw new TypesetError('CANCELED', '排版已取消')
    }
    const book = getBook(request.bookId)
    if (!book) throw new TypesetError('NO_BOOK', '书籍已关闭，无法排版')
    const started = Date.now()
    const { values } = normalizeSettings(request.settings.values)
    const settings: SettingsState = { values, explicit: [...new Set(request.settings.explicit)] }
    const userFonts = listUserFonts()
    const showCover = values.style.showCover
    const geometry = pageGeometry(values.page)
    const warnings: string[] = []
    const nonce = (): string => randomBytes(16).toString('hex')
    const common = { metadata: book.summary.metadata, chapters: book.chapters, settings, userFonts }

    this.emit({ stage: 'typeset:build', message: '正在生成版式…' })
    checkActive()
    const bodyId = randomUUID()
    this.docs.set(bodyId, buildTypesetDocument({ ...common, nonce: nonce(), cover: showCover ? 'slot' : 'none', fontsToVerify: fontChecks(settings) }))
    let bytes: Uint8Array
    try {
      const state = await this.load(bodyId)
      checkActive()
      this.emit({ stage: 'typeset:print', message: '正在生成 PDF…' })
      checkActive()
      const body = await this.print(buildRunningTemplates(values.running, book.summary.metadata, geometry))
      checkActive()
      let cover: Uint8Array | null = null
      if (showCover) {
        const coverId = randomUUID()
        this.docs.set(coverId, buildTypesetDocument({ ...common, nonce: nonce(), cover: 'full', coverUrl: coverUrl(book) }))
        try {
          await this.load(coverId)
          checkActive()
          cover = await this.print(null)
          checkActive()
        } finally {
          this.docs.delete(coverId)
        }
      }
      this.emit({ stage: 'typeset:merge', message: '正在整理 PDF…' })
      checkActive()
      bytes = await finalizePdf(body, cover, {
        widthPt: geometry.widthPt,
        heightPt: geometry.heightPt,
        title: book.summary.metadata.title || book.fileName,
        author: book.summary.metadata.author
      })
      warnings.push(...readinessWarnings(state))
      checkActive()
    } finally {
      this.docs.delete(bodyId)
      if (generation === this.generation && this.win && !this.win.isDestroyed()) this.win.loadURL('about:blank').catch(() => undefined)
    }
    const checksum = createHash('sha256').update(bytes).digest('hex')
    this.emit({ stage: 'typeset:done', message: '排版完成' })
    return { bookId: request.bookId, key, bytes, checksum, warnings, elapsedMs: Date.now() - started }
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const win = new BrowserWindow({
      show: false,
      title: 'TypePage 排版',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.on('render-process-gone', () => {
      if (this.win === win) this.win = null
    })
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
    this.win = win
    return win
  }

  /** 加载排版文档并等到字体、图片就绪 */
  private async load(id: string): Promise<ReadinessState> {
    const win = this.ensureWindow()
    try {
      await withTimeout(win.loadURL(`typepage://typeset/${id}`), 60_000, '加载排版文档超时')
    } catch (error) {
      if (error instanceof TypesetError) throw error
      throw new TypesetError('FAILED', '加载排版文档失败', String(error))
    }
    const deadline = Date.now() + LIMITS.readinessTimeoutMs
    while (Date.now() < deadline) {
      const raw = (await win.webContents.executeJavaScript('JSON.stringify(window.__tp || null)', true)) as string | null
      if (raw) {
        const state = JSON.parse(raw) as ReadinessState
        if (state.ready) return state
      }
      await sleep(100)
    }
    throw new TypesetError('TIMEOUT', '等待字体和图片加载超时，请检查书中是否有损坏的图片')
  }

  private async print(templates: { header: string; footer: string } | null): Promise<Uint8Array> {
    const win = this.ensureWindow()
    const options: PrintToPDFOptions = {
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      printBackground: true
    }
    if (templates) {
      options.displayHeaderFooter = true
      options.headerTemplate = templates.header
      options.footerTemplate = templates.footer
    }
    try {
      const pdf = await withTimeout(win.webContents.printToPDF(options), LIMITS.typesetTimeoutMs, '生成 PDF 超时')
      return new Uint8Array(pdf)
    } catch (error) {
      if (error instanceof TypesetError) throw error
      throw new TypesetError('FAILED', '生成 PDF 失败', String(error))
    }
  }
}

function readinessWarnings(state: ReadinessState): string[] {
  const warnings: string[] = []
  if (state.missingImages.length > 0) {
    warnings.push(`有 ${state.missingImages.length} 张图片未能加载，排版时已留空`)
  }
  for (const font of state.fonts) {
    if (!font.applied) {
      warnings.push(`「${font.role}」的字体 ${font.family} 未生效：可能未安装，或被原书样式覆盖。可在「样式」里切换为「统一排版」。`)
    }
  }
  if (state.error) warnings.push(`页面就绪检查出现异常：${state.error}`)
  return warnings
}
