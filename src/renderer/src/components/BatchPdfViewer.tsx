import * as React from 'react'
import { BookImage, BookOpenText, ChevronLeft, ChevronRight, Maximize2, Minus, MoveHorizontal, Plus } from 'lucide-react'
import type { RenderTask } from 'pdfjs-dist'
import { PT_PER_INCH, PX_PER_INCH } from '@shared/constants'
import { t } from '@shared/i18n'
import { PdfHandle } from '../lib/pdf'
import { IconButton, Spinner } from './ui/primitives'

const GAP = 16
const MIN_ZOOM = 0.1
const MAX_ZOOM = 3

interface ViewerProps {
  bytes: Uint8Array
  hasCover: boolean
  onReady(pageCount: number): void
  onError(message: string): void
}

interface OpenPdf {
  source: Uint8Array
  handle: PdfHandle
  width: number
  height: number
}

/** 每次渲染使用独立画布，拉伸窗口时先保留上一帧，避免共用尚未取消的 PDF.js 画布。 */
const Sheet = React.memo(function Sheet({ handle, page, width, height, dpr, active, notify }: {
  handle: PdfHandle
  page: number
  width: number
  height: number
  dpr: number
  active: boolean
  notify: (handle: PdfHandle, success: boolean) => void
}) {
  const host = React.useRef<HTMLDivElement>(null)
  const [success, setSuccess] = React.useState<boolean | null>(null)
  React.useEffect(() => {
    let canceled = false
    let task: RenderTask | undefined
    const canvas = document.createElement('canvas')
    canvas.dataset.page = String(page)
    canvas.className = 'block h-full w-full'
    const draw = async () => {
      try {
        task = await handle.render(page, canvas, width, dpr)
        if (canceled) task.cancel()
        await task.promise
        if (canceled || !host.current) return
        canvas.dataset.rendered = 'true'
        host.current.replaceChildren(canvas)
        setSuccess(true)
      } catch (error) {
        if (!canceled && (error as Error)?.name !== 'RenderingCancelledException') setSuccess(false)
      }
    }
    const frame = requestAnimationFrame(() => void draw())
    return () => {
      canceled = true
      cancelAnimationFrame(frame)
      task?.cancel()
    }
  }, [handle, page, width, dpr])

  React.useEffect(() => {
    if (active && success !== null) notify(handle, success)
  }, [active, success, handle, notify])

  return (
    <div ref={host} role="img" aria-label={t('第 {0} 页', page)}
      className="absolute bg-white shadow-paper ring-1 ring-line"
      style={{ top: GAP + (page - 1) * (height + GAP), width, height }}/>
  )
})

