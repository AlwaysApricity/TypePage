import * as React from 'react'
import { t } from '@shared/i18n'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/app'
import { Button } from './ui/primitives'

/** 右下角的非阻塞提示：导入、重新排版、导出、失败与取消都在这里反馈 */
export function Toasts({ batch }: { batch: boolean }): React.JSX.Element | null {
  const toasts = useAppStore((s) => s.toasts)
  const dismiss = useAppStore((s) => s.dismissToast)
  if (toasts.length === 0) return null

  return (
    <div
      className={cn('pointer-events-none fixed z-50 flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2',
        batch ? 'left-1/2 top-[140px] max-h-[35vh] -translate-x-1/2 overflow-y-auto' : 'bottom-12 right-4 max-h-[70vh] overflow-y-auto')}
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'pointer-events-auto flex shrink-0 animate-fade-in items-start gap-2 rounded-lg border bg-paper p-3 shadow-pop',
            toast.kind === 'error' ? 'border-danger/40' : 'border-line'
          )}
        >
          {toast.kind === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm leading-5 text-ink">{toast.message}</p>
            {toast.actions.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {toast.actions.map((action) => (
                  <Button
                    key={action.label}
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-brand"
                    onClick={() => {
                      action.run()
                      dismiss(toast.id)
                    }}
                  >
                    {t(action.label)}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
          <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t('关闭提示')} onClick={() => dismiss(toast.id)}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
    </div>
  )
}
