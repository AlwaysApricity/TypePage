import * as React from 'react'
import { t } from '@shared/i18n'
import { RANGES } from '@shared/constants'
import { RotateCcw } from 'lucide-react'
import { useLayoutSettings } from '../../store/batch-settings'
import { NumberField } from '../ui/number-field'
import { Button, GroupTitle, Row, Segmented, Switch } from '../ui/primitives'

/** 样式：排版策略、每章另起一页、图片、封面 */
export function StylePanel(): React.JSX.Element {
  const style = useLayoutSettings((s) => s.settings.values.style)
  const setSetting = useLayoutSettings((s) => s.setSetting)
  const seal = useLayoutSettings((s) => s.seal)
  const resetAll = useLayoutSettings((s) => s.resetAll)
  const strategies = [
    { value: 'keep', label: t('保留原书样式') },
    { value: 'unify', label: t('统一排版') }
  ]

  return (
    <div>
      <section>
        <GroupTitle>{t('排版策略')}</GroupTitle>
        <Segmented ariaLabel={t('排版策略')} value={style.strategy} onChange={(value) => setSetting('style.strategy', value)} options={strategies} />
        <p className="mt-2 text-xs leading-5 text-ink-2">
          {style.strategy === 'keep'
            ? t('保留原书的设计，仅覆盖你调整的属性。')
            : t('清理原书里与版式冲突的字体、字号、行距和颜色，保留标题层级、加粗、斜体、引用和插图。')}
        </p>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('分页与图片')}</GroupTitle>
        <Row label={t('每章另起一页')}>
          <Switch checked={style.chapterBreak} onCheckedChange={(value) => setSetting('style.chapterBreak', value)} aria-label={t('每章另起一页')} />
        </Row>
        <Row label={t('图片居中')}>
          <Switch checked={style.imageCenter} onCheckedChange={(value) => setSetting('style.imageCenter', value)} aria-label={t('图片居中')} />
        </Row>
        <NumberField
          label={t('图片最大宽度')}
          value={style.imageMaxWidthPct}
          min={RANGES.imageMaxWidthPct.min}
          max={RANGES.imageMaxWidthPct.max}
          step={RANGES.imageMaxWidthPct.step}
          unit="%"
          digits={0}
          onChange={(value) => setSetting('style.imageMaxWidthPct', value, 'image-width')}
          onCommit={seal}
        />
        <Row label={t('显示封面')}>
          <Switch checked={style.showCover} onCheckedChange={(value) => setSetting('style.showCover', value)} aria-label={t('显示封面')} />
        </Row>
        <p className="text-xs leading-4 text-ink-2">{t('封面独占一页，计入总页数。封面上不显示页眉和页脚。')}</p>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('全部设置')}</GroupTitle>
        <Button variant="secondary" onClick={resetAll}>
          <RotateCcw className="h-4 w-4" />
          {t('恢复默认设置')}
        </Button>
      </section>
    </div>
  )
}
