import { getLocale, locales, setLocale, t } from '@shared/i18n'
import * as React from 'react'
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react'
import { create } from 'zustand'
import { cn } from '../lib/cn'
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays'
import { Button, Tip } from './ui/primitives'

const modes = [
  { id: 'light', label: '浅色', icon: Sun },
  { id: 'dark', label: '深色', icon: Moon },
  { id: 'auto', label: '跟随系统', icon: Monitor }
] as const
const palettes = [
  { id: 'pine', name: '松绿', light: '18 110 86', dark: '101 216 176' },
  { id: 'amber', name: '琥珀', light: '166 78 17', dark: '255 176 101' },
  { id: 'ocean', name: '海蓝', light: '39 96 185', dark: '128 185 255' },
  { id: 'iris', name: '鸢尾', light: '114 76 182', dark: '191 160 255' },
  { id: 'rose', name: '蔷薇', light: '176 60 94', dark: '255 148 175' },
  { id: 'slate', name: '岩灰', light: '66 84 103', dark: '185 203 222' }
] as const
type Mode = typeof modes[number]['id']
type Accent = typeof palettes[number]['id']
const media = window.matchMedia('(prefers-color-scheme: dark)')
const useTheme = create<{ mode: Mode; accent: Accent; systemDark: boolean }>(() => ({
  mode: modes.find((it) => it.id === localStorage.getItem('appearance'))?.id ?? 'auto',
  accent: palettes.find((it) => it.id === localStorage.getItem('accent'))?.id ?? 'amber',
  systemDark: media.matches
}))

export function useAppearance(): void {
  const { mode, accent, systemDark } = useTheme()
  React.useLayoutEffect(() => {
    void window.typepage.setTheme(mode)
  }, [mode])
  React.useEffect(() => {
    const systemChanged = (): void => useTheme.setState({ systemDark: media.matches })
    systemChanged()
    media.addEventListener('change', systemChanged)
    return () => media.removeEventListener('change', systemChanged)
  }, [])
  React.useLayoutEffect(() => {
    const root = document.documentElement
    const dark = mode === 'dark' || (mode === 'auto' && systemDark)
    const palette = palettes.find((it) => it.id === accent)!
    root.dataset.mode = dark ? 'dark' : 'light'
    root.dataset.accent = accent
    const rgb = (dark ? palette.dark : palette.light).split(' ').map(Number)
    const blend = (base: number[], amount: number): string => rgb.map((v, i) => Math.round(v * amount + base[i] * (1 - amount))).join(' ')
    root.style.setProperty('--tp-brand', rgb.join(' '))
    root.style.setProperty('--tp-brand-soft', blend(dark ? [32, 35, 39] : [255, 255, 255], dark ? .16 : .11))
    root.style.setProperty('--tp-brand-hover', blend(dark ? [255, 255, 255] : [0, 0, 0], .86))
    localStorage.setItem('appearance', mode)
    localStorage.setItem('accent', accent)
  }, [mode, accent, systemDark])
}

export function Appearance(): React.JSX.Element {
  const { mode, accent, systemDark } = useTheme()
  const dark = mode === 'dark' || (mode === 'auto' && systemDark)
  return (
    <Popover>
      <Tip label={t('外观与配色')}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" data-testid="appearance" aria-label={t('外观与配色')} className="relative shrink-0">
            <Palette size={18} /><span className="absolute bottom-1 right-1 h-2 w-2 rounded-full bg-brand ring-2 ring-toolbar" />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent className="w-[324px] rounded-xl p-4" aria-label={t('外观与配色')}>
        <label className="mb-3 flex items-center justify-between border-b border-line pb-3 text-sm font-medium">
          {getLocale() === 'en' ? 'Language' : t('语言') + ' · Language'}
          <select className="tp-field cursor-pointer rounded border bg-toolbar px-2 py-1.5" aria-label="Language" value={getLocale()}
            onChange={(e) => {
              localStorage.setItem('language', setLocale(e.target.value))
              window.dispatchEvent(new Event('typepage-locale'))
            }}>
            {Object.entries(locales).map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
          </select>
        </label>
        <h3 className="tp-group-title mb-2.5">{t('外观')}</h3>
        <div className="flex gap-1 rounded-lg bg-canvas p-1">
          {modes.map(({ id, icon: Icon, label }) => (
            <button key={id} aria-pressed={mode === id} onClick={() => useTheme.setState({ mode: id })}
              className={cn('tp-segment flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded text-sm text-ink-2', mode === id && 'font-semibold')}>
              <Icon size={14} />{t(label)}
            </button>
          ))}
        </div>
        <h3 className="tp-group-title mb-2 mt-4">{t('主题配色')}</h3>
        <div className="grid grid-cols-6 gap-1">
          {palettes.map(({ id, name, light, dark: deep }) => (
            <button key={id} aria-pressed={accent === id} onClick={() => useTheme.setState({ accent: id })}
              className="tp-swatch flex flex-col items-center gap-2 rounded-md py-1.5 text-xs text-ink-2">
              <span className="grid h-7 w-7 place-items-center rounded-full text-brand-contrast" style={{ background: 'rgb(' + (dark ? deep : light) + ')' }}>
                {accent === id && <Check size={16} strokeWidth={3} />}
              </span>
              {t(name)}
            </button>
          ))}
        </div>
        <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">{t('界面外观不会改变 PDF 的颜色。')}</p>
      </PopoverContent>
    </Popover>
  )
}
