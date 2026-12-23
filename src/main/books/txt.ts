/**
 * TXT 解析：编码探测/解码、换行与段落整理、标题识别、切章、HTML 与目录生成。
 */

import type {
  BookWarning,
  ChapterContent,
  ChapterSummary,
  TocItem,
  TxtOptions
} from '@shared/types'
import { LIMITS } from '@shared/constants'
import { collapseWhitespace, countWords } from '@shared/util/text'
import { hashBytes, hashString, stableStringify } from '@shared/util/hash'
import { BookError } from './errors'
import { canDecodeUtf8Strict, decodeText, detectEncoding } from './encoding'
import type { DetectedEncoding } from './encoding'
import type { BookResource, ParseContext, ParsedBook } from './parsed'

type HeadingLevel = 1 | 2 | 3

interface HeadingInfo {
  level: HeadingLevel
  title: string
}

type Block =
  | { kind: 'heading'; level: HeadingLevel; text: string }
  | { kind: 'para'; text: string }

interface ChapterDraft {
  /** 标题文本；无标题章节为 null */
  title: string | null
  /** 标题层级；无标题章节为 null */
  level: HeadingLevel | null
  blocks: Block[]
}

const NUMERAL = '[零〇一二三四五六七八九十百千万两0-9]'
/** 第X卷/部/篇/集/册 → 层级 1 */
const RE_VOLUME = new RegExp(`^第\\s*${NUMERAL}+\\s*[卷部篇集册]`)
/** 第X章/回 → 层级 2 */
const RE_CHAPTER = new RegExp(`^第\\s*${NUMERAL}+\\s*[章回]`)
/** 第X节 → 层级 3 */
const RE_SECTION = new RegExp(`^第\\s*${NUMERAL}+\\s*节`)
/** 序言、后记等特殊标题（整行匹配，且总长 ≤ 30） */
const RE_SPECIAL = /^(序言|序|前言|引言|导言|楔子|序幕|尾声|后记|附录|番外|终章|自序|译序|跋)(\s.*)?$/
/** Chapter / Part / Book + 数字或罗马数字 */
const RE_EN = /^(chapter|part|book)\s+([ivxlcdm]+|\d+)\b/i
/** 以句末标点结尾的行视为正文而非标题 */
const RE_SENTENCE_END = /[。！？；…，、]$/
/** 以两个及以上空格、全角空格或制表符开头 → 新段落 */
const RE_INDENT = /^(?: {2,}|\t|\u3000)/
const RE_ASCII_ALNUM = /^[A-Za-z0-9]$/

const MAX_HEADING_LENGTH = 60
const MAX_SPECIAL_HEADING_LENGTH = 30
const MAX_SUMMARY_TITLE_LENGTH = 80
const LEAD_LENGTH = 40

/** 识别一行是否为标题；不是则返回 null */
function detectHeading(line: string): HeadingInfo | null {
  const raw = line.trim()
  if (raw.length === 0 || raw.length > MAX_HEADING_LENGTH) return null

  let level: HeadingLevel | null = null
  if (RE_VOLUME.test(raw)) {
    level = 1
  } else if (RE_CHAPTER.test(raw)) {
    level = 2
  } else if (RE_SECTION.test(raw)) {
    level = 3
  } else if (raw.length <= MAX_SPECIAL_HEADING_LENGTH && RE_SPECIAL.test(raw)) {
    level = 2
  } else {
    const match = RE_EN.exec(raw)
    if (match !== null) {
      level = match[1]!.toLowerCase() === 'chapter' ? 2 : 1
    }
  }

  if (level === null) return null
  if (RE_SENTENCE_END.test(raw)) return null
  return { level, title: collapseWhitespace(raw) }
}

