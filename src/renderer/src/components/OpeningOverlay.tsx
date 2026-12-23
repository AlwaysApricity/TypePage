import * as React from 'react'
import { t } from '@shared/i18n'
import { Button, Spinner } from './ui/primitives'
import { useAppStore } from '../store/app'

/** 导入与重新解析时的遮罩：显示真实阶段与进度，可以取消 */
export function OpeningOverlay(): React.JSX.Element | null {
  const opening = useAppStore((s) => s.opening)
  const cancelOpen = useAppStore((s) => s.cancelOpen)
  if (!opening) return null
  const percent = typeof opening.percent === 'number' ? Math.max(0, Math.min(100, opening.percent)) : null

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/25" role="dialog" aria-modal="true" aria-label={t('正在打开书籍')}>
      <div className="w-[320px] rounded-lg border border-line bg-paper p-5 shadow-pop">
        <div className="flex items-center gap-3" role="status" aria-live="polite">
          <Spinner className="h-5 w-5 text-brand" />
          <p className="text-sm text-ink">{t(opening.message)}</p>
        </div>
        {percent !== null ? (
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-brand transition-all" style={{ width: `${percent}%` }} />
          </div>
        ) : null}
        <div className="mt-4 flex justify-end">
          <Button variant="ghost" onClick={() => void cancelOpen()}>
            {t('取消')}
          </Button>
        </div>
      </div>
    </div>
  )
}
