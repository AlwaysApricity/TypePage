import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { access, constants, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron'
import { BATCH_LIMIT, type BatchPreviewRequest, type BatchRequest } from '@shared/batch'
import { normalizeSettings } from '@shared/settings/validate'
import { BOOK_FORMATS, formatFromFileName } from '@shared/formats'
import { setLocale, t } from '@shared/i18n'
import { z } from 'zod'
import { CHANNELS, type OpenDialogResult, type PersistedState } from '@shared/ipc'
import type { AppInfo, BookEdit, BookSummary, MenuAction, ProgressEvent, SettingsState, TxtOptions, TypesetRequest } from '@shared/types'
import { toSafeFileName } from '@shared/util/text'
import { BatchEngine } from './batch'
import { collectBooks, inputKey } from './batch-input'
import { createAssistant } from './assistant'
import { BookDraft } from './books/drafts'
import { BookError } from './books/errors'
import { BookOpener, type ProgressHandler } from './books/open'
import { closeAllBooks, closeBook, getBook, type LoadedBook } from './books/registry'
import { initUserFonts, addUserFont, listSystemFonts, listUserFonts, removeUserFont } from './fonts'
import { buildAppMenu } from './menu'
import { registerProtocolHandlers, registerSchemes, APP_URL } from './protocol'
import { AppStore } from './store'
import { TypesetEngine, TypesetError } from './typeset/engine'

const devUrl = process.env['ELECTRON_RENDERER_URL']
const rendererUrl = devUrl ?? APP_URL

registerSchemes()

let mainWindow: BrowserWindow | null = null
let store: AppStore
let opener: BookOpener
let engine: TypesetEngine
let batch: BatchEngine
let batchTask: Promise<void> | undefined
let exportDirectory: string | null = null
let preparingBatch: string | null = null

function stopBatch() {
  preparingBatch = null
  batch.cancel()
}
let assistant: ReturnType<typeof createAssistant>
const drafts = new WeakMap<LoadedBook, BookDraft>()

// ---------- IPC 校验 ----------

const filePathSchema = z.string().min(1).max(4096)
const bookIdSchema = z.string().min(1).max(64)
const fontIdSchema = z.string().min(1).max(64)
const txtOptionsSchema = z.object({
  encoding: z.enum(['auto', 'utf-8', 'gb18030', 'utf-16le', 'utf-16be']),
  mergeLines: z.boolean(),
  detectHeadings: z.boolean()
})
const settingsSchema = z.object({
  values: z.record(z.string(), z.unknown()),
  explicit: z.array(z.string().max(200)).max(400)
})
const typesetRequestSchema = z.object({
  bookId: bookIdSchema,
  version: z.number().int().min(0),
  settings: settingsSchema
})
const batchPath = filePathSchema.refine(value => path.isAbsolute(value) && !value.includes('\0'))
const batchPaths = z.array(batchPath).min(1).max(BATCH_LIMIT)
const batchPreviewSchema = z.object({
  path: batchPath.refine(value => !!formatFromFileName(value)),
  useDrafts: z.boolean(),
  settings: settingsSchema
})
const batchSchema = z.object({
  runId: z.string().min(1).max(80),
  paths: batchPaths.refine(paths => paths.every(file => formatFromFileName(file)) &&
    new Set(paths.map(file => inputKey(path.resolve(file)))).size === paths.length),
  directory: filePathSchema,
  useDrafts: z.boolean(),
  settings: settingsSchema
})
const droppedSchema = z.object({
  fileName: z.string().min(1).max(1024),
  bytes: z.instanceof(Uint8Array)
})
const persistedSchema = z.object({
  version: z.literal(1),
  settings: settingsSchema,
  presets: z.array(z.unknown()).max(100),
  activePresetId: z.string().max(80).nullable(),
  recent: z.array(z.unknown()).max(20),
  ui: z.object({ tocOpen: z.boolean(), mode: z.enum(['quick', 'pdf']), inspectorTab: z.enum(['text', 'page', 'style']) })
})

function isAppUrl(url: string): boolean {
  if (devUrl) return url.startsWith(devUrl)
  return url === rendererUrl || url.startsWith(`${rendererUrl}#`) || url.startsWith(`${rendererUrl}?`)
}

/** 只接受来自主窗口应用页面的调用 */
function assertTrusted(event: Electron.IpcMainInvokeEvent): void {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
    throw new BookError('INTERNAL', '拒绝来自非应用窗口的调用')
  }
  if (event.senderFrame !== event.sender.mainFrame || !isAppUrl(event.senderFrame?.url ?? '')) {
    throw new BookError('INTERNAL', '拒绝来自非应用页面的调用')
  }
}