/** 合并硬换行：两边都是 ASCII 字母/数字时补一个空格，否则直接相连 */
function joinMerged(prev: string, next: string): string {
  if (prev.length === 0) return next
  if (next.length === 0) return prev
  const left = prev.charAt(prev.length - 1)
  const right = next.charAt(0)
  if (RE_ASCII_ALNUM.test(left) && RE_ASCII_ALNUM.test(right)) return `${prev} ${next}`
  return prev + next
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 统一换行、去掉每行尾部空白、去掉文件开头的 BOM */
function normalizeLines(text: string): string[] {
  const unified = text.replace(/\r\n?/g, '\n')
  const lines = unified.split('\n')
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.replace(/\s+$/u, '')
    if (i === 0) line = line.replace(/^\uFEFF+/, '')
    lines[i] = line
  }
  return lines
}

/** 文件名去掉扩展名，作为书名与无标题章节的标题 */
function titleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName
  const dot = base.lastIndexOf('.')
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim()
  return stem.length > 0 ? stem : '未命名'
}

function firstParagraphText(draft: ChapterDraft): string {
  for (const block of draft.blocks) {
    if (block.kind === 'para') return block.text
  }
  return ''
}

/** 纯文本去掉空白后的字符数（按 Unicode 码点计数） */
function countChars(plainText: string): number {
  return Array.from(plainText.replace(/\s+/g, '')).length
}

/** 把行序列整理为章节草稿：标题行开启新章节，正文按 mergeLines 合并成段落 */
function buildDrafts(lines: string[], options: TxtOptions): ChapterDraft[] {
  const drafts: ChapterDraft[] = []
  let currentDraft: ChapterDraft | null = null
  let paraBuffer: string | null = null

  const flushParagraph = (): void => {
    if (paraBuffer !== null && currentDraft !== null) {
      currentDraft.blocks.push({ kind: 'para', text: paraBuffer })
    }
    paraBuffer = null
  }

  for (const line of lines) {
    // 空行分段（连续多个空行等价于一个）
    if (line.trim() === '') {
      flushParagraph()
      continue
    }

    if (options.detectHeadings) {
      const heading = detectHeading(line)
      if (heading !== null) {
        flushParagraph()
        const draft: ChapterDraft = {
          title: heading.title,
          level: heading.level,
          blocks: [{ kind: 'heading', level: heading.level, text: heading.title }]
        }
        drafts.push(draft)
        currentDraft = draft
        continue
      }
    }

    // 第一个标题之前（或整篇没有标题）的内容归入无标题章节
    if (currentDraft === null) {
      const draft: ChapterDraft = { title: null, level: null, blocks: [] }
      drafts.push(draft)
      currentDraft = draft
    }

    const content = line.trim()
    if (!options.mergeLines) {
      // 每个非空行独立成段
      currentDraft.blocks.push({ kind: 'para', text: content })
      continue
    }

    if (paraBuffer === null) {
      paraBuffer = content
    } else if (RE_INDENT.test(line)) {
      // 缩进行另起段落
      flushParagraph()
      paraBuffer = content
    } else {
      paraBuffer = joinMerged(paraBuffer, content)
    }
  }

  flushParagraph()
  return drafts
}

/** 按标题层级用栈生成嵌套目录；无标题章节作为根节点 */
function buildToc(drafts: ChapterDraft[], fileTitle: string): TocItem[] {
  const toc: TocItem[] = []
  const stack: Array<{ level: HeadingLevel; node: TocItem }> = []
  let counter = 0

  for (let index = 0; index < drafts.length; index++) {
    const draft = drafts[index]!
    const node: TocItem = {
      id: `toc-${++counter}`,
      title: draft.title ?? fileTitle,
      chapterIndex: index,
      anchor: `tp-ch-${index}`,
      depth: 0,
      children: []
    }

    if (draft.level === null) {
      toc.push(node)
      continue
    }

    while (stack.length > 0 && stack[stack.length - 1]!.level >= draft.level) {
      stack.pop()
    }
    const parent = stack[stack.length - 1]
    if (parent !== undefined) {
      node.depth = parent.node.depth + 1
      parent.node.children.push(node)
    } else {
      node.depth = 0
      toc.push(node)
    }
    stack.push({ level: draft.level, node })
  }

  return toc
}

