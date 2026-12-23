import * as React from 'react'
import { t } from '@shared/i18n'
import { buildStylesheet } from '@shared/typeset/css'
import { chapterHtml, documentLang } from '@shared/typeset/document'
import type { ChapterContent } from '@shared/types'
import { useAppStore } from '../store/app'

const ROW = 24
const TOP = 16

/** 标记和正文都由 React 作为纯文本绘制。此处不解析用户输入的 HTML。 */
const SourceLine = React.memo(function SourceLine({ text, line, dark, active }: { text: string; line: number; dark: boolean; active: boolean }) {
  const tag = dark ? '#ff8581' : '#a51a28'
  const attr = dark ? '#efc678' : '#945000'
  const value = dark ? '#a9d58e' : '#24734e'
  return (
    <div className={active ? 'relative bg-brand/10' : 'relative'}>
      <span className="absolute -left-[60px] w-[44px] select-none text-right text-xs leading-[24px] text-ink-2">{line}</span>
      {!text ? '\u200b' : text.length > 32768 ? text : text.split(/(<\/?[a-zA-Z][^<>]*>|<!--[^<>]*-->)/g).map((chunk, i) => {
        if (i % 2 === 0) return chunk
        if (chunk.startsWith('<!--')) return <span key={i} className="text-ink-2">{chunk}</span>
        const parts = chunk.split(/(".*?"|'.*?'|\s+[\w:.-]+(?=\s*=))/g)
        return <span key={i} style={{ color: tag }}>{parts.map((p, j) => j % 2
          ? <span key={j} style={{ color: /^\s/.test(p) ? attr : value }}>{p}</span> : p)}</span>
      })}
    </div>
  )
})

interface SourceProps {
  ref: React.RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (next: string) => void
  disabled: boolean
  follow: (area: Element | null) => void
}

export function ChapterSource({ ref, value, onChange, disabled, follow }: SourceProps): React.JSX.Element {
  const lines = React.useMemo(() => value.split('\n'), [value])
  // 长章仅绘制可见行附近的标记，不为整本书逐个标签创建 DOM。
  const virtual = lines.length > 1600 || value.length > 220000
  const [first, setFirst] = React.useState(0)
  const [caret, setCaret] = React.useState({ row: 1, col: 1 })
  const highlight = React.useRef<HTMLDivElement>(null)
  const dark = document.documentElement.dataset.mode === 'dark'
  const start = virtual ? Math.min(lines.length - 1, first) : 0
  const rows = virtual ? lines.slice(start, start + 200) : lines

  const sync = React.useCallback(() => {
    const area = ref.current
    const paint = highlight.current
    if (!area || !paint) return
    paint.style.width = area.clientWidth + 'px'
    paint.style.transform = `translate(${-area.scrollLeft}px, ${start * ROW - area.scrollTop}px)`
    if (virtual) {
      const row = Math.floor(area.scrollTop / ROW)
      if (row < start + 8 || row > start + 40) setFirst(Math.max(0, row - 20))
    }
  }, [start, ref, virtual])
  React.useLayoutEffect(() => {
    sync()
    const observer = new ResizeObserver(sync)
    if (ref.current) observer.observe(ref.current)
    return () => observer.disconnect()
  }, [sync])

  function position(area: HTMLTextAreaElement): void {
    const before = area.value.slice(0, area.selectionStart)
    setCaret({ row: before.split('\n').length, col: before.length - before.lastIndexOf('\n') })
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper" style={{ backgroundColor: dark ? '#101012' : undefined }}>
      <div className="relative min-h-0 flex-1 overflow-hidden font-mono text-[14px] leading-[24px]" style={{ fontVariantLigatures: 'none', tabSize: 2 }}>
        <div className="absolute inset-y-0 left-[51px] border-r border-line" />
        <div ref={highlight} aria-hidden className="pointer-events-none absolute left-0 top-0 select-none"
          style={{ padding: `${TOP}px 16px ${TOP}px 60px`, whiteSpace: virtual ? 'pre' : 'pre-wrap', overflowWrap: virtual ? 'normal' : 'break-word' }}>
          {rows.map((line, i) => <SourceLine key={start + i} text={line} dark={dark} line={start + i + 1} active={caret.row === start + i + 1} />)}
        </div>
        <textarea
          ref={ref} data-testid="chapter-source" spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-label={t('章节 HTML 源码')} wrap={virtual ? 'off' : 'soft'} disabled={disabled} value={value}
          className="absolute inset-0 h-full w-full resize-none border-0 bg-transparent text-transparent caret-brand outline-none selection:bg-brand/30 selection:text-transparent focus:outline-none"
          style={{ padding: `${TOP}px 16px ${TOP}px 60px`, font: 'inherit', fontVariantLigatures: 'none', tabSize: 2, whiteSpace: virtual ? 'pre' : 'pre-wrap', overflowWrap: virtual ? 'normal' : 'break-word' }}
          onScroll={event => { sync(); follow(event.currentTarget) }}
          onSelect={e => position(e.currentTarget)}
          onChange={e => { onChange(e.currentTarget.value); position(e.currentTarget) }}
        />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line bg-toolbar px-4 py-1.5 text-xs text-ink-2">
        <span>{t('第 {0} 行，第 {1} 列', caret.row, caret.col)}</span>
        <span>HTML · UTF-8</span>
      </div>
    </div>
  )
}

