import * as React from 'react'
import {
  ArrowLeft, ArrowUpRight, BookOpen, CheckCircle2, CircleAlert, CircleDashed, Eye, FileDown, FileText,
  Folder, FolderOpen, FolderPlus, Info, Layers3, ListFilter, Plus, Redo2, RotateCcw, SlidersHorizontal, Square, Trash2, Undo2, X
} from 'lucide-react'
import { BOOK_FORMATS, formatFromFileName, type BookFormat } from '@shared/formats'
import { t } from '@shared/i18n'
import { contentAreaError, describePaper } from '@shared/settings/validate'
import type { MenuAction } from '@shared/types'
import { formatBytes } from '../lib/format'
import { cn } from '../lib/cn'
import { localizedMessage, useAppStore } from '../store/app'
import { summary, useBatch, type QueueRow, type Scope } from '../store/batch'
import { BatchSettingsProvider, useBatchSettings } from '../store/batch-settings'
import { Appearance } from './Appearance'
import { BatchPreview } from './BatchPreview'
import { Inspector } from './inspector/Inspector'
import { PresetMenu } from './PresetMenu'
import { Button, IconButton, Spinner, Switch } from './ui/primitives'
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays'
import logo from '../../../../resources/icon.svg'

const stages = {
  pending: '待转换', reading: '正在读取', parsing: '正在解析', typesetting: '正在排版',
  printing: '生成 PDF', saving: '正在保存', done: '已完成', failed: '转换失败', canceled: '已取消'
}

function basename(path: string) {
  return path.split(/[\\/]/).pop() ?? path
}

function start(scope: Scope) {
  const { settings, preview } = useBatchSettings.getState()
  if (preview || contentAreaError(settings.values.page)) return
  void useBatch.getState().start(settings, scope)
}

export function handleBatchAction(action: MenuAction) {
  if (document.querySelector('[role="dialog"]')) return
  const q = useBatch.getState()
  if (action === 'about') return useAppStore.getState().setAboutOpen(true)
  if (q.busy || q.runId) return
  const layout = useBatchSettings.getState()
  if (action === 'open' && !layout.preview) void q.pick('files')
  if (action === 'closeBook') {
    if (layout.preview) layout.finishPreview(false)
    else q.leave()
  }
  if (action === 'undo' || action === 'redo') {
    if (document.activeElement?.matches('input,textarea')) document.execCommand(action)
    else useBatchSettings.getState()[action]()
  }
  if (action === 'export') {
    const { waiting, failed } = summary(q.rows)
    if (waiting || failed) start(waiting ? 'waiting' : 'failed')
  }
}

const BatchHeader = React.memo(function BatchHeader({ locked, expanded, toggle }: {
  locked: boolean
  expanded: boolean
  toggle(): void
}) {
  const layout = useBatchSettings()
  const { body } = layout.settings.values.typography
  const { page, style } = layout.settings.values
  const book = useAppStore(s => s.book)
  const caption = [describePaper(page), body.sizePt + ' pt', t(style.strategy === 'keep' ? '保留原书样式' : '统一排版')].join('  ·  ')
  return (
    <header className="tp-titlebar tp-header flex h-[62px] shrink-0 items-center gap-3 border-b border-line bg-toolbar px-4">
      {layout.preview ? (
        <Button onClick={() => layout.finishPreview(false)} variant="ghost" className="shrink-0">
          <ArrowLeft size={16}/>{t('返回队列')}
        </Button>
      ) : (
        <IconButton label={t(book ? '返回工作台' : '回到首页')} disabled={locked} onClick={useBatch.getState().leave}>
          <ArrowLeft size={18}/>
        </IconButton>
      )}
      <img src={logo} className="tp-title-icon h-8 w-8" alt="TypePage"/>
      <h1 className="shrink-0 text-[16px] font-semibold">{t(layout.preview ? '排版预览' : '批量转换')}</h1>
      <span className="ml-1 h-4 w-px shrink-0 bg-line"/>
      <span className="min-w-0 flex-1 truncate text-xs text-ink-2" title={caption}>
        <span className="hidden min-[1050px]:inline">{caption}</span>
        <span className="min-[1050px]:hidden">{page.paper === 'custom' ? t('自定义') : page.paper} · {body.sizePt} pt</span>
      </span>
      <div className="flex items-center gap-1" inert={locked}>
        <IconButton label={t('撤销')} disabled={!layout.history.past.length || locked} onClick={layout.undo}><Undo2 size={16}/></IconButton>
        <IconButton label={t('重做')} disabled={!layout.history.future.length || locked} onClick={layout.redo}><Redo2 size={16}/></IconButton>
        <div className={cn('ml-2', locked && 'opacity-50')}><PresetMenu/></div>
      </div>
      {!layout.preview && <Button aria-label={t('版式设置')} aria-expanded={expanded} className="shrink-0 min-[900px]:hidden"
        disabled={locked} onClick={toggle}>
        <SlidersHorizontal size={16}/>{t('版式设置')}
      </Button>}
      <Appearance/>
    </header>
  )
})

