import * as React from 'react'
import { t } from '@shared/i18n'
import { RANGES } from '@shared/constants'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import type { TextAlign, TxtEncoding, TxtOptions, TxtSourceInfo } from '@shared/types'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useUserFontFaces } from '../../lib/user-fonts'
import { useAppStore } from '../../store/app'
import { useLayoutSettings, useIsBatchLayout } from '../../store/batch-settings'
import { FontPicker } from '../FontPicker'
import { NumberField } from '../ui/number-field'
import { GroupTitle, Row, Segmented, Switch } from '../ui/primitives'
import { Select } from '../ui/select-tabs'

type Role = 'body' | 'heading' | 'quote'

/** 保留原书样式时，尚未被用户改过的属性不参与排版，界面里弱化显示 */
function Inherited({ path, children }: { path: string; children: React.ReactNode }): React.JSX.Element {
  const inherited = useLayoutSettings((s) => s.settings.values.style.strategy === 'keep' && !s.settings.explicit.includes(path))
  return (
    <div className={cn(inherited && 'tp-inherited')} title={inherited ? t('沿用原书样式。调整后只覆盖这一项。') : undefined}>
      {children}
    </div>
  )
}

function TxtSource({ info, onReparse }: { info: TxtSourceInfo; onReparse: (options: TxtOptions) => void }): React.JSX.Element {
  const { options, detectedEncoding, confident } = info
  const encodings = [
    { value: 'auto', label: t('自动探测') },
    { value: 'utf-8', label: 'UTF-8' },
    { value: 'gb18030', label: 'GB18030 / GBK' },
    { value: 'utf-16le', label: 'UTF-16 LE' },
    { value: 'utf-16be', label: 'UTF-16 BE' }
  ]

  const update = (patch: Partial<TxtOptions>): void => onReparse({ ...options, ...patch })
  return (
    <section className="mt-5 border-t border-line pt-4">
      <GroupTitle>{t('文本来源')}</GroupTitle>
      <Row label={t('编码')}>
        <Select
          className="w-[152px]"
          ariaLabel={t('文本编码')}
          value={options.encoding}
          onValueChange={(value) => update({ encoding: value as TxtEncoding })}
          options={encodings}
        />
      </Row>
      <p className="mb-1 text-xs leading-4 text-ink-2">
        {confident
          ? t('当前按 {0} 解析。', detectedEncoding.toUpperCase())
          : t('当前按 {0} 解析。无法确定编码，可手动切换。', detectedEncoding.toUpperCase())}
      </p>
      <Row label={t('合并硬换行')}>
        <Switch checked={options.mergeLines} onCheckedChange={(value) => update({ mergeLines: value })} aria-label={t('合并硬换行')} />
      </Row>
      <Row label={t('识别章节标题')}>
        <Switch checked={options.detectHeadings} onCheckedChange={(value) => update({ detectHeadings: value })} aria-label={t('识别章节标题')} />
      </Row>
    </section>
  )
}

