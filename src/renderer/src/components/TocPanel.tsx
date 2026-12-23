import { t } from '@shared/i18n'
import * as React from 'react'
import type { TocItem } from '@shared/types'
import { toResourceUrl } from '@shared/util/path'
import { designedCover } from '@shared/typeset/cover'
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/app'
import { Button, Input } from './ui/primitives'

interface Row {
  item: TocItem
  depth: number
  /** 是否还有可展开的子项（搜索时始终展开） */
  expandable: boolean
}

function filterTree(items: readonly TocItem[], query: string): TocItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...items]
  const out: TocItem[] = []
  for (const item of items) {
    const children = filterTree(item.children, q)
    if (item.title.toLowerCase().includes(q) || children.length > 0) out.push({ ...item, children })
  }
  return out
}

function collectIndexes(items: readonly TocItem[], into: Set<number>): void {
  for (const item of items) {
    if (item.chapterIndex >= 0) into.add(item.chapterIndex)
    collectIndexes(item.children, into)
  }
}

/** 左侧目录：封面缩略图、书名、作者、层级目录；支持搜索、展开、定位与高亮当前章节 */
export function TocPanel({ variant, onDetails, onClose }: { onDetails: () => void; variant: 'docked' | 'overlay'; onClose?: () => void }): React.JSX.Element | null {
  const book = useAppStore((s) => s.book)
  const chapters = useAppStore((s) => s.chapters)
  const currentChapter = useAppStore((s) => s.currentChapter)
  const mode = useAppStore((s) => s.mode)
  const showCover = useAppStore((s) => s.settings.values.style.showCover)
  const goToTocItem = useAppStore((s) => s.goToTocItem)
  const setPdfPage = useAppStore((s) => s.setPdfPage)
  const onCover = useAppStore((s) => s.mode === 'pdf' && s.pdfPage === 1 && s.settings.values.style.showCover)
  const [query, setQuery] = React.useState('')
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const activeRef = React.useRef<HTMLButtonElement>(null)

  const tree = React.useMemo(() => filterTree(book?.toc ?? [], query), [book?.toc, query])
  const searching = query.trim().length > 0

  const rows = React.useMemo(() => {
    const out: Row[] = []
    const walk = (items: readonly TocItem[], depth: number): void => {
      for (const item of items) {
        out.push({ item, depth, expandable: item.children.length > 0 })
        if (item.children.length > 0 && (searching || !collapsed.has(item.id))) walk(item.children, depth + 1)
      }
    }
    walk(tree, 0)
    return out
  }, [tree, collapsed, searching])

  // 目录里没有列出的章节补在后面，保证每一章都能定位
  const orphans = React.useMemo(() => {
    const known = new Set<number>()
    collectIndexes(book?.toc ?? [], known)
    return chapters.filter((chapter) => !known.has(chapter.index) && chapter.title.toLowerCase().includes(query.trim().toLowerCase()))
  }, [book?.toc, chapters, query])

  React.useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [currentChapter])

  if (!book) return null

  const title = book.metadata.title || book.fileName
  const coverUrl = book.metadata.coverPath ? toResourceUrl(book.bookId, book.metadata.coverPath) : null
  const toggle = (id: string): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const goCover = (): void => {
    if (mode === 'pdf') setPdfPage(1, true)
    else onDetails()
    onClose?.()
  }

  const activeId = rows.find((row) => row.item.chapterIndex === currentChapter)?.item.id
  const renderItem = (item: TocItem, depth: number, expandable: boolean, isOrphan = false): React.JSX.Element => {
    const active = !onCover && item.chapterIndex >= 0 && item.chapterIndex === currentChapter &&
      (isOrphan || activeId === item.id)
    const missing = item.chapterIndex < 0
    return (
      <div key={item.id} className="flex items-center" style={{ paddingLeft: 4 + depth * 12 }}>
        {expandable && !searching ? (
          <button
            type="button"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-2 hover:bg-black/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            aria-label={collapsed.has(item.id) ? t('展开「{0}」', item.title) : t('收起「{0}」', item.title)}
            aria-expanded={!collapsed.has(item.id)}
            onClick={() => toggle(item.id)}
          >
            {collapsed.has(item.id) ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="h-6 w-6 shrink-0" />
        )}
        <button
          ref={active ? activeRef : undefined}
          type="button"
          aria-current={active ? 'true' : undefined}
          title={missing ? t('这个条目在原书中没有对应正文') : item.title}
          onClick={() => {
            goToTocItem(item)
            onClose?.()
          }}
          className={cn(
            'min-w-0 flex-1 truncate rounded px-1.5 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40',
            active ? 'bg-brand-soft font-medium text-brand' : missing ? 'text-ink-2/70 hover:bg-black/[0.05]' : 'text-ink hover:bg-black/[0.05]',
            isOrphan && 'text-ink-2'
          )}
        >
          {item.title}
        </button>
      </div>
    )
  }

  return (
    <nav
      className={cn(
        'flex h-full w-[246px] shrink-0 flex-col border-r border-line bg-toolbar',
        variant === 'overlay' && 'absolute bottom-0 left-12 top-0 z-20 shadow-pop'
      )}
      aria-label={t('目录')}
    >
      <div className="flex items-center gap-3 border-b border-line p-4">
        <button type="button" aria-label={t('封面预览')} onClick={onDetails} title={t('更换封面')}
          className="h-[84px] w-[60px] shrink-0 overflow-hidden rounded-sm shadow-paper transition-transform hover:-translate-y-0.5">
        {book.metadata.coverTheme ? <div className="h-full" dangerouslySetInnerHTML={{ __html: designedCover(book.metadata) }} /> : coverUrl ? (
          <img src={coverUrl} alt={t('封面')} className="h-[84px] w-[60px] shrink-0 rounded-sm object-cover ring-1 ring-line" />
        ) : (
          <div className="flex h-[84px] w-[60px] shrink-0 items-center justify-center rounded-sm bg-paper text-xl font-semibold text-ink-2 ring-1 ring-line" aria-hidden="true">
            {title.slice(0, 1)}
          </div>
        )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-medium leading-5 text-ink" title={title}>
            {title}
          </p>
          {book.metadata.author ? (
            <p className="mt-0.5 truncate text-xs text-ink-2" title={book.metadata.author}>
              {book.metadata.author}
            </p>
          ) : null}
          <button type="button" className="tp-button tp-ghost mt-1.5 max-w-full rounded-md bg-brand-soft px-2 py-1 text-xs font-medium text-brand" onClick={onDetails}>
            {t('更换封面')}
          </button>
        </div>
        {variant === 'overlay' ? (
          <Button variant="ghost" size="icon" aria-label={t('收起目录')} onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      <div className="flex items-center justify-between px-4 pb-1 pt-4 text-xs text-ink-2">
        <span className="font-semibold tracking-wide text-ink">{t('目录')}</span><span>{t('{0} 章', chapters.length)}</span>
      </div>
      <div className="relative px-3 py-2.5">
        <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" aria-hidden="true" />
        <Input
          className="pl-7 pr-7"
          placeholder={t('搜索章节')}
          aria-label={t('搜索章节')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('')
          }}
        />
        {query ? (
          <button
            type="button"
            aria-label={t('清除搜索')}
            onClick={() => setQuery('')}
            className="absolute right-4 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {showCover && !searching ? (
          <div className="px-1">
            <button
              type="button"
              onClick={goCover}
              aria-current={onCover ? 'true' : undefined}
              className="w-full truncate rounded px-2 py-1.5 text-left text-sm text-ink aria-[current=true]:bg-brand-soft aria-[current=true]:text-brand hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              {t('封面')}
            </button>
          </div>
        ) : null}
        {rows.length === 0 && orphans.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-ink-2">{searching ? t('没有匹配的章节') : t('这本书没有目录')}</p>
        ) : null}
        {rows.map((row) => renderItem(row.item, row.depth, row.expandable))}
        {orphans.length > 0 ? (
          <>
            <p className="px-2 pb-1 pt-3 text-xs text-ink-2">{t('未列入目录的章节')}</p>
            {orphans.map((chapter) =>
              renderItem({ id: `orphan-${chapter.index}`, title: chapter.title || t('第 {0} 章', chapter.index + 1), chapterIndex: chapter.index, depth: 0, children: [] }, 0, false, true)
            )}
          </>
        ) : null}
      </div>
    </nav>
  )
}
