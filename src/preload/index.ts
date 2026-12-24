import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { BatchEvent } from '@shared/batch'
import { CHANNELS, type TypePageApi } from '@shared/ipc'
import type { MenuAction, ProgressEvent } from '@shared/types'

/** 主进程抛出的错误带着 TPERR:{json} 前缀；这里还原成带 code 的 Error，界面才能区分「已取消」「受 DRM 保护」等 */
function decodeError(error: unknown): Error {
  const raw = error instanceof Error ? error.message : String(error)
  const match = raw.match(/TPERR:(\{.*\})/)
  if (match) {
    try {
      const payload = JSON.parse(match[1]!) as { code?: string; message?: string; detail?: string }
      return Object.assign(new Error(payload.message ?? '操作失败'), { code: payload.code ?? 'INTERNAL', detail: payload.detail })
    } catch {
      /* 落到下面的通用处理 */
    }
  }
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '')
  return Object.assign(new Error(cleaned || '操作失败'), { code: 'INTERNAL' })
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch (error) {
    throw decodeError(error)
  }
}

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => handler(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: TypePageApi = {
  assistantStatus: () => invoke(CHANNELS.assistantStatus),
  assistantKey: (key, remember) => invoke(CHANNELS.assistantKey, key, remember),
  assistantAsk: (input) => invoke(CHANNELS.assistantAsk, input),
  assistantCancel: () => invoke(CHANNELS.assistantCancel),
  setLanguage: (locale) => invoke(CHANNELS.locale, locale),
  setTheme: mode => invoke(CHANNELS.theme, mode),
  appInfo: () => invoke(CHANNELS.appInfo),
  openDialog: () => invoke(CHANNELS.openDialog),
  batchPick: mode => invoke(CHANNELS.batchPick, mode),
  batchScan: paths => invoke(CHANNELS.batchScan, paths),
  batchDirectory: () => invoke(CHANNELS.batchDirectory),
  batchReveal: () => invoke(CHANNELS.batchReveal),
  batchPreview: request => invoke(CHANNELS.batchPreview, request),
  batchPreviewClose: () => invoke(CHANNELS.batchPreviewClose),
  batchRun: request => invoke(CHANNELS.batchRun, request),
  batchCancel: () => invoke(CHANNELS.batchCancel),
  onBatchProgress: handler => subscribe<BatchEvent>(CHANNELS.batchProgress, handler),
  openPath: (filePath) => invoke(CHANNELS.openPath, filePath),
  openSample: () => invoke(CHANNELS.openSample),
  openDropped: (fileName, bytes) => invoke(CHANNELS.openDropped, { fileName, bytes }),
  cancelOpen: () => invoke(CHANNELS.cancelOpen),
  closeBook: (bookId) => invoke(CHANNELS.closeBook, bookId),
  previewChapter: (id, index, html) => invoke(CHANNELS.previewChapter, id, index, html),
  editBook: (bookId, edit) => invoke(CHANNELS.editBook, bookId, edit),
  getChapters: (bookId) => invoke(CHANNELS.getChapters, bookId),
  reparseTxt: (bookId, options) => invoke(CHANNELS.reparseTxt, bookId, options),
  listFonts: () => invoke(CHANNELS.listFonts),
  addFontDialog: () => invoke(CHANNELS.addFontDialog),
  addFont: (filePath) => invoke(CHANNELS.addFont, filePath),
  removeFont: (id) => invoke(CHANNELS.removeFont, id),
  typeset: (request) => invoke(CHANNELS.typeset, request),
  cancelTypeset: () => invoke(CHANNELS.cancelTypeset),
  exportPdf: (request) => invoke(CHANNELS.exportPdf, request),
  loadStore: () => invoke(CHANNELS.storeLoad),
  saveStore: (state) => invoke(CHANNELS.storeSave, state),
  revealFile: (filePath) => invoke(CHANNELS.revealFile, filePath),
  openFile: (filePath) => invoke(CHANNELS.openFile, filePath),
  getDroppedPath: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  onMenuAction: (handler) => subscribe<MenuAction>(CHANNELS.menuAction, handler),
  onProgress: (handler) => subscribe<ProgressEvent>(CHANNELS.progress, handler)
}

contextBridge.exposeInMainWorld('typepage', api)