const LayoutPanel = React.memo(function LayoutPanel({ locked }: { locked: boolean }) {
  return (
    <div inert={locked} className={cn('h-full shrink-0', locked && 'opacity-65')}>
      <Inspector variant="docked"/>
    </div>
  )
})

function FormatPicker({ rows }: { rows: QueueRow[] }) {
  const counts = React.useMemo(() => {
    const counts = new Map<BookFormat, number>()
    for (const row of rows) {
      const format = formatFromFileName(row.path)
      if (format) counts.set(format, (counts.get(format) ?? 0) + 1)
    }
    return counts
  }, [rows])
  const [selected, select] = React.useState<BookFormat[]>([])
  if (counts.size < 2) return null
  return (
    <Popover onOpenChange={open => { if (open) select([...counts.keys()]) }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('按格式选择')} title={t('按格式选择')}><ListFilter size={17}/></Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-3">
        <p className="mb-2 text-sm font-semibold">{t('按格式选择')}</p>
        {BOOK_FORMATS.filter(format => counts.has(format)).map(format => (
          <label key={format} className="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-brand-soft">
            <input type="checkbox" checked={selected.includes(format)} aria-label={format.toUpperCase()}
              className="h-4 w-4 accent-brand"
              onChange={e => select(e.target.checked ? [...selected, format] : selected.filter(item => item !== format))}/>
            {format.toUpperCase()}
            <span className="ml-auto tabular-nums text-ink-2">{counts.get(format)}</span>
          </label>
        ))}
        <p className="my-3 text-xs leading-relaxed text-ink-2">{t('仅从队列移除，不删除原文件。')}</p>
        <Button variant="primary" className="w-full" disabled={!selected.length || selected.length === counts.size}
          onClick={() => useBatch.getState().retainFormats(selected)}>{t('只保留所选格式')}</Button>
      </PopoverContent>
    </Popover>
  )
}

function EmptyQueue() {
  return (
    <button type="button" onClick={() => void useBatch.getState().pick('files')}
      className="group m-4 flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-brand/30 bg-brand-soft/25 p-3 transition-colors hover:border-brand hover:bg-brand-soft/60">
      <span aria-hidden className="tp-batch-art relative mb-4 flex h-[78px] w-28 shrink-0 items-end justify-center">
        <span className="absolute bottom-0 left-2 h-[62px] w-12 -rotate-[17deg] rounded-md border border-brand/30 bg-brand-soft shadow-sm transition-transform group-hover:-translate-x-1"/>
        <span className="absolute bottom-0 right-2 h-[62px] w-12 rotate-[17deg] rounded-md border border-brand/30 bg-paper shadow-sm transition-transform group-hover:translate-x-1"/>
        <span className="relative flex h-[72px] w-14 flex-col items-center justify-center gap-2 rounded-md bg-brand text-brand-contrast shadow-paper">
          <span className="absolute inset-y-0 left-1.5 w-px bg-current opacity-30"/>
          <BookOpen size={24} strokeWidth={1.6}/>
          <span className="h-px w-5 bg-current opacity-75"/>
        </span>
      </span>
      <span className="text-[16px] font-semibold text-ink">{t('拖入电子书或文件夹')}</span>
      <span className="mt-1.5 text-sm text-ink-2">{t('每本书将单独导出为一个 PDF')}</span>
      <span className="mt-3 text-[11px] font-semibold tracking-widest text-brand">EPUB　 MOBI　 AZW3　 TXT</span>
    </button>
  )
}

