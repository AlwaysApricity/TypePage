import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHistory } from '../../../src/shared/settings/history'
import { makeSettingsState } from '../../../src/shared/settings/defaults'
import { useAppStore } from '../../../src/renderer/src/store/app'
import { useBatchSettings } from '../../../src/renderer/src/store/batch-settings'

const batch = useBatchSettings.getState
const app = useAppStore.getState
const saveStore = vi.fn().mockResolvedValue(undefined)

describe('独立批量版式', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { typepage: { saveStore } })
    const settings = makeSettingsState()
    settings.values.typography.body.sizePt = 13
    settings.values.typography.body.font.latin = 'Georgia'
    settings.explicit.push('typography.body.sizePt')
    useAppStore.setState({
      settings, history: createHistory(settings), inspectorTab: 'style', toast: vi.fn(),
      settingsVersion: 11, mode: 'pdf', pdf: { bytes: Uint8Array.of(12), version: 11, checksum: 'sample' }
    })
    batch().enter()
  })

  afterEach(() => {
    useBatchSettings.setState(useBatchSettings.getInitialState(), true)
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('沿用单书当前版式，在批量队列中默认统一排版，保留单书预览和撤销栈', () => {
    const original = app()
    expect(batch().settings.values.style.strategy).toBe('unify')
    expect(batch().settings.values.typography.body.sizePt).toBe(13)
    expect(batch().settings.values.typography.body.font.latin).toBe('Georgia')
    expect(batch().settings.values.typography).not.toBe(original.settings.values.typography)
    expect(batch().settings.explicit).toEqual(original.settings.explicit)
    expect(batch().inspectorTab).toBe('text')
    batch().setInspectorTab('page')
    batch().setSetting('page.paper', 'A4')
    batch().setSetting('typography.body.font.latin', 'Arial')
    batch().setSetting('style.showCover', false)
    expect(batch().settings.values.page).toMatchObject({ paper: 'A4', widthMm: 210, heightMm: 297 })
    expect(batch().settings.values.style.showCover).toBe(false)
    expect(app()).toBe(original)
    expect(original.settings.values.page.paper).toBe('A5')
    expect(original.settings.values.style.strategy).toBe('keep')
    expect(original.history.past).toHaveLength(0)
    expect(saveStore).not.toHaveBeenCalled()
  })

  it('连续调整合并，四边联动作为一次修改，独立撤销、重做和重置', () => {
    batch().setSetting('typography.body.sizePt', 15, 'size')
    batch().setSetting('typography.body.sizePt', 16, 'size')
    batch().seal()
    batch().setMargins(25)
    expect(batch().history.past).toHaveLength(2)
    expect(batch().settings.values.page.margins).toEqual({ top: 25, bottom: 25, left: 25, right: 25 })
    batch().undo()
    expect(batch().settings.values.page.margins).toEqual(app().settings.values.page.margins)
    batch().undo()
    expect(batch().settings.values.typography.body.sizePt).toBe(13)
    batch().redo()
    expect(batch().settings.values.typography.body.sizePt).toBe(16)
    batch().resetSetting('typography.body.sizePt')
    expect(batch().settings.values.typography.body.sizePt).toBe(12)
    expect(batch().settings.explicit).not.toContain('typography.body.sizePt')
    batch().resetAll()
    expect(batch().settings.values.style.strategy).toBe('unify')
    expect(batch().history.future).toEqual([])
  })

  it('应用已有模板或另存批量模板时保留单书的版式、模板选择与持久化值', async () => {
    useAppStore.setState({ activePresetId: 'classic' })
    batch().applyPreset('large')
    expect(batch().settings.values.typography.body.sizePt).toBe(18)
    batch().setSettings([['page.paper', 'B5'], ['style.showCover', false]])
    const id = batch().savePreset('  批量大字  ')
    await Promise.resolve()
    expect(batch().activePresetId).toBe(id)
    expect(app().activePresetId).toBe('classic')
    expect(saveStore).toHaveBeenCalledWith(expect.objectContaining({
      activePresetId: 'classic', settings: app().settings,
      presets: [expect.objectContaining({ id, name: '批量大字', settings: batch().settings.values })]
    }))
    batch().enter()
    expect(batch().history.past).toHaveLength(0)
    expect(batch().settings.values.typography.body.sizePt).toBe(13)
    batch().applyPreset(id)
    expect(batch().settings.values.page.paper).toBe('B5')
    expect(batch().settings.values.style.showCover).toBe(false)
    batch().deletePreset(id)
    await Promise.resolve()
    expect(batch().activePresetId).toBeNull()
    expect(app().presets.some(preset => preset.id === id)).toBe(false)
  })

  it('跨书试排共享暂存版式，返回队列完整恢复已有的版式、面板和重做记录', () => {
    batch().applyPreset('large')
    batch().setMargins(21)
    batch().undo()
    batch().setInspectorTab('page')
    const original = batch()
    batch().previewBook('甲.epub')
    expect(batch().history.past).toHaveLength(0)
    batch().setSetting('typography.body.sizePt', 19)
    batch().setInspectorTab('text')
    batch().previewBook('乙.mobi')
    expect(batch().preview?.path).toBe('乙.mobi')
    expect(batch().settings.values.typography.body.sizePt).toBe(19)
    batch().finishPreview(false)
    expect(batch().preview).toBeNull()
    expect(batch().history).toBe(original.history)
    expect(batch().inspectorTab).toBe('page')
    expect(batch().activePresetId).toBe(original.activePresetId)
    batch().redo()
    expect(batch().settings.values.page.margins.top).toBe(21)
  })

  it('整套试排设置只产生一次撤销，重复应用相同设置不增加记录', () => {
    const original = batch().settings
    batch().previewBook('书.txt')
    batch().setSetting('typography.body.sizePt', 17)
    batch().setSetting('style.showCover', false)
    batch().setSetting('page.paper', 'B5')
    const expected = batch().settings
    batch().finishPreview(true)
    batch().previewBook('书.azw3')
    batch().finishPreview(true)
    expect(batch().history.past).toHaveLength(1)
    expect(batch().settings).toEqual(expected)
    batch().undo()
    expect(batch().settings).toEqual(original)
    batch().redo()
    expect(batch().settings).toEqual(expected)
    expect(app().settings.values.typography.body.sizePt).toBe(13)
    expect(saveStore).not.toHaveBeenCalled()
  })

  it('约束非法字号并采用系统可用的替代字体', () => {
    useAppStore.setState({
      fonts: {
        loaded: true, user: [],
        system: [{ id: 'sys:Songti SC', source: 'system', family: 'Songti SC', displayName: '宋体', names: [] }]
      }
    })
    batch().applyPreset('classic')
    expect(batch().settings.values.typography.body.font.cjk).toBe('Songti SC')
    batch().setSetting('typography.body.sizePt', 200)
    expect(batch().settings.values.typography.body.sizePt).toBe(48)
    expect(app().settings.values.typography.body.sizePt).toBe(13)
  })
})
