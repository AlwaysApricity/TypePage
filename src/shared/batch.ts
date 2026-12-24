import type { SettingsState } from './types'

export const BATCH_LIMIT = 5000

export interface BatchRequest {
  runId: string
  paths: string[]
  directory: string
  settings: SettingsState
  useDrafts: boolean
}

export interface BatchPreviewRequest {
  path: string
  settings: SettingsState
  useDrafts: boolean
}

export interface BatchPreviewResult {
  bytes: Uint8Array
  warnings: string[]
}

export type BatchStage = 'reading' | 'parsing' | 'typesetting' | 'printing' | 'saving' | 'done' | 'failed' | 'canceled'

export interface BatchEvent {
  runId: string
  path: string
  stage: BatchStage
  /** 单本当前阶段的进度，0–100 */
  percent: number
  outputPath?: string
  bytes?: number
  error?: string
  warnings?: string[]
}

export interface BatchSelection {
  paths: string[]
  skipped: number
}
