import * as React from 'react'
import { ArrowUpRight, BookOpen, FilePlus2, FileText, FolderOpen, History, Layers3, ShieldCheck, X } from 'lucide-react'
import appIcon from '../../../../resources/icon.svg'
import { BOOK_FORMATS } from '@shared/formats'
import { t } from '@shared/i18n'
import { useBatch } from '../store/batch'
import { useAppStore } from '../store/app'
import { Appearance } from './Appearance'
import { StartLandscape } from './StartLandscape'
import { Button } from './ui/primitives'
import '../styles/start.css'

export function StartPage(): React.JSX.Element {
  return (
    <div className="tp-canvas flex h-full flex-col bg-canvas">
      <div className="tp-titlebar flex shrink-0 items-center justify-between gap-2 px-6 py-4">
        <div className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <img src={appIcon} width={28} height={28} alt="" />TypePage
        </div>
        <Appearance />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="tp-start m-auto w-full shrink-0 px-7">
          <Launcher />
          <RecentBooks />
          <p className="tp-start-note flex items-center justify-center gap-2 text-center text-xs text-ink-2">
            <ShieldCheck size={15} className="shrink-0" />
            {t('本地编辑与导出，原书保持不变。仅 AI 助手需要联网。')}
          </p>
        </main>
      </div>
    </div>
  )
}

function Launcher(): React.JSX.Element {
  const { openDialog, openSample } = useAppStore.getState()
  return (
    <div className="tp-launcher overflow-hidden rounded-2xl border border-line bg-toolbar">
      <div className="tp-start-hero relative isolate overflow-hidden">
        <StartLandscape />
        <h1 className="tp-wordmark text-ink">Type<em>Page</em></h1>
        <p className="mt-3 text-[15px] leading-6 text-ink-2">{t('把电子书排成可打印、可搜索的 PDF')}</p>
        <div className="tp-start-actions flex items-center gap-3">
          <Button variant="primary" size="md" onClick={() => void openDialog()}>
            <FolderOpen size={18} />{t('打开电子书')}
          </Button>
          <Button size="md" onClick={() => useBatch.getState().show()}>
            <Layers3 size={18} />{t('批量转换')}
          </Button>
        </div>
      </div>
      <div className="tp-start-tools flex items-center gap-4 border-t border-line text-sm text-ink-2">
        <div className="flex items-center gap-2">
          <FilePlus2 size={16} />{t('拖入电子书，开始排版')}
        </div>
        <ul data-testid="supported-formats" aria-label={t('支持的格式')}
          className="flex items-center gap-3 border-l border-line pl-4 text-[11px] font-semibold tracking-wider">
          {BOOK_FORMATS.map(format => <li key={format}>{format.toUpperCase()}</li>)}
        </ul>
        <Button variant="ghost" className="-mr-2 ml-auto gap-2 px-2 text-brand" onClick={() => void openSample()}>
          <BookOpen size={16} />{t('打开示例书')}<ArrowUpRight size={14} />
        </Button>
      </div>
    </div>
  )
}

function RecentBooks(): React.JSX.Element | null {
  const recent = useAppStore(s => s.recent)
  const { openPath, removeRecent, clearRecent, toast } = useAppStore.getState()
  if (!recent.length) return null

  return (
    <section className="tp-start-recent" aria-label={t('最近打开')}>
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold"><History size={16} />{t('最近打开')}</h2>
        <Button variant="ghost" className="-mr-1.5 h-7 px-1.5 text-xs text-ink-2" onClick={clearRecent}>{t('清空记录')}</Button>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-toolbar">
        {recent.map(item => (
          <li key={item.path} className="group flex items-center gap-4 pr-3 transition-colors hover:bg-paper focus-within:bg-paper">
            <button className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-3 pl-4 text-left outline-offset-[-3px]"
              title={item.path} onClick={() => {
                if (item.exists) void openPath(item.path)
                else {
                  removeRecent(item.path)
                  toast('info', t('文件已不存在'))
                }
              }}>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                <FileText size={18} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-base font-medium group-hover:text-brand" dir="auto">{item.title}</span>
                <span className="truncate text-xs text-ink-2" dir="auto">{item.exists ? item.path : t('文件已不存在')}</span>
              </span>
            </button>
            <span className="rounded-md border border-line px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-ink-2">{item.format}</span>
            <Button variant="ghost" size="icon" className="h-7 w-7 text-ink-2" aria-label={t('移除「{0}」的记录', item.title)}
              onClick={() => removeRecent(item.path)}><X size={15} /></Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
