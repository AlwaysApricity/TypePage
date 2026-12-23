import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BookDraft } from '../../src/main/books/drafts'
import { parseEpub } from '../../src/main/books/epub'
import { parseTxt } from '../../src/main/books/txt'
import type { LoadedBook } from '../../src/main/books/registry'
import { buildEpub } from '../helpers/epub-builder'

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const bytes = Buffer.from(image.split(',')[1]!, 'base64')
const epub = buildEpub({
  title: '旧书名', authors: ['原作者'],
  nav: [{ title: '第一章', href: 'one.xhtml', children: [{ title: '第二章', href: 'two.xhtml' }] }],
  chapters: [
    { href: 'one.xhtml', body: '<h1>第一章</h1><p>原文描述小城清晨的街道和路旁的旧书店，穿过巷子就到了安静的河畔。</p><img src="images/cover.png" alt="插图" />' },
    { href: 'two.xhtml', body: '<h1>第二章</h1><p>Unchanged paragraph</p>' }
  ],
  coverImage: { href: 'images/cover.png', mediaType: 'image/png', properties: 'cover-image', bytes }
})
const details = { kind: 'details', title: '新版', author: '作者', cover: 'image' } as const
let dir: string

function load(id = 'a1', source = '原书.epub', data = epub): LoadedBook {
  const filePath = path.join(dir, source)
  const info = { bookId: id, fileName: path.basename(source), filePath, fileSize: data.byteLength }
  const parsed = parseEpub(data, info)
  return { ...info, summary: { ...info, ...parsed.summary }, chapters: parsed.chapters, resources: parsed.resources, unifiedHtml: new Map() }
}

function section(inner: string, index = 0): string {
  return '<section class="tp-ch" data-ch="' + index + '">' + inner + '</section>'
}

async function jsonPath(): Promise<string> {
  const files = await readdir(dir)
  expect(files.filter((name) => name.endsWith('.tmp'))).toHaveLength(0)
  const data = files.filter((name) => name.endsWith('.json'))
  expect(data).toHaveLength(1)
  return path.join(dir, data[0]!)
}

beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'typepage-draft-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('BookDraft 章节与预览', () => {
  it('预览和保存采用相同的清洗，预览不改书、不写入草稿', async () => {
    const book = load()
    const draft = new BookDraft(book, dir)
    const input = section(
      '<p id="tp-ch-0--p" style="font-weight: bold; position: fixed" onclick="bad()">新<strong>文字</strong></p>' +
      '<script>bad()</script><iframe src="https://example.org"></iframe>' +
      '<img src="https://example.org/remote.png" /><img src="typepage://book/abc/other.png">' +
      '<img src="typepage://book/a1/OEBPS/images/cover.png" onerror="bad()"><a href="javascript:bad()">链接</a>' +
      '<a href="#tp-ch-1">转至下章</a><b id="tp-ch-1--wrong">正文</b>'
    )
    const preview = draft.preview(0, input)
    expect(preview).toContain('id="tp-ch-0"')
    expect(preview).toContain('id="tp-ch-0--p"')
    expect(preview).toContain('font-weight: bold')
    expect(preview).toContain('<strong>文字</strong>')
    expect(preview).toContain('typepage://book/a1/OEBPS/images/cover.png')
    expect(preview).toContain('href="#tp-ch-1"')
    expect(preview).not.toMatch(/script|iframe|other\.png|example\.org|fixed|onclick|onerror|wrong|bad\(/)
    expect(book.chapters[0]!.html).toContain('原文')
    expect(await readdir(dir)).toEqual([])
    const saved = await draft.edit({ kind: 'chapter', index: 0, html: input })
    expect(saved.chapter?.html).toEqual(preview)
    const persisted = JSON.parse(await readFile(await jsonPath(), 'utf8'))
    expect(persisted.chapters).toEqual([{ index: 0, html: preview }])
  })

  it('修改嵌套目录标题、章节摘要与全书统计，重复保存只覆盖对应章节', async () => {
    const book = load()
    const draft = new BookDraft(book, dir)
    const original = book.summary
    book.unifiedHtml.set(1, 'stale')
    const edit = { kind: 'chapter', index: 1, html: section('<h1 class="tp-ch-title">新  章</h1><p>One two</p>', 1) } as const
    const first = await draft.edit(edit)
    const second = await draft.edit(edit)
    expect(first.summary.fingerprint).not.toEqual(original.fingerprint)
    expect(second.chapter).toMatchObject({ title: '新 章', lead: '新 章' })
    expect(second.summary.toc[0]!.children[0]!.title).toBe('新 章')
    expect(second.summary.chapters[1]).toMatchObject({ title: '新 章', wordCount: 4, charCount: 8, blockCount: 2 })
    expect(second.summary.totalWords).toBe(original.chapters[0]!.wordCount + 4)
    expect(second.summary.totalChars).toBe(original.chapters[0]!.charCount + 8)
    expect(second.summary.draft?.chapters).toEqual([1])
    expect(book.unifiedHtml.size).toBe(0)
    expect(original.toc[0]!.children[0]!.title).toBe('第二章')
  })

  it('仅修改正文保留目录名称与子节，改动章首标题才同步目录', async () => {
    const data = buildEpub({
      title: '测试',
      nav: [{ title: '第一章', href: 'one.xhtml', children: [{ title: '小节', href: 'one.xhtml#sub' }] }],
      chapters: [{ href: 'one.xhtml', body: '<h1>Chapter One</h1><h2 id="sub">小节</h2><p>原文</p>' }]
    })
    const book = load('b2', '章节.epub', data)
    const draft = new BookDraft(book, dir)
    const html = book.chapters[0]!.html.replace('原文', '新段落')
    expect(html).toContain('<h1 class="tp-ch-title">Chapter One</h1>')
    await draft.edit({ kind: 'chapter', index: 0, html })
    expect(book.summary.toc[0]?.title).toBe('第一章')
    await draft.edit({ kind: 'chapter', index: 0, html: html.replace('Chapter One', '新标题') })
    expect(book.summary.toc[0]?.title).toBe('新标题')
    expect(book.summary.toc[0]?.children[0]?.title).toBe('小节')
    await draft.edit({ kind: 'chapter', index: 0, html })
    expect(book.summary.toc[0]?.title).toBe('第一章')
  })

  it('拒绝错误的章节编号、容器和越界更新，失败后仍可保存', async () => {
    const book = load()
    const draft = new BookDraft(book, dir)
    expect(() => draft.preview(0, '<p>错误结构</p>')).toThrow()
    expect(() => draft.preview(1, section('错误章节'))).toThrow()
    await expect(draft.edit({ kind: 'chapter', index: 2, html: section('越界', 2) })).rejects.toThrow()
    expect(book.summary.draft).toBeUndefined()
    expect(await readdir(dir)).toEqual([])
    await draft.edit({ kind: 'chapter', index: 0, html: section('<p>再次保存</p>') })
    expect(book.chapters[0]!.html).toContain('再次保存')
  })
})

