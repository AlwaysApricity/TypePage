import { createContext, createElement, useContext, type ReactNode } from 'react'
import { create, useStore, type StoreApi } from 'zustand'
import { t } from '@shared/i18n'
import { DEFAULT_SETTINGS, makeSettingsState, PRESET_EXPLICIT_PATHS } from '@shared/settings/defaults'
import { createHistory, pushChange, redo, sealHistory, undo, type HistoryState } from '@shared/settings/history'
import { addExplicit, getByPath, setByPath } from '@shared/settings/paths'
import { normalizeSettings } from '@shared/settings/validate'
import type { SettingsState } from '@shared/types'
import { stableStringify } from '@shared/util/hash'
import { allFonts } from '../lib/format'
import { matchPreset, useAppStore, withAvailableFonts, type AppState } from './app'

type LayoutState = Pick<AppState,
  'settings' | 'history' | 'setSetting' | 'setSettings' | 'resetSetting' | 'setMargins' | 'seal' |
  'inspectorTab' | 'setInspectorTab' | 'undo' | 'redo' | 'resetAll' | 'activePresetId' |
  'applyPreset' | 'savePreset' | 'deletePreset'
>

function unified(source: SettingsState = makeSettingsState()): SettingsState {
  const next = makeSettingsState(source.values, source.explicit)
  next.values.style.strategy = 'unify'
  return next
}

/** 仅在创建新队列时读取工作台快照。后续修改不触发单书排版、保存设置或改写其撤销栈。 */
export const useBatchSettings = create<LayoutState & { enter(): void }>()((set, get) => {
  const initial = unified()
  function update(history: HistoryState, activePresetId = matchPreset(history.present.values, useAppStore.getState().presets)) {
    set({ history, settings: history.present, activePresetId })
  }

  function commit(next: SettingsState, coalesceKey?: string, presetId?: string) {
    const { values, issues } = normalizeSettings(next.values)
    const settings = { values, explicit: next.explicit }
    const { history } = get()
    if (stableStringify(settings) !== stableStringify(history.present)) {
      update(pushChange(history, settings, { coalesceKey }), presetId)
    } else if (presetId) set({ activePresetId: presetId })
    for (const issue of issues) {
      if (issue.level === 'adjust' && issue.path.startsWith('page.margins')) useAppStore.getState().toast('info', issue.message)
    }
  }

  return {
    settings: initial,
    history: createHistory(initial),
    activePresetId: null,
    inspectorTab: 'text',

    enter() {
      const { settings, activePresetId } = useAppStore.getState()
      update(createHistory(unified(settings)), settings.values.style.strategy === 'unify' ? activePresetId : undefined)
      set({ inspectorTab: 'text' })
    },
    setInspectorTab(inspectorTab) { set({ inspectorTab }) },
    setSetting(path, value, key) { get().setSettings([[path, value]], key) },
    setMargins(value, key) {
      get().setSettings(['top', 'right', 'bottom', 'left'].map(side => ['page.margins.' + side, value] as const), key)
    },
    setSettings(patches, key) {
      let { values, explicit } = get().settings
      for (const [path, value] of patches) {
        values = setByPath(values, path, value)
        explicit = addExplicit(explicit, path)
      }
      commit({ values, explicit }, key)
    },
    resetSetting(path) {
      const { values, explicit } = get().settings
      commit({
        values: setByPath(values, path, getByPath(DEFAULT_SETTINGS, path)),
        explicit: explicit.filter(p => p !== path)
      })
    },
    resetAll() {
      const app = useAppStore.getState()
      commit(withAvailableFonts(unified(), allFonts(app.fonts)))
      app.toast('info', '已恢复默认设置')
    },
    applyPreset(id) {
      const app = useAppStore.getState()
      const preset = app.presets.find(item => item.id === id)
      if (!preset) return
      const settings = makeSettingsState(preset.settings, preset.explicit ?? PRESET_EXPLICIT_PATHS)
      commit(withAvailableFonts(settings, allFonts(app.fonts)), undefined, id)
      app.toast('info', t('已应用模板「{0}」', preset.builtin ? t(preset.name) : preset.name))
    },
    savePreset(name) {
      const id = useAppStore.getState().savePreset(name, get().settings)
      set({ activePresetId: id })
      return id
    },
    deletePreset(id) {
      useAppStore.getState().deletePreset(id)
      if (get().activePresetId === id) set({ activePresetId: null })
    },
    seal() { set({ history: sealHistory(get().history) }) },
    undo() { if (get().history.past.length) update(undo(get().history)) },
    redo() { if (get().history.future.length) update(redo(get().history)) }
  }
})

type LayoutStore = Pick<StoreApi<LayoutState>, 'getState' | 'getInitialState' | 'subscribe'>
const LayoutContext = createContext<LayoutStore>(useAppStore)

export function BatchSettingsProvider({ children }: { children: ReactNode }) {
  return createElement(LayoutContext.Provider, { value: useBatchSettings }, children)
}

export function useLayoutSettings<T>(selector: (state: LayoutState) => T): T {
  return useStore(useContext(LayoutContext), selector)
}

export function useIsBatchLayout(): boolean {
  return useContext(LayoutContext) === useBatchSettings
}