/** 批量试排独立于单书阅读状态。同一本书更新 PDF 时保留页码和缩放。 */
export function BatchPdfViewer({ bytes, hasCover, onReady, onError }: ViewerProps) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const callbacks = React.useRef({ onReady, onError, bytes })
  callbacks.current = { onReady, onError, bytes }
  const [opened, setOpened] = React.useState<OpenPdf | null>(null)
  const [viewport, setViewport] = React.useState({ width: 0, height: 0, dpr: 1 })
  const [mode, setZoom] = React.useState<'page' | 'width' | number | null>(null)
  const zoom = mode ?? (viewport.height < 430 ? 'width' : 'page')
  const [page, setPage] = React.useState(1)
  const [draft, setDraft] = React.useState<string | null>(null)
  // 试排优先呈现正文，开关封面时按正文页码保持位置。
  const last = React.useRef({ page: 1, position: 0 })
  const previousCover = React.useRef(false)
  const ready = React.useRef(false)
  const pdf = opened?.source === bytes ? opened : null
  const count = pdf?.handle.pageCount ?? 0

  React.useLayoutEffect(() => {
    const el = scroller.current!
    const measure = () => setViewport({ width: el.clientWidth, height: el.clientHeight, dpr: window.devicePixelRatio })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    let disposed = false
    let handle: PdfHandle | undefined
    ready.current = false
    setOpened(null)
    setDraft(null)
    const open = async () => {
      try {
        handle = await PdfHandle.open(bytes)
        if (disposed) return
        const first = await handle.sizeOf(1)
        if (disposed) return
        const factor = PX_PER_INCH / PT_PER_INCH
        setPage(Math.min(last.current.page, handle.pageCount))
        setOpened({ source: bytes, handle, width: first.width * factor, height: first.height * factor })
      } catch {
        if (!disposed && callbacks.current.bytes === bytes) callbacks.current.onError(t('无法显示这份 PDF'))
      } finally {
        if (disposed) void handle?.destroy().catch(() => {})
      }
    }
    void open()
    return () => {
      disposed = true
      void handle?.destroy().catch(() => {})
    }
  }, [bytes])

  const notify = React.useCallback((handle: PdfHandle, success: boolean) => {
    if (callbacks.current.bytes !== bytes) return
    if (!success) callbacks.current.onError(t('这一页渲染失败'))
    else if (!ready.current) {
      ready.current = true
      callbacks.current.onReady(handle.pageCount)
    }
  }, [bytes])

  const fitWidth = pdf ? Math.max(1, viewport.width - 2 * GAP) / pdf.width : 1
  const fitPage = pdf ? Math.min(fitWidth, Math.max(1, viewport.height - 2 * GAP) / pdf.height) : 1
  const scale = Math.min(MAX_ZOOM, zoom === 'page' ? fitPage : zoom === 'width' ? fitWidth : zoom)
  const width = (pdf?.width ?? 0) * scale
  const height = (pdf?.height ?? 0) * scale
  const stride = height + GAP
  // 自定义大纸张在 300% 时限制单个画布的像素量，避免高分屏内存激增。
  const dpr = Math.min(2, viewport.dpr, Math.sqrt(6_000_000 / (width * height)))

  React.useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !pdf || !viewport.height) return
    const shift = Number(hasCover) - Number(previousCover.current)
    previousCover.current = hasCover
    const target = last.current.page + shift > count ? count - 1 : Math.max(0, last.current.position + shift)
    el.scrollTop = target * stride
    let frame = 0
    const update = () => {
      const position = Math.max(0, el.scrollTop / stride)
      const current = Math.min(count, Math.floor(position + Math.min(viewport.height / stride, 1) / 3) + 1)
      last.current = { page: current, position }
      setPage(current)
    }
    const scroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    update()
    el.addEventListener('scroll', scroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', scroll)
    }
  }, [pdf, count, stride, viewport.height, hasCover])

  const jump = (value: number) => {
    const el = scroller.current
    if (el && Number.isInteger(value) && value >= 1 && value <= count) {
      el.scrollTop = (value - 1) * stride
      last.current = { page: value, position: value - 1 }
      setPage(value)
    }
    setDraft(null)
  }
  const first = Math.max(1, page - 1)
  const end = Math.min(count, page + Math.ceil(viewport.height / stride))
  const percent = Math.round(scale * 100)
  const zoomBy = React.useCallback((factor: number) => {
    setZoom(current => {
      const value = typeof current === 'number' ? current : scale
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * factor * 100) / 100))
    })
  }, [scale])

  React.useEffect(() => {
    const el = scroller.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    const unsubscribe = window.typepage.onMenuAction(action => {
      if (document.querySelector('[role="dialog"]')) return
      if (action === 'fitPage') setZoom('page')
      if (action === 'fitWidth') setZoom('width')
      if (action === 'zoomReset') setZoom(1)
      if (action === 'zoomIn') zoomBy(1.2)
      if (action === 'zoomOut') zoomBy(1 / 1.2)
    })
    return () => {
      el.removeEventListener('wheel', wheel)
      unsubscribe()
    }
  }, [zoomBy])

  return (
    <div data-testid="batch-pdf-viewer" data-page={pdf ? page : 0} data-page-count={count} data-zoom={percent}
      className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} tabIndex={0} aria-label={t('预览画布')}
        className="tp-canvas min-h-0 flex-1 overflow-auto bg-canvas [overflow-anchor:none] [scrollbar-gutter:stable]">
        {pdf && viewport.width > 0 ? (
          <div style={{ minWidth: width + 2 * GAP, height: (count - 1) * stride + Math.max(viewport.height, stride + GAP) }}>
            <div className="relative mx-auto" style={{ width }}>
              {Array.from({ length: end - first + 1 }, (_, i) => (
                <Sheet key={first + i} handle={pdf.handle} page={first + i} width={width} height={height} dpr={dpr}
                  active={first + i === page} notify={notify}/>
              ))}
            </div>
          </div>
        ) : (
          <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-ink-2">
            <Spinner className="text-brand"/>{t('正在打开 PDF…')}
          </div>
        )}
      </div>
      <div className="flex h-11 shrink-0 items-center justify-center gap-2 border-t border-line bg-toolbar px-2 text-xs tabular-nums [&_.tp-icon]:h-7 [&_.tp-icon]:w-7">
        {hasCover && count > 1 && (
          <IconButton label={t(page === 1 ? '查看正文' : '查看封面')} onClick={() => jump(page === 1 ? 2 : 1)}>
            {page === 1 ? <BookOpenText size={16}/> : <BookImage size={16}/>}
          </IconButton>
        )}
        <IconButton label={t('上一页')} disabled={!pdf || page <= 1} onClick={() => jump(page - 1)}><ChevronLeft size={16}/></IconButton>
        <label className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
          <input aria-label={t('跳转到页码')} inputMode="numeric" disabled={!pdf}
            className="tp-field h-6 w-11 rounded-md border bg-paper px-1 text-center text-ink"
            value={pdf ? draft ?? page : ''} onChange={e => setDraft(e.target.value)}
            onFocus={e => e.currentTarget.select()} onBlur={e => { if (draft !== null) jump(Number(e.currentTarget.value)) }}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                e.currentTarget.value = String(page)
              }
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            }}/>
          <span>/ {count || '–'}</span>
        </label>
        <IconButton label={t('下一页')} disabled={page >= count} onClick={() => jump(page + 1)}><ChevronRight size={16}/></IconButton>
        <span className="h-4 w-px bg-line"/>
        <div className="flex items-center gap-0.5">
          <IconButton label={t('适合宽度')} active={zoom === 'width'} onClick={() => setZoom('width')}><MoveHorizontal size={15}/></IconButton>
          <IconButton label={t('整页显示')} active={zoom === 'page'} onClick={() => setZoom('page')}><Maximize2 size={15}/></IconButton>
          <IconButton label={t('缩小')} disabled={!pdf || scale <= MIN_ZOOM} onClick={() => zoomBy(1 / 1.2)}><Minus size={15}/></IconButton>
          <button type="button" aria-label={t('恢复实际大小')} title={t('恢复实际大小')} className="tp-ghost h-7 w-12 rounded-md"
            onClick={() => setZoom(1)}>{pdf ? percent + '%' : '–'}</button>
          <IconButton label={t('放大')} disabled={!pdf || scale >= MAX_ZOOM} onClick={() => zoomBy(1.2)}><Plus size={15}/></IconButton>
        </div>
      </div>
    </div>
  )
}
