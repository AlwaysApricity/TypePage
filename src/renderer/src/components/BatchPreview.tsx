import * as React from 'react'
import {
  AlertCircle, BookOpen, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight,
  CircleCheck, FileText, Info, RotateCcw, Search
} from 'lucide-react'
import { t } from '@shared/i18n'
import { contentAreaError } from '@shared/settings/validate'
import type { BatchPreviewResult } from '@shared/batch'
import type { SettingsState } from '@shared/types'
import { cn } from '../lib/cn'
import { localizedMessage } from '../store/app'
import { useBatch, type QueueRow } from '../store/batch'
import { useBatchSettings } from '../store/batch-settings'
import { Button, IconButton, Spinner } from './ui/primitives'
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays'

const Viewer = React.lazy(() => import('./BatchPdfViewer').then(m => ({ default: m.BatchPdfViewer })))
const fileName = (path: string) => path.split(/[\\/]/).pop() || path

/** 搜索整个路径，可以区分不同目录下的同名书。列表只渲染可见行及其邻居。 */
function BookPicker({ rows, index }: { rows: QueueRow[]; index: number }) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [top, setTop] = React.useState(0)
  const list = React.useRef<HTMLDivElement>(null)
  const options = React.useMemo(() => {
    const key = query.toLowerCase().trim()
    return key ? rows.filter(row => row.path.toLowerCase().includes(key)) : rows
  }, [rows, query])
  const current = rows[index]
  const first = Math.max(0, Math.floor(top / 56) - 3)
  const end = Math.min(first + 12, options.length)
  const choose = (row: QueueRow) => {
    setOpen(false)
    useBatchSettings.getState().previewBook(row.path)
  }

  return (
    <Popover open={open} onOpenChange={next => {
      setOpen(next)
      if (next) {
        setQuery('')
        setTop(Math.max(0, (index - 2) * 56))
      }
    }}>
      <PopoverTrigger asChild>
        <Button className="h-9 min-w-0 max-w-[500px] flex-1 justify-start font-medium" aria-label={t('选择预览书籍')} title={current.path}>
          <BookOpen size={16} className="text-brand"/>
          <span className="min-w-0 flex-1 truncate text-left" dir="auto">{fileName(current.path)}</span>
          <span className="text-xs tabular-nums text-ink-2">{index + 1} / {rows.length}</span>
          <ChevronDown size={15} className="text-ink-2"/>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[390px] p-0" align="start"
        onOpenAutoFocus={() => { if (list.current) list.current.scrollTop = top }}>
        <label className="flex h-11 items-center gap-2 border-b border-line px-3">
          <Search size={16} className="text-ink-2"/>
          <input value={query} className="min-w-0 flex-1 bg-transparent text-sm outline-none" type="search"
            aria-label={t('搜索队列')} placeholder={t('搜索队列')}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && options.length) choose(options[0])
            }}
            onChange={e => {
              setQuery(e.target.value)
              setTop(0)
              if (list.current) list.current.scrollTop = 0
            }}/>
        </label>
        <div ref={list} className="max-h-[min(280px,50vh)] overflow-y-auto" onScroll={e => setTop(e.currentTarget.scrollTop)}>
          {!options.length && <p className="p-5 text-center text-sm text-ink-2">{t('没有匹配的书籍')}</p>}
          <div style={{ height: options.length * 56, paddingTop: first * 56 }}>
            {options.slice(first, end).map(row => (
              <button key={row.path} type="button" title={row.path}
                aria-label={t('切换到「{0}」', fileName(row.path))} aria-current={row === current}
                className={cn('flex h-14 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-brand-soft',
                  row === current && 'bg-brand-soft text-brand')} onClick={() => choose(row)}>
                <FileText size={16} className="shrink-0"/>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" dir="auto">{fileName(row.path)}</span>
                  <span className="mt-1 block truncate text-xs text-ink-2">{row.path}</span>
                </span>
                {row === current && <Check size={16}/>}
              </button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface Rendered extends BatchPreviewResult {
  settings: SettingsState
  ready: boolean
}

/** 同一本书更新时保留上一次画面。跨书由组件 key 隔离，旧请求不得覆盖新结果。 */
function usePreview(path: string) {
  const settings = useBatchSettings(s => s.settings)
  const useDrafts = useBatch(s => s.useDrafts)
  const [attempt, retry] = React.useReducer(n => n + 1, 0)
  const [pdf, setPdf] = React.useState<Rendered | null>(null)
  const [error, setError] = React.useState('')
  const invalid = contentAreaError(settings.values.page)
  const first = React.useRef(true)
  React.useEffect(() => () => {
    void window.typepage.batchPreviewClose().catch(() => {})
  }, [path])

  React.useEffect(() => {
    setError('')
    if (invalid) return
    let live = true
    const delay = first.current ? 50 : 280
    const timer = window.setTimeout(async () => {
      first.current = false
      try {
        const result = await window.typepage.batchPreview({ path, settings, useDrafts })
        if (live) setPdf({ ...result, settings, ready: false })
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    }, delay)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [path, settings, useDrafts, invalid, attempt])

  const bytes = pdf?.bytes
  const onReady = React.useCallback(() => {
    setPdf(last => last && last.bytes === bytes && !last.ready ? { ...last, ready: true } : last)
  }, [bytes])
  const onError = React.useCallback((message: string) => {
    if (pdf?.settings === useBatchSettings.getState().settings) setError(message)
  }, [pdf?.settings])
  const problem = invalid || (error && localizedMessage(error))
  const ready = !problem && pdf?.settings === settings && pdf.ready
  return { pdf, ready, problem, invalid, retry, onReady, onError }
}

export function BatchPreview({ path, rows, onApply }: { path: string; rows: QueueRow[]; onApply(): void }) {
  const index = rows.findIndex(row => row.path === path)
  const select = useBatchSettings(s => s.previewBook)
  const { pdf, ready, problem, invalid, retry, onReady, onError } = usePreview(path)
  const warnings = ready && pdf?.warnings
  const existing = rows.some(row => row.outputPath)
  const loading = <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-sm text-ink-2">
    <Spinner className="h-6 w-6 text-brand"/>{t('正在生成 PDF 预览…')}
  </div>

  return (
    <section data-testid="batch-preview" aria-label={t('排版预览')} className="tp-canvas flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line bg-toolbar px-3 py-2.5">
        <IconButton label={t('上一本')} disabled={index <= 0} onClick={() => select(rows[index - 1].path)}><ChevronLeft size={17}/></IconButton>
        <BookPicker rows={rows} index={index}/>
        <IconButton label={t('下一本')} disabled={index >= rows.length - 1} onClick={() => select(rows[index + 1].path)}><ChevronRight size={17}/></IconButton>
        <span className="flex-1 max-[1024px]:hidden"/>
        {warnings && warnings.length > 0 && (
          <Popover>
            <PopoverTrigger asChild><Button size="icon" variant="ghost" className="shrink-0 text-warn" aria-label={t('查看提示')}><Info size={16}/></Button></PopoverTrigger>
            <PopoverContent className="w-72 space-y-2 p-3 text-sm">
              {warnings.map(warning => <p key={warning}>{localizedMessage(warning)}</p>)}
            </PopoverContent>
          </Popover>
        )}
        <span data-testid="batch-preview-status" role="status" className={cn('flex shrink-0 items-center gap-1.5 px-1 text-xs',
          problem ? 'text-danger' : ready ? 'text-brand' : 'text-ink-2')}>
          {problem ? <AlertCircle size={15}/> : ready ? <CircleCheck size={15}/> : <Spinner/>}
          <span className="max-[910px]:sr-only">{t(problem ? '预览失败' : ready ? '已更新' : '正在排版')}</span>
        </span>
      </div>
      {problem ? (
        <div data-testid="batch-preview-error" role="alert" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-6 py-4 text-center">
          <AlertCircle size={25} className="shrink-0 text-danger"/>
          <p className="max-w-md break-words text-sm text-ink">{problem}</p>
          {!invalid && <Button onClick={retry}><RotateCcw size={15}/>{t('重试')}</Button>}
        </div>
      ) : pdf ? (
        <React.Suspense fallback={loading}>
          <Viewer bytes={pdf.bytes} hasCover={pdf.settings.values.style.showCover} onReady={onReady} onError={onError}/>
        </React.Suspense>
      ) : loading}
      <div className="flex shrink-0 items-center gap-3 border-t border-line bg-toolbar px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t('当前队列 · {0} 本书', rows.length)}</p>
          <p className="mt-1 text-xs leading-4 text-ink-2">
            {t(existing ? '将重新排队，已导出的 PDF 会保留。' : '返回队列将放弃未应用的调整。')}
          </p>
        </div>
        <Button size="md" variant="primary" disabled={!ready} className="h-10 shrink-0" onClick={() => {
          if (ready && pdf?.settings === useBatchSettings.getState().settings) onApply()
        }}>
          <CheckCheck size={17}/>{t('应用到全部')}
        </Button>
      </div>
    </section>
  )
}
