import { t } from '@shared/i18n'
import * as React from 'react'
import { CANVAS_PADDING_PX } from '@shared/constants'
import { pageGeometry } from '@shared/settings/validate'
import { useAppStore } from '../store/app'
import { QuickPreview } from './QuickPreview'

const PdfPreview = React.lazy(async () => ({ default: (await import('./PdfPreview')).PdfPreview }))

const ZOOM_MIN = 0.25
const ZOOM_MAX = 3

/**
 * 中间画布：纸张居中、四周留白，按「适合宽度 / 整页 / 自定比例」缩放。
 * 缩放只改变查看比例，不参与排版，因此不会影响导出的字号与纸张尺寸。
 */
export function Canvas(): React.JSX.Element {
  const mode = useAppStore((s) => s.mode)
  const zoom = useAppStore((s) => s.zoom)
  const page = useAppStore((s) => s.settings.values.page)
  const setCanvasScale = useAppStore((s) => s.setCanvasScale)
  const zoomBy = useAppStore((s) => s.zoomBy)
  const scrollerRef = React.useRef<HTMLDivElement>(null)
  const [size, setSize] = React.useState({ width: 0, height: 0 })

  React.useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const measure = (): void => setSize({ width: el.clientWidth, height: el.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  // Ctrl + 滚轮缩放；需要非被动监听才能阻止浏览器默认缩放
  React.useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  const geometry = pageGeometry(page)
  const availW = Math.max(160, size.width - CANVAS_PADDING_PX * 2)
  const availH = Math.max(160, size.height - CANVAS_PADDING_PX * 2)
  let scale = zoom.scale
  if (zoom.mode === 'fit-width' || (zoom.mode === 'fit-page' && mode === 'quick')) {
    // 快速预览是连续版面，没有「整页」的概念，按宽度适配
    scale = availW / geometry.widthPx
  } else if (zoom.mode === 'fit-page') {
    scale = Math.min(availW / geometry.widthPx, availH / geometry.heightPx)
  }
  // 最大自定义纸张在矮窗口中整页显示时，可能需要小于手动缩放下限。
  scale = Math.min(ZOOM_MAX, zoom.mode === 'custom' ? Math.max(ZOOM_MIN, scale) : scale)

  React.useEffect(() => {
    setCanvasScale(scale)
  }, [scale, setCanvasScale])

  return (
    <div className="tp-canvas relative min-w-0 flex-1 bg-canvas">
      {mode === 'quick' ? (
        <div className="pointer-events-none absolute left-1/2 top-2.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-canvas/95 px-3 py-0.5 text-xs text-ink-2">
          {t('当前章节 · 连续阅读')}
        </div>
      ) : null}
      <div ref={scrollerRef} className="h-full overflow-auto [overflow-anchor:none]" tabIndex={0} aria-label={t('预览画布')}>
        <div style={{ width: geometry.widthPx * scale, margin: `${CANVAS_PADDING_PX}px auto` }}>
          {mode === 'quick' ? <QuickPreview scale={scale} scroller={scrollerRef} /> : (
            <React.Suspense fallback={<p className="py-24 text-center text-sm text-ink-2">{t('正在打开 PDF…')}</p>}>
              <PdfPreview scale={scale} scroller={scrollerRef} />
            </React.Suspense>
          )}
        </div>
      </div>
    </div>
  )
}
