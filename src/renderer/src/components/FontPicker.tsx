import * as React from 'react'
import { t } from '@shared/i18n'
import { AlertTriangle, Check, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { cn } from '../lib/cn'
import { allFonts, filterFonts, fontStatus } from '../lib/format'
import { useAppStore } from '../store/app'
import { Button, Input } from './ui/primitives'
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays'

/**
 * 字体选择：按中文名或英文名搜索，悬停或选中时用示例文字预览，可添加本地字体文件。
 * 所选字体在这台电脑上不可用时，给出替代字体与恢复默认的入口。
 */
export function FontPicker({
  value,
  onChange,
  onReset,
  ariaLabel
}: {
  value: string
  onChange: (family: string) => void
  onReset?: () => void
  ariaLabel: string
}): React.JSX.Element {
  const fonts = useAppStore((s) => s.fonts)
  const addUserFont = useAppStore((s) => s.addUserFont)
  const removeUserFont = useAppStore((s) => s.removeUserFont)
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [preview, setPreview] = React.useState<string | null>(null)
  const listRef = React.useRef<HTMLDivElement>(null)

  const all = React.useMemo(() => allFonts(fonts), [fonts])
  const status = React.useMemo(() => fontStatus(value, all), [value, all])
  const current = all.find((font) => font.family === value)
  const list = React.useMemo(() => filterFonts(all, query), [all, query])
  const sampleFamily = preview ?? value

  const move = (delta: number): void => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]') ?? [])
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = index < 0 ? (delta > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, index + delta))
    items[next]?.focus()
    items[next]?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="w-[180px] min-w-0 flex-1">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) {
            setQuery('')
            setPreview(null)
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={ariaLabel}
            className="flex h-8 w-full items-center justify-between gap-1 rounded border border-line bg-paper px-2 text-sm text-ink hover:border-ink-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <span className="truncate">{current ? current.displayName : value}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-ink-2" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[288px] p-2">
          <Input
            autoFocus
            placeholder={t('搜索字体名（中文或英文）')}
            aria-label={t('搜索字体')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                move(1)
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                move(-1)
              }
            }}
          />
          <div className="my-2 rounded bg-canvas px-2 py-1.5" aria-label={t('字体预览')}>
            <span className="block truncate text-base leading-6" style={{ fontFamily: `"${sampleFamily}", sans-serif` }}>
              {t('永和九年，岁在癸丑 Aa 123')}
            </span>
          </div>
          <div
            ref={listRef}
            role="listbox"
            aria-label={t('字体列表')}
            className="max-h-[240px] overflow-y-auto"
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                move(1)
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                move(-1)
              }
            }}
          >
            {list.length === 0 ? <p className="px-2 py-3 text-center text-xs text-ink-2">{t('没有匹配的字体')}</p> : null}
            {list.map((font) => {
              const selected = font.family === value
              return (
                <div key={font.id} className="group flex items-center gap-1 rounded hover:bg-canvas" onMouseEnter={() => setPreview(font.family)}>
                  <button
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    onFocus={() => setPreview(font.family)}
                    onClick={() => {
                      onChange(font.family)
                      setQuery('')
                      setPreview(null)
                      setOpen(false)
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <Check className={cn('h-4 w-4 shrink-0', selected ? 'text-brand' : 'opacity-0')} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm" style={{ fontFamily: `"${font.family}", sans-serif` }}>
                        {font.displayName}
                      </span>
                      {font.displayName !== font.family ? <span className="block truncate text-xs text-ink-2">{font.family}</span> : null}
                    </span>
                  </button>
                  {font.source === 'user' ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 opacity-0 focus-within:opacity-100 group-hover:opacity-100"
                      aria-label={t('移除字体「{0}」', font.displayName)}
                      onClick={() => void removeUserFont(font.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <Button variant="ghost" size="sm" onClick={() => void addUserFont()}>
              <Plus className="h-4 w-4" />
              {t('添加本地字体…')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {status.status !== 'ok' ? (
        <p className="mt-1 flex items-start gap-1 text-xs leading-4 text-warn">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {status.status === 'alias' ? t('未安装，已改用「{0}」', status.substitute ?? '') : t('这台电脑上没有安装这个字体')}
            {onReset ? (
              <button type="button" className="ml-1 underline underline-offset-2 hover:text-ink" onClick={onReset}>
                {t('恢复默认')}
              </button>
            ) : null}
          </span>
        </p>
      ) : null}
    </div>
  )
}