export function parseTxt(bytes: Uint8Array, ctx: ParseContext, options: TxtOptions): ParsedBook {
  const warnings: BookWarning[] = []
  const detection = detectEncoding(bytes)

  let encoding: DetectedEncoding
  let confident: boolean
  const requested = options.encoding

  if (requested === 'auto') {
    encoding = detection.encoding
    confident = detection.confident
    if (!confident) {
      warnings.push({
        code: 'ENCODING_UNCERTAIN',
        message: '未能确定文本编码，可在「样式」面板的文本来源里手动选择后重新解析'
      })
    }
  } else {
    // 用户手动选择时不做「看起来不对」的拦截
    encoding = requested
    if (requested === 'utf-8' && !canDecodeUtf8Strict(bytes)) {
      confident = false
      warnings.push({
        code: 'ENCODING_MISMATCH',
        message: '按所选编码解码时遇到无法识别的字节，请确认编码是否正确'
      })
    } else {
      confident = true
    }
  }

  const decoded = decodeText(bytes, encoding)
  const lines = normalizeLines(decoded)
  if (lines.every((line) => line.trim() === '')) {
    throw new BookError('EMPTY', '文本文件是空的，没有可排版的内容')
  }

  const fileTitle = titleFromFileName(ctx.fileName)
  const drafts = buildDrafts(lines, options)
  if (drafts.length > LIMITS.maxChapters) {
    throw new BookError('TOO_LARGE', '章节数量过多，超出首版上限')
  }

  const chapters: ChapterContent[] = []
  const chapterSummaries: ChapterSummary[] = []
  let totalWords = 0
  let totalChars = 0

  for (let index = 0; index < drafts.length; index++) {
    const draft = drafts[index]!
    const chapterTitle = draft.title ?? fileTitle
    const htmlParts: string[] = []
    const plainParts: string[] = []

    for (const block of draft.blocks) {
      const escaped = escapeHtml(block.text)
      if (block.kind === 'heading') {
        htmlParts.push(`<h${block.level} class="tp-ch-title">${escaped}</h${block.level}>`)
      } else {
        htmlParts.push(`<p>${escaped}</p>`)
      }
      plainParts.push(block.text)
    }

    const plainText = plainParts.join('\n')
    const wordCount = countWords(plainText)
    const charCount = countChars(plainText)
    totalWords += wordCount
    totalChars += charCount

    const leadSource = draft.title ?? firstParagraphText(draft)
    const lead = collapseWhitespace(leadSource).slice(0, LEAD_LENGTH)

    chapters.push({
      index,
      title: chapterTitle,
      html: `<section class="tp-ch" data-ch="${index}" id="tp-ch-${index}">${htmlParts.join('')}</section>`,
      css: [],
      cssUnified: [],
      lead
    })

    chapterSummaries.push({
      index,
      id: `tp-ch-${index}`,
      title: collapseWhitespace(chapterTitle).slice(0, MAX_SUMMARY_TITLE_LENGTH),
      href: 'text',
      wordCount,
      charCount,
      blockCount: draft.blocks.length
    })
  }

  const summary: ParsedBook['summary'] = {
    format: 'txt',
    metadata: { title: fileTitle },
    toc: buildToc(drafts, fileTitle),
    chapters: chapterSummaries,
    totalWords,
    totalChars,
    fingerprint: `txt-${hashBytes(bytes)}-${hashString(stableStringify(options))}`,
    warnings,
    txt: {
      options: {
        encoding: options.encoding,
        mergeLines: options.mergeLines,
        detectHeadings: options.detectHeadings
      },
      detectedEncoding: encoding,
      confident
    }
  }

  return {
    summary,
    chapters,
    resources: new Map<string, BookResource>()
  }
}
