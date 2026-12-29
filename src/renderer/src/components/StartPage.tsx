import * as React from 'react'
import { BookOpen, Layers3, FileDown, FileText, FolderOpen, ShieldCheck, X } from 'lucide-react'
import appIcon from '../../../../resources/icon.svg'
import { BOOK_FORMATS } from '@shared/formats'
import { t } from '@shared/i18n'
import { designedCover } from '@shared/typeset/cover'
import { useBatch } from '../store/batch'
import { useAppStore } from '../store/app'
import { Appearance } from './Appearance'
import { Button } from './ui/primitives'

function Books(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="relative flex h-full items-center justify-center overflow-hidden bg-brand-soft">
      <div style={{width: 500,height: 500}} className="absolute rounded-full border border-brand/20" />
      <div style={{width: 390,height: 390}} className="absolute rounded-full border border-brand/20" />
      <div style={{width: 280,height: 280}} className="absolute rounded-full border border-brand/20" />
      {(['ink','linen','pine'] as const).map((coverTheme, i) => (
        <div key={i} className="absolute h-[216px] w-[152px] overflow-hidden rounded-r-[6px] rounded-l-[3px] max-[830px]:[scale:.86]"
          style={{ transform: ['translate(54px,-7px) rotate(17deg)','translate(-53px,1px) rotate(-17deg)','translate(0,7px) rotate(-4deg)'][i],
            boxShadow: '3px 3px 0 #efeada, 4px 5px 0 #38322e, 0 14px 26px #18141040' }}>
          <div className="h-full" dangerouslySetInnerHTML={{__html: designedCover({title: ['VOLUME III','Volume II','The Art of Type'][i], author:'T Y P E P A G E', coverTheme})}} />
          <div className="absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/25 via-white/20 to-black/10" />
        </div>
      ))}
    </div>
  )
}

export function StartPage(): React.JSX.Element {
  return (
    <div className="tp-canvas flex h-full flex-col bg-canvas">
      <div className="tp-titlebar flex shrink-0 items-center justify-between gap-2 px-6 py-4">
        <div className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <img src={appIcon} width={28} height={28} alt="" />TypePage
        </div>
        <Appearance />
      </div>
      <StartContent />
    </div>
  )
}

/** 仅书架区域滚动，窗口拖动区和外观按钮始终留在顶端。 */
function StartContent(): React.JSX.Element {
  const recent = useAppStore((s) => s.recent)
  const { openDialog, openSample, openPath, removeRecent, clearRecent, toast } = useAppStore.getState()
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="m-auto w-full max-w-[860px] shrink-0 px-6 pb-14 [@media(max-height:580px)]:pb-6">
        <main className="grid grid-cols-[43%_57%] overflow-hidden rounded-2xl border border-line bg-toolbar shadow-paper">
          <Books />
          <div className="min-w-0 px-10 py-10 max-[830px]:px-6 [@media(max-height:580px)]:py-6">
            <h1 className="text-[38px] font-semibold leading-tight tracking-[-.055em]">TypePage</h1>
            <p className="mt-2 text-base leading-6 text-ink-2">{t('把电子书排成可打印、可搜索的 PDF')}</p>
            <div className="mt-7 flex flex-wrap gap-2">
              <Button variant="primary" size="md" onClick={() => void openDialog()}><FolderOpen size={17} />{t('打开电子书')}</Button>
              <Button size="md" onClick={() => useBatch.getState().show()}><Layers3 size={17} />{t('批量转换')}</Button>
            </div>
            <div className="mt-5 border-t border-line pt-4 text-sm text-ink-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2">
                <FileDown size={16} className="shrink-0 text-brand" />{t('拖入电子书，开始排版')}
              </p>
              <Button variant="ghost" className="h-7 px-1.5 text-xs text-brand" onClick={() => void openSample()}>
                <BookOpen size={15} />{t('打开示例书')}
              </Button>
              </div>
              <ul data-testid="supported-formats" aria-label={t('支持的格式')} className="mt-2.5 flex flex-wrap gap-1.5 pl-6">
                {BOOK_FORMATS.map(format => (
                  <li key={format} className="rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-semibold tracking-wide">
                    {format.toUpperCase()}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </main>
        {recent.length > 0 && <section className="mt-6" aria-label={t('最近打开')}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t('最近打开')}</h2>
            <Button variant="ghost" className="h-6 text-xs text-ink-2" onClick={clearRecent}>{t('清空记录')}</Button>
          </div>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-toolbar">
            {recent.map((item) => (
              <li key={item.path} className="group flex items-center gap-3 px-4 py-2 hover:bg-paper">
                <FileText size={16} className="shrink-0 text-brand" />
                <button className="flex min-w-0 flex-1 items-center gap-4 rounded text-left" title={item.path}
                  onClick={() => {
                    if (item.exists) void openPath(item.path)
                    else {
                      removeRecent(item.path)
                      toast('info', t('文件已不存在'))
                    }
                  }}>
                  <span className="w-[38%] shrink-0 truncate text-sm font-medium">{item.title}</span>
                  <span className="truncate text-xs text-ink-2" dir="auto">{item.exists ? item.path : t('文件已不存在')}</span>
                </button>
                <span className="text-xs uppercase text-ink-2">{item.format}</span>
                <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t('移除「{0}」的记录', item.title)} onClick={() => removeRecent(item.path)}><X size={14} /></Button>
              </li>
            ))}
          </ul>
        </section>}
        <p className="mt-6 flex items-center justify-center gap-2 text-xs text-ink-2"><ShieldCheck size={15}/>{t('本地编辑与导出，原书保持不变。仅 AI 助手需要联网。')}</p>
      </div>
    </div>
  )
}