/** 文字：正文、章标题、引用各自设置字体、字号、字重、斜体、对齐、行距、字距与段落留白 */
export function TextPanel(): React.JSX.Element {
  const batch = useIsBatchLayout()
  const book = useAppStore((s) => batch ? null : s.book)
  const settings = useLayoutSettings((s) => s.settings)
  const userFonts = useAppStore((s) => s.fonts.user)
  const setSetting = useLayoutSettings((s) => s.setSetting)
  const resetSetting = useLayoutSettings((s) => s.resetSetting)
  const seal = useLayoutSettings((s) => s.seal)
  const reparseTxt = useAppStore((s) => s.reparseTxt)
  const [role, setRole] = React.useState<Role>('body')
  useUserFontFaces(userFonts)

  const style = settings.values.typography[role]
  const fallback = DEFAULT_SETTINGS.typography[role]
  const base = `typography.${role}`
  const set = (key: string, value: unknown): void => setSetting(`${base}.${key}`, value, `${role}.${key}`)
  const reset = (key: string): void => resetSetting(`${base}.${key}`)
  const keep = settings.values.style.strategy === 'keep'
  const roleOptions: Array<{ value: Role; label: string }> = [
    { value: 'body', label: t('正文') },
    { value: 'heading', label: t('章标题') },
    { value: 'quote', label: t('引用') }
  ]

  const standardWeights = [
    { value: '300', label: t('细体 300') },
    { value: '400', label: t('常规 400') },
    { value: '500', label: t('中等 500') },
    { value: '600', label: t('半粗 600') },
    { value: '700', label: t('粗体 700') },
    { value: '900', label: t('黑体 900') }
  ]

  const aligns: Array<{ value: TextAlign; label: React.ReactNode; title: string }> = [
    { value: 'left', label: <AlignLeft className="h-4 w-4" />, title: t('左对齐') },
    { value: 'center', label: <AlignCenter className="h-4 w-4" />, title: t('居中') },
    { value: 'right', label: <AlignRight className="h-4 w-4" />, title: t('右对齐') },
    { value: 'justify', label: <AlignJustify className="h-4 w-4" />, title: t('两端对齐') }
  ]

  const roleLabel = roleOptions.find((o) => o.value === role)?.label ?? ''
  const weights = standardWeights.some((option) => option.value === String(style.weight))
    ? standardWeights
    : [...standardWeights, { value: String(style.weight), label: t('字重 {0}', style.weight) }].sort((a, b) => Number(a.value) - Number(b.value))

  return (
    <div>
      <Segmented ariaLabel={t('文字类型')} value={role} onChange={setRole} options={roleOptions} />
      {keep ? (
        <p className="mt-2 text-xs leading-4 text-ink-2">{t('沿用原书样式，调整后仅覆盖所选属性。')}</p>
      ) : null}

      <section className="mt-4">
        <GroupTitle>{t('字体')}</GroupTitle>
        <Inherited path={`${base}.font.cjk`}>
          <Row label={t('中文')}>
            <FontPicker
              ariaLabel={t('{0}中文字体', roleLabel)}
              value={style.font.cjk}
              onChange={(family) => setSetting(`${base}.font.cjk`, family)}
              onReset={() => resetSetting(`${base}.font.cjk`)}
            />
          </Row>
        </Inherited>
        <Inherited path={`${base}.font.latin`}>
          <Row label={t('西文')}>
            <FontPicker
              ariaLabel={t('{0}西文字体', roleLabel)}
              value={style.font.latin}
              onChange={(family) => setSetting(`${base}.font.latin`, family)}
              onReset={() => resetSetting(`${base}.font.latin`)}
            />
          </Row>
        </Inherited>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('字号与行距')}</GroupTitle>
        <Inherited path={`${base}.sizePt`}>
          <NumberField
            label={t('字号')}
            value={style.sizePt}
            min={RANGES.sizePt.min}
            max={RANGES.sizePt.max}
            step={RANGES.sizePt.step}
            unit="pt"
            digits={1}
            defaultValue={fallback.sizePt}
            onChange={(value) => set('sizePt', value)}
            onCommit={seal}
            onReset={() => reset('sizePt')}
          />
        </Inherited>
        <Inherited path={`${base}.lineHeight`}>
          <NumberField
            label={t('行高')}
            value={style.lineHeight}
            min={RANGES.lineHeight.min}
            max={RANGES.lineHeight.max}
            step={RANGES.lineHeight.step}
            unit={t('倍')}
            defaultValue={fallback.lineHeight}
            onChange={(value) => set('lineHeight', value)}
            onCommit={seal}
            onReset={() => reset('lineHeight')}
            hint={t('行高倍数')}
          />
        </Inherited>
        <Inherited path={`${base}.letterSpacingEm`}>
          <NumberField
            label={t('字距')}
            value={style.letterSpacingEm}
            min={RANGES.letterSpacingEm.min}
            max={RANGES.letterSpacingEm.max}
            step={RANGES.letterSpacingEm.step}
            unit="em"
            defaultValue={fallback.letterSpacingEm}
            onChange={(value) => set('letterSpacingEm', value)}
            onCommit={seal}
            onReset={() => reset('letterSpacingEm')}
          />
        </Inherited>
        <Inherited path={`${base}.weight`}>
          <Row label={t('字重')}>
            <Select className="w-[150px]" ariaLabel={t('字重')} value={String(style.weight)} onValueChange={(value) => set('weight', Number(value))} options={weights} />
          </Row>
        </Inherited>
        <Inherited path={`${base}.italic`}>
          <Row label={t('斜体')}>
            <Switch checked={style.italic} onCheckedChange={(value) => set('italic', value)} aria-label={t('斜体')} />
          </Row>
        </Inherited>
        <Inherited path={`${base}.align`}>
          <Row label={t('对齐')}>
            <Segmented ariaLabel={t('对齐方式')} value={style.align} onChange={(value) => set('align', value)} options={aligns} />
          </Row>
        </Inherited>
      </section>

      <section className="mt-5 border-t border-line pt-4">
        <GroupTitle>{t('段落')}</GroupTitle>
        <Inherited path={`${base}.indentChars`}>
          <NumberField
            label={t('首行缩进')}
            value={style.indentChars}
            min={RANGES.indentChars.min}
            max={RANGES.indentChars.max}
            step={RANGES.indentChars.step}
            unit={t('字符')}
            digits={1}
            defaultValue={fallback.indentChars}
            onChange={(value) => set('indentChars', value)}
            onCommit={seal}
            onReset={() => reset('indentChars')}
          />
        </Inherited>
        <Inherited path={`${base}.spaceBeforePt`}>
          <NumberField
            label={t('段前留白')}
            value={style.spaceBeforePt}
            min={RANGES.spacePt.min}
            max={RANGES.spacePt.max}
            step={RANGES.spacePt.step}
            unit="pt"
            digits={0}
            defaultValue={fallback.spaceBeforePt}
            onChange={(value) => set('spaceBeforePt', value)}
            onCommit={seal}
            onReset={() => reset('spaceBeforePt')}
          />
        </Inherited>
        <Inherited path={`${base}.spaceAfterPt`}>
          <NumberField
            label={t('段后留白')}
            value={style.spaceAfterPt}
            min={RANGES.spacePt.min}
            max={RANGES.spacePt.max}
            step={RANGES.spacePt.step}
            unit="pt"
            digits={0}
            defaultValue={fallback.spaceAfterPt}
            onChange={(value) => set('spaceAfterPt', value)}
            onCommit={seal}
            onReset={() => reset('spaceAfterPt')}
          />
        </Inherited>
      </section>

      {book?.format === 'txt' && book.txt ? <TxtSource info={book.txt} onReparse={(options) => void reparseTxt(options)} /> : null}
    </div>
  )
}
