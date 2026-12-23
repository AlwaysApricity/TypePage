import * as React from 'react'
import { t } from '@shared/i18n'
import { RotateCcw } from 'lucide-react'
import { formatNumber } from '../../lib/format'
import { Button, Input, Slider } from './primitives'

export interface NumberFieldProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  digits?: number
  defaultValue?: number
  /** 连续变化（拖动、输入） */
  onChange: (value: number) => void
  /** 结束一次调整（松开滑块、回车） */
  onCommit?: () => void
  onReset?: () => void
  disabled?: boolean
  hint?: string
}

/** 滑块 + 直接输入 + 单位 + 恢复默认值 */
export function NumberField({
  label,
  value,
  min,
  max,
  step,
  unit,
  digits = 2,
  defaultValue,
  onChange,
  onCommit,
  onReset,
  disabled,
  hint
}: NumberFieldProps): React.JSX.Element {
  const id = React.useId()
  const [text, setText] = React.useState<string | null>(null)
  const clamp = (n: number): number => Math.min(max, Math.max(min, n))
  const showReset = onReset !== undefined && defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-9

  const commitText = (raw: string): void => {
    const parsed = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(parsed)) {
      const next = clamp(parsed)
      if (next !== value) onChange(next)
    }
    setText(null)
    onCommit?.()
  }

  return (
    <div className="py-1">
      <div className="flex h-6 items-center justify-between gap-2">
        <label className="tp-panel-label" htmlFor={id} title={hint}>
          {label}
        </label>
        <div className="flex items-center gap-1">
          {showReset ? (
            <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t('恢复{0}的默认值', label)} title={t('恢复默认值 {0}{1}', formatNumber(defaultValue, digits), unit ?? '')} onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5 text-ink-2" />
            </Button>
          ) : null}
          <div className="relative w-[84px]">
            <Input
              id={id}
              inputMode="decimal"
              className="h-7 pl-1.5 pr-9 text-right font-medium tabular-nums"
              value={text ?? formatNumber(value, digits)}
              disabled={disabled}
              onChange={(event) => {
                const raw = event.target.value
                setText(raw)
                const parsed = Number(raw)
                if (raw.trim() !== '' && Number.isFinite(parsed)) onChange(clamp(parsed))
              }}
              onBlur={(event) => commitText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  commitText((event.target as HTMLInputElement).value)
                  ;(event.target as HTMLInputElement).blur()
                } else if (event.key === 'Escape') {
                  setText(null)
                  ;(event.target as HTMLInputElement).blur()
                }
              }}
            />
            {unit ? <span className="pointer-events-none absolute right-1.5 top-1/2 w-6 -translate-y-1/2 text-xs text-ink-2">{unit}</span> : null}
          </div>
        </div>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={(values) => {
          const next = values[0]
          if (next !== undefined && next !== value) onChange(next)
        }}
        onValueCommit={onCommit}
      />
    </div>
  )
}
