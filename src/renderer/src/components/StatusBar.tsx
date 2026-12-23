import { t } from '@shared/i18n'
import * as React from 'react'
import { describePaper } from '@shared/settings/validate'
import { Maximize2, Minus, MoveHorizontal, Plus } from 'lucide-react'
import { formatCount } from '../lib/format'
import { useAppStore } from '../store/app'
import { IconButton, Spinner } from './ui/primitives'

function PageInput({ page, count, onJump }: { page: number; count: number; onJump: (page: number) => void }): React.JSX.Element {
  const [text, setText] = React.useState(String(page))
  React.useEffect(() => setText(String(page)), [page])
  const commit = (): void => {
    const value = Number(text)
    if (Number.isInteger(value) && value >= 1 && value <= count) onJump(value)
    else setText(String(page))
  }
  return (
    <label className="flex items-center gap-1 text-xs text-ink-2">
      {t('第')}
      <input
        className="h-6 w-11 rounded border border-line bg-paper px-1 text-center text-xs tabular-nums text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
        inputMode="numeric"
        aria-label={t('跳转到页码')}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            setText(String(page))
            event.currentTarget.blur()
          }
        }}
      />
      / {count} {t('页')}
    </label>
  )
}

/** 底部状态栏：当前章节、字数、纸张尺寸、缩放比例与排版状态；PDF 排版完成后才显示准确的页码 */
export function StatusBar(): React.JSX.Element | null {
  const book = useAppStore((s) => s.book)
  const chapters = useAppStore((s) => s.chapters)
  const currentChapter = useAppStore((s) => s.currentChapter)
  const mode = useAppStore((s) => s.mode)
  const typeset = useAppStore((s) => s.typeset)
  const pdfVersion = useAppStore((s) => s.pdf.version)
  const settingsVersion = useAppStore((s) => s.settingsVersion)
  const pdfPage = useAppStore((s) => s.pdfPage)
  const pdfPageCount = useAppStore((s) => s.pdfPageCount)
  const canvasScale = useAppStore((s) => s.canvasScale)
  const zoom = useAppStore((s) => s.zoom)
  const page = useAppStore((s) => s.settings.values.page)
  const setPdfPage = useAppStore((s) => s.setPdfPage)
  const setZoom = useAppStore((s) => s.setZoom)
  const zoomBy = useAppStore((s) => s.zoomBy)
  const resetZoom = useAppStore((s) => s.resetZoom)

  const showCover = useAppStore((s) => s.settings.values.style.showCover)
  if (!book) return null

  const chapter = chapters[currentChapter]
  const busy = typeset.status === 'running' || typeset.status === 'pending'
  const pdfCurrent = typeset.status === 'ready' && pdfVersion === settingsVersion && pdfPageCount > 0
  // 封面占第 1 页时，这一页不属于任何章节
  const onCover = mode === 'pdf' && pdfCurrent && showCover && pdfPage === 1
  let status: string
  if (busy) status = mode === 'pdf' ? t('正在重新排版…') : t('正在后台排版…')
  else if (typeset.status === 'error') status = t('排版失败')
  else if (mode === 'pdf') {
    status = pdfCurrent
      ? t('已排版 · {0} 页', pdfPageCount) + (typeset.elapsedMs ? t(' · 用时 {0} 秒', (typeset.elapsedMs / 1000).toFixed(1)) : '')
      : typeset.status === 'ready' && pdfVersion === settingsVersion ? t('已排版') : t('等待排版')
  } else status = pdfCurrent ? t('快速预览 · PDF 已就绪（{0} 页）', pdfPageCount) : t('快速预览 · 不分页')

  return (
    <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-line bg-toolbar px-3 text-xs text-ink-2">
      <div className="flex min-w-0 items-center gap-3">
        <span className="max-w-[280px] truncate" title={onCover ? t('封面') : chapter?.title}>
          {onCover ? t('封面') : chapter ? t('第 {0} 章', currentChapter + 1) + ' · ' + (chapter.title || t('无标题')) : '—'}
        </span>
        <span className="shrink-0 tabular-nums">{t('{0} 字', formatCount(book.totalWords))}</span>
        <span className="hidden shrink-0 md:inline">{describePaper(page)}</span>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <span className="flex items-center gap-1.5" role="status" aria-live="polite">
          {busy ? <Spinner className="h-3.5 w-3.5 text-brand" /> : null}
          <span className={typeset.status === 'error' ? 'text-danger' : undefined}>{status}</span>
        </span>
        {mode === 'pdf' && pdfCurrent ? <PageInput page={pdfPage} count={pdfPageCount} onJump={(target) => setPdfPage(target, true)} /> : null}
        <div className="flex items-center gap-0.5">
          <IconButton label={t('适合宽度')} active={zoom.mode === 'fit-width'} onClick={() => setZoom({ mode: 'fit-width', scale: zoom.scale })}>
            <MoveHorizontal className="h-4 w-4" />
          </IconButton>
          <IconButton
            label={t('整页显示')}
            active={zoom.mode === 'fit-page'}
            disabled={mode === 'quick'}
            disabledReason={t('快速预览是连续版面，没有整页')}
            onClick={() => setZoom({ mode: 'fit-page', scale: zoom.scale })}
          >
            <Maximize2 className="h-4 w-4" />
          </IconButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <IconButton label={t('缩小')} onClick={() => zoomBy(1 / 1.1)}>
            <Minus className="h-4 w-4" />
          </IconButton>
          <button
            type="button"
            onClick={resetZoom}
            title={t('恢复实际大小') + ' (100%)'}
            aria-label={t('恢复实际大小')}
            className="h-6 min-w-[48px] rounded px-1 tabular-nums text-ink hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            {Math.round(canvasScale * 100)}%
          </button>
          <IconButton label={t('放大')} onClick={() => zoomBy(1.1)}>
            <Plus className="h-4 w-4" />
          </IconButton>
        </div>
      </div>
    </footer>
  )
}
