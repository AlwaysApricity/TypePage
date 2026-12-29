import * as React from 'react'
import { useUnsavedChanges } from '../lib/unsaved'
import { t } from '@shared/i18n'
import * as Dialog from '@radix-ui/react-dialog'
import { Bold, Check, ChevronDown, ChevronUp, CodeXml, Columns2, Italic, Minus, PenLine, Pilcrow, Plus, Redo2, Search, Undo2, X } from 'lucide-react'
import type { ChapterContent } from '@shared/types'
import { buildStylesheet } from '@shared/typeset/css'
import { shortcut } from '../lib/shortcut'
import { useAppStore } from '../store/app'
import { Button, IconButton, Input, Segmented, Spinner } from './ui/primitives'
import { ChapterPreview, ChapterSource } from './ChapterSource'

interface ChapterEditorProps {
  chapter: ChapterContent
  initialMode?: 'visual' | 'source'
  onClose: () => void
  onSave: (html: string) => Promise<void>
}

// 不向书籍开放脚本权限。父页面仅在空白文档加载后装入已清洗的章节，
// 独立的文档使原生选择、输入法和撤销历史都只属于当前章节。
const EDITOR_PAGE = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src typepage: data:; font-src typepage:; base-uri 'none'; form-action 'none'">
</head><body><main class="tp-doc"></main></body></html>`

const EDITOR_CSS = `
  html,body { overflow:visible; width:auto; }
  html { padding:22px; background:rgb(var(--tp-canvas)); scrollbar-gutter:stable both-edges; }
  body { max-width:760px; margin:0 auto; background:rgb(var(--tp-paper)); color:rgb(var(--tp-ink));
         box-shadow:0 1px 3px #20262312,0 4px 18px #20262309; }
  .tp-ch { box-sizing:border-box; padding:38px clamp(30px,6vw,64px); min-height:calc(100vh - 44px);
           outline:none; caret-color:rgb(var(--tp-brand)); cursor:text; }
  .tp-ch * { position:static !important; user-select:text !important; }
  html[data-mode=dark] .tp-ch [style] { color:inherit !important; background:transparent !important; }
  .tp-ch img { max-height:62vh !important; object-fit:contain; }
  .tp-ch a { color:rgb(var(--tp-brand)); cursor:text; }
  .tp-ch blockquote { border-left:3px solid rgb(var(--tp-brand) / 0.32); padding-left:1.1em; margin-inline:1em; }
  .tp-ch .tp-missing, .tp-ch figcaption { color:rgb(var(--tp-ink-2)); }
  .tp-ch > :first-child { margin-top:0 !important; }
  ::selection { background:#b6e1d2; color:#112e25; }
  ::-webkit-scrollbar { width:12px; }
  ::-webkit-scrollbar-thumb { background:rgb(var(--tp-ink-2) / .35); background-clip:padding-box;
                             border:3px solid transparent; border-radius:9px; }
`

// 连续的行内文字可以跨越 <em>、<span> 等样式边界，但不能跨段落、图片或锚点。
const SEPARATOR = /^(A|ARTICLE|ASIDE|BLOCKQUOTE|BR|DIV|DD|DT|FIGCAPTION|FIGURE|H[1-6]|HR|IMG|LI|MATH|P|PRE|SECTION|TD|TH)$/

/** 只查找正文，避免误替换图片地址、链接和标签。只有当前命中需要创建 Range。 */
function findInText(root: HTMLElement, term: string, wanted: number): { count: number; range?: Range } {
  if (!term) return { count: 0 }
  const doc = root.ownerDocument
  let count = 0
  let range: Range | undefined
  let nodes: Text[] = []
  let text = ''
  function flush(): void {
    for (let pos = text.indexOf(term); pos !== -1; pos = text.indexOf(term, pos + term.length)) {
      if (count++ !== wanted) continue
      range = doc.createRange()
      let offset = 0
      for (const node of nodes) {
        const end = offset + node.length
        if (pos >= offset && pos < end) range.setStart(node, pos - offset)
        if (pos + term.length <= end) {
          range.setEnd(node, pos + term.length - offset)
          break
        }
        offset = end
      }
    }
    text = ''
    nodes = []
  }
  function visit(parent: Node): void {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.TEXT_NODE) {
        nodes.push(node as Text)
        text += node.nodeValue
      } else {
        const separate = SEPARATOR.test(node.nodeName) || (node as Element).id
        if (separate) flush()
        visit(node)
        if (separate) flush()
      }
    }
  }
  visit(root)
  flush()
  return { count, range }
}

function selectMatch(range: Range): void {
  const doc = range.startContainer.ownerDocument!
  const selection = doc.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  const rect = range.getBoundingClientRect()
  const win = doc.defaultView!
  if (rect.top < 30 || rect.bottom > win.innerHeight - 30) {
    win.scrollBy(0, rect.top - win.innerHeight / 2)
  }
}

function preventDrop(event: React.DragEvent): void {
  event.preventDefault()
  event.stopPropagation()
}

function innerMarkup(section: string): string {
  return section.slice(section.indexOf('>') + 1, section.lastIndexOf('</section>'))
}

// 只在相邻块元素间增加换行。没有实际输入时保留之前的原始 HTML。
function sourceLines(html: string): string {
  return html.replace(/<\/(p|h[1-6]|li|div|blockquote|figure|table)>(?=<(?:p|h[1-6]|li|div|blockquote|figure|table)\b)/gi, '$&\n')
}

export function ChapterEditor({ chapter, initialMode = 'visual', onClose, onSave }: ChapterEditorProps): React.JSX.Element {
  const editor = React.useRef<HTMLElement | null>(null)
  const bookId = useAppStore(s => s.book?.bookId)
  const sourceField = React.useRef<HTMLTextAreaElement>(null)
  const [mode, setMode] = React.useState(initialMode)
  const [source, setSource] = React.useState(() => initialMode === 'source' ? sourceLines(innerMarkup(chapter.html)) : '')
  const sourceBase = React.useRef(source)
  const [previewOpen, setPreviewOpen] = React.useState(() => window.innerWidth >= 1080)
  const [zoom, setZoom] = React.useState(90)
  const [tint, setTint] = React.useState<'light' | 'dark' | 'sepia'>(() => document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light')
  const previewFrame = React.useRef<HTMLIFrameElement>(null)
  const [preview, setPreview] = React.useState(chapter.html)
  const [refreshing, setRefreshing] = React.useState(false)
  const original = React.useRef('')
  const searchField = React.useRef<HTMLInputElement>(null)
  const [dirty, setDirty] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [discard, setDiscard] = React.useState(false)
  useUnsavedChanges(dirty || busy)
  const [error, setError] = React.useState('')
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [revision, markEdit] = React.useReducer(n => n + 1, 0)
  const [term, setTerm] = React.useState('')
  const [replacement, setReplacement] = React.useState('')
  const [match, setMatch] = React.useState({ index: 0, count: 0 })
  const [format, setFormat] = React.useState({ bold: false, italic: false, undo: false, redo: false })

  function changed(): boolean {
    return (mode === 'source' && source !== sourceBase.current) || (!!editor.current && editor.current.innerHTML !== original.current)
  }

  function follow(area: Element | null): void {
    const dest = previewFrame.current?.contentDocument?.scrollingElement
    if (!area || !dest || area.scrollHeight <= area.clientHeight) return
    const ratio = area.scrollTop / (area.scrollHeight - area.clientHeight)
    dest.scrollTop = ratio * (dest.scrollHeight - dest.clientHeight)
  }

  function clean(): Promise<string> {
    if (!bookId) return Promise.reject(new Error(t('书籍已关闭')))
    const inner = mode === 'source' && source !== sourceBase.current ? source : editor.current?.innerHTML ?? innerMarkup(chapter.html)
    const html = `<section class="tp-ch" data-ch="${chapter.index}" id="tp-ch-${chapter.index}">${inner}</section>`
    return window.typepage.previewChapter(bookId, chapter.index, html)
  }

  // 每次输入使旧请求失效。书籍手稿必须经过主进程清洗才能显示在任一 iframe。
  React.useEffect(() => {
    if (!previewOpen || !revision || busy) {
      setRefreshing(false)
      return
    }
    let expired = false
    setRefreshing(true)
    const timer = window.setTimeout(async () => {
      try {
        const safe = await clean()
        if (!expired) setPreview(safe)
      } catch (err) {
        if (!expired) setError(t((err as Error).message))
      } finally {
        if (!expired) setRefreshing(false)
      }
    }, 230)
    return () => { expired = true; window.clearTimeout(timer) }
  }, [previewOpen, revision, mode, busy])

  async function changeMode(next: 'source' | 'visual'): Promise<void> {
    if (next === mode || busy) return
    const root = editor.current
    if (!root) return
    setSearchOpen(false)
    if (next === 'source') {
      sourceBase.current = sourceLines(root.innerHTML)
      setSource(sourceBase.current)
    } else if (source !== sourceBase.current) {
      setBusy(true)
      try {
        const safe = await clean()
        root.innerHTML = innerMarkup(safe)
        setPreview(safe)
        setDirty(root.innerHTML !== original.current)
        setError('')
      } catch (err) {
        setError(t((err as Error).message))
        return
      } finally {
        setBusy(false)
      }
    }
    setMode(next)
    window.requestAnimationFrame(() => {
      if (next === 'source') {
        sourceField.current?.focus()
        follow(sourceField.current)
      }
      else { root.focus(); updateFormat() }
    })
  }

  function requestClose(): void {
    if (busy) return
    if (changed()) setDiscard(true)
    else onClose()
  }

  async function apply(): Promise<void> {
    const root = editor.current
    if (busy || !root || discard) return
    if (!changed()) return onClose()
    try {
      setBusy(true)
      setError('')
      await onSave(await clean())
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? t(cause.message) : t('未能应用修改，请再试一次'))
      setBusy(false)
    }
  }

  function updateFormat(): void {
    const doc = editor.current?.ownerDocument
    if (!doc) return
    const bold = doc.queryCommandState('bold')
    const italic = doc.queryCommandState('italic')
    const undo = doc.queryCommandEnabled('undo')
    const redo = doc.queryCommandEnabled('redo')
    setFormat(old => old.bold === bold && old.italic === italic && old.undo === undo && old.redo === redo
      ? old : { bold, italic, undo, redo })
  }

  // Chromium 编辑命令可以让键盘、粘贴、替换和按钮共享同一撤销历史。
  function command(action: string, value?: string): void {
    if (mode === 'source' && !busy && !discard) {
      sourceField.current?.focus()
      document.execCommand(action, false, value)
      return
    }
    const root = editor.current
    if (!root || busy || discard) return
    root.focus({ preventScroll: true })
    root.ownerDocument.execCommand(action, false, value)
    updateFormat()
  }

  function find(index: number): void {
    const root = editor.current
    if (!root) return
    if (mode === 'source') {
      const area = sourceField.current
      if (!area || !term) return
      const count = source.split(term).length - 1
      const pos = count ? (index + count) % count : 0
      setMatch({ index: pos, count })
      if (count) {
        let at = -term.length
        for (let i = 0; i <= pos; i++) at = source.indexOf(term, at + term.length)
        area.setSelectionRange(at, at + term.length)
        const row = source.slice(0, at).split('\n').length
        area.scrollTop = row / source.split('\n').length * area.scrollHeight - area.clientHeight / 2
      }
      return
    }
    const found = findInText(root, term, index)
    if (found.count > 0 && !found.range) return find(index < 0 ? found.count - 1 : 0)
    setMatch({ index: found.range ? index : 0, count: found.count })
    if (found.range) selectMatch(found.range)
  }

  React.useEffect(() => {
    if (!searchOpen) return
    const timer = window.setTimeout(() => find(0), 100)
    return () => window.clearTimeout(timer)
  }, [term, searchOpen])

  // 用户还在输入时不要重设选区或反复遍历长章节。停顿后再校正按钮和查找计数。
  React.useEffect(() => {
    const root = editor.current
    if (!root || !revision) return
    const timer = window.setTimeout(() => {
      setDirty(changed())
      if (searchOpen && term) {
        const count = mode === 'source' ? source.split(term).length - 1 : findInText(root, term, -1).count
        setMatch(old => ({ count, index: old.index >= count ? 0 : old.index }))
      }
    }, 280)
    return () => window.clearTimeout(timer)
  }, [revision, searchOpen, term, mode])

  function showSearch(): void {
    const selected = mode === 'source'
      ? source.slice(sourceField.current?.selectionStart, sourceField.current?.selectionEnd)
      : editor.current?.ownerDocument.getSelection()?.toString()
    if (selected && selected.length < 100 && !selected.includes('\n')) setTerm(selected)
    setSearchOpen(true)
    window.requestAnimationFrame(() => searchField.current?.select())
  }

  function replace(): void {
    const root = editor.current
    if (!root || !term) return
    if (mode === 'source') {
      find(match.index)
      const area = sourceField.current
      if (area && source.slice(area.selectionStart, area.selectionEnd) === term) {
        command(replacement ? 'insertText' : 'delete', replacement)
        setMatch({ count: 0, index: 0 })
      }
      return
    }
    const { range } = findInText(root, term, match.index)
    if (!range) return find(0)
    root.focus({ preventScroll: true })
    selectMatch(range)
    command(replacement ? 'insertText' : 'delete', replacement)
    find(match.index + (replacement.includes(term) ? 1 : 0))
  }

  function escape(): void {
    if (searchOpen) {
      setSearchOpen(false)
      if (mode === 'source') sourceField.current?.focus()
      else editor.current?.focus({ preventScroll: true })
    } else requestClose()
  }

  function onKey(event: KeyboardEvent, inFrame: boolean): void {
    if (event.isComposing || busy || discard) return
    const key = event.key.toLowerCase()
    if (inFrame && key === 'escape') {
      event.preventDefault()
      return escape()
    }
    if (!event.metaKey && !event.ctrlKey) return
    if (key === 'f' || key === 's') {
      event.preventDefault()
      if (key === 'f') showSearch()
      else void apply()
    } else if (inFrame) {
      const action = key === 'z' ? (event.shiftKey ? 'redo' : 'undo')
        : key === 'y' ? 'redo' : key === 'b' ? 'bold' : key === 'i' ? 'italic' : null
      if (action) {
        event.preventDefault()
        command(action)
      }
    }
  }

  // iframe 在本次会话只挂载一次。回调始终使用最新的查找及保存状态。
  const keys = React.useRef(onKey)
  React.useLayoutEffect(() => { keys.current = onKey })

  function initialize(frame: HTMLIFrameElement): void {
    const doc = frame.contentDocument
    const main = doc?.querySelector('main')
    if (!doc || !main) return
    const theme = getComputedStyle(document.documentElement)
    doc.documentElement.dataset.mode = document.documentElement.dataset.mode ?? 'light'
    for (const name of ['--tp-canvas', '--tp-paper', '--tp-ink', '--tp-ink-2', '--tp-brand']) {
      doc.documentElement.style.setProperty(name, theme.getPropertyValue(name))
    }
    const { settings, fonts, book } = useAppStore.getState()
    doc.documentElement.lang = book?.metadata.language || document.documentElement.lang
    const style = doc.createElement('style')
    style.textContent = buildStylesheet({ settings, chapters: [], userFonts: fonts.user, mode: 'quick' }) + EDITOR_CSS
    doc.head.append(style)
    main.innerHTML = chapter.html
    const root = main.querySelector<HTMLElement>(':scope > section.tp-ch')
    if (!root) {
      setError(t('无法载入章节内容'))
      return
    }
    editor.current = root
    original.current = root.innerHTML
    root.contentEditable = 'true'
    root.spellcheck = false
    root.setAttribute('role', 'textbox')
    root.setAttribute('aria-label', t('章节正文'))
    root.setAttribute('aria-multiline', 'true')
    doc.execCommand('defaultParagraphSeparator', false, 'p')
    for (const type of ['click', 'auxclick', 'dragstart', 'dragover', 'drop']) {
      doc.addEventListener(type, event => event.preventDefault())
    }
    root.addEventListener('paste', event => {
      event.preventDefault()
      const text = event.clipboardData?.getData('text/plain')
      if (text) doc.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'))
    })
    root.addEventListener('input', () => {
      setDirty(true)
      markEdit()
      setError('')
      updateFormat()
    })
    doc.addEventListener('selectionchange', updateFormat)
    doc.addEventListener('scroll', () => follow(doc.scrollingElement), { passive: true })
    doc.addEventListener('keydown', event => keys.current(event, true))
    if (mode === 'visual') root.focus({ preventScroll: true })
    else sourceField.current?.focus()
  }

  const previewStatus = refreshing ? t('正在更新…') : error ? t('未更新') : t('已更新')
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px]" onDrop={preventDrop} onDragOver={preventDrop} />
        <Dialog.Content
          data-testid="chapter-editor"
          className="tp-modal fixed left-1/2 top-1/2 z-50 flex h-[94vh] w-[96vw] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line bg-paper text-ink shadow-pop focus:outline-none"
          onOpenAutoFocus={event => event.preventDefault()}
          onEscapeKeyDown={event => { event.preventDefault(); escape() }}
          onKeyDown={event => onKey(event.nativeEvent, false)}
          onDrop={preventDrop}
          onDragOver={preventDrop}
        >
          <div className="flex items-center gap-3 border-b border-line px-5 py-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
              <PenLine className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base font-semibold">{t('编辑章节')}</Dialog.Title>
              <Dialog.Description className="truncate text-sm text-ink-2" title={chapter.title}>{chapter.title}</Dialog.Description>
            </div>
            <Segmented<'visual' | 'source'> ariaLabel={t('编辑方式')} value={mode}
              onChange={next => void changeMode(next)}
              options={[
                { value: 'visual', label: t('可视化'), disabled: busy },
                { value: 'source', label: <span className="flex items-center gap-1.5"><CodeXml size={15} />{t('源码')}</span>, disabled: busy }
              ]} />
            <IconButton label={t('分栏预览')} active={previewOpen} onClick={() => setPreviewOpen(v => !v)}><Columns2 size={17} /></IconButton>
            <div className="h-5 w-px bg-line" />
            <Button variant="ghost" disabled={busy} onClick={requestClose}>{t('取消')}</Button>
            <Button variant="primary" size="md" disabled={!dirty || busy} onClick={() => void apply()} title={shortcut('S')}>
              {busy ? <Spinner /> : <Check className="h-4 w-4" />}{t('应用修改')}
            </Button>
          </div>
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-[1.15] flex-col">
              <div className="flex items-center gap-1 border-b border-line bg-toolbar px-3 py-1.5" onMouseDown={e => e.preventDefault()}>
                <IconButton label={t('撤销')} shortcut={shortcut('Z')} disabled={mode === 'visual' && !format.undo} onClick={() => command('undo')}><Undo2 size={16} /></IconButton>
                <IconButton label={t('重做')} shortcut={shortcut('Z', { shift: true })} disabled={mode === 'visual' && !format.redo} onClick={() => command('redo')}><Redo2 size={16} /></IconButton>
                <div className="mx-1 h-4 w-px bg-line" />
                {mode === 'visual' ? <>
                  <IconButton label={t('加粗')} shortcut={shortcut('B')} active={format.bold} onClick={() => command('bold')}><Bold size={16} /></IconButton>
                  <IconButton label={t('斜体')} shortcut={shortcut('I')} active={format.italic} onClick={() => command('italic')}><Italic size={16} /></IconButton>
                  <Button variant="ghost" aria-label={t('插入段落')} title={t('插入段落') + ' (Enter)'} onClick={() => command('insertParagraph')}><Pilcrow size={15} /><span className={previewOpen ? 'hidden xl:inline' : ''}>{t('插入段落')}</span></Button>
                </> : <span className="truncate px-2 text-xs font-medium text-ink-2">HTML · {t('章节正文')}</span>}
                <div className="flex-1" />
                <Button variant="ghost" title={shortcut('F')} aria-expanded={searchOpen} onClick={() => searchOpen ? escape() : showSearch()}>
                  <Search size={15} />{t('查找替换')}
                </Button>
              </div>
              {searchOpen && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
                  <div className="flex min-w-0 basis-[274px] grow items-center gap-1">
                    <Input ref={searchField} aria-label={t('查找文字')} placeholder={t('查找文字')} className="min-w-0 flex-1"
                      value={term} onChange={e => { setTerm(e.target.value); setMatch({ index: 0, count: 0 }) }}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) find(match.count ? match.index + (e.shiftKey ? -1 : 1) : 0) }} />
                    <span className="min-w-14 text-center text-xs tabular-nums text-ink-2" role="status">
                      {match.count ? `${match.index + 1} / ${match.count}` : term ? t('无匹配') : t('本章')}
                    </span>
                    <IconButton label={t('上一处')} disabled={!term} onClick={() => find(match.index - 1)}><ChevronUp size={16} /></IconButton>
                    <IconButton label={t('下一处')} disabled={!term} onClick={() => find(match.index + 1)}><ChevronDown size={16} /></IconButton>
                  </div>
                  <div className="flex min-w-0 basis-[248px] grow items-center gap-1">
                    <Input aria-label={t('替换为')} placeholder={t('替换为')} className="min-w-0 flex-1" value={replacement} onChange={e => setReplacement(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) replace() }} />
                    <Button onClick={replace} disabled={!match.count}>{t('替换此处')}</Button>
                    <IconButton label={t('关闭查找')} onClick={escape}><X size={16} /></IconButton>
                  </div>
                </div>
              )}
              {mode === 'source' && <ChapterSource ref={sourceField} value={source} disabled={busy} follow={follow}
                onChange={next => { setSource(next); setDirty(true); setError(''); markEdit() }} />}
              <iframe name="typepage-editor" title={t('章节编辑器')} className="min-h-0 w-full flex-1 border-0 bg-canvas" inert={busy}
                style={{ display: mode === 'visual' ? 'block' : 'none' }}
                sandbox="allow-same-origin" srcDoc={EDITOR_PAGE} onLoad={e => initialize(e.currentTarget)} />
            </div>
            {previewOpen && <div className="flex min-w-0 flex-1 flex-col border-l border-line">
              <div className="flex h-[45px] shrink-0 items-center gap-1 border-b border-line bg-toolbar px-2 min-[960px]:gap-2 min-[960px]:px-4">
                <span className="hidden truncate text-sm font-medium xl:block">{t('排版预览')}</span>
                <Segmented<'light' | 'dark' | 'sepia'> ariaLabel={t('预览配色')} value={tint} onChange={setTint}
                  options={[{ value: 'light', label: t('浅') }, { value: 'dark', label: t('深') }, { value: 'sepia', label: t('纸') }]} />
                <span className="ml-auto flex items-center gap-1.5 text-xs text-ink-2" role="status"
                  title={previewStatus}>
                  {refreshing ? <Spinner /> : <span className={error ? 'h-1.5 w-1.5 shrink-0 rounded-full bg-danger' : 'h-1.5 w-1.5 shrink-0 rounded-full bg-brand'} />}
                  <span className="max-[1050px]:sr-only">{previewStatus}</span>
                </span>
                <IconButton label={t('缩小')} disabled={zoom <= 50} onClick={() => setZoom(zoom - 10)}><Minus size={15} /></IconButton>
                <Button variant="ghost" className="w-12 tabular-nums" title={t('实际大小')} onClick={() => setZoom(100)}>{zoom}%</Button>
                <IconButton label={t('放大')} disabled={zoom >= 160} onClick={() => setZoom(zoom + 10)}><Plus size={15} /></IconButton>
              </div>
              <ChapterPreview ref={previewFrame} chapter={chapter} html={preview} zoom={zoom} tint={tint} />
            </div>}
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-line px-5 py-2.5 text-xs text-ink-2">
            {error ? <span role="alert" className="text-danger">{error}</span> : <span>{mode === 'source'
              ? t('仅编辑本章正文。脚本和外部资源会被过滤。')
              : t('修改会用于预览和导出，原书文件保持不变。')}</span>}
            <span className="shrink-0">{shortcut('S')} {t('应用修改')}</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
      {discard && (
        <Dialog.Root open onOpenChange={setDiscard}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" onDrop={preventDrop} onDragOver={preventDrop} />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-paper p-5 shadow-pop">
              <Dialog.Title className="text-lg font-semibold">{t('放弃本次修改？')}</Dialog.Title>
              <Dialog.Description className="mt-2 text-sm text-ink-2">{t('本章尚有未应用的内容。放弃后将无法恢复。')}</Dialog.Description>
              <div className="mt-5 flex justify-end gap-2">
                <Button onClick={() => setDiscard(false)}>{t('继续编辑')}</Button>
                <Button variant="danger" onClick={onClose}>{t('放弃修改')}</Button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </Dialog.Root>
  )
}
