import * as React from 'react'
import { useAppStore } from '../store/app'
import { BookDetails } from './BookDetails'
import { ChapterEditor } from './ChapterEditor'
import { t } from '@shared/i18n'
import { Sparkles, Images, ListTree, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { IconButton } from './ui/primitives'
import { AssistantPanel } from './AssistantPanel'
import { BookExplorer } from './BookExplorer'
import { Canvas } from './Canvas'
import { Inspector } from './inspector/Inspector'
import { StatusBar } from './StatusBar'
import { Toolbar } from './Toolbar'
import { TocPanel } from './TocPanel'

/** 宽度小于这个值时目录改为浮层并自动收起 */
const TOC_OVERLAY_BREAKPOINT = 1090
/** 宽度小于这个值时右侧检查器改为抽屉 */
const INSPECTOR_DRAWER_BREAKPOINT = 980
/** 宽度小于这个值时工具栏将模板菜单收为图标 */
const COMPACT_BREAKPOINT = 1120

/** 编辑工作台：工具栏、目录、画布、检查器与状态栏 */
export function Workbench(): React.JSX.Element {
  const book = useAppStore((s) => s.book)
  const windows = useAppStore((s) => s.appInfo?.platform === 'win32')
  const editBook = useAppStore((s) => s.editBook)
  const chapters = useAppStore((s) => s.chapters)
  const currentChapter = useAppStore((s) => s.currentChapter)
  const [editor, setEditor] = React.useState<'details' | number | null>(null)
  const editDetails = (): void => setEditor('details')
  const tocOpen = useAppStore((s) => s.tocOpen)
  const tocToggleSeq = useAppStore((s) => s.tocToggleSeq)
  const setTocOpen = useAppStore((s) => s.setTocOpen)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(() => window.innerWidth)
  const [tocOverlayOpen, setTocOverlayOpen] = React.useState(false)
  type Panel = 'toc' | 'search' | 'images' | 'assistant'
  const [panel, setPanel] = React.useState<Panel>('toc')
  const [drawerOpen, setDrawerOpen] = React.useState(false)

  React.useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = (): void => setWidth(el.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  const tocOverlay = width < TOC_OVERLAY_BREAKPOINT
  const drawer = width < INSPECTOR_DRAWER_BREAKPOINT

  React.useEffect(() => {
    if (!tocOverlay) setTocOverlayOpen(false)
    if (!drawer) setDrawerOpen(false)
  }, [tocOverlay, drawer])

  const visible = tocOverlay ? tocOverlayOpen : tocOpen
  const show = (open: boolean): void => tocOverlay ? setTocOverlayOpen(open) : setTocOpen(open)
  const step = (index: number): void => {
    useAppStore.getState().goToTocItem({ id:'step-' + index, chapterIndex:index, depth:0, title:chapters[index].title, children:[] })
  }
  const toggle = (next: Panel): void => {
    show(!visible || panel !== next)
    setPanel(next)
  }
  const toggleToc = (): void => toggle('toc')
  const navigate = (chapterIndex: number, text?: string): void => {
    const state = useAppStore.getState()
    state.setMode('quick')
    useAppStore.setState({ currentChapter: chapterIndex,
      quickJump: { chapterIndex, text, seq: state.quickJump.seq + 1 } })
    if (tocOverlay) show(false)
  }
  const lastToggle = React.useRef(tocToggleSeq)
  const toggleTocRef = React.useRef(toggleToc)
  toggleTocRef.current = toggleToc

  // 菜单与快捷键（Ctrl+B）走这里：停靠时切换面板，窄窗口时切换浮层
  React.useEffect(() => {
    if (tocToggleSeq !== lastToggle.current) toggleTocRef.current()
    lastToggle.current = tocToggleSeq
  }, [tocToggleSeq])

  return (
    <div ref={rootRef} className="flex h-full min-w-0 flex-col">
      <Toolbar
        onEdit={() => setEditor(useAppStore.getState().currentChapter)}
        onDetails={editDetails}
        compact={width < COMPACT_BREAKPOINT + (windows ? 140 : 0)}
        narrow={drawer}
        inspectorOpen={drawerOpen}
        onToggleInspector={() => setDrawerOpen((open) => !open)}
      />
      <div className="relative flex min-h-0 flex-1">
        <div className="flex w-12 shrink-0 flex-col items-center gap-2 border-r border-line bg-toolbar py-3">
          <IconButton label={t('目录')} onClick={toggleToc} active={visible && panel === 'toc'}><ListTree size={18} /></IconButton>
          <IconButton label={t('全书搜索')} active={visible && panel === 'search'} onClick={() => toggle('search')}><Search size={18} /></IconButton>
          <IconButton label={t('图片资源')} active={visible && panel === 'images'} onClick={() => toggle('images')}><Images size={18} /></IconButton>
          <IconButton label={t('AI 排版助手')} active={visible && panel === 'assistant'} onClick={() => toggle('assistant')}>
            <Sparkles size={18} className="text-brand"/>
          </IconButton>
          <div className="my-1 h-px w-6 bg-line" />
          <IconButton label={t('上一章')} disabled={currentChapter === 0} onClick={() => step(currentChapter - 1)}><ChevronLeft size={18} /></IconButton>
          <IconButton label={t('下一章')} disabled={currentChapter + 1 >= chapters.length} onClick={() => step(currentChapter + 1)}><ChevronRight size={18} /></IconButton>
        </div>
        {visible && panel === 'toc' && !tocOverlay && <TocPanel onDetails={editDetails} variant="docked" />}
        <AssistantPanel active={visible && panel === 'assistant'} floating={tocOverlay} onClose={() => show(false)} />
        {visible && (panel === 'search' || panel === 'images') &&
          <div className={'w-[246px] shrink-0 border-r border-line bg-toolbar ' + (tocOverlay ? 'absolute inset-y-0 left-12 z-20 shadow-pop' : '')}>
            <BookExplorer tab={panel} onNavigate={navigate} onClose={() => show(false)} />
          </div>}
        <Canvas />
        {!drawer ? <Inspector variant="docked" /> : drawerOpen ? <Inspector variant="drawer" /> : null}
        {tocOverlay && tocOverlayOpen && panel === 'toc' ? <TocPanel onDetails={editDetails} variant="overlay" onClose={() => setTocOverlayOpen(false)} /> : null}
      </div>
      <StatusBar />
      {editor === 'details' && book && <BookDetails book={book} onClose={() => setEditor(null)} />}
      {typeof editor === 'number' && chapters[editor] &&
        <ChapterEditor chapter={chapters[editor]} onClose={() => setEditor(null)}
          onSave={(html) => editBook({ kind: 'chapter', index: editor, html })} />}
    </div>
  )
}