const Row = React.memo(function Row({ row, index, locked }: { row: QueueRow; index: number; locked: boolean }) {
  const { path, stage, outputPath, warnings } = row
  const active = !['pending', 'canceled', 'done', 'failed'].includes(stage)
  const file = basename(path)
  const previewBook = () => useBatchSettings.getState().previewBook(path)
  const ext = file.split('.').pop()?.toUpperCase()
  const hint = row.error ? localizedMessage(row.error) : outputPath ? basename(outputPath) + ' · ' + formatBytes(row.bytes ?? 0) : path
  function view(reveal: boolean) {
    if (!outputPath) return
    const action = reveal ? window.typepage.revealFile(outputPath) : window.typepage.openFile(outputPath)
    void action.catch(err => useAppStore.getState().toast('error', err.message))
  }
  return (
    <li data-testid="batch-row" data-stage={stage} className={cn('flex h-[66px] items-center gap-3 border-b border-line/70 px-4 last:border-0 hover:bg-canvas/70', active && 'bg-brand-soft/60')}>
      <span className="w-6 shrink-0 text-center text-xs tabular-nums text-ink-2">{index + 1}</span>
      <span className="flex w-10 shrink-0 flex-col items-center gap-0.5 text-brand">
        <FileText size={19} strokeWidth={1.7}/><span className="text-[10px] font-bold tracking-wide">{ext}</span>
      </span>
      <div className="min-w-0 flex-1 text-left">
        <button type="button" title={path} className="block w-full min-w-0 text-left text-base font-medium enabled:hover:text-brand"
          onClick={previewBook} disabled={locked}>
          <span dir="auto" className="block truncate">{file}</span>
        </button>
        <div className={cn('mt-0.5 truncate text-xs', row.error ? 'text-danger' : 'text-ink-2')} title={row.error ? hint : outputPath || path}>{hint}</div>
      </div>
      {!!warnings?.length && (
        <Popover>
          <PopoverTrigger asChild><Button size="icon" variant="ghost" className="text-warn" aria-label={t('查看提示')}><Info size={16}/></Button></PopoverTrigger>
          <PopoverContent className="max-h-[260px] w-72 space-y-2 overflow-y-auto p-3 text-sm text-ink">
            {warnings.map(message => <p key={message}>{localizedMessage(message)}</p>)}
          </PopoverContent>
        </Popover>
      )}
      <div className={cn('w-[118px] shrink-0 text-xs', active || stage === 'done' ? 'text-brand' : stage === 'failed' ? 'text-danger' : 'text-ink-2')}>
        <div className="flex items-center gap-1.5">
          {active ? <Spinner className="h-3.5 w-3.5"/> : stage === 'done' ? <CheckCircle2 size={15}/> : stage === 'failed' ? <CircleAlert size={15}/> : <CircleDashed size={15}/>}
          <span className="truncate">{t(stages[stage])}</span>
          {active && <span className="ml-auto tabular-nums">{row.percent}%</span>}
        </div>
        {active && <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: row.percent + '%' }}/></div>}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-0.5">
        <Button aria-label={t('预览「{0}」', file)} title={t('排版预览')} variant="ghost" size={outputPath ? 'icon' : 'sm'}
          className="text-brand hover:bg-brand-soft" disabled={locked} onClick={previewBook}>
          <Eye size={16}/>{!outputPath && t('预览')}
        </Button>
        {outputPath && <>
          <IconButton label={t('打开 PDF')} onClick={() => view(false)}><ArrowUpRight size={17}/></IconButton>
          <IconButton label={t('在文件夹中显示')} onClick={() => view(true)}><FolderOpen size={16}/></IconButton>
        </>}
        <IconButton label={t('移除「{0}」', file)} disabled={locked} onClick={() => useBatch.getState().remove(path)}><X size={15}/></IconButton>
      </div>
    </li>
  )
})

