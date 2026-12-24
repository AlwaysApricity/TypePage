import { create } from 'zustand'
import { BATCH_LIMIT, type BatchEvent, type BatchSelection } from '@shared/batch'
import type { SettingsState } from '@shared/types'
import { formatFromFileName, type BookFormat } from '@shared/formats'

export type QueueRow = Omit<BatchEvent, 'runId' | 'stage'> & { stage: BatchEvent['stage'] | 'pending' }
export type Scope = 'waiting' | 'failed' | 'all'

interface Queue {
  visible: boolean
  rows: QueueRow[]
  directory: string
  useDrafts: boolean
  busy: boolean
  runId: string | null
  stopping: boolean
  error: string
  skipped: number
  reveal(): Promise<void>
  show(selection?: BatchSelection): void
  leave(): void
  pick(source: 'files' | 'folder' | string[]): Promise<void>
  chooseDirectory(): Promise<void>
  remove(path?: string): void
  prepareAll(): void
  retainFormats(formats: BookFormat[]): void
  start(settings: SettingsState, scope: Scope): Promise<void>
  cancel(): Promise<void>
}

const pending = (path: string): QueueRow => ({ path, stage: 'pending', percent: 0 })
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const pathKey = (path: string) => navigator.platform.startsWith('Win') ? path.toLowerCase() : path

/** 队列在当前窗口内保留，切换语言或返回单书工作台不丢失转换记录。 */
export const useBatch = create<Queue>()((set, get) => ({
  visible: false, rows: [], directory: '', useDrafts: false, runId: null,
  busy: false, stopping: false, error: '', skipped: 0,

  show(selection) {
    if (get().runId) return
    set({ visible: true, error: '', skipped: 0 })
    if (!selection) return
    const { rows } = get()
    const known = new Set(rows.map(row => pathKey(row.path)))
    const additions: QueueRow[] = []
    let skipped = selection.skipped
    for (const path of selection.paths) {
      const key = pathKey(path)
      if (known.has(key)) {
        skipped++
        continue
      }
      additions.push(pending(path))
      known.add(key)
    }
    if (known.size > BATCH_LIMIT) return set({ error: '每批最多添加 5,000 本书' })
    if (!selection.paths.length) return set({ error: '没有找到支持的电子书' })
    set({ rows: rows.concat(additions), skipped })
  },

  leave() {
    if (!get().busy && !get().runId) set({ visible: false })
  },

  async pick(source) {
    if (get().runId || get().busy) return
    set({ visible: true, busy: true, error: '', skipped: 0 })
    try {
      if (Array.isArray(source) && source.length > BATCH_LIMIT) throw new Error('每批最多添加 5,000 本书')
      const selection = Array.isArray(source)
        ? await window.typepage.batchScan(source) : await window.typepage.batchPick(source)
      if (selection) get().show(selection)
    } catch (error) {
      set({ error: errorText(error) })
    } finally {
      set({ busy: false })
    }
  },

  async chooseDirectory() {
    if (get().runId || get().busy) return
    set({ busy: true, error: '' })
    try {
      const directory = await window.typepage.batchDirectory()
      if (directory) set({ directory })
    } catch (error) {
      set({ error: errorText(error) })
    } finally {
      set({ busy: false })
    }
  },

  async reveal() {
    try { await window.typepage.batchReveal() }
    catch (error) { set({ error: errorText(error) }) }
  },

  remove(path) {
    if (get().runId || get().busy) return
    set({ rows: path ? get().rows.filter(row => row.path !== path) : [], error: '', skipped: 0 })
  },

  prepareAll() {
    const { rows, busy, runId } = get()
    if (busy || runId) return
    // 即使之前只转换过部分书，应用新版式后也应对整个队列生效。
    set({ rows: rows.map(row => row.stage === 'pending' ? row : pending(row.path)), error: '', skipped: 0 })
  },

  retainFormats(formats) {
    const { rows, busy, runId } = get()
    if (busy || runId || rows.some(row => row.stage !== 'pending')) return
    const selected = rows.filter(row => {
      const format = formatFromFileName(row.path)
      return format && formats.includes(format)
    })
    if (selected.length) set({ rows: selected, error: '', skipped: 0 })
  },

  async start(settings, scope) {
    if (get().runId || get().busy || !get().rows.length) return
    if (!get().directory) await get().chooseDirectory()
    const { directory, rows, useDrafts } = get()
    if (!directory || get().runId || get().busy) return
    const runId = crypto.randomUUID()
    const indices = new Map<string, number>()
    const queued = rows.map((row, index) => {
      const include = scope === 'all' || (scope === 'failed'
        ? row.stage === 'failed' : row.stage === 'pending' || row.stage === 'canceled')
      if (!include) return row
      indices.set(row.path, index)
      return pending(row.path)
    })
    if (!indices.size) return
    set({ rows: queued, runId, stopping: false, error: '', skipped: 0 })
    const unsubscribe = window.typepage.onBatchProgress(event => {
      const i = indices.get(event.path)
      if (event.runId !== runId || get().runId !== runId || i === undefined) return
      const next = get().rows.slice()
      next[i] = event
      set({ rows: next })
    })
    try {
      await window.typepage.batchRun({ runId, paths: [...indices.keys()], settings, directory, useDrafts })
      // 取消时主进程只发当前项。已发布的 PDF，即使在取消的瞬间完成，也保持成功。
      const next = get().rows.slice()
      for (const i of indices.values()) {
        const row = next[i]
        if (!['done', 'failed', 'canceled'].includes(row.stage)) {
          next[i] = { ...pending(row.path), stage: 'canceled' }
        }
      }
      set({ rows: next })
    } catch (error) {
      // 目录失效等整批错误不应抹掉之前的成功记录，也不能把已写出的文件列为未完成。
      const next = get().rows.map((row, i) => row.stage === 'done' || row.stage === 'failed' ? row : rows[i])
      set({ rows: next, error: errorText(error) })
    } finally {
      unsubscribe()
      set({ runId: null, stopping: false })
    }
  },

  async cancel() {
    if (!get().runId || get().stopping) return
    set({ stopping: true })
    try { await window.typepage.batchCancel() }
    catch (error) { set({ stopping: false, error: errorText(error) }) }
  }
}))

export function summary(rows: QueueRow[]) {
  let done = 0, failed = 0, canceled = 0, progress = 0
  let current: QueueRow | undefined
  for (const row of rows) {
    if (row.stage === 'done') done++
    else if (row.stage === 'failed') failed++
    else if (row.stage === 'canceled') canceled++
    else if (row.stage !== 'pending') current = row
    progress += row.percent
  }
  const waiting = rows.length - done - failed
  const percent = rows.length ? Math.min(waiting ? 99 : 100, Math.floor(progress / rows.length)) : 0
  return { done, failed, canceled, waiting, current, percent }
}