const PREVIEW = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src typepage: data:; font-src typepage:; base-uri 'none'; form-action 'none'">
<style></style></head><body><main class="tp-doc"></main></body></html>`

/** 仅接收主进程已清洗的完整章。浏览器禁用所有脚本、外部资源和链接跳转。 */
export const ChapterPreview = React.memo(function ChapterPreview({ ref: frame, chapter, html, zoom, tint }: {
  ref: React.RefObject<HTMLIFrameElement | null>; chapter: ChapterContent; html: string; zoom: number; tint: 'light' | 'dark' | 'sepia'
}): React.JSX.Element {
  const [loaded, setLoaded] = React.useState(false)
  React.useLayoutEffect(() => {
    const doc = frame.current?.contentDocument
    const main = doc?.querySelector('main')
    if (!loaded || !doc || !main) return
    const { settings, fonts, book } = useAppStore.getState()
    doc.documentElement.lang = documentLang(book?.metadata.language)
    const sheet = buildStylesheet({ settings, chapters: [chapter], userFonts: fonts.user, mode: 'quick' })
    const [canvas, paper, ink, scroll] = tint === 'dark' ? ['#0d0d0f', '#18181b', '#eeefef', '#494952']
      : tint === 'sepia' ? ['#e5dccc', '#f9f1de', '#493b2b', '#b5a685'] : ['#edf0ef', '#fff', '#202623', '#bec3c1']
    doc.querySelector('style')!.textContent = sheet + `
      html,body { overflow:visible; }
      html { background:${canvas}; padding:16px; }
      body { background:${paper}; color:${ink}; padding:30px 28px; box-sizing:content-box; min-height:calc(${10000 / zoom}vh - ${60 + 3200 / zoom}px);
        max-width:calc(100% - 56px); zoom:${zoom}%; box-shadow:0 1px 8px #1111; }
      ${tint !== 'light' ? '.tp-ch,.tp-ch * {color:inherit !important;background-color:transparent !important;}' : ''}
      ::-webkit-scrollbar { width:10px; }
      ::-webkit-scrollbar-thumb { background:${scroll}; border:2px solid ${canvas}; border-radius:8px; }
    `
    const y = doc.defaultView!.scrollY
    main.innerHTML = chapterHtml({ ...chapter, html }, settings.values.style.strategy === 'unify')
    doc.defaultView!.scrollTo(0, y)
  }, [chapter, html, loaded, zoom, tint, frame])
  return (
    <iframe ref={frame} sandbox="allow-same-origin" data-testid="chapter-preview" title={t('章节排版预览')}
      className="min-h-0 min-w-0 flex-1 border-0" srcDoc={PREVIEW}
      onLoad={e => {
        const doc = e.currentTarget.contentDocument
        for (const name of ['click', 'auxclick', 'dragstart', 'dragover', 'drop']) {
          doc?.addEventListener(name, evt => evt.preventDefault())
        }
        setLoaded(true)
      }} />
  )
})