function ipcError(code: string, message: string, detail?: string): Error {
  return new Error(`TPERR:${JSON.stringify({ code, message, detail })}`)
}

function toIpcError(error: unknown): Error {
  if (error instanceof BookError) return ipcError(error.code, error.message, error.detail)
  if (error instanceof TypesetError) return ipcError(error.code, error.message, error.detail)
  if (error instanceof z.ZodError) return ipcError('INVALID_ARGUMENT', '参数不合法', error.message)
  if (error instanceof Error) return ipcError('INTERNAL', error.message)
  return ipcError('INTERNAL', '未知错误')
}

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    try {
      assertTrusted(event)
      return await fn(...(args as A))
    } catch (error) {
      throw toIpcError(error)
    }
  })
}

// ---------- 窗口与事件 ----------

function sendProgress(event: ProgressEvent): void {
  mainWindow?.webContents.send(CHANNELS.progress, event)
}

function sendMenuAction(action: MenuAction): void {
  mainWindow?.webContents.send(CHANNELS.menuAction, action)
}

function setWindowTitle(title?: string): void {
  mainWindow?.setTitle(title ? `${title} — TypePage` : 'TypePage')
}

function samplePath(): string {
  const packaged = path.join(process.resourcesPath, 'sample', 'typepage-sample.epub')
  const local = path.join(app.getAppPath(), 'resources', 'sample', 'typepage-sample.epub')
  return app.isPackaged && existsSync(packaged) ? packaged : local
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#0f0f11' : '#edf0ef'
}

// 让页面直接绘制顶栏和首页点阵。Windows 只绘制窗口按钮，任务栏仍使用书名与应用图标。
function windowControls(): Electron.TitleBarOverlay {
  return {
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#eeeff1' : '#202623',
    height: 53
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(app.getAppPath(), 'build', 'icon.png'),
    width: 1360,
    height: 860,
    minWidth: 760,
    ...(process.platform === 'win32' && {
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: windowControls()
    }),
    minHeight: 560,
    show: false,
    title: 'TypePage',
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win.show())
  // Windows 隐藏系统标题后无法显示传统菜单栏。单击左 Alt 仍可打开应用菜单。
  let altOnly = false
  win.on('blur', () => { altOnly = false })
  win.webContents.on('before-input-event', (event, input) => {
    if (process.platform === 'win32') {
      if (input.type === 'keyDown') {
        altOnly = input.code === 'AltLeft' && !input.control && !input.shift && !input.meta
      } else if (input.type === 'keyUp' && altOnly) {
        altOnly = false
        if (input.code === 'AltLeft') {
          event.preventDefault()
          Menu.getApplicationMenu()?.popup({ window: win, x: 10, y: windowControls().height })
        }
      }
    }
    // 输入焦点在编辑器时，保留 Chromium 的文字编辑快捷键。
    if (input.type !== 'keyDown') return
    const focused = win.webContents.focusedFrame
    win.webContents.setIgnoreMenuShortcuts(focused?.name === 'typepage-editor')
  })
  win.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', title: 'TypePage', message: t('放弃本次修改？'),
      detail: t('尚有未保存的修改，退出后将无法恢复。'),
      buttons: [t('取消'), t('放弃修改')], defaultId: 0, cancelId: 0
    })
    // Electron's will-prevent-unload event cancels the page's veto.
    if (choice === 1) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`[window] 页面加载失败 ${code}: ${description}`)
  })
  win.on('close', event => {
    if (!batch.running && !preparingBatch) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', title: 'TypePage', message: t('停止批量转换并退出？'),
      detail: t('已导出的 PDF 会保留，未完成的任务将停止。'),
      buttons: [t('继续转换'), t('停止并退出')], defaultId: 0, cancelId: 0
    })
    if (choice !== 1) event.preventDefault()
    else stopBatch()
  })
  win.webContents.on('render-process-gone', () => {
    batch.closePreview()
    stopBatch()
  })
  win.webContents.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument) batch.closePreview()
  })
  win.on('closed', () => {
    if (mainWindow === win) {
      assistant.cancel()
      batch.closePreview()
      stopBatch()
      exportDirectory = null
      mainWindow = null
      closeAllBooks()
      opener.cancel()
      engine.dispose()
    }
  })
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadURL(APP_URL)
  return win
}