describe('BookDraft 更换封面', () => {
  it('上传、保留、切换设计封面再恢复原图，不遗留旧图缓存', async () => {
    const book = load()
    const draft = new BookDraft(book, dir)
    const original = book.summary.metadata.coverPath
    const saved = await draft.edit({ ...details, image })
    const upload = saved.summary.metadata.coverPath!
    expect(upload).not.toBe(original)
    expect(book.resources.get(upload)).toEqual({ mime: 'image/png', bytes })
    await draft.edit({ kind: 'chapter', index: 0, html: section('<p>新正文</p>') })
    expect(book.summary.metadata.coverPath).toBe(upload)
    await draft.edit({ ...details, title: '  保留图片  ' })
    expect(book.summary.metadata.title).toBe('保留图片')
    expect(book.resources.get(book.summary.metadata.coverPath!)?.bytes).toEqual(bytes)
    await draft.edit({ ...details, cover: 'pine' })
    expect(book.summary.metadata.coverTheme).toBe('pine')
    expect(book.summary.metadata.coverPath).toBeUndefined()
    expect([...book.resources.keys()]).toEqual([original])
    await draft.edit({ ...details, cover: 'original' })
    expect(book.summary.metadata.coverPath).toBe(original)
    expect(book.summary.metadata.coverTheme).toBeUndefined()
    expect(book.chapters[0]!.html).toContain('新正文')
  })

  it.each([undefined, 'data:image/png;base64,AAAA', image.replace('png', 'jpeg'), 'data:image/svg+xml;base64,AAAA'])(
    '无效封面 #%# 不应更改元数据或替换已保存的草稿',
    async (badImage) => {
      const book = load()
      const draft = new BookDraft(book, dir)
      await draft.edit({ ...details, cover: 'ink' })
      const file = await jsonPath()
      const before = await readFile(file)
      const summary = book.summary
      await expect(draft.edit({ ...details, title: '不应保存', image: badImage })).rejects.toThrow()
      expect(book.summary).toBe(summary)
      expect(await readFile(file)).toEqual(before)
    }
  )
})

