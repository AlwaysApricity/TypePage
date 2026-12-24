import { create } from 'zustand'
import { t } from '@shared/i18n'
import { LIMITS, LONG_BOOK_WORDS, TYPESET_DEBOUNCE_MS } from '@shared/constants'
import { formatFromFileName } from '@shared/formats'
import { useBatch } from './batch'
import type { OpenDialogResult, PersistedState } from '@shared/ipc'
import { BUILTIN_PRESETS, DEFAULT_SETTINGS, PRESET_EXPLICIT_PATHS, makeSettingsState } from '@shared/settings/defaults'
import { createHistory, pushChange, redo, sealHistory, undo, type HistoryState } from '@shared/settings/history'
import { addExplicit, getByPath, mergeExplicit, sameSettings, setByPath } from '@shared/settings/paths'
import { normalizeSettings } from '@shared/settings/validate'
import type {
  AppInfo,
  BookSummary,
  BookEdit,
  ChapterContent,
  FontInfo,
  MenuAction,
  Preset,
  ProgressEvent,
  RecentFile,
  SettingsState,
  TocItem,
  TxtOptions,
  TypesetResult
} from '@shared/types'
import { allFonts, findSubstitute, formatBytes } from '../lib/format'

export type PreviewMode = 'quick' | 'pdf'
export type InspectorTab = 'text' | 'page' | 'style'
export type ZoomMode = 'fit-width' | 'fit-page' | 'custom'
export type TypesetStatus = 'idle' | 'pending' | 'running' | 'ready' | 'error'

export interface ZoomState {
  mode: ZoomMode
  /** 相对 100% 的比例 */
  scale: number
}

export interface TypesetState {
  status: TypesetStatus
  version: number
  message?: string
  error?: string
  warnings: string[]
  elapsedMs?: number
}

export interface PdfState {
  bytes: Uint8Array | null
  checksum: string | null
  version: number
}

export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  message: string
  actions: ToastAction[]
}

export interface OpeningState {
  message: string
  percent?: number
}

export interface ExportInfo {
  filePath: string
  bytes: number
  checksum: string
}

export interface AppState {
  initialized: boolean
  appInfo: AppInfo | null
  book: BookSummary | null
  chapters: ChapterContent[]
  settings: SettingsState
  history: HistoryState
  /** 每次换书或改设置都会递增；排版结果必须与它一致才会被采用 */
  settingsVersion: number
  presets: Preset[]
  activePresetId: string | null
  fonts: { system: FontInfo[]; user: FontInfo[]; loaded: boolean }
  recent: RecentFile[]
  mode: PreviewMode
  tocOpen: boolean
  /** 菜单或快捷键请求切换目录时递增；工作台按自己的布局决定收起浮层还是停靠面板 */
  tocToggleSeq: number
  inspectorTab: InspectorTab
  currentChapter: number
  quickJump: { chapterIndex: number; anchor?: string; text?: string; seq: number }
  pdfPage: number
  pdfJump: { page: number; seq: number }
  chapterPages: Record<number, number>
  pendingChapterJump: number | null
  zoom: ZoomState
  opening: OpeningState | null
  typeset: TypesetState
  pdf: PdfState
  exporting: boolean
  lastExport: ExportInfo | null
  toasts: Toast[]
  aboutOpen: boolean
  dropActive: boolean
  /** 画布当前的实际缩放比例（由画布按可用尺寸算出） */
  canvasScale: number
  /** 已加载 PDF 的总页数 */
  pdfPageCount: number

