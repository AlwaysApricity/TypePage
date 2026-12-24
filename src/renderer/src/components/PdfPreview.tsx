import { t } from '@shared/i18n'
import * as React from 'react'
import { CANVAS_PADDING_PX, PT_PER_MM } from '@shared/constants'
import { pageGeometry } from '@shared/settings/validate'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import type { RenderTask } from 'pdfjs-dist'
import { PdfHandle, locateChapters } from '../lib/pdf'
import { useReadingPosition } from './useReadingPosition'
import { useAppStore } from '../store/app'
import { Button, Spinner } from './ui/primitives'

const PAGE_GAP = 16
const MAX_DPR = 2
const PX_PER_PT = 96 / 72

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 单页画布：只在进入渲染窗口时挂载，离开后卸载以释放内存 */
function PageCanvas({
  handle,
  pageNumber,
  width,
  height,
  dpr
}: {
  handle: PdfHandle
  pageNumber: number
  width: number
  height: number
  dpr: number
}): React.JSX.Element {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let cancelled = false
    let task: RenderTask | null = null
    setFailed(false)
    handle
      .render(pageNumber, canvas, width, dpr)
      .then((started) => {
        task = started
        started.promise.catch((error: unknown) => {
          const name = (error as { name?: string } | null)?.name
          if (!cancelled && name !== 'RenderingCancelledException') setFailed(true)
        })
        if (cancelled) started.cancel()
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [handle, pageNumber, width, dpr])

  return (
    <div className="relative bg-paper" style={{ width, height }}>
      <canvas ref={ref} className="block" style={{ width, height }} role="img" aria-label={t('第 {0} 页', pageNumber)} />
      {failed ? <div className="absolute inset-0 flex items-center justify-center text-xs text-ink-2">{t('这一页渲染失败')}</div> : null}
    </div>
  )
}

/**
 * PDF 预览：按真实纸张比例显示整书分页。
 * 只渲染可见页与前后各一页；章节起始页由文本层定位，用于目录跳转与当前章高亮。
 */
export function PdfPreview({ scale, scroller }: { scale: number; scroller: React.RefObject<HTMLDivElement | null> }): React.JSX.Element {
  const chapters = useAppStore((s) => s.chapters)
  const bytes = useAppStore((s) => s.pdf.bytes)
  const pdfVersion = useAppStore((s) => s.pdf.version)
  const settingsVersion = useAppStore((s) => s.settingsVersion)
  const typeset = useAppStore((s) => s.typeset)
  const pdfJump = useAppStore((s) => s.pdfJump)
  const pendingChapterJump = useAppStore((s) => s.pendingChapterJump)
  const chapterPages = useAppStore((s) => s.chapterPages)
  const setPdfPage = useAppStore((s) => s.setPdfPage)
  const setPdfPageCount = useAppStore((s) => s.setPdfPageCount)
  const setChapterPages = useAppStore((s) => s.setChapterPages)
  const cancelTypeset = useAppStore((s) => s.cancelTypeset)
  const retryTypeset = useAppStore((s) => s.retryTypeset)

  const [handle, setHandle] = React.useState<PdfHandle | null>(null)
  const [openError, setOpenError] = React.useState<string | null>(null)
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null)
  const [range, setRange] = React.useState<[number, number]>([1, 0])
  const handleRef = React.useRef<PdfHandle | null>(null)
  /** 重新排版前所在的页与章节，用来在新 PDF 里找回阅读位置 */
  const keepRef = React.useRef<{ page: number; chapter: number } | null>(null)

  const pageCount = handle?.pageCount ?? 0
  const pageW = size ? size.width * scale : 0
  const pageH = size ? size.height * scale : 0
  const dpr = Math.min(MAX_DPR, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)
  const metricsRef = React.useRef({ pageH, pageCount })
  metricsRef.current = { pageH, pageCount }

  // 打开最新的 PDF；换书或关闭书籍时释放 worker
  React.useEffect(() => {
    if (!bytes) {
      handleRef.current = null
      setHandle(null)
      setSize(null)
      setRange([1, 0])
      setPdfPageCount(0)
      return
    }
    let cancelled = false
    let opened: PdfHandle | null = null
    const position = useAppStore.getState()
    keepRef.current = position.pdfPage > 1 ? { page: position.pdfPage, chapter: position.currentChapter } : null
    setOpenError(null)
    PdfHandle.open(bytes)
      .then(async (next) => {
        if (cancelled) {
          void next.destroy()
          return
        }
        opened = next
        const first = await next.sizeOf(1)
        if (cancelled) {
          void next.destroy()
          return
        }
        if (useAppStore.getState().pdf.bytes !== bytes) return
        handleRef.current = next
        setSize({ width: first.width * PX_PER_PT, height: first.height * PX_PER_PT })
        setRange([1, 0])
        setHandle(next)
        setPdfPageCount(next.pageCount)
      })
      .catch((error: unknown) => {
        if (!cancelled) setOpenError(errorMessage(error))
      })
    return () => {
      cancelled = true
      if (opened) {
        void opened.destroy()
        if (handleRef.current === opened) handleRef.current = null
        setHandle((current) => (current === opened ? null : current))
      }
    }
  }, [bytes, setPdfPageCount])

  // 用文本层定位每章起始页
  React.useEffect(() => {
    if (!handle || handleRef.current !== handle || !size || chapters.length === 0 || pdfVersion !== settingsVersion) return
    const signal = { cancelled: false }
    const { page, style } = useAppStore.getState().settings.values
    const geometry = pageGeometry(page)
    const pageHeightPt = size.height / PX_PER_PT
    void locateChapters(
      handle,
      chapters.map((chapter) => ({ index: chapter.index, lead: chapter.lead })),
      {
        chapterBreak: style.chapterBreak,
        startPage: style.showCover ? 2 : 1,
        contentTopPt: pageHeightPt - geometry.margins.top * PT_PER_MM,
        contentBottomPt: geometry.margins.bottom * PT_PER_MM,
        signal
      }
    ).then((pages) => {
      if (signal.cancelled || useAppStore.getState().pdf.bytes !== bytes) return
      setChapterPages(pages)
      const keep = keepRef.current
      keepRef.current = null
      if (keep && useAppStore.getState().pendingChapterJump === null) {
        const target = keep.page <= 1 ? 1 : (pages[keep.chapter] ?? keep.page)
        setPdfPage(Math.min(target, handle.pageCount), true)
      }
    }).catch((error: unknown) => {
      if (!signal.cancelled) useAppStore.getState().toast('error', t('目录定位失败，仍可按页阅读。') + errorMessage(error))
    })
    return () => {
      signal.cancelled = true
    }
  }, [bytes, pdfVersion, settingsVersion, handle, size, chapters, setChapterPages, setPdfPage])

  useReadingPosition(scroller, handle, pageH ? pageH + PAGE_GAP : 0)

  // 改变窗口高度不一定改变缩放比例，但新露出的页面也需要挂载。
  React.useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !pageH || !pageCount) return
    let raf = 0
    const span = pageH + PAGE_GAP
    const update = (): void => {
      const top = el.scrollTop - CANVAS_PADDING_PX
      const first = Math.min(pageCount, Math.max(1, Math.floor(top / span) + 1))
      const last = Math.min(pageCount, Math.max(first, Math.ceil((top + el.clientHeight) / span)))
      const from = Math.max(1, first - 1)
      const to = Math.min(pageCount, last + 1)
      setRange((current) => (current[0] === from && current[1] === to ? current : [from, to]))
      // 超高窗口同时可见多页时，仍以最上方的完整页为准。
      const probe = Math.min(el.clientHeight, pageH) / 3
      setPdfPage(Math.min(pageCount, Math.max(1, Math.floor((top + probe) / span) + 1)))
    }
    const onScroll = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(update)
    }
    const observer = new ResizeObserver(onScroll)
    observer.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
    }
  }, [scroller, pageH, pageCount, setPdfPage])

  // 页码跳转
  React.useEffect(() => {
    const el = scroller.current
    const { pageH: height, pageCount: count } = metricsRef.current
    if (!el || !height || !count) return
    el.scrollTop = CANVAS_PADDING_PX + (Math.min(pdfJump.page, count) - 1) * (height + PAGE_GAP)
  }, [pdfJump.seq, pdfJump.page, scroller])

  // 目录跳转早于章节页码算出时，先记下来，等定位完成后再跳
  React.useEffect(() => {
    if (pendingChapterJump === null || !handle) return
    const target = chapterPages[pendingChapterJump]
    if (!target) return
    useAppStore.setState({ pendingChapterJump: null })
    setPdfPage(target, true)
  }, [pendingChapterJump, chapterPages, handle, setPdfPage])

  const stale = handle !== null && pdfVersion !== settingsVersion && (typeset.status === 'running' || typeset.status === 'pending')

  let overlay: React.JSX.Element | null = null
  if (!handle) {
    if (openError) {
      overlay = (
        <>
          <AlertTriangle className="h-6 w-6 text-warn" aria-hidden="true" />
          <p className="text-sm font-medium text-ink">{t('无法显示这份 PDF')}</p>
          <p className="max-w-md text-center text-xs text-ink-2">{openError}</p>
          <Button onClick={retryTypeset}>
            <RefreshCw className="h-4 w-4" />
            {t('重新生成')}
          </Button>
        </>
      )
    } else if (bytes) {
      overlay = (
        <>
          <Spinner className="h-6 w-6 text-brand" />
          <p className="text-sm text-ink-2">{t('正在打开 PDF…')}</p>
        </>
      )
    } else if (typeset.status === 'error') {
      overlay = (
        <>
          <AlertTriangle className="h-6 w-6 text-danger" aria-hidden="true" />
          <p className="text-sm font-medium text-ink">{t('排版失败')}</p>
          <p className="max-w-md text-center text-xs text-ink-2">{typeset.error}</p>
          <Button onClick={retryTypeset}>
            <RefreshCw className="h-4 w-4" />
            {t('重试')}
          </Button>
        </>
      )
    } else if (typeset.status === 'running' || typeset.status === 'pending') {
      overlay = (
        <>
          <Spinner className="h-6 w-6 text-brand" />
          <p className="text-sm text-ink">{typeset.message ?? t('正在生成 PDF…')}</p>
          <Button variant="ghost" onClick={() => void cancelTypeset()}>
            {t('取消')}
          </Button>
        </>
      )
    } else {
      overlay = (
        <>
          <p className="text-sm text-ink-2">{t('还没有生成 PDF')}</p>
          <Button onClick={retryTypeset}>{t('生成 PDF')}</Button>
        </>
      )
    }
  }

  return (
    <div className="relative" style={{ width: pageW || undefined, height: handle ? pageCount * (pageH + PAGE_GAP) - PAGE_GAP : undefined, minHeight: handle ? undefined : '60vh' }}>
      {stale ? (
        <div className="sticky top-2 z-10 h-0">
          <div className="mx-auto flex w-fit items-center gap-2 rounded bg-ink/85 px-2.5 py-1 text-xs text-white shadow-pop">
            <Spinner className="h-3.5 w-3.5" />
            <span>{t('正在重新排版…')}</span>
          </div>
        </div>
      ) : null}
      {handle && size
        ? Array.from({ length: Math.max(0, range[1] - range[0] + 1) }, (_, index) => {
            const pageNumber = index + range[0]
            return (
              <div
                key={pageNumber}
                className="absolute bg-white shadow-paper ring-1 ring-line"
                style={{ top: (pageNumber - 1) * (pageH + PAGE_GAP), width: pageW, height: pageH }}
              >
                <PageCanvas handle={handle} pageNumber={pageNumber} width={pageW} height={pageH} dpr={dpr} />
              </div>
            )
          })
        : null}
      {overlay ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3" role="status" aria-live="polite">
          {overlay}
        </div>
      ) : null}
    </div>
  )
}
