import type { SettingsState } from '../types'

export interface HistoryState {
  past: SettingsState[]
  present: SettingsState
  future: SettingsState[]
  /** 上一次修改的合并键与时间；相同键在合并窗口内的连续修改只算一次 */
  lastKey: string | null
  lastAt: number
}

export const HISTORY_LIMIT = 200
export const COALESCE_MS = 800

export function createHistory(present: SettingsState): HistoryState {
  return { past: [], present, future: [], lastKey: null, lastAt: 0 }
}

export function canUndo(history: HistoryState): boolean {
  return history.past.length > 0
}

export function canRedo(history: HistoryState): boolean {
  return history.future.length > 0
}

/**
 * 记录一次修改。coalesceKey 相同且间隔小于 COALESCE_MS 时（连续拖动滑块、连续输入数字）
 * 只替换当前状态，不新增撤销步；之后任何其他操作都会打断合并。
 */
export function pushChange(
  history: HistoryState,
  next: SettingsState,
  options: { coalesceKey?: string; now?: number } = {}
): HistoryState {
  const now = options.now ?? Date.now()
  const key = options.coalesceKey ?? null
  const coalesce = key !== null && key === history.lastKey && now - history.lastAt < COALESCE_MS && history.past.length > 0
  const past = coalesce ? history.past : [...history.past, history.present].slice(-HISTORY_LIMIT)
  return { past, present: next, future: [], lastKey: key, lastAt: now }
}

/** 打断合并窗口：例如松开滑块、切换书籍、应用模板之后 */
export function sealHistory(history: HistoryState): HistoryState {
  return history.lastKey === null ? history : { ...history, lastKey: null, lastAt: 0 }
}

export function undo(history: HistoryState): HistoryState {
  const previous = history.past[history.past.length - 1]
  if (!previous) return history
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    lastKey: null,
    lastAt: 0
  }
}

export function redo(history: HistoryState): HistoryState {
  const [next, ...rest] = history.future
  if (!next) return history
  return {
    past: [...history.past, history.present].slice(-HISTORY_LIMIT),
    present: next,
    future: rest,
    lastKey: null,
    lastAt: 0
  }
}

/** 用新的基线替换整个历史（例如打开另一本书、应用模板时保留撤销能力） */
export function resetHistory(present: SettingsState): HistoryState {
  return createHistory(present)
}
