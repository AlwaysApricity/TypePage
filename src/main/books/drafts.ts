import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as cheerio from 'cheerio'
import { z } from 'zod'
import type { BookEdit, BookSummary, ChapterContent, TocItem } from '@shared/types'
import { toResourceUrl } from '@shared/util/path'
import { collapseWhitespace, countWords } from '@shared/util/text'
import { cleanEditedHtml } from './html'
import type { LoadedBook } from './registry'

const maxBytes = 64 * 1024 * 1024
const chapterSchema = z.object({ index: z.number().int().nonnegative(), html: z.string().max(16 * 1024 * 1024) })
const detailsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  author: z.string().trim().max(300),
  cover: z.enum(['original', 'pine', 'linen', 'ink', 'image']),
  image: z.string().max(17 * 1024 * 1024).optional()
})
const editSchema = z.discriminatedUnion('kind', [
  chapterSchema.extend({ kind: z.literal('chapter') }),
  detailsSchema.extend({ kind: z.literal('details') }),
  z.object({ kind: z.literal('reset') })
])
const draftSchema = z.object({
  version: z.literal(1),
  chapters: z.array(chapterSchema).max(4000),
  details: detailsSchema.optional()
})
type Draft = z.infer<typeof draftSchema>

function coverImage(data: string) {
  const match = /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+=*)$/.exec(data)
  if (!match) throw new Error('请选择 JPG、PNG 或 WebP 封面')
  const bytes = Buffer.from(match[2], 'base64')
  const valid = match[1] === 'png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    : match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (!valid || bytes.length > 12 * 1024 * 1024) throw new Error('封面图片无效或超过 12 MB')
  return { mime: 'image/' + match[1], bytes }
}

function updateTitle(items: TocItem[], index: number, original: string, title: string): void {
  for (const item of items) {
    if (item.chapterIndex === index && item.title === original) item.title = title
    updateTitle(item.children, index, original, title)
  }
}

/** 每本书只持久化用户修改过的章节和封面。资源 URL 在重新打开后绑定到新的 bookId。 */
export class BookDraft {
  private readonly source: BookSummary
  private readonly chapters: ChapterContent[]
  private readonly file: string
  private readonly images: Set<string>
  private current: Draft = { version: 1, chapters: [] }
  private busy = false
  private customPath?: string

  constructor(private readonly book: LoadedBook, directory: string) {
    this.source = book.summary
    this.chapters = book.chapters
    const id = createHash('sha256').update(JSON.stringify([book.filePath || book.fileName, this.source.fingerprint])).digest('hex')
    this.file = path.join(directory, id + '.json')
    this.images = new Set(Array.from(book.resources.keys(), (p) => toResourceUrl(book.bookId, p)))
  }

