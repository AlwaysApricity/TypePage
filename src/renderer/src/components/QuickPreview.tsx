import { t } from '@shared/i18n'
import * as React from 'react'
import { PX_PER_MM } from '@shared/constants'
import { pageGeometry } from '@shared/settings/validate'
import { buildQuickDocument } from '@shared/typeset/document'
import { getCspNonce } from '../lib/nonce'
import { useReadingPosition } from './useReadingPosition'
import { useAppStore } from '../store/app'

interface Anchor {
  i: number
  t: string
  top: number
  height: number
  ratio: number
}

interface QuickState {
  ready: boolean
  /** 最近一次读到的阅读位置；重新排版后用它把同一段文字放回视口顶部 */
  anchor: Anchor | null
  mode: 'jump' | 'restore'
  jumpId: string | undefined
}

const REBUILD_DELAY_MS = 70

/**
 * 快速预览：只显示当前一章的连续版面，宽度等于真实版心宽度。
 * 文档在 sandbox="allow-scripts" 的 iframe 里（不透明源），书内脚本无法执行，外部请求被 CSP 拦截。
 * 改变版式后重建文档，并用文本锚点把阅读位置放回原处。
 */
export function QuickPreview({ scale, scroller }: { scale: number; scroller: React.RefObject<HTMLDivElement | null> }): React.JSX.Element | null {
  const book = useAppStore((s) => s.book)
  const chapters = useAppStore((s) => s.chapters)
  const currentChapter = useAppStore((s) => s.currentChapter)
  const quickJump = useAppStore((s) => s.quickJump)
  const settings = useAppStore((s) => s.settings)
  const userFonts = useAppStore((s) => s.fonts.user)
  const iframeRef = React.useRef<HTMLIFrameElement>(null)
  const [doc, setDoc] = React.useState('')
  const [height, setHeight] = React.useState(0)
  /** 文档报告高度异常（没有完成布局）时递增，用来重新挂载 iframe */
  const [attempt, setAttempt] = React.useState(0)
  const lastHeightRef = React.useRef(0)
  const stateRef = React.useRef<QuickState>({ ready: false, anchor: null, mode: 'jump', jumpId: undefined })
  const lastDocRef = React.useRef('')
  const lastChapterRef = React.useRef<unknown>(null)
  const lastJumpRef = React.useRef(quickJump.seq)

  const chapter = chapters[currentChapter] ?? chapters[0]
  const geometry = pageGeometry(settings.values.page)
  const language = book?.metadata.language
  useReadingPosition(scroller, chapter, scale)

  /** iframe 顶边在滚动内容里的位置（未缩放的滚动坐标） */
  const iframeTop = React.useCallback((): number => {
    const el = scroller.current
    const frame = iframeRef.current
    if (!el || !frame) return 0
    return frame.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
  }, [scroller])

  const post = React.useCallback((message: unknown): void => {
    iframeRef.current?.contentWindow?.postMessage(message, '*')
  }, [])

  const scrollToY = React.useCallback(
    (y: number): void => {
      const el = scroller.current
      if (el) el.scrollTop = iframeTop() + y * scale
    },
    [iframeTop, scale, scroller]
  )

  const scrollToTop = React.useCallback((): void => {
    const el = scroller.current
    if (el) el.scrollTop = 0
  }, [scroller])

  // 章节、版式或字体变化后重建文档；换章立即重建，调版式稍作合并
  React.useEffect(() => {
    if (!chapter) return
    const jumped = lastChapterRef.current !== chapter || lastJumpRef.current !== quickJump.seq
    const timer = window.setTimeout(
      () => {
        const state = stateRef.current
        const next = buildQuickDocument({ chapter, settings, userFonts, nonce: getCspNonce(), language })
        lastChapterRef.current = chapter
        lastJumpRef.current = quickJump.seq
        if (jumped) {
          state.mode = 'jump'
          state.jumpId = quickJump.anchor
        }
        // A same-chapter search does not trigger iframe load or another tp:ready.
        if (lastDocRef.current === next) {
          if (jumped && state.ready) {
            if (quickJump.text) post({ type: 'tp:find', text: quickJump.text })
            else {
              post({ type: 'tp:scrollTo', id: quickJump.anchor })
              if (!quickJump.anchor) scrollToTop()
            }
          }
          return
        }
        if (!jumped) state.mode = 'restore'
        lastDocRef.current = next
        state.ready = false
        lastHeightRef.current = 0
        setDoc(next)
      },
      jumped ? 0 : REBUILD_DELAY_MS
    )
    return () => window.clearTimeout(timer)
  }, [chapter, quickJump, settings, userFonts, language, post, scrollToTop])

  React.useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const data = event.data as { type?: string; height?: number; anchor?: Anchor; y?: number | null }
      const state = stateRef.current
      switch (data.type) {
        case 'tp:size':
          if (typeof data.height === 'number' && data.height > 0) {
            lastHeightRef.current = data.height
            setHeight(data.height)
          }
          break
        case 'tp:ready':
          if (lastHeightRef.current <= 1) {
            // 极少数情况下 Chromium 不给这个不透明源的 frame 做布局；重新挂载一次
            if (attempt < 2) setAttempt((value) => value + 1)
            return
          }
          state.ready = true
          if (state.mode === 'restore') {
            if (state.anchor) post({ type: 'tp:restore', anchor: state.anchor })
            else scrollToTop()
          } else if (quickJump.text && quickJump.chapterIndex === currentChapter) {
            post({ type: 'tp:find', text: quickJump.text })
          } else if (state.jumpId) {
            post({ type: 'tp:scrollTo', id: state.jumpId })
          } else {
            scrollToTop()
          }
          break
        case 'tp:anchor':
          if (data.anchor) state.anchor = data.anchor
          break
        case 'tp:restored':
          if (typeof data.y === 'number') {
            scrollToY(data.y)
          } else {
            // 原来的锚点在新的版面里找不到了：重新读取当前位置
            state.anchor = null
            post({ type: 'tp:probe', y: Math.max(0, ((scroller.current?.scrollTop ?? 0) - iframeTop()) / scale) })
          }
          break
        case 'tp:scrolled':
          if (typeof data.y === 'number') scrollToY(data.y)
          else scrollToTop()
          break
        default:
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [attempt, currentChapter, quickJump, iframeTop, post, scale, scrollToTop, scrollToY, scroller])

  // 滚动停下后记录阅读位置
  React.useEffect(() => {
    const el = scroller.current
    if (!el) return
    let timer = 0
    const onScroll = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!stateRef.current.ready) return
        post({ type: 'tp:probe', y: Math.max(0, (el.scrollTop - iframeTop()) / scale) })
      }, 120)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      window.clearTimeout(timer)
    }
  }, [iframeTop, post, scale, scroller])

  if (!chapter) return null

  // 首次布局前按一整页的高度挂载：高度接近 0 的不透明源 frame 会被 Chromium 当作不可见而不做布局
  const frameHeight = Math.max(height, geometry.contentHeightPx)
  return (
    <div
      className="box-border bg-white shadow-paper ring-1 ring-line"
      style={{
        width: geometry.widthPx * scale,
        minHeight: geometry.heightPx * scale,
        padding: [geometry.margins.top, geometry.margins.right, geometry.margins.bottom, geometry.margins.left]
          .map((mm) => `${mm * PX_PER_MM * scale}px`).join(' ')
      }}
    >
      <div className="overflow-clip" style={{ width: geometry.contentWidthPx * scale, height: frameHeight * scale }}>
        {doc ? (
          <iframe
            key={attempt}
            ref={iframeRef}
            title={t('快速预览')}
            sandbox="allow-scripts"
            srcDoc={doc}
            className="block border-0 bg-transparent"
            style={{ width: geometry.contentWidthPx, height: frameHeight, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          />
        ) : null}
      </div>
    </div>
  )
}
