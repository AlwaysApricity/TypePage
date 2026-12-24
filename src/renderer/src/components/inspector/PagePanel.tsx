import * as React from 'react'
import { t } from '@shared/i18n'
import { LIMITS } from '@shared/constants'
import { contentAreaError, pageGeometry } from '@shared/settings/validate'
import type { RunningField } from '@shared/types'
import { cn } from '../../lib/cn'
import { formatNumber } from '../../lib/format'
import { useLayoutSettings } from '../../store/batch-settings'
import { NumberField } from '../ui/number-field'
import { GroupTitle, Row, Segmented, Switch } from '../ui/primitives'
import { Select } from '../ui/select-tabs'

function RunningEditor({ kind, label }: { kind: 'header' | 'footer'; label: string }): React.JSX.Element {
  const line = useLayoutSettings((s) => s.settings.values.running[kind])
  const setSetting = useLayoutSettings((s) => s.setSetting)
  const base = `running.${kind}`
  const fieldOptions: Array<{ value: RunningField; label: string }> = [
    { value: 'title', label: t('书名') },
    { value: 'author', label: t('作者') },
    { value: 'pageNumber', label: t('页码') },
    { value: 'totalPages', label: t('总页数') }
  ]

  const aligns = [
    { value: 'left', label: t('左') },
    { value: 'center', label: t('中') },
    { value: 'right', label: t('右') }
  ]

  const toggle = (field: RunningField): void => {
    const next = line.fields.includes(field) ? line.fields.filter((item) => item !== field) : [...line.fields, field]
    // 保持固定顺序，页码与总页数相邻时显示为「3 / 35」
    setSetting(
      `${base}.fields`,
      fieldOptions.map((option) => option.value).filter((value) => next.includes(value))
    )
  }

  return (
    <>
      <Row label={label}>
        <Switch checked={line.enabled} onCheckedChange={(value) => setSetting(`${base}.enabled`, value)} aria-label={t('显示{0}', label)} />
      </Row>
      {line.enabled ? (
        <>
          <div className="flex flex-wrap gap-1 py-1" role="group" aria-label={t('{0}内容', label)}>
            {fieldOptions.map((field) => {
              const active = line.fields.includes(field.value)
              return (
                <button
                  key={field.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(field.value)}
                  className={cn(
                    'h-7 rounded border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40',
                    active ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-paper text-ink-2 hover:text-ink'
                  )}
                >
                  {field.label}
                </button>
              )
            })}
          </div>
          <Row label={t('对齐')}>
            <Segmented ariaLabel={t('{0}对齐', label)} value={line.align} onChange={(value) => setSetting(`${base}.align`, value)} options={aligns} />
          </Row>
        </>
      ) : null}
    </>
  )
}

/** 页面：纸张、方向、自定义尺寸、页边距、装订留白、页眉页脚 */
export function PagePanel(): React.JSX.Element {
  const page = useLayoutSettings((s) => s.settings.values.page)
  const setSetting = useLayoutSettings((s) => s.setSetting)
  const setSettings = useLayoutSettings((s) => s.setSettings)
  const setMargins = useLayoutSettings((s) => s.setMargins)
  const seal = useLayoutSettings((s) => s.seal)

  const geometry = pageGeometry(page)
  const areaError = contentAreaError(page)
  const paperOptions = [
    { value: 'A4', label: 'A4 (210 × 297 mm)' },
    { value: 'A5', label: 'A5 (148 × 210 mm)' },
    { value: 'B5', label: 'B5 (176 × 250 mm)' },
    { value: 'custom', label: t('自定义…') }
  ]

  const orientations = [
    { value: 'portrait', label: t('纵向') },
    { value: 'landscape', label: t('横向') }
  ]

  const sides = [
    { key: 'top', label: t('上边距') },
    { key: 'right', label: t('右边距') },
    { key: 'bottom', label: t('下边距') },
    { key: 'left', label: t('左边距') }
  ] as const

  return (
    <div>
      <section>
        <GroupTitle>{t('纸张')}</GroupTitle>
        <Row label={t('尺寸')}>
          <Select className="w-[172px]" ariaLabel={t('纸张尺寸')} value={page.paper} onValueChange={(value) => setSettings([['page.paper', value]])} options={paperOptions} />
        </Row>
        <Row label={t('方向')}>
          <Segmented ariaLabel={t('纸张方向')} value={page.orientation} onChange={(value) => setSetting('page.orientation', value)} options={orientations} />
        </Row>
        {page.paper === 'custom' ? (
          <>
            <NumberField
              label={t('宽')}
              value={page.widthMm}
              min={LIMITS.minPaperMm}
              max={LIMITS.maxPaperMm}
              step={1}
              unit="mm"
              digits={1}
              onChange={(value) => setSettings([['page.widthMm', value]], 'paper-width')}
              onCommit={seal}
            />
            <NumberField
              label={t('高')}
              value={page.heightMm}
              min={LIMITS.minPaperMm}
              max={LIMITS.maxPaperMm}
              step={1}
              unit="mm"
              digits={1}
              onChange={(value) => setSettings([['page.heightMm', value]], 'paper-height')}
              onCommit={seal}
            />
          </>
        ) : null}
        <p className="mt-1 text-xs leading-4 text-ink-2">
          {t('实际大小 {0} × {1} mm', formatNumber(geometry.widthMm, 1), formatNumber(geometry.heightMm, 1))}
        </p>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('页边距')}</GroupTitle>
        <Row label={t('四边联动')}>
          <Switch checked={page.linked} onCheckedChange={(value) => setSetting('page.linked', value)} aria-label={t('四边联动')} />
        </Row>
        {sides.map((side) => (
          <NumberField
            key={side.key}
            label={side.label}
            value={page.margins[side.key]}
            min={0}
            max={LIMITS.maxMarginMm}
            step={1}
            unit="mm"
            digits={0}
            onChange={(value) => (page.linked ? setMargins(value, 'margins') : setSetting(`page.margins.${side.key}`, value, `margin-${side.key}`))}
            onCommit={seal}
          />
        ))}
        <NumberField
          label={t('装订留白')}
          value={page.gutterMm}
          min={0}
          max={LIMITS.maxGutterMm}
          step={1}
          unit="mm"
          digits={0}
          onChange={(value) => setSetting('page.gutterMm', value, 'gutter')}
          onCommit={seal}
          hint={t('叠加在左侧边距上')}
        />
        <p className={cn('mt-1 text-xs leading-4', areaError ? 'text-danger' : 'text-ink-2')}>
          {areaError ?? t('版心 {0} × {1} mm', formatNumber(geometry.contentWidthMm, 1), formatNumber(geometry.contentHeightMm, 1))}
        </p>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('页眉与页脚')}</GroupTitle>
        <RunningEditor kind="header" label={t('页眉')} />
        <RunningEditor kind="footer" label={t('页脚')} />
        <p className="mt-1 text-xs leading-4 text-ink-2">{t('开启后为页眉和页脚各留至少 {0} mm，避免覆盖正文。封面页不显示页眉页脚。', LIMITS.headerMinMarginMm)}</p>
      </section>
    </div>
  )
}