/** 大书库只挂载可见区域和少量前后行。短队列保留正常键盘导航。 */
function QueueList({ rows, locked, focusPath }: { rows: QueueRow[]; locked: boolean; focusPath?: string }) {
  const [top, setTop] = React.useState(0)
  const [height, setHeight] = React.useState(800)
  const list = React.useRef<HTMLUListElement>(null)
  React.useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height))
    observer.observe(list.current!)
    return () => observer.disconnect()
  }, [])
  React.useLayoutEffect(() => {
    if (!focusPath || !list.current) return
    const index = rows.findIndex(row => row.path === focusPath)
    if (index >= 0) {
      list.current.scrollTop = Math.max(0, (index + 0.5) * 66 - list.current.clientHeight / 2)
      setTop(list.current.scrollTop)
    }
    // 仅从预览返回时恢复列表位置，进度变化时由下方逻辑跟随当前书籍。
  }, [focusPath])
  const active = locked ? rows.findIndex(row => row.percent > 0 && row.percent < 100) : -1
  React.useLayoutEffect(() => {
    if (active === -1 || !list.current) return
    const el = list.current
    if (active * 66 < el.scrollTop || (active + 1) * 66 > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, active * 66 - el.clientHeight / 3)
      setTop(el.scrollTop)
    }
  }, [active])
  const large = rows.length > 100
  const first = large ? Math.max(0, Math.floor(Math.min(top, rows.length * 66 - height) / 66) - 6) : 0
  const end = large ? Math.min(rows.length, first + Math.ceil(height / 66) + 12) : rows.length
  return (
    <ul ref={list} aria-label={t('转换队列')} className="min-h-0 flex-1 overflow-y-auto" onScroll={e => setTop(e.currentTarget.scrollTop)}>
      {first > 0 && <li aria-hidden style={{ height: first * 66 }}/>}
      {rows.slice(first, end).map((row, i) => <Row key={row.path} row={row} index={first + i} locked={locked}/>)}
      {end < rows.length && <li aria-hidden style={{ height: (rows.length - end) * 66 }}/>}
    </ul>
  )
}

