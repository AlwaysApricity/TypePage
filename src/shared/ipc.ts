import type { BatchEvent, BatchPreviewRequest, BatchPreviewResult, BatchRequest, BatchSelection } from './batch'
import type { AssistantInput, AssistantResult, AssistantStatus } from './assistant'
import type {
  AppInfo,
  BookSummary,
  BookEdit,
  ChapterContent,
  ExportResult,
  FontInfo,
  MenuAction,
  Preset,
  ProgressEvent,
  RecentFile,
  SettingsState,
  TxtOptions,
  TypesetRequest,
  TypesetResult
} from './types'

/** 主进程与渲染进程之间的 IPC 频道；preload 只暴露这里列出的调用 */
export const CHANNELS = {
  locale: 'app:locale',
  theme: 'app:theme',
  assistantStatus: 'assistant:status',
  assistantKey: 'assistant:key',
  assistantAsk: 'assistant:ask',
  assistantCancel: 'assistant:cancel',
  appInfo: 'app:info',
  openDialog: 'book:open-dialog',
  batchPick: 'batch:pick',
  batchScan: 'batch:scan',
  batchDirectory: 'batch:directory',
  batchReveal: 'batch:reveal',
  batchPreview: 'batch:preview',
  batchPreviewClose: 'batch:preview-close',
  batchRun: 'batch:run',
  batchCancel: 'batch:cancel',
  batchProgress: 'batch:progress',
  openPath: 'book:open-path',
  openSample: 'book:open-sample',
  openDropped: 'book:open-dropped',
  cancelOpen: 'book:cancel-open',
  closeBook: 'book:close',
  previewChapter: 'book:preview-chapter',
  editBook: 'book:edit',
  getChapters: 'book:chapters',
  reparseTxt: 'book:reparse-txt',
  listFonts: 'fonts:list',
  addFontDialog: 'fonts:add-dialog',
  addFont: 'fonts:add',
  removeFont: 'fonts:remove',
  typeset: 'typeset:run',
  cancelTypeset: 'typeset:cancel',
  exportPdf: 'export:pdf',
  storeLoad: 'store:load',
  storeSave: 'store:save',
  revealFile: 'shell:reveal',
  openFile: 'shell:open',
  menuAction: 'menu:action',
  progress: 'app:progress'
} as const

export interface PersistedState {
  version: 1
  /** 上次使用的版式设置 */
  settings: SettingsState
  /** 用户自定义模板（内置模板不保存） */
  presets: Preset[]
  activePresetId: string | null
  recent: RecentFile[]
  ui: {
    tocOpen: boolean
    mode: 'quick' | 'pdf'
    inspectorTab: 'text' | 'page' | 'style'
  }
}

export interface OpenDialogResult {
  canceled: boolean
  summary?: BookSummary
  selection?: BatchSelection
}

export interface FontList {
  system: FontInfo[]
  user: FontInfo[]
}

/** 渲染进程可用的全部主进程能力 */
export interface TypePageApi {
  assistantStatus(): Promise<AssistantStatus>
  assistantKey(key: string | null, remember: boolean): Promise<AssistantStatus>
  assistantAsk(input: AssistantInput): Promise<AssistantResult>
  assistantCancel(): Promise<void>
  setLanguage(locale: string): Promise<void>
  setTheme(mode: 'light' | 'dark' | 'auto'): Promise<void>
  appInfo(): Promise<AppInfo>
  /** 系统文件选择器；用户取消时 canceled 为 true */
  openDialog(): Promise<OpenDialogResult>
  batchPick(mode: 'files' | 'folder'): Promise<BatchSelection | null>
  batchScan(paths: string[]): Promise<BatchSelection>
  batchDirectory(): Promise<string | null>
  batchReveal(): Promise<void>
  batchPreview(request: BatchPreviewRequest): Promise<BatchPreviewResult>
  batchPreviewClose(): Promise<void>
  batchRun(request: BatchRequest): Promise<void>
  batchCancel(): Promise<void>
  onBatchProgress(handler: (event: BatchEvent) => void): () => void
  openPath(filePath: string): Promise<BookSummary>
  openSample(): Promise<BookSummary>
  /** 拖入的文件拿不到路径时，直接传字节 */
  openDropped(fileName: string, bytes: Uint8Array): Promise<BookSummary>
  cancelOpen(): Promise<void>
  closeBook(bookId: string): Promise<void>
  previewChapter(bookId: string, index: number, html: string): Promise<string>
  editBook(bookId: string, edit: BookEdit): Promise<{ summary: BookSummary; chapter?: ChapterContent }>
  getChapters(bookId: string): Promise<ChapterContent[]>
  reparseTxt(bookId: string, options: TxtOptions): Promise<BookSummary>
  listFonts(): Promise<FontList>
  addFontDialog(): Promise<FontInfo | null>
  addFont(filePath: string): Promise<FontInfo>
  removeFont(id: string): Promise<void>
  typeset(request: TypesetRequest): Promise<TypesetResult>
  cancelTypeset(): Promise<void>
  exportPdf(request: TypesetRequest & { checksum: string }): Promise<ExportResult>
  loadStore(): Promise<PersistedState>
  saveStore(state: PersistedState): Promise<void>
  revealFile(filePath: string): Promise<void>
  openFile(filePath: string): Promise<void>
  /** 取拖入文件在磁盘上的路径；拿不到时返回空串 */
  getDroppedPath(file: File): string
  onMenuAction(handler: (action: MenuAction) => void): () => void
  onProgress(handler: (event: ProgressEvent) => void): () => void
}