  init(): Promise<void>
  openDialog(): Promise<void>
  openPath(filePath: string): Promise<void>
  openSample(): Promise<void>
  openDropped(files: File[]): Promise<void>
  cancelOpen(): Promise<void>
  closeBook(): Promise<void>
  editBook(edit: BookEdit): Promise<void>
  reparseTxt(options: TxtOptions): Promise<void>
  removeRecent(filePath: string): void
  clearRecent(): void
  addUserFont(): Promise<void>
  removeUserFont(id: string): Promise<void>
  setSetting(path: string, value: unknown, coalesceKey?: string): void
  setMargins(value: number, coalesceKey?: string): void
  resetSetting(path: string): void
  resetAll(): void
  applyPreset(id: string): void
  savePreset(name: string, source?: SettingsState): string
  renamePreset(id: string, name: string): void
  deletePreset(id: string): void
  undo(): void
  redo(): void
  setMode(mode: PreviewMode): void
  setTocOpen(open: boolean): void
  setInspectorTab(tab: InspectorTab): void
  goToTocItem(item: TocItem): void
  setCurrentChapter(index: number): void
  setPdfPage(page: number, jump?: boolean): void
  setChapterPages(pages: Record<number, number>): void
  /** 画布按可用尺寸算出的实际缩放比例，状态栏显示用 */
  setCanvasScale(scale: number): void
  setPdfPageCount(count: number): void
  setZoom(zoom: ZoomState): void
  zoomBy(factor: number): void
  resetZoom(): void
  toast(kind: Toast['kind'], message: string, actions?: ToastAction[]): void
  dismissToast(id: number): void
  setAboutOpen(open: boolean): void
  setDropActive(active: boolean): void
  exportPdf(): Promise<void>
  cancelTypeset(): Promise<void>
  /** 排版失败或被取消后重新提交当前设置 */
  retryTypeset(): void
  /** 一次写入多个属性（例如切换纸张时同时改宽高），算作一步撤销 */
  setSettings(patches: ReadonlyArray<readonly [string, unknown]>, coalesceKey?: string): void
  /** 结束一次连续调整（松开滑块），之后的修改另算一步撤销 */
  seal(): void
  handleMenuAction(action: MenuAction): void
  handleProgress(event: ProgressEvent): void

  /** 以下为内部方法，由打开流程与排版调度使用 */
  loadBook(summary: BookSummary): Promise<void>
  markTypesetReady(): void
  markTypesetIdle(): void
  markTypesetError(message: string): void
  setPdfReady(result: TypesetResult): void
}

const MAX_RECENT = 5
const ZOOM_MIN = 0.25
const ZOOM_MAX = 3

let toastSeq = 0
let persistQueued = false

// Worker 的提示同时用于日志。只在显示时翻译，保留原始数值、文件名和字体名。
const notices: [RegExp, string][] = [
  [/^有 (\d+) 张图片缺失或无法显示$/, '有 {0} 张图片缺失或无法显示'],
  [/^有 (\d+) 个章节文件无法读取，已跳过$/, '有 {0} 个章节文件无法读取，已跳过'],
  [/^有 (\d+) 张图片未能加载，排版时已留空$/, '有 {0} 张图片未能加载，排版时已留空'],
  [/^已为页眉保留至少 ([\d.]+) mm 的上边距$/, '已为页眉保留至少 {0} mm 的上边距'],
  [/^已为页脚保留至少 ([\d.]+) mm 的下边距$/, '已为页脚保留至少 {0} mm 的下边距'],
  [/^([\w.]+) 超出范围，已调整为 ([\d.-]+)$/, '{0} 超出范围，已调整为 {1}'],
  [/^正文区域只有 ([\d.-]+) × ([\d.-]+) mm，至少需要 ([\d.]+) × ([\d.]+) mm。/, '正文区域只有 {0} × {1} mm，至少需要 {2} × {3} mm。请减小页边距或换用更大的纸张。'],
  [/^解析失败：(.+)$/, '解析失败：{0}'],
  [/^处理失败：(.+)$/, '处理失败：{0}'],
  [/^页面就绪检查出现异常：(.+)$/, '页面就绪检查出现异常：{0}']
]

export function localizedMessage(message: string): string {
  const font = /^「([^」]+)」的字体 (.+) 未生效：/.exec(message)
  if (font) return t('「{0}」的字体 {1} 未生效：可能未安装，或被原书样式覆盖。可在「样式」里切换为「统一排版」。', t(font[1]!), font[2]!)
  for (const [pattern, key] of notices) {
    const match = pattern.exec(message)
    if (match) return t(key, ...match.slice(1))
  }
  return t(message)
}

export function errorMessage(error: unknown): string {
  return localizedMessage(error instanceof Error ? error.message : String(error))
}

function errorCode(error: unknown): string {
  return (error as { code?: string } | null)?.code ?? 'INTERNAL'
}

function baseName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath
}

