import * as React from 'react'
import { t } from '@shared/i18n'
import { BookMarked, Check, ChevronDown, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/app'
import { useLayoutSettings } from '../store/batch-settings'
import { Button, Input } from './ui/primitives'
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays'

/** 排版模板选择：四套内置模板 + 自定义模板，可保存、重命名、删除，并恢复默认设置 */
export function PresetMenu({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const presets = useAppStore((s) => s.presets)
  const activeId = useLayoutSettings((s) => s.activePresetId)
  const applyPreset = useLayoutSettings((s) => s.applyPreset)
  const savePreset = useLayoutSettings((s) => s.savePreset)
  const renamePreset = useAppStore((s) => s.renamePreset)
  const deletePreset = useLayoutSettings((s) => s.deletePreset)
  const resetAll = useLayoutSettings((s) => s.resetAll)
  const [open, setOpen] = React.useState(false)
  const [naming, setNaming] = React.useState(false)
  const [name, setName] = React.useState('')
  const [renamingId, setRenamingId] = React.useState<string | null>(null)
  const [renameText, setRenameText] = React.useState('')
  const active = presets.find((preset) => preset.id === activeId)

  const submitNew = (): void => {
    if (!name.trim()) return
    savePreset(name)
    setName('')
    setNaming(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setNaming(false)
          setRenamingId(null)
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button variant={compact ? 'ghost' : 'secondary'} size={compact ? 'icon' : 'md'}
          aria-label={t('选择排版模板')} title={compact ? t('选择排版模板') : undefined}
          className={compact ? 'shrink-0' : 'min-w-[132px] justify-between font-normal'}>
          <span className="flex items-center gap-1.5">
            <BookMarked className={cn('h-[17px] w-[17px]', !compact && 'text-ink-2')} />
            {!compact && <span className="max-w-[120px] truncate">{active ? (active.builtin ? t(active.name) : active.name) : t('排版模板')}</span>}
          </span>
          {!compact && <ChevronDown className="h-4 w-4 text-ink-2" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[324px] p-2">
        <div className="px-2 pb-1 pt-0.5 text-xs text-ink-2">{t('模板会同时设置纸张、字体、字号、行距和页边距。')}</div>
        <div className="max-h-[min(300px,calc(100vh-204px))] overflow-y-auto" role="listbox" aria-label={t('排版模板')}>
          {presets.map((preset) => {
            const selected = preset.id === activeId
            if (renamingId === preset.id) {
              return (
                <div key={preset.id} className="flex items-center gap-1 px-1 py-1">
                  <Input
                    autoFocus
                    value={renameText}
                    maxLength={40}
                    aria-label={t('模板名称')}
                    onChange={(event) => setRenameText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        renamePreset(preset.id, renameText)
                        setRenamingId(null)
                      } else if (event.key === 'Escape') {
                        setRenamingId(null)
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      renamePreset(preset.id, renameText)
                      setRenamingId(null)
                    }}
                  >
                    {t('确定')}
                  </Button>
                </div>
              )
            }
            return (
              <div key={preset.id} className="tp-option group flex items-center gap-1 rounded px-1">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="flex min-w-0 flex-1 items-start gap-2 rounded px-1 py-1.5 text-left"
                  onClick={() => applyPreset(preset.id)}
                >
                  <Check className={cn('mt-0.5 h-4 w-4 shrink-0', selected ? 'text-brand' : 'opacity-0')} />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-sm', selected ? 'font-medium text-brand' : 'text-ink')}>{preset.builtin ? t(preset.name) : preset.name}</span>
                    {preset.description ? <span className="block text-xs leading-4 text-ink-2">{preset.builtin ? t(preset.description) : preset.description}</span> : null}
                  </span>
                </button>
                {!preset.builtin ? (
                  <span className="flex shrink-0 items-center opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={t('重命名「{0}」', preset.name)}
                      onClick={() => {
                        setRenamingId(preset.id)
                        setRenameText(preset.name)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('删除「{0}」', preset.name)} onClick={() => deletePreset(preset.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                ) : null}
              </div>
            )
          })}
        </div>
        <div className="mt-2 border-t border-line pt-2">
          {naming ? (
            <div className="flex items-center gap-1">
              <Input autoFocus value={name} maxLength={40} placeholder={t('模板名称')} aria-label={t('新模板名称')} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && submitNew()} />
              <Button size="sm" variant="primary" onClick={submitNew}>
                {t('保存')}
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <Button variant="ghost" size="sm" onClick={() => setNaming(true)}>
                <Plus className="h-4 w-4" />
                {t('保存当前为模板')}
              </Button>
              <Button variant="ghost" size="sm" onClick={resetAll}>
                <RotateCcw className="h-4 w-4" />
                {t('恢复默认')}
              </Button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