  async restore(): Promise<void> {
    try {
      const info = await stat(this.file)
      if (info.size > maxBytes) throw new Error('草稿过大')
      const draft = draftSchema.parse(JSON.parse(await readFile(this.file, 'utf8')))
      this.publish(draft, this.prepare(draft))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.book.summary.warnings.push({ code: 'DRAFT', message: '无法读取本地草稿，已打开原书。' })
      }
    }
  }

  preview(index: number, html: string): string {
    const safe = chapterSchema.parse({ index, html })
    if (!this.chapters[safe.index]) throw new Error('找不到要编辑的章节')
    return cleanEditedHtml(safe.html, safe.index, this.book.bookId, this.images)
  }

  async edit(input: BookEdit) {
    if (this.busy) throw new Error('正在保存上一次修改')
    this.busy = true
    try {
      const edit = editSchema.parse(input)
      let draft: Draft = { ...this.current }
      if (edit.kind === 'reset') draft = { version: 1, chapters: [] }
      else if (edit.kind === 'details') {
        const { title, author, cover } = edit
        draft.details = { title, author, cover, image: cover === 'image' ? edit.image ?? draft.details?.image : undefined }
      } else {
        draft.chapters = [...draft.chapters.filter((ch) => ch.index !== edit.index), { index: edit.index, html: edit.html }]
      }
      const next = this.prepare(draft, edit)
      if (edit.kind === 'reset') await rm(this.file, { force: true })
      else {
        const text = JSON.stringify(draft)
        if (Buffer.byteLength(text) > maxBytes) throw new Error('本书的修改超过 64 MB，请减少图片或文字')
        await mkdir(path.dirname(this.file), { recursive: true })
        const temp = this.file + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(temp, text, { mode: 0o600 })
          await rename(temp, this.file)
        } finally {
          await rm(temp, { force: true }).catch(() => undefined)
        }
      }
      this.publish(draft, next)
      return { summary: this.book.summary, chapter: edit.kind === 'chapter' ? next.chapters[edit.index] : undefined }
    } finally {
      this.busy = false
    }
  }

  private prepare(draft: Draft, edit?: BookEdit) {
    const reset = edit?.kind === 'reset'
    const summary = structuredClone(reset ? this.source : this.book.summary)
    summary.isSample = this.book.summary.isSample
    const chapters = [...(reset ? this.chapters : this.book.chapters)]
    if (reset) return { summary, chapters }
    const details = draft.details
    summary.draft = {
      chapters: draft.chapters.map((ch) => ch.index),
      cover: details?.cover ?? 'original',
      originalCover: this.source.metadata.coverPath
    }
    summary.fingerprint = this.source.fingerprint + '-' + randomUUID()
    let image: ReturnType<typeof coverImage> | undefined
    if (details && edit?.kind !== 'chapter') {
      const { title, author, cover } = details
      summary.metadata = { ...this.source.metadata, title, author }
      if (cover === 'image') {
        image = coverImage(details.image ?? '')
        summary.metadata.coverPath = 'custom-cover/' + randomUUID()
      } else if (cover !== 'original') {
        delete summary.metadata.coverPath
        summary.metadata.coverTheme = cover
      }
    }
    const updates = edit ? (edit.kind === 'chapter' ? [edit] : []) : draft.chapters
    for (const { index, html } of updates) {
      const old = chapters[index]
      if (!old) throw new Error('找不到要编辑的章节')
      const clean = cleanEditedHtml(html, index, this.book.bookId, this.images)
      const $ = cheerio.load(clean, null, false)
      // A publisher's TOC label can differ from the printed heading. Body edits
      // must preserve that label, including when the draft is reopened.
      const original = this.chapters[index]!
      const source = cheerio.load(original.html, null, false)
      const selector = 'h1,h2,h3,h4,h5,h6,.tp-ch-title:not(:has(h1,h2,h3,h4,h5,h6,p))'
      const baseHeading = collapseWhitespace(source(selector).first().text())
      const heading = collapseWhitespace($(selector).first().text())
      const title = heading && heading !== baseHeading ? heading.slice(0, 240) : original.title
      const blocks = $('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,figcaption,td,div')
      const lead = collapseWhitespace(blocks.first().text() || $.root().text()).slice(0, 40)
      blocks.after(' ')
      const text = $.root().text()
      const wordCount = countWords(text)
      const charCount = text.replace(/\s+/g, '').length
      const info = summary.chapters[index]
      summary.totalWords += wordCount - info.wordCount
      summary.totalChars += charCount - info.charCount
      updateTitle(summary.toc, index, info.title, title)
      Object.assign(info, { title, wordCount, charCount, blockCount: blocks.length })
      chapters[index] = { ...old, title, lead, html: clean }
      const item = draft.chapters.find((entry) => entry.index === index)!
      item.html = clean
    }
    return { summary, chapters, image }
  }

  private publish(draft: Draft, next: ReturnType<BookDraft['prepare']>): void {
    if (this.customPath && next.summary.metadata.coverPath !== this.customPath) {
      this.book.resources.delete(this.customPath)
      this.customPath = undefined
    }
    if (next.image) {
      this.customPath = next.summary.metadata.coverPath!
      this.book.resources.set(this.customPath, next.image)
    }
    this.current = draft
    this.book.summary = next.summary
    this.book.chapters = next.chapters
    this.book.unifiedHtml.clear()
  }
}
