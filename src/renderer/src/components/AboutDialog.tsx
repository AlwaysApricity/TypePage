import * as React from 'react'
import { t } from '@shared/i18n'
import { useAppStore } from '../store/app'
import { Dialog, DialogContent } from './ui/overlays'

const PLATFORM_NAMES: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

/** 关于对话框：版本、运行环境与离线说明 */
export function AboutDialog(): React.JSX.Element {
  const open = useAppStore((s) => s.aboutOpen)
  const setOpen = useAppStore((s) => s.setAboutOpen)
  const info = useAppStore((s) => s.appInfo)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[440px] max-w-[92vw]" title={t('关于 TypePage')} description={t('把电子书排成可打印、可搜索的 PDF')}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-2">{t('版本')}</dt>
          <dd className="text-ink">{info ? `TypePage ${info.version}${info.isPackaged ? '' : t('（开发版）')}` : '—'}</dd>
          <dt className="text-ink-2">{t('系统')}</dt>
          <dd className="text-ink">{info ? `${PLATFORM_NAMES[info.platform] ?? info.platform} ${info.arch}` : '—'}</dd>
          <dt className="text-ink-2">{t('内核')}</dt>
          <dd className="text-ink">{info ? `Electron ${info.electron} · Chromium ${info.chrome}` : '—'}</dd>
          <dt className="text-ink-2">{t('许可证')}</dt>
          <dd className="text-ink">GPL-3.0-only</dd>
        </dl>
        <p className="mt-4 text-xs leading-5 text-ink-2">{t('本地编辑与导出，原书保持不变。仅 AI 助手需要联网。')}</p>
      </DialogContent>
    </Dialog>
  )
}