/** 把未安装的字体换成可用的替代字体；找不到替代时保持原样，由界面提示 */
export function withAvailableFonts(settings: SettingsState, fonts: readonly FontInfo[]): SettingsState {
  if (fonts.length === 0) return settings
  let values = settings.values
  let changed = false
  for (const role of ['body', 'heading', 'quote'] as const) {
    for (const key of ['cjk', 'latin'] as const) {
      const path = `typography.${role}.font.${key}`
      const family = getByPath(values, path) as string
      const substitute = findSubstitute(family, fonts)
      if (substitute && substitute !== family) {
        values = setByPath(values, path, substitute)
        changed = true
      }
    }
  }
  return changed ? { values, explicit: settings.explicit } : settings
}

export function matchPreset(values: SettingsState['values'], presets: readonly Preset[]): string | null {
  const target = stableValues(values)
  return presets.find((preset) => stableValues(preset.settings) === target)?.id ?? null
}

function stableValues(values: unknown): string {
  return JSON.stringify(values, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    }
    return value
  })
}

function chapterAtPage(pages: Record<number, number>, page: number): number {
  let best = -1
  for (const [key, start] of Object.entries(pages)) {
    const index = Number(key)
    if (start <= page && index > best) best = index
  }
  return best
}

// ---------- 排版调度 ----------

function shouldAutoTypeset(state: AppState): boolean {
  if (!state.book) return false
  if (state.mode === 'pdf') return true
  return state.book.totalWords <= LONG_BOOK_WORDS
}

function isPdfCurrent(state: AppState): boolean {
  return state.pdf.bytes !== null && state.pdf.version === state.settingsVersion
}

const controller = {
  timer: null as ReturnType<typeof setTimeout> | null,
  inFlight: null as Promise<void> | null,
  rerun: false,

  schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, delay)
  },

  /** 立即提交最新设置并等待结果（导出前调用） */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    await this.run()
  },

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.rerun = false
  },

  async run(): Promise<void> {
    if (this.inFlight) {
      this.rerun = true
      await this.inFlight
      if (this.rerun) {
        this.rerun = false
        await this.run()
      }
      return
    }
    const task = this.execute()
    this.inFlight = task.finally(() => {
      this.inFlight = null
    })
    await this.inFlight
  },

  async execute(): Promise<void> {
    const start = useAppStore.getState()
    const { book, settings, settingsVersion } = start
    if (!book) return
    if (isPdfCurrent(start)) {
      start.markTypesetReady()
      return
    }
    useAppStore.setState({ typeset: { status: 'running', version: settingsVersion, message: t('正在重新排版…'), warnings: [] } })
    try {
      const result = await window.typepage.typeset({ bookId: book.bookId, version: settingsVersion, settings })
      const now = useAppStore.getState()
      if (now.book?.bookId !== book.bookId) return
      if (result.version !== now.settingsVersion) {
        // 晚到的过期结果：直接丢弃，更新的请求已经在路上
        now.markTypesetIdle()
        return
      }
      now.setPdfReady(result)
    } catch (error) {
      const now = useAppStore.getState()
      if (now.book?.bookId !== book.bookId || settingsVersion !== now.settingsVersion) return
      const code = errorCode(error)
      if (code === 'SUPERSEDED' || code === 'CANCELED') {
        now.markTypesetIdle()
        return
      }
      now.markTypesetError(errorMessage(error))
    }
  }
}

function scheduleTypeset(delay = TYPESET_DEBOUNCE_MS): void {
  const state = useAppStore.getState()
  if (!shouldAutoTypeset(state)) return
  if (isPdfCurrent(state)) return
  controller.schedule(delay)
  if (state.typeset.status !== 'running') {
    useAppStore.setState({ typeset: { ...state.typeset, status: 'pending', message: t('正在重新排版…'), error: undefined } })
  }
}

function persistSoon(): void {
  // Coalesce synchronous state updates only. The main process debounces disk I/O
  // and must already have the latest snapshot if the user immediately quits.
  if (persistQueued) return
  persistQueued = true
  queueMicrotask(() => {
    persistQueued = false
    const state = useAppStore.getState()
    const payload: PersistedState = {
      version: 1,
      settings: state.settings,
      presets: state.presets.filter((preset) => !preset.builtin),
      activePresetId: state.activePresetId,
      recent: state.recent,
      ui: { tocOpen: state.tocOpen, mode: state.mode, inspectorTab: state.inspectorTab }
    }
    void window.typepage.saveStore(payload).catch(() => {
      useAppStore.getState().toast('error', t('无法保存设置，请检查本机存储空间。'))
    })
  })
}