function Output({ locked }: { locked: boolean }) {
  const directory = useBatch(s => s.directory)
  const useDrafts = useBatch(s => s.useDrafts)
  const { chooseDirectory, reveal } = useBatch.getState()
  return (
    <div className="tp-queue-controls space-y-3 border-t border-line bg-paper px-5 py-4">
      <div className="flex items-center gap-2">
        <span className="mr-1 shrink-0 text-sm font-medium">{t('导出目录')}</span>
        <button type="button" disabled={locked} onClick={() => void chooseDirectory()} aria-label={t('选择导出目录')} title={directory}
          className="tp-field flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-canvas/60 pl-3 pr-2 text-sm text-ink-2">
          <Folder size={16} className="shrink-0 text-brand"/>
          <span data-testid="batch-directory" className={cn('flex-1 truncate text-left', directory && 'text-ink')} dir="rtl">{directory ? '\u200e' + directory : t('选择保存 PDF 的文件夹')}</span>
          <span className="shrink-0 text-xs font-medium text-brand">{directory ? t('更改') : t('选择')}</span>
        </button>
        {directory && <IconButton label={t('打开导出目录')} onClick={() => void reveal()}><FolderOpen size={17}/></IconButton>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-2">
        <span>{t('使用原文件名，遇到同名 PDF 自动添加序号。')}</span>
        <label className="flex items-center gap-2">
          <Switch disabled={locked} aria-label={t('应用本机草稿')} checked={useDrafts} onCheckedChange={value => useBatch.setState({ useDrafts: value })}/>
          {t('应用本机草稿')}
        </label>
      </div>
    </div>
  )
}

function Progress() {
  const { rows, busy, runId, stopping, cancel } = useBatch()
  const { done, failed, waiting, canceled, percent, current } = summary(rows)
  const pageError = useBatchSettings(s => contentAreaError(s.settings.values.page))
  const scope: Scope = !rows.length || waiting ? 'waiting' : failed ? 'failed' : 'all'
  const finished = rows.length > 0 && !waiting
  const caption = !rows.length ? '开始转换' : waiting ? (canceled ? '继续转换' : '开始转换') : failed ? '重试失败项' : '全部重新转换'
  const label = runId && current ? t(stages[current.stage]) + ' · ' + basename(current.path)
    : finished ? t(failed ? '转换结束' : '全部完成') : t(canceled ? '已停止' : '转换进度')
  return (
    <footer className="flex shrink-0 items-center gap-5 border-t border-line bg-toolbar px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="truncate font-medium" title={label}>{label}</span>
          <span className="ml-auto shrink-0 font-semibold tabular-nums text-brand">{percent}%</span>
        </div>
        <div data-testid="batch-progress" role="progressbar" aria-label={t('转换进度')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
          className="my-2 h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-brand transition-[width] duration-200" style={{ width: percent + '%' }}/>
        </div>
        <div aria-live="polite" className="flex flex-wrap gap-x-3 text-xs tabular-nums text-ink-2">
          <span>{t('已处理 {0} / {1}', done + failed, rows.length)}</span>
          <span className={cn(done && 'text-brand')}>{t('成功 {0}', done)}</span>
          <span className={cn(failed && 'text-danger')}>{t('失败 {0}', failed)}</span>
          {canceled > 0 && <span>{t('已取消 {0}', canceled)}</span>}
        </div>
      </div>
      {runId ? (
        <Button variant="danger" size="md" disabled={stopping} onClick={() => void cancel()}>
          {stopping ? <Spinner/> : <Square size={14}/>} {t(stopping ? '正在停止…' : '取消转换')}
        </Button>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 max-[1060px]:flex-col">
          {failed > 0 && waiting > 0 && <Button disabled={busy || !!pageError} onClick={() => start('failed')}>{t('重试失败项')}</Button>}
          <Button className="h-10 min-w-[132px]" variant="primary" size="md" disabled={!rows.length || busy || !!pageError} onClick={() => start(scope)}>
            {scope === 'waiting' ? <FileDown size={17}/> : <RotateCcw size={16}/>} {t(caption)}
          </Button>
        </div>
      )}
    </footer>
  )
}

export function BatchPage() {
  const { rows, runId, busy, pick, remove, error, skipped } = useBatch()
  const pageError = useBatchSettings(s => contentAreaError(s.settings.values.page))
  const locked = busy || !!runId
  const preview = useBatchSettings(s => s.preview)
  const lastBook = React.useRef<string | undefined>(undefined)
  const [appliedToAll, setApplied] = React.useState(false)
  React.useEffect(() => {
    // 变更版式或调整队列后移除上一次应用的提示。
    if (!appliedToAll) return
    const unsubscribe = useBatchSettings.subscribe((s, prior) => {
      if (s.settings !== prior.settings || s.preview) setApplied(false)
    })
    const queue = useBatch.subscribe((s, prior) => {
      if (s.rows !== prior.rows) setApplied(false)
    })
    return () => { unsubscribe(); queue() }
  }, [appliedToAll])
  React.useLayoutEffect(() => {
    if (preview) lastBook.current = preview.path
  }, [preview])
  const apply = () => {
    useBatchSettings.getState().finishPreview(true)
    useBatch.getState().prepareAll()
    setApplied(true)
  }
  const message = pageError || (error && localizedMessage(error)) || (skipped ? t('已跳过 {0} 个重复或不可用的项目', skipped) : '') ||
    (appliedToAll ? t('已将版式应用到全部 {0} 本书', rows.length) : '')
  const [onlyFailed, filterFailures] = React.useState(false)
  const hasFailures = !locked && rows.some(row => row.stage === 'failed')
  React.useEffect(() => { if (!hasFailures) filterFailures(false) }, [hasFailures])
  const filtered = onlyFailed && hasFailures
  const [drawer, setDrawer] = React.useState(false)
  const toggleDrawer = React.useCallback(() => setDrawer(open => !open), [])
  React.useEffect(() => {
    if (!drawer) return
    const wide = window.matchMedia('(min-width: 900px)')
    const close = () => setDrawer(false)
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"],[role="listbox"]')) close()
    }
    if (wide.matches || locked || preview) close()
    wide.addEventListener('change', close)
    window.addEventListener('keydown', escape)
    return () => {
      wide.removeEventListener('change', close)
      window.removeEventListener('keydown', escape)
    }
  }, [drawer, locked, preview])
  return (
    <BatchSettingsProvider>
      <div className="flex h-full flex-col bg-canvas text-ink">
        <BatchHeader locked={locked} expanded={drawer} toggle={toggleDrawer}/>
        <main className="tp-batch relative flex min-h-0 flex-1">
          {preview ? <BatchPreview key={preview.path} rows={rows} path={preview.path} onApply={apply}/> : (
            <div className="tp-canvas tp-queue-canvas flex min-w-0 flex-1 flex-col p-4 xl:p-7">
              <div className="mx-auto flex min-h-0 w-full max-w-[1100px] flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-toolbar shadow-paper">
                <div className="tp-queue-controls flex flex-wrap items-center gap-2 border-b border-line px-4 py-3.5">
                  <Layers3 className="text-brand" size={19}/>
                  <h2 className="text-[15px] font-semibold">{t('转换队列')}</h2>
                  <span className="rounded-md bg-brand-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-brand">{rows.length}</span>
                  {hasFailures && <Button variant="ghost" className={cn('text-xs text-danger', filtered && 'bg-danger/10')}
                    aria-pressed={filtered} onClick={() => filterFailures(!filtered)}>
                    {t(filtered ? '显示全部' : '只看失败')}
                  </Button>}
                  <div className="ml-auto flex gap-2">
                    <Button disabled={locked} onClick={() => void pick('files')}><Plus size={16}/>{t('添加书籍')}</Button>
                    <Button disabled={locked} onClick={() => void pick('folder')}><FolderPlus size={16}/>{t('添加文件夹')}</Button>
                    {!locked && rows.length > 1 && rows.every(row => row.stage === 'pending') && <FormatPicker rows={rows}/>}
                    <IconButton label={t('清空列表')} disabled={locked || !rows.length} onClick={() => remove()}><Trash2 size={16}/></IconButton>
                  </div>
                </div>
                {message && <div role="status" className={cn('flex items-center gap-2 px-4 py-2 text-xs', error || pageError ? 'bg-danger/10 text-danger' : 'bg-brand-soft text-brand')}>
                  {appliedToAll && !error && !pageError ? <CheckCircle2 size={15}/> : <Info size={15}/>}
                  <span className="flex-1">{message}</span>
                  {!pageError && <button type="button" aria-label={t('关闭')} onClick={() => { setApplied(false); useBatch.setState({ skipped: 0, error: '' }) }}><X size={15}/></button>}
                </div>}
                {busy && !rows.length ? <div className="flex flex-1 items-center justify-center gap-2 text-sm"><Spinner/>{t('正在读取…')}</div>
                  : rows.length ? <QueueList focusPath={lastBook.current} key={filtered ? 'failed' : 'all'} rows={filtered ? rows.filter(row => row.stage === 'failed') : rows} locked={locked}/> : <EmptyQueue/>}
                <Output locked={locked}/>
                <Progress/>
              </div>
            </div>
          )}
          {drawer && !preview && <button type="button" aria-label={t('关闭')} onClick={toggleDrawer}
            className="absolute inset-0 z-10 bg-ink/20 min-[900px]:hidden"/>}
          <div className={cn('shrink-0 min-[900px]:static min-[900px]:block min-[900px]:shadow-none',
            preview ? 'block' : drawer ? 'absolute inset-y-0 right-0 z-20 shadow-pop' : 'hidden')}>
            <LayoutPanel locked={!!runId}/>
          </div>
        </main>
      </div>
    </BatchSettingsProvider>
  )
}
