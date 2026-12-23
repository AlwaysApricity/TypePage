import * as React from 'react'
import { ArrowUpRight, ImageOff, Images, ScanSearch, Search, X, ZoomIn } from 'lucide-react'
import { t } from '@shared/i18n'
import type { BookSummary, ChapterContent } from '@shared/types'
import { designedCover } from '@shared/typeset/cover'
import { toResourceUrl } from '@shared/util/path'
import { cn } from '../lib/cn'
import { useAppStore } from '../store/app'
import { Dialog, DialogContent } from './ui/overlays'
import { Button, Input, Spinner } from './ui/primitives'

interface ExplorerProps {
  tab: 'search' | 'images'
  onNavigate: (chapterIndex: number, text?: string) => void
  onClose: () => void
}

interface Entry { index: number; title: string }
interface Match extends Entry { before: string; term: string; after: string; count: number }
interface Picture extends Entry { name: string; url: string; design?: string }
interface ChapterIndex { text: string; images: { url: string; alt: string }[] }
interface Results { matches: Match[]; pictures: Picture[]; count: number }

const cache = new WeakMap<ChapterContent, ChapterIndex>()
const BATCH = 40

// 惰性模板只解析已清洗的 HTML，不向页面挂载节点或在搜索时下载插图。
// 大章节在段落末尾分片，编辑后新的章节对象会自然失效旧缓存。
function* readChapter(chapter: ChapterContent): Generator<void, ChapterIndex> {
  const cached = cache.get(chapter)
  if (cached) return cached
  const html = chapter.html
  const template = document.createElement('template')
  const images: ChapterIndex['images'] = []
  const text: string[] = []
  for (let start = 0; start < html.length;) {
    const split = html.indexOf('</p>', start + 64 * 1024)
    const end = split === -1 ? html.length : split + 4
    template.innerHTML = html.slice(start, end).replace(/<\/(?:p|h[1-6]|div|section|li|blockquote|tr|td)>|<br\s*\/?>/gi, '$& ')
    text.push(template.content.textContent ?? '')
    for (const image of template.content.querySelectorAll<HTMLImageElement>('img[src]')) {
      images.push({ url: image.getAttribute('src') ?? '', alt: image.alt })
    }
    start = end
    yield
  }
  const result = { text: text.join('').replace(/\s+/g, ' '), images }
  cache.set(chapter, result)
  return result
}

function filename(url: string): string {
  if (url.startsWith('data:')) return ''
  const file = url.slice(url.lastIndexOf('/') + 1)
  try { return decodeURIComponent(file) } catch { return file }
}