export const useAppStore = create<AppState>()((set, get) => {
  const commit = (next: SettingsState, coalesceKey?: string): void => {
    const { settings, history, settingsVersion, presets } = get()
    if (sameSettings(settings, next)) return
    set({
      settings: next,
      history: pushChange(history, next, { coalesceKey }),
      settingsVersion: settingsVersion + 1,
      activePresetId: matchPreset(next.values, presets)
    })
    scheduleTypeset()
    persistSoon()
  }

  const afterSettingsFromHistory = (next: HistoryState): void => {
    set({
      history: next,
      settings: next.present,
      settingsVersion: get().settingsVersion + 1,
      activePresetId: matchPreset(next.present.values, get().presets)
    })
    scheduleTypeset()
    persistSoon()
  }

  const runOpen = async (open: () => Promise<BookSummary | OpenDialogResult>): Promise<void> => {
    if (get().opening || document.querySelector('[role="dialog"]')) return
    set({ opening: { message: '正在打开…' } })
    try {
      const result = await open()
      if ('canceled' in result) {
        if (result.selection) useBatch.getState().show(result.selection)
        if (result.canceled || !result.summary) {
          set({ opening: null })
          return
        }
        await get().loadBook(result.summary)
        return
      }
      await get().loadBook(result)
    } catch (error) {
      set({ opening: null })
      if (errorCode(error) === 'CANCELED') {
        get().toast('info', '已取消导入')
      } else {
        get().toast('error', errorMessage(error))
      }
    }
  }

  return {
    initialized: false,
    appInfo: null,
    book: null,
    chapters: [],
    settings: makeSettingsState(),
    history: createHistory(makeSettingsState()),
    settingsVersion: 0,
    presets: [...BUILTIN_PRESETS],
    activePresetId: null,
    fonts: { system: [], user: [], loaded: false },
    recent: [],
    mode: 'quick',
    tocOpen: true,
    tocToggleSeq: 0,
    inspectorTab: 'text',
    currentChapter: 0,
    quickJump: { chapterIndex: 0, seq: 0 },
    pdfPage: 1,
    pdfJump: { page: 1, seq: 0 },
    chapterPages: {},
    pendingChapterJump: null,
    zoom: { mode: 'fit-width', scale: 1 },
    opening: null,
    typeset: { status: 'idle', version: 0, warnings: [] },
    pdf: { bytes: null, checksum: null, version: 0 },
    exporting: false,
    lastExport: null,
    toasts: [],
    aboutOpen: false,
    dropActive: false,
    canvasScale: 1,
    pdfPageCount: 0,

    async init() {
      if (get().initialized) return
      const [store, fonts, appInfo] = await Promise.all([window.typepage.loadStore(), window.typepage.listFonts(), window.typepage.appInfo()])
      const fontList = allFonts(fonts)
      const settings = withAvailableFonts(
        { values: normalizeSettings(store.settings.values).values, explicit: store.settings.explicit },
        fontList
      )
      set({
        initialized: true,
        appInfo,
        fonts: { ...fonts, loaded: true },
        settings,
        history: createHistory(settings),
        presets: [...BUILTIN_PRESETS, ...store.presets],
        activePresetId: store.activePresetId,
        recent: store.recent,
        tocOpen: store.ui.tocOpen,
        mode: store.ui.mode,
        inspectorTab: store.ui.inspectorTab
      })
    },

    async loadBook(summary: BookSummary) {
      controller.stop()
      set({
        book: summary,
        chapters: [],
        currentChapter: 0,
        quickJump: { chapterIndex: 0, seq: get().quickJump.seq + 1 },
        pdfPage: 1,
        pdfJump: { page: 1, seq: get().pdfJump.seq + 1 },
        chapterPages: {},
        pendingChapterJump: null,
        pdf: { bytes: null, checksum: null, version: 0 },
        pdfPageCount: 0,
        typeset: { status: 'idle', version: 0, warnings: [] },
        opening: null,
        lastExport: null,
        settingsVersion: get().settingsVersion + 1,
        history: createHistory(get().settings)
      })
      const chapters = await window.typepage.getChapters(summary.bookId)
      if (get().book?.bookId !== summary.bookId) return
      const recent: RecentFile[] = summary.filePath
        ? [
            { path: summary.filePath, title: summary.metadata.title || summary.fileName, format: summary.format, lastOpened: Date.now(), exists: true },
            ...get().recent.filter((item) => item.path !== summary.filePath)
          ].slice(0, MAX_RECENT)
        : get().recent
      set({ chapters, recent })
      persistSoon()
      if (summary.draft) get().toast('info', '已载入本机保存的修改')
      for (const warning of summary.warnings) get().toast('info', warning.message)
      scheduleTypeset()
    },

    async openDialog() {
      await runOpen(() => window.typepage.openDialog())
    },

    async openPath(filePath) {
      await runOpen(() => window.typepage.openPath(filePath))
    },

    async openSample() {
      await runOpen(() => window.typepage.openSample())
    },

    async openDropped(files) {
      const file = files.find((candidate) => formatFromFileName(candidate.name)) ?? files[0]
      if (!file) return
      await runOpen(async () => {
        const filePath = window.typepage.getDroppedPath(file)
        if (filePath) return window.typepage.openPath(filePath)
        if (file.size > LIMITS.maxFileBytes) throw new Error('文件超过 256 MB，超出首版上限')
        const bytes = new Uint8Array(await file.arrayBuffer())
        return window.typepage.openDropped(file.name, bytes)
      })
    },

    async cancelOpen() {
      if (!get().opening) return
      await window.typepage.cancelOpen()
    },

    async closeBook() {
      const { book } = get()
      if (!book) return
      controller.stop()
      await window.typepage.closeBook(book.bookId)
      set({
        book: null,
        chapters: [],
        pdf: { bytes: null, checksum: null, version: 0 },
        typeset: { status: 'idle', version: 0, warnings: [] },
        chapterPages: {},
        currentChapter: 0,
        pdfPage: 1,
        lastExport: null,
        settingsVersion: get().settingsVersion + 1
      })
    },

    async editBook(edit) {
      const { book } = get()
      if (!book) throw new Error(t('书籍已关闭'))
      const { summary, chapter } = await window.typepage.editBook(book.bookId, edit)
      const chapters = edit.kind === 'reset' ? await window.typepage.getChapters(book.bookId) : [...get().chapters]
      if (get().book?.bookId !== book.bookId) return
      if (chapter) chapters[chapter.index] = chapter
      controller.stop()
      const recent = get().recent.map((item) => item.path === summary.filePath ? { ...item, title: summary.metadata.title } : item)
      set({
        book: summary, chapters, recent,
        settingsVersion: get().settingsVersion + 1,
        typeset: { status: 'idle', version: 0, warnings: [] },
        lastExport: null, chapterPages: {}, pdfPageCount: 0
      })
      if (edit.kind === 'details' && !get().settings.values.style.showCover) get().setSetting('style.showCover', true)
      scheduleTypeset()
      persistSoon()
      get().toast('success', edit.kind === 'reset' ? '已恢复原书内容和封面' : '修改已保存到本机，原书未改变')
    },

    async reparseTxt(options) {
      const { book, settings } = get()
      if (!book || book.format !== 'txt') return
      set({ opening: { message: '正在重新解析文本…' } })
      try {
        const summary = await window.typepage.reparseTxt(book.bookId, options)
        // 重新解析只换内容，不动版式设置；这里直接沿用现有设置
        set({ settings })
        await get().loadBook(summary)
        get().toast('success', '已按新的文本设置重新解析')
      } catch (error) {
        set({ opening: null })
        get().toast('error', errorMessage(error))
      }
    },

    removeRecent(filePath) {
      set({ recent: get().recent.filter((item) => item.path !== filePath) })
      persistSoon()
    },

    clearRecent() {
      set({ recent: [] })
      persistSoon()
    },

    async addUserFont() {
      try {
        const font = await window.typepage.addFontDialog()
        if (!font) return
        set({ fonts: { ...get().fonts, user: [...get().fonts.user.filter((f) => f.id !== font.id), font] }, settingsVersion: get().settingsVersion + 1 })
        scheduleTypeset()
        get().toast('success', t('已添加字体「{0}」', font.displayName))
      } catch (error) {
        get().toast('error', errorMessage(error))
      }
    },

    async removeUserFont(id) {
      try {
        await window.typepage.removeFont(id)
        set({ fonts: { ...get().fonts, user: get().fonts.user.filter((font) => font.id !== id) }, settingsVersion: get().settingsVersion + 1 })
        scheduleTypeset()
      } catch (error) {
        get().toast('error', errorMessage(error))
      }
    },

    setSetting(path, value, coalesceKey) {
      const { settings } = get()
      const nextValues = setByPath(settings.values, path, value)
      const { values, issues } = normalizeSettings(nextValues)
      commit({ values, explicit: addExplicit(settings.explicit, path) }, coalesceKey)
      for (const issue of issues) {
        if (issue.level === 'adjust' && path.startsWith('page.margins')) get().toast('info', issue.message)
      }
    },

    setSettings(patches, coalesceKey) {
      const { settings } = get()
      let nextValues = settings.values
      let explicit = settings.explicit
      for (const [path, value] of patches) {
        nextValues = setByPath(nextValues, path, value)
        explicit = addExplicit(explicit, path)
      }
      const { values, issues } = normalizeSettings(nextValues)
      commit({ values, explicit }, coalesceKey)
      for (const issue of issues) {
        if (issue.level === 'adjust' && issue.path.startsWith('page.margins')) get().toast('info', issue.message)
      }
    },

    setMargins(value, coalesceKey) {
      const { settings } = get()
      let values = settings.values
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        values = setByPath(values, `page.margins.${side}`, value)
      }
      const normalized = normalizeSettings(values)
      commit({ values: normalized.values, explicit: mergeExplicit(settings.explicit, ['page.margins.top', 'page.margins.right', 'page.margins.bottom', 'page.margins.left']) }, coalesceKey)
      for (const issue of normalized.issues) {
        if (issue.level === 'adjust' && issue.path.startsWith('page.margins')) get().toast('info', issue.message)
      }
    },

    resetSetting(path) {
      const { settings } = get()
      const fallback = path === 'page.paper' ? DEFAULT_SETTINGS.page : (getByPath(DEFAULT_SETTINGS, path) as unknown)
      const values = normalizeSettings(setByPath(settings.values, path, fallback)).values
      commit({ values, explicit: settings.explicit.filter((item) => item !== path) })
    },

    resetAll() {
      const fonts = allFonts(get().fonts)
      const fresh = withAvailableFonts(makeSettingsState(DEFAULT_SETTINGS, []), fonts)
      commit(fresh)
      get().toast('info', '已恢复默认设置')
    },

    applyPreset(id) {
      const preset = get().presets.find((item) => item.id === id)
      if (!preset) return
      const fonts = allFonts(get().fonts)
      const base: SettingsState = { values: structuredClone(preset.settings), explicit: preset.explicit ?? PRESET_EXPLICIT_PATHS }
      const next = withAvailableFonts(base, fonts)
      commit({ values: normalizeSettings(next.values).values, explicit: next.explicit })
      set({ activePresetId: id })
      persistSoon()
      get().toast('info', t('已应用模板「{0}」', preset.builtin ? t(preset.name) : preset.name))
    },

    savePreset(name, source) {
      const { presets, activePresetId } = get()
      const settings = source ?? get().settings
      const trimmed = name.trim().slice(0, 40) || t('未命名模板')
      const preset: Preset = {
        id: `user-${crypto.randomUUID()}`,
        name: trimmed,
        builtin: false,
        settings: structuredClone(settings.values),
        explicit: [...settings.explicit]
      }
      // 批量工作区共享模板库，保存时保留单书的当前模板。
      set({ presets: [...presets, preset], activePresetId: source ? activePresetId : preset.id })
      persistSoon()
      get().toast('success', t('已保存模板「{0}」', trimmed))
      return preset.id
    },

    renamePreset(id, name) {
      const trimmed = name.trim().slice(0, 40)
      if (!trimmed) return
      set({ presets: get().presets.map((preset) => (preset.id === id ? { ...preset, name: trimmed } : preset)) })
      persistSoon()
    },

    deletePreset(id) {
      const { presets, activePresetId } = get()
      set({ presets: presets.filter((preset) => preset.id !== id), activePresetId: activePresetId === id ? null : activePresetId })
      persistSoon()
    },

    undo() {
      const { history } = get()
      if (history.past.length === 0) return
      afterSettingsFromHistory(undo(sealHistory(history)))
    },

    redo() {
      const { history } = get()
      if (history.future.length === 0) return
      afterSettingsFromHistory(redo(sealHistory(history)))
    },

    setMode(mode) {
      if (get().mode === mode) return
      set({ mode })
      if (mode === 'pdf') scheduleTypeset(0)
      persistSoon()
    },

    setTocOpen(open) {
      set({ tocOpen: open })
      persistSoon()
    },

    setInspectorTab(tab) {
      set({ inspectorTab: tab })
      persistSoon()
    },

    goToTocItem(item) {
      if (item.chapterIndex < 0) {
        get().toast('info', '这个目录条目在原书中没有对应正文，无法定位')
        return
      }
      if (get().mode === 'pdf') {
        const page = isPdfCurrent(get()) ? get().chapterPages[item.chapterIndex] : undefined
        if (page) {
          set({ currentChapter: item.chapterIndex, pdfJump: { page, seq: get().pdfJump.seq + 1 } })
        } else {
          set({ currentChapter: item.chapterIndex, pendingChapterJump: item.chapterIndex })
        }
      } else {
        set({
          currentChapter: item.chapterIndex,
          quickJump: { chapterIndex: item.chapterIndex, anchor: item.anchor, seq: get().quickJump.seq + 1 }
        })
      }
    },

    setCurrentChapter(index) {
      if (index === get().currentChapter) return
      set({ currentChapter: index })
    },

    setPdfPage(page, jump) {
      const { pdfPage, currentChapter, chapterPages } = get()
      const chapter = chapterAtPage(chapterPages, page)
      const nextChapter = chapter >= 0 ? chapter : currentChapter
      if (!jump && page === pdfPage && nextChapter === currentChapter) return
      set({
        pdfPage: page,
        ...(jump ? { pdfJump: { page, seq: get().pdfJump.seq + 1 } } : {}),
        ...(chapter >= 0 ? { currentChapter: chapter } : {})
      })
    },

    setChapterPages(pages) {
      const chapter = chapterAtPage(pages, get().pdfPage)
      set({ chapterPages: pages, ...(chapter >= 0 ? { currentChapter: chapter } : {}) })
    },

    setCanvasScale(scale) {
      if (Math.abs(scale - get().canvasScale) > 0.0005) set({ canvasScale: scale })
    },

    setPdfPageCount(count) {
      if (count !== get().pdfPageCount) set({ pdfPageCount: count })
    },

    setZoom(zoom) {
      set({ zoom })
    },

    zoomBy(factor) {
      // 以画布当前的实际比例为准，这样从「适合宽度」直接放大也不会跳变
      const { zoom, canvasScale } = get()
      const base = canvasScale > 0 ? canvasScale : zoom.scale
      const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(base * factor * 100) / 100))
      set({ zoom: { mode: 'custom', scale } })
    },

    resetZoom() {
      set({ zoom: { mode: 'custom', scale: 1 } })
    },

    toast(kind, rawMessage, actions = []) {
      const message = localizedMessage(rawMessage)
      const existing = get().toasts.find((toast) => toast.kind === kind && toast.message === message)
      const id = existing ? existing.id : ++toastSeq
      if (existing) {
        set({ toasts: get().toasts.map((toast) => (toast.id === id ? { ...toast, actions } : toast)) })
      } else {
        set({ toasts: [...get().toasts.slice(-3), { id, kind, message, actions }] })
      }
      const ttl = kind === 'error' ? 9000 : kind === 'success' ? 7000 : 5000
      setTimeout(() => get().dismissToast(id), ttl)
    },

    dismissToast(id) {
      set({ toasts: get().toasts.filter((toast) => toast.id !== id) })
    },

    setAboutOpen(open) {
      set({ aboutOpen: open })
    },

    setDropActive(active) {
      set({ dropActive: active })
    },

    async exportPdf() {
      const state = get()
      if (!state.book || state.exporting) return
      set({ exporting: true })
      try {
        await controller.flush()
        const now = get()
        if (now.book?.bookId !== state.book.bookId) throw new Error('已切换书籍，请重新导出')
        if (!isPdfCurrent(now) || !now.pdf.checksum) {
          throw new Error(now.typeset.error ?? '排版已取消或版式有新调整，请重新导出')
        }
        const result = await window.typepage.exportPdf({ bookId: now.book.bookId, version: now.settingsVersion, settings: now.settings, checksum: now.pdf.checksum })
        if (result.canceled) {
          get().toast('info', '已取消导出，当前设置保持不变')
          return
        }
        set({ lastExport: { filePath: result.filePath, bytes: result.bytes, checksum: result.checksum } })
        get().toast('success', t('已导出 {0}（{1}）', baseName(result.filePath), formatBytes(result.bytes)), [
          { label: '打开 PDF', run: () => void window.typepage.openFile(result.filePath) },
          { label: '在文件夹中显示', run: () => void window.typepage.revealFile(result.filePath) }
        ])
      } catch (error) {
        get().toast('error', t('导出失败：{0}', errorMessage(error)), [{ label: '重试', run: () => void get().exportPdf() }])
      } finally {
        set({ exporting: false })
      }
    },

    async cancelTypeset() {
      controller.stop()
      await window.typepage.cancelTypeset()
      set({ typeset: { status: 'idle', version: get().settingsVersion, warnings: [] } })
    },

    retryTypeset() {
      scheduleTypeset(0)
    },

    seal() {
      set({ history: sealHistory(get().history) })
    },

    markTypesetReady() {
      const { typeset } = get()
      set({ typeset: { ...typeset, status: 'ready', message: undefined, error: undefined } })
    },

    markTypesetIdle() {
      set({ typeset: { status: 'idle', version: get().settingsVersion, warnings: [] } })
    },

    markTypesetError(message) {
      set({ typeset: { status: 'error', version: get().settingsVersion, error: message, warnings: [] } })
      get().toast('error', t('排版失败：{0}', localizedMessage(message)), [{ label: '重试', run: () => scheduleTypeset(0) }])
    },

    setPdfReady(result: TypesetResult) {
      set({
        pdfPageCount: 0,
        chapterPages: {},
        pdf: { bytes: result.bytes, checksum: result.checksum, version: result.version },
        typeset: { status: 'ready', version: result.version, warnings: result.warnings, elapsedMs: result.elapsedMs }
      })
      for (const warning of result.warnings) get().toast('info', warning)
    },

    handleMenuAction(action) {
      if ((action === 'undo' || action === 'redo') && document.activeElement?.matches('input,textarea,[contenteditable="true"]')) {
        document.execCommand(action)
        return
      }
      if (document.querySelector('[role="dialog"]')) return
      const state = get()
      switch (action) {
        case 'batch':
          if (!state.opening && !state.exporting) useBatch.getState().show()
          break
        case 'open':
          void state.openDialog()
          break
        case 'openSample':
          void state.openSample()
          break
        case 'export':
          void state.exportPdf()
          break
        case 'undo':
          state.undo()
          break
        case 'redo':
          state.redo()
          break
        case 'zoomIn':
          state.zoomBy(1.1)
          break
        case 'zoomOut':
          state.zoomBy(1 / 1.1)
          break
        case 'zoomReset':
          state.resetZoom()
          break
        case 'fitWidth':
          state.setZoom({ mode: 'fit-width', scale: state.zoom.scale })
          break
        case 'fitPage':
          state.setZoom({ mode: 'fit-page', scale: state.zoom.scale })
          break
        case 'quickPreview':
          state.setMode('quick')
          break
        case 'pdfPreview':
          state.setMode('pdf')
          break
        case 'toggleToc':
          set({ tocToggleSeq: get().tocToggleSeq + 1 })
          break
        case 'closeBook':
          void state.closeBook()
          break
        case 'about':
          state.setAboutOpen(true)
          break
      }
    },

    handleProgress(event) {
      if (event.stage.startsWith('typeset:')) {
        if (get().typeset.status === 'running' && event.stage !== 'typeset:done') {
          set({ typeset: { ...get().typeset, message: t(event.message) } })
        }
        return
      }
      if (get().opening) set({ opening: { message: event.message, percent: event.percent } })
    }
  }
})