describe('BookDraft 恢复与隔离', () => {
  it('重开后将插图绑定至新书籍编号，恢复修改和自定义封面，还原后只删除草稿', async () => {
    const original = load()
    const source = Buffer.from(epub)
    await writeFile(original.filePath!, source)
    const draft = new BookDraft(original, dir)
    await draft.edit({ ...details, image })
    await draft.edit({ kind: 'chapter', index: 0, html: original.chapters[0]!.html.replace('原文', '已修改') })
    const reopened = load('b2')
    const before = structuredClone(reopened.summary)
    const restored = new BookDraft(reopened, dir)
    await restored.restore()
    expect(reopened.chapters[0]!.html).toContain('已修改')
    expect(reopened.chapters[0]!.html).toContain('typepage://book/b2/OEBPS/images/cover.png')
    expect(reopened.chapters[0]!.html).not.toContain('typepage://book/a1/')
    expect(reopened.summary.metadata).toMatchObject({ title: '新版', author: '作者' })
    expect(reopened.resources.get(reopened.summary.metadata.coverPath!)?.bytes).toEqual(bytes)
    await restored.edit({ kind: 'reset' })
    expect(reopened.summary).toEqual(before)
    expect(reopened.chapters[0]!.html).toContain('原文')
    expect([...reopened.resources.keys()]).toEqual([before.metadata.coverPath])
    expect(await readdir(dir)).toEqual([original.fileName])
    expect(await readFile(original.filePath!)).toEqual(source)
  })

  it('同名不同目录、同路径内容已替换的书不读取旧草稿', async () => {
    const draft = new BookDraft(load(), dir)
    await draft.edit({ ...details, cover: 'linen' })
    const otherCopy = load('ac', '另一个目录/原书.epub')
    const replacement = load('cd', '原书.epub', buildEpub({ title: '其他内容', chapters: [{ href: 'one.xhtml', body: '<p>下一版</p>' }] }))
    for (const book of [otherCopy, replacement]) {
      await new BookDraft(book, dir).restore()
      expect(book.summary.draft).toBeUndefined()
      expect(book.summary.metadata.title).not.toBe('新版')
    }
  })

  it('草稿损坏时报告警告，已处理的章节不能部分发布', async () => {
    const draft = new BookDraft(load(), dir)
    await draft.edit({ ...details, image })
    const file = await jsonPath()
    const value = JSON.parse(await readFile(file, 'utf8'))
    value.chapters = [{ index: 0, html: section('<p>不能发布</p>') }, { index: 100, html: section('错误章节', 100) }]
    await writeFile(file, JSON.stringify(value))
    const book = load()
    await new BookDraft(book, dir).restore()
    expect(book.summary.warnings.some((warning) => warning.code === 'DRAFT')).toBe(true)
    expect(book.summary.metadata.title).toBe('旧书名')
    expect(book.chapters[0]!.html).toContain('原文')
    expect(book.resources.size).toBe(1)
  })

  it('重新读取手工修改的草稿时再次清洗内容', async () => {
    const draft = new BookDraft(load(), dir)
    await draft.edit({ ...details, cover: 'linen' })
    const file = await jsonPath()
    const html = section('<h1 class="tp-ch-title">安全标题</h1><p>正文</p><script>bad()</script><img src="file:///outside.png">')
    await writeFile(file, JSON.stringify({ version: 1, chapters: [{ index: 0, html }] }))
    const book = load()
    await new BookDraft(book, dir).restore()
    expect(book.chapters[0]!.title).toBe('安全标题')
    expect(book.chapters[0]!.html).not.toMatch(/script|bad\(|file:|outside/)
    expect(book.summary.metadata.title).toBe('旧书名')
  })

  it('同一 TXT 采用不同章节切分方式时不混用草稿，切回原设置可继续编辑', async () => {
    const raw = Buffer.from('第一章 城市\n原文\n第二章 海边\n下一章')
    function textBook(detectHeadings: boolean): LoadedBook {
      const info = { bookId: '12fa', fileName: '文稿.txt', filePath: path.join(dir, '文稿.txt'), fileSize: raw.length }
      const parsed = parseTxt(raw, info, { encoding: 'utf-8', mergeLines: true, detectHeadings })
      return { ...info, summary: { ...info, ...parsed.summary }, chapters: parsed.chapters, resources: parsed.resources, unifiedHtml: new Map() }
    }
    const draft = new BookDraft(textBook(true), dir)
    await draft.edit({ kind: 'chapter', index: 1, html: section('<p>修改后的第二章</p>', 1) })
    const unsplit = textBook(false)
    await new BookDraft(unsplit, dir).restore()
    expect(unsplit.summary.draft).toBeUndefined()
    expect(unsplit.chapters).toHaveLength(1)
    const split = textBook(true)
    await new BookDraft(split, dir).restore()
    expect(split.chapters[1]!.html).toContain('修改后的第二章')
  })

  it('保存期间拒绝第二次更新，写盘失败时保留原始状态', async () => {
    const book = load()
    const draft = new BookDraft(book, dir)
    const first = draft.edit({ ...details, cover: 'pine' })
    await expect(draft.edit({ kind: 'reset' })).rejects.toThrow()
    await first
    const blocked = await jsonPath()
    const other = load()
    const cannotSave = new BookDraft(other, blocked)
    await expect(cannotSave.edit({ ...details, image })).rejects.toThrow()
    expect(other.summary.draft).toBeUndefined()
    expect(other.resources.size).toBe(1)
    expect(book.summary.metadata.coverTheme).toBe('pine')
  })
})