function* collect(book: BookSummary, chapters: ChapterContent[], tab: ExplorerProps['tab'], query: string): Generator<void, Results> {
  const results: Results = { matches: [], pictures: [], count: 0 }
  const seen = new Set<string>()
  const addPicture = (picture: Picture, alt = ''): void => {
    if (seen.has(picture.url)) return
    if (![picture.name, picture.title, alt, filename(picture.url)].some((value) => value.toLowerCase().includes(query.toLowerCase()))) return
    seen.add(picture.url)
    results.pictures.push(picture)
  }
  const meta = book.metadata
  if (tab === 'images' && (meta.coverPath || meta.coverTheme)) {
    addPicture({
      name: t('书籍封面'), index: -1, title: meta.title,
      url: meta.coverPath ? toResourceUrl(book.bookId, meta.coverPath) : '',
      design: meta.coverTheme ? designedCover(meta) : undefined
    })
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  for (const chapter of chapters) {
    yield
    if (tab === 'images' && !chapter.html.includes('<img')) continue
    const { text, images } = yield* readChapter(chapter)
    const { index } = chapter
    const title = chapter.title || t('第 {0} 章', index + 1)
    if (tab === 'images') {
      for (const { url, alt } of images) {
        if (!url.startsWith('typepage://book/' + book.bookId + '/') && !url.startsWith('data:image/')) continue
        const name = filename(url) || alt || t('插图 {0}', results.pictures.length + 1)
        addPicture({ index, title, name, url }, alt)
      }
      continue
    }
    let first: Match | undefined
    for (const hit of text.matchAll(pattern)) {
      if (!first) {
        const from = hit.index
        const to = from + hit[0].length
        first = {
          index, title, term: hit[0], count: 0,
          before: (from > 22 ? '…' : '') + text.slice(Math.max(0, from - 22), from),
          after: text.slice(to, to + 42) + (to + 42 < text.length ? '…' : '')
        }
        results.matches.push(first)
      }
      first.count++
      results.count++
      if (first.count % 2048 === 0) yield
    }
  }
  return results
}

function Thumbnail({ picture }: { picture: Picture }): React.JSX.Element {
  const [failed, setFailed] = React.useState(false)
  if (picture.design) return <span className="block aspect-[5/7] h-full" dangerouslySetInnerHTML={{ __html: picture.design }} />
  if (failed) return <ImageOff className="h-5 w-5 text-ink-2" />
  return <img className="h-full w-full object-contain" src={picture.url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
}

export function BookExplorer(props: ExplorerProps): React.JSX.Element {
  return <ExplorerPanel key={props.tab} {...props} />
}

function ExplorerPanel({ tab, onNavigate, onClose }: ExplorerProps): React.JSX.Element {
  const book = useAppStore((s) => s.book)
  const chapters = useAppStore((s) => s.chapters)
  const current = useAppStore((s) => s.currentChapter)
  const [value, setValue] = React.useState('')
  const [results, setResults] = React.useState<Results | null>(null)
  const [limit, setLimit] = React.useState(BATCH)
  const [preview, setPreview] = React.useState<Picture | null>(null)
  const input = React.useRef<HTMLInputElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const images = tab === 'images'
  const query = value.trim().replace(/\s+/g, ' ')
  const idle = !images && !query
  const title = images ? t('书内图片') : t('全书搜索')
  const placeholder = images ? t('按文件名或章节筛选') : t('搜索正文')
  const Icon = images ? Images : ScanSearch

  React.useEffect(() => {
    setLimit(BATCH)
    setResults(null)
    list.current?.scrollTo(0, 0)
    if (!book || idle) return
    const job = collect(book, chapters, tab, query)
    // 让出主线程给输入和预览，查询或章节更新后取消旧的检索。
    const run = (): void => {
      const end = performance.now() + 6
      do {
        const next = job.next()
        if (next.done) {
          setResults(next.value)
          return
        }
      } while (performance.now() < end)
      timer = window.setTimeout(run, 0)
    }
    let timer = window.setTimeout(run, query ? 120 : 0)
    return () => window.clearTimeout(timer)
  }, [book, chapters, idle, query, tab])

  const clear = (): void => {
    setValue('')
    input.current?.focus()
  }
  const go = (item: Match | Picture): void => {
    if ('term' in item) onNavigate(item.index, item.term)
    else if (item.index < 0) setPreview(item)
    else onNavigate(item.index)
  }
  const items = images ? results?.pictures : results?.matches
  const none = items?.length === 0
  const busy = !idle && !results
  return (
    <section className="flex h-full min-w-0 flex-col bg-toolbar text-ink" aria-label={title}>
      <div className="flex h-12 shrink-0 items-center justify-between pl-4 pr-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Icon size={16} className="text-brand" />{title}</h2>
        <Button size="icon" variant="ghost" aria-label={t('关闭面板')} onClick={onClose}><X size={16} /></Button>
      </div>
      <div className="relative mx-3 mb-3">
        <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-2" />
        <Input ref={input} autoFocus maxLength={256} placeholder={placeholder} aria-label={placeholder}
          className="h-9 rounded-lg bg-canvas/75 pl-8 pr-7" value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.stopPropagation()
              if (value) clear()
              else onClose()
            }
            if (event.key === 'Enter' && items?.[0]) go(items[0])
          }} />
        {value && <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-2 hover:text-ink"
          aria-label={t('清空输入')} onClick={clear}><X size={14} /></button>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-3 pb-4" ref={list}>
        <div role="status" className="text-xs text-ink-2">
          {busy ? <p className="flex items-center gap-2 px-1 py-3"><Spinner />{images ? t('正在读取图片…') : t('正在检索…')}</p> :
            idle || none ? (
              <div className="flex flex-col items-center gap-1.5 px-1 pt-12 text-center leading-5">
                <Icon size={29} strokeWidth={1.4} className="mb-2 text-ink-2/60" />
                <p className="font-medium text-ink">{idle ? t('输入关键词查找全书内容') : query ? t('未找到匹配内容') : t('没有可浏览的图片')}</p>
                {idle && <p>{t('按回车键打开首个结果')}</p>}
              </div>
            ) : results && <p className="px-1 py-3 tabular-nums">{images ? t('共 {0} 张图片', results.pictures.length) : t('{0} 处匹配 · {1} 章', results.count, results.matches.length)}</p>}
        </div>
        {results && (images ? (
          <div className="grid grid-cols-2 gap-x-2.5 gap-y-4">
            {results.pictures.slice(0, limit).map((picture, i) => (
              <div key={i} className="group relative min-w-0">
                <button type="button" className="block w-full rounded-lg text-left" title={picture.name + ' · ' + picture.title} onClick={() => go(picture)}>
                  <span className="flex h-28 items-center justify-center overflow-hidden rounded-lg border border-line bg-canvas p-1 transition-colors group-hover:border-brand/60">
                    <Thumbnail picture={picture} />
                  </span>
                  <span className="mt-1.5 block truncate text-xs font-medium">{picture.name}</span>
                  {picture.index >= 0 && <span className="mt-0.5 block truncate text-[11px] text-ink-2">{picture.title}</span>}
                </button>
                {picture.index >= 0 && <button type="button" onClick={() => setPreview(picture)} title={t('放大查看')}
                  aria-label={t('放大查看') + ' · ' + picture.name}
                  className="absolute right-1.5 top-1.5 rounded bg-paper p-1.5 text-ink opacity-0 shadow-sm transition-opacity hover:text-brand focus-visible:opacity-100 group-hover:opacity-100">
                  <ZoomIn size={14} />
                </button>}
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-1">
            {results.matches.slice(0, limit).map((match) => (
              <button key={match.index} type="button" aria-current={current === match.index || undefined}
                onClick={() => go(match)} className={cn('block w-full rounded-lg p-2.5 text-left transition-colors',
                  current === match.index ? 'bg-brand-soft' : 'hover:bg-canvas')}>
                <span className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-sm font-medium" title={match.title}>{match.title}</span>
                  <span aria-label={t('命中 {0} 次', match.count)} className="rounded-full bg-brand/10 px-1.5 text-[11px] font-semibold tabular-nums text-brand">{match.count}</span>
                </span>
                <span className="mt-1 line-clamp-3 break-words text-xs leading-5 text-ink-2">
                  {match.before}<mark className="rounded-sm bg-brand/15 px-0.5 font-semibold text-brand">{match.term}</mark>{match.after}
                </span>
              </button>
            ))}
          </div>
        ))}
        {items && items.length > limit && <Button variant="ghost" className="mt-3 w-full text-brand" onClick={() => setLimit(limit + BATCH)}>{t('显示更多')}</Button>}
      </div>
      <Dialog open={!!preview} onOpenChange={(open) => { if (!open) setPreview(null) }}>
        {preview && <DialogContent title={preview.name} description={preview.title} className="w-[min(72vw,720px)] break-words">
          <div className="flex h-[60vh] items-center justify-center overflow-hidden rounded-lg bg-canvas p-3">
            <Thumbnail picture={preview} />
          </div>
          {preview.index >= 0 && <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={() => { setPreview(null); go(preview) }}>{t('前往此章')}<ArrowUpRight size={15} /></Button>
          </div>}
        </DialogContent>}
      </Dialog>
    </section>
  )
}
