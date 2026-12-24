import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PersistedState } from '@shared/ipc'
import { isBookFormat } from '@shared/formats'
import { BUILTIN_PRESETS, DEFAULT_SETTINGS, makeSettingsState } from '@shared/settings/defaults'
import { normalizeSettings } from '@shared/settings/validate'
import type { Preset, RecentFile } from '@shared/types'

const MAX_RECENT = 5
const MAX_PRESETS = 100
const BUILTIN_IDS = new Set(BUILTIN_PRESETS.map((p) => p.id))

export function defaultState(): PersistedState {
  return {
    version: 1,
    settings: makeSettingsState(DEFAULT_SETTINGS, []),
    presets: [],
    activePresetId: null,
    recent: [],
    ui: { tocOpen: true, mode: 'quick', inspectorTab: 'text' }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strings(value: unknown, max: number): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length <= 200).slice(0, max) : []
}

function sanitizePreset(raw: unknown): Preset | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  if (!isRecord(raw.settings)) return null
  const id = BUILTIN_IDS.has(raw.id) ? `user-${raw.id}` : raw.id
  return {
    id: id.slice(0, 80),
    name: raw.name.trim().slice(0, 40) || '未命名模板',
    builtin: false,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 120) : undefined,
    settings: normalizeSettings(raw.settings as unknown as Preset['settings']).values,
    explicit: strings(raw.explicit, 200)
  }
}

function sanitizeRecent(raw: unknown): RecentFile | null {
  if (!isRecord(raw) || typeof raw.path !== 'string' || typeof raw.title !== 'string') return null
  if (!isBookFormat(raw.format)) return null
  return {
    path: raw.path,
    title: raw.title.slice(0, 200),
    format: raw.format,
    lastOpened: typeof raw.lastOpened === 'number' && Number.isFinite(raw.lastOpened) ? raw.lastOpened : 0,
    exists: typeof raw.exists === 'boolean' ? raw.exists : true
  }
}

/** 把磁盘上的任意内容收敛成一份合法状态；任何异常字段都回退到默认值 */
export function sanitizeState(raw: unknown): PersistedState {
  const fallback = defaultState()
  if (!isRecord(raw)) return fallback
  const settings =
    isRecord(raw.settings) && isRecord(raw.settings.values)
      ? { values: normalizeSettings(raw.settings.values as unknown as PersistedState['settings']['values']).values, explicit: strings(raw.settings.explicit, 200) }
      : fallback.settings
  const presets = Array.isArray(raw.presets) ? raw.presets.map(sanitizePreset).filter((p): p is Preset => p !== null).slice(0, MAX_PRESETS) : []
  const recent = Array.isArray(raw.recent) ? raw.recent.map(sanitizeRecent).filter((r): r is RecentFile => r !== null).slice(0, MAX_RECENT) : []
  const ui = isRecord(raw.ui) ? raw.ui : {}
  return {
    version: 1,
    settings,
    presets,
    activePresetId: typeof raw.activePresetId === 'string' ? raw.activePresetId.slice(0, 80) : null,
    recent,
    ui: {
      tocOpen: typeof ui.tocOpen === 'boolean' ? ui.tocOpen : fallback.ui.tocOpen,
      mode: ui.mode === 'pdf' ? 'pdf' : 'quick',
      inspectorTab: ui.inspectorTab === 'page' || ui.inspectorTab === 'style' ? ui.inspectorTab : 'text'
    }
  }
}

/** 设置、模板与最近文件的本地 JSON 存储（位于应用用户数据目录） */
export class AppStore {
  private readonly file: string
  private state: PersistedState
  private timer: NodeJS.Timeout | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(dir: string = app.getPath('userData')) {
    this.file = path.join(dir, 'typepage-store.json')
    this.state = this.read()
  }

  private read(): PersistedState {
    try {
      if (!existsSync(this.file)) return defaultState()
      return sanitizeState(JSON.parse(readFileSync(this.file, 'utf-8')))
    } catch {
      return defaultState()
    }
  }

  load(): PersistedState {
    return structuredClone(this.state)
  }

  /** 立即替换状态并做防抖写入 */
  save(next: PersistedState): void {
    this.state = sanitizeState(next)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, 400)
  }

  /** 把最新状态落盘（先写临时文件再改名，避免写到一半被读到） */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const snapshot = JSON.stringify(this.state, null, 2)
    this.writing = this.writing.then(async () => {
      try {
        mkdirSync(path.dirname(this.file), { recursive: true })
        const tmp = `${this.file}.tmp`
        await writeFile(tmp, snapshot, 'utf-8')
        renameSync(tmp, this.file)
      } catch (error) {
        console.error('[store] 保存失败', error)
      }
    })
    return this.writing
  }
}