function installSessionGuards(): void {
  const defaultSession = session.defaultSession
  defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  defaultSession.setPermissionCheckHandler(() => false)
  // 只允许本机资源：应用页面、typepage:// 协议、内存对象与开发服务器
  const devOrigin = devUrl ? new URL(devUrl).origin : null
  defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    const local = url.startsWith('file:') || url.startsWith('typepage:') || url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('about:') || url.startsWith('devtools:')
    const dev = devOrigin !== null && (url.startsWith(devOrigin) || url.startsWith(devOrigin.replace(/^http/, 'ws')))
    callback({ cancel: !(local || dev) })
  })
}

async function openWith(op: (opener: BookOpener, onProgress: ProgressHandler) => Promise<LoadedBook>): Promise<BookSummary> {
  const book = await op(opener, sendProgress)
  engine.clearCache()
  const draft = new BookDraft(book, path.join(app.getPath('userData'), 'drafts'))
  drafts.set(book, draft)
  await draft.restore()
  setWindowTitle(book.summary.metadata.title || book.fileName)
  return book.summary
}

async function isWritableFolder(dir: string): Promise<boolean> {
  try {
    if (!path.isAbsolute(dir) || !(await stat(dir)).isDirectory()) return false
    await access(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function batchSettings(settings: SettingsState): SettingsState {
  const { values, issues } = normalizeSettings(settings.values)
  const invalid = issues.find(issue => issue.level === 'error')
  if (invalid) throw new BookError('IO', invalid.message)
  return { ...settings, values }
}

function registerIpc(): void {
  assistant = createAssistant(app.getPath('userData'))
  handle(CHANNELS.assistantStatus, () => assistant.status())
  handle(CHANNELS.assistantKey, (key: unknown, remember: unknown) => {
    if ((typeof key !== 'string' && key !== null) || typeof remember !== 'boolean') throw new Error('AI_KEY')
    return assistant.setKey(key, remember)
  })
  handle(CHANNELS.assistantAsk, (input: unknown) => assistant.ask(input))
  handle(CHANNELS.assistantCancel, () => assistant.cancel())

  handle(CHANNELS.theme, (raw: unknown) => {
    const mode = z.enum(['auto', 'dark', 'light']).parse(raw)
    // 系统标题栏、原生菜单和网页配色使用同一偏好，跟随系统时解除手动覆盖。
    nativeTheme.themeSource = mode === 'auto' ? 'system' : mode
  })
  handle(CHANNELS.locale, (locale: unknown) => {
    setLocale(z.string().max(10).parse(locale))
    installMenu()
  })
  handle(CHANNELS.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    platform: process.platform as AppInfo['platform'],
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    isPackaged: app.isPackaged
  }))

  handle(CHANNELS.openDialog, async (): Promise<OpenDialogResult> => {
    const options: Electron.OpenDialogOptions = {
      title: t('打开电子书'),
      buttonLabel: t('打开'),
      filters: [
        { name: t('电子书'), extensions: [...BOOK_FORMATS] },
        ...BOOK_FORMATS.map(format => ({
          name: format === 'txt' ? t('TXT 文本') : t('{0} 电子书', format.toUpperCase()),
          extensions: [format]
        }))
      ],
      properties: ['openFile', 'multiSelections']
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return { canceled: true }
    if (result.filePaths.length > 1) return { canceled: false, selection: await collectBooks(result.filePaths) }
    return { canceled: false, summary: await openWith((o, p) => o.openFile(filePath, p)) }
  })

  handle(CHANNELS.batchPick, async (raw: unknown) => {
    const mode = z.enum(['files', 'folder']).parse(raw)
    const options: Electron.OpenDialogOptions = mode === 'folder'
      ? { title: t('添加文件夹'), properties: ['openDirectory', 'multiSelections'] }
      : { title: t('添加书籍'), properties: ['openFile', 'multiSelections'], filters: [{ name: t('电子书'), extensions: [...BOOK_FORMATS] }] }
    const result = await dialog.showOpenDialog(mainWindow!, options)
    return result.canceled ? null : collectBooks(result.filePaths)
  })
  handle(CHANNELS.batchScan, (paths: unknown) => collectBooks(batchPaths.parse(paths)))
  handle(CHANNELS.batchDirectory, async () => {
    if (batch.running || preparingBatch) throw new BookError('IO', '已有批量任务正在运行')
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: t('选择导出目录'), defaultPath: exportDirectory ?? app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    const dir = result.filePaths[0]
    if (!await isWritableFolder(dir)) throw new BookError('IO', '导出目录不可用，请选择可写入的文件夹')
    exportDirectory = dir
    return dir
  })
  handle(CHANNELS.batchReveal, async () => {
    const dir = exportDirectory
    if (!dir || !(await stat(dir).catch(() => null))?.isDirectory() || await shell.openPath(dir)) {
      throw new BookError('IO', '无法打开导出目录')
    }
  })
  handle(CHANNELS.batchPreview, (raw: unknown) => {
    const request = batchPreviewSchema.parse(raw) as unknown as BatchPreviewRequest
    if (preparingBatch) throw new BookError('IO', '已有批量任务正在运行')
    return batch.preview({ ...request, settings: batchSettings(request.settings) })
  })
  handle(CHANNELS.batchPreviewClose, () => batch.closePreview())
  handle(CHANNELS.batchRun, async (raw: unknown) => {
    const request = batchSchema.parse(raw) as unknown as BatchRequest
    // 只接受本次窗口通过原生对话框选择的目录，输出文件名由主进程生成。
    if (batch.running || preparingBatch) throw new BookError('IO', '已有批量任务正在运行')
    preparingBatch = request.runId
    const writable = request.directory === exportDirectory && await isWritableFolder(request.directory)
    if (preparingBatch !== request.runId) return
    preparingBatch = null
    if (!writable) throw new BookError('IO', '导出目录不可用，请选择可写入的文件夹')
    batchTask = batch.run({ ...request, settings: batchSettings(request.settings) })
    try {
      await batchTask
    } finally {
      batchTask = undefined
    }
  })
  handle(CHANNELS.batchCancel, stopBatch)

  handle(CHANNELS.openPath, (filePath: unknown) => {
    const parsed = filePathSchema.parse(filePath)
    return openWith((o, p) => o.openFile(parsed, p))
  })

  handle(CHANNELS.openSample, async () => {
    const file = samplePath()
    if (!existsSync(file)) throw new BookError('IO', '找不到示例书，请先运行 npm run sample 生成')
    const summary = await openWith((o, p) => o.openFile(file, p))
    summary.isSample = true
    return summary
  })

  handle(CHANNELS.openDropped, (payload: unknown) => {
    const { fileName, bytes } = droppedSchema.parse(payload)
    return openWith((o, p) => o.openBytes(path.basename(fileName), bytes, p))
  })

  handle(CHANNELS.cancelOpen, () => {
    opener.cancel()
  })

  handle(CHANNELS.closeBook, (bookId: unknown) => {
    const id = bookIdSchema.parse(bookId)
    if (closeBook(id)) {
      engine.clearCache()
      setWindowTitle()
    }
  })

  handle(CHANNELS.previewChapter, (bookId: unknown, index: number, html: string) => {
    const book = getBook(bookIdSchema.parse(bookId))
    const draft = book && drafts.get(book)
    if (!draft) throw new BookError('IO', '书籍已关闭')
    return draft.preview(index, html)
  })

  handle(CHANNELS.editBook, async (bookId: unknown, edit: BookEdit) => {
    const book = getBook(bookIdSchema.parse(bookId))
    const draft = book && drafts.get(book)
    if (!book || !draft) throw new BookError('IO', '书籍已关闭')
    const result = await draft.edit(edit)
    if (getBook(book.bookId) === book) {
      engine.clearCache()
      setWindowTitle(result.summary.metadata.title)
    }
    return result
  })

  handle(CHANNELS.getChapters, (bookId: unknown) => {
    const book = getBook(bookIdSchema.parse(bookId))
    if (!book) throw new BookError('IO', '书籍已关闭')
    return book.chapters
  })

  handle(CHANNELS.reparseTxt, (bookId: unknown, options: unknown) => {
    const id = bookIdSchema.parse(bookId)
    const book = getBook(id)
    if (!book || book.summary.format !== 'txt') throw new BookError('IO', '当前没有可重新解析的文本')
    const txtOptions = txtOptionsSchema.parse(options) as TxtOptions
    return openWith((o, p) => o.reparse(book, txtOptions, p))
  })

  handle(CHANNELS.listFonts, async () => ({ system: await listSystemFonts(), user: listUserFonts() }))

  handle(CHANNELS.addFontDialog, async () => {
    const options: Electron.OpenDialogOptions = {
      title: t('选择字体文件'),
      buttonLabel: t('添加'),
      filters: [{ name: t('字体文件'), extensions: ['ttf', 'otf', 'ttc', 'otc'] }],
      properties: ['openFile']
    }
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null
    return addUserFont(filePath)
  })

  handle(CHANNELS.addFont, (filePath: unknown) => addUserFont(filePathSchema.parse(filePath)))
  handle(CHANNELS.removeFont, (id: unknown) => removeUserFont(fontIdSchema.parse(id)))

  handle(CHANNELS.typeset, (request: unknown) => engine.request(typesetRequestSchema.parse(request) as unknown as TypesetRequest))

  handle(CHANNELS.cancelTypeset, () => {
    engine.cancel()
  })

  handle(CHANNELS.exportPdf, async (request: unknown) => {
    const parsed = typesetRequestSchema.extend({ checksum: z.string().length(64) }).parse(request) as unknown as TypesetRequest & { checksum: string }
    const book = getBook(parsed.bookId)
    if (!book) throw new BookError('IO', '书籍已关闭，无法导出')
    engine.exportReady(parsed)
    const baseDir = book.filePath && !book.summary.isSample ? path.dirname(book.filePath) : app.getPath('documents')
    const defaultName = `${toSafeFileName(book.summary.metadata.title || book.fileName.replace(/\.[^.]+$/, ''))}.pdf`
    const options: Electron.SaveDialogOptions = {
      title: t('导出 PDF'),
      buttonLabel: t('导出'),
      defaultPath: path.join(baseDir, defaultName),
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation']
    }
    const save = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (save.canceled || !save.filePath) return { canceled: true as const }
    if (path.extname(save.filePath).toLowerCase() !== '.pdf' || save.filePath === book.filePath) {
      throw new BookError('IO', '请另存为 .pdf 文件，原书不会被修改')
    }
    const ready = engine.exportReady(parsed)
    try {
      // Write in the destination folder first so a failed export keeps the old PDF intact.
      const temp = path.join(path.dirname(save.filePath), '.typepage-' + randomUUID() + '.tmp')
      try {
        await writeFile(temp, ready.bytes, { flag: 'wx' })
        await rename(temp, save.filePath)
      } finally {
        await rm(temp, { force: true }).catch(() => undefined)
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        throw new BookError('IO', '无法写入文件：它可能正在被其他程序占用。请关闭占用它的程序后重试，或换一个文件名。', String(error))
      }
      throw new BookError('IO', '写入 PDF 失败，请检查磁盘空间与文件夹权限后重试。', String(error))
    }
    return { canceled: false as const, filePath: save.filePath, bytes: ready.bytes.length, checksum: ready.checksum, version: ready.version }
  })

  handle(CHANNELS.storeLoad, () => store.load())
  handle(CHANNELS.storeSave, (state: unknown) => {
    store.save(persistedSchema.parse(state) as unknown as PersistedState)
  })

  const pdfPathSchema = z
    .string()
    .min(1)
    .max(4096)
    .refine((value) => path.isAbsolute(value) && value.toLowerCase().endsWith('.pdf'), '只能操作 PDF 文件')
  handle(CHANNELS.revealFile, (filePath: unknown) => {
    shell.showItemInFolder(pdfPathSchema.parse(filePath))
  })
  handle(CHANNELS.openFile, async (filePath: unknown) => {
    const error = await shell.openPath(pdfPathSchema.parse(filePath))
    if (error) throw new BookError('IO', '无法打开这个 PDF 文件', error)
  })
}

function installMenu(): void {
  try {
    Menu.setApplicationMenu(buildAppMenu(sendMenuAction))
  } catch (error) {
    console.error('[menu] 带快捷键的菜单创建失败，改用无快捷键菜单', error)
    Menu.setApplicationMenu(buildAppMenu(sendMenuAction, false))
  }
}

async function bootstrap(): Promise<void> {
  await initUserFonts(app.getPath('userData'))
  store = new AppStore()
  opener = new BookOpener()
  engine = new TypesetEngine(sendProgress)
  batch = new BatchEngine(event => mainWindow?.webContents.send(CHANNELS.batchProgress, event), path.join(app.getPath('userData'), 'drafts'))
  nativeTheme.on('updated', () => {
    mainWindow?.setBackgroundColor(windowBackground())
    if (process.platform === 'win32') mainWindow?.setTitleBarOverlay(windowControls())
  })
  installSessionGuards()
  registerProtocolHandlers({ getDocument: id => engine.getDocument(id) ?? batch.getDocument(id) })
  registerIpc()
  installMenu()
  mainWindow = createWindow()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('com.typepage.app')

  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  app.whenReady().then(bootstrap)

  app.on('activate', () => {
    if (store && !mainWindow) mainWindow = createWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // The renderer has closed. Do not terminate Node with the final write still pending.
  app.once('will-quit', event => {
    assistant?.cancel()
    batch?.dispose()
    opener?.dispose()
    engine?.dispose()
    if (!store) return
    event.preventDefault()
    // 等待临时文件关闭、清理，以及外接盘上可能已开始的独占复制。
    void Promise.allSettled([store.flush(), batchTask]).then(() => app.quit())
  })
}
