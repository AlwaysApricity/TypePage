import { describe, expect, it } from 'vitest'
import iconv from 'iconv-lite'
import { parseTxt } from '../../src/main/books/txt'
import { BookError } from '../../src/main/books/errors'
import { LIMITS } from '@shared/constants'
import { countWords } from '@shared/util/text'
import { hashBytes, hashString, stableStringify } from '@shared/util/hash'
import type { TxtOptions } from '@shared/types'

const ctx = { bookId: 'book-1', fileName: '我的 测试 书籍.txt' }

function opts(overrides: Partial<TxtOptions> = {}): TxtOptions {
  return { encoding: 'auto', mergeLines: true, detectHeadings: true, ...overrides }
}

function parseUtf8(text: string, overrides: Partial<TxtOptions> = {}, fileName?: string) {
  const bytes = Buffer.from(text, 'utf8')
  if (fileName !== undefined) {
    return parseTxt(bytes, { bookId: 'book-1', fileName }, opts(overrides))
  }
  return parseTxt(bytes, ctx, opts(overrides))
}

function captureError(fn: () => unknown): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

describe('parseTxt 基础与摘要', () => {
  it('无标题单篇：段落合并、HTML 形状与摘要字段', () => {
    const text = '第一段第一行\r\n第一段第二行\r\n\r\n\r\n第二段\r\n'
    const bytes = Buffer.from(text, 'utf8')
    const book = parseTxt(bytes, ctx, opts())
    const summary = book.summary

    expect(summary.format).toBe('txt')
    expect(summary.metadata).toEqual({ title: '我的 测试 书籍' })
    expect(summary.metadata.author).toBeUndefined()
    expect(summary.isSample).toBeUndefined()
    expect(summary.txt).toEqual({ options: opts(), detectedEncoding: 'utf-8', confident: true })
    expect(summary.warnings).toEqual([])
    expect(book.resources.size).toBe(0)

    expect(book.chapters).toHaveLength(1)
    const chapter = book.chapters[0]!
    expect(chapter.index).toBe(0)
    expect(chapter.title).toBe('我的 测试 书籍')
    expect(chapter.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>第一段第一行第一段第二行</p><p>第二段</p></section>'
    )
    expect(chapter.html).not.toContain('<h')
    expect(chapter.css).toEqual([])
    expect(chapter.cssUnified).toEqual([])
    expect(chapter.lead).toBe('第一段第一行第一段第二行')

    expect(summary.chapters).toEqual([
      {
        index: 0,
        id: 'tp-ch-0',
        title: '我的 测试 书籍',
        href: 'text',
        wordCount: 15,
        charCount: 15,
        blockCount: 2
      }
    ])
    expect(summary.chapters[0]!.wordCount).toBe(countWords('第一段第一行第一段第二行\n第二段'))
    expect(summary.totalWords).toBe(15)
    expect(summary.totalChars).toBe(15)

    expect(summary.toc).toEqual([
      {
        id: 'toc-1',
        title: '我的 测试 书籍',
        chapterIndex: 0,
        anchor: 'tp-ch-0',
        depth: 0,
        children: []
      }
    ])

    expect(summary.fingerprint).toBe(
      `txt-${hashBytes(bytes)}-${hashString(stableStringify(opts()))}`
    )
  })

  it('空文件或只有空白抛出 EMPTY', () => {
    for (const bytes of [Buffer.alloc(0), Buffer.from('  \r\n\r\n\t\u3000 \n', 'utf8')]) {
      const error = captureError(() => parseTxt(bytes, ctx, opts()))
      expect(error).toBeInstanceOf(BookError)
      expect((error as BookError).code).toBe('EMPTY')
      expect((error as BookError).message).toBe('文本文件是空的，没有可排版的内容')
    }
  })

  it('去掉开头 BOM，CRLF 与单独 CR 统一为换行，trim 行尾空白', () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('第一章 起点  \r\n\r\n正文第一行。\r\n正文第二行。  \r', 'utf8')
    ])
    const book = parseTxt(bytes, ctx, opts())
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0]!.title).toBe('第一章 起点')
    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><h2 class="tp-ch-title">第一章 起点</h2><p>正文第一行。正文第二行。</p></section>'
    )
  })

  it('中文与空格的文件名：书名、无标题章节与目录取去掉扩展名的文件名', () => {
    const fileName = '我的 中文 书名（修订版）.txt'
    const book = parseUtf8('这是一段正文内容，足以正常解析。', {}, fileName)
    expect(book.summary.metadata).toEqual({ title: '我的 中文 书名（修订版）' })
    expect(book.chapters[0]!.title).toBe('我的 中文 书名（修订版）')
    expect(book.summary.toc[0]!.title).toBe('我的 中文 书名（修订版）')
    expect(book.summary.chapters[0]!.title).toBe('我的 中文 书名（修订版）')

    const upper = parseUtf8('这是一段正文内容，足以正常解析。', {}, 'Book Name.TXT')
    expect(upper.summary.metadata.title).toBe('Book Name')
  })

  it('过长文件名：ChapterSummary.title 截到 80 字符', () => {
    const longName = `${'长'.repeat(100)}.txt`
    const book = parseUtf8('这是一段正文内容，足以正常解析。', {}, longName)
    expect(book.chapters[0]!.title).toBe('长'.repeat(100))
    expect(book.summary.chapters[0]!.title).toBe('长'.repeat(80))
    expect(book.summary.metadata.title).toBe('长'.repeat(100))
  })
})

describe('parseTxt 标题识别与目录', () => {
  it('识别第X卷/章/节、带空格的标题、Chapter/Part 与层级', () => {
    const lines = [
      '第一卷 风起',
      '卷首语。',
      '第 十二 章 相遇',
      '他说……',
      '第 3 节 细节',
      '正文。',
      'Chapter 1 The Beginning',
      'It starts.',
      'Part II Return',
      'More.'
    ]
    const book = parseUtf8(lines.join('\n'))
    expect(book.chapters.map((c) => c.title)).toEqual([
      '第一卷 风起',
      '第 十二 章 相遇',
      '第 3 节 细节',
      'Chapter 1 The Beginning',
      'Part II Return'
    ])

    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><h1 class="tp-ch-title">第一卷 风起</h1><p>卷首语。</p></section>'
    )
    expect(book.chapters[1]!.html).toBe(
      '<section class="tp-ch" data-ch="1" id="tp-ch-1"><h2 class="tp-ch-title">第 十二 章 相遇</h2><p>他说……</p></section>'
    )
    expect(book.chapters[2]!.html).toBe(
      '<section class="tp-ch" data-ch="2" id="tp-ch-2"><h3 class="tp-ch-title">第 3 节 细节</h3><p>正文。</p></section>'
    )
    expect(book.chapters[3]!.html).toContain('<h2 class="tp-ch-title">Chapter 1 The Beginning</h2>')
    expect(book.chapters[4]!.html).toContain('<h1 class="tp-ch-title">Part II Return</h1>')

    expect(book.chapters.map((c) => c.lead)).toEqual([
      '第一卷 风起',
      '第 十二 章 相遇',
      '第 3 节 细节',
      'Chapter 1 The Beginning',
      'Part II Return'
    ])

    expect(book.summary.toc).toEqual([
      {
        id: 'toc-1',
        title: '第一卷 风起',
        chapterIndex: 0,
        anchor: 'tp-ch-0',
        depth: 0,
        children: [
          {
            id: 'toc-2',
            title: '第 十二 章 相遇',
            chapterIndex: 1,
            anchor: 'tp-ch-1',
            depth: 1,
            children: [
              {
                id: 'toc-3',
                title: '第 3 节 细节',
                chapterIndex: 2,
                anchor: 'tp-ch-2',
                depth: 2,
                children: []
              }
            ]
          },
          {
            id: 'toc-4',
            title: 'Chapter 1 The Beginning',
            chapterIndex: 3,
            anchor: 'tp-ch-3',
            depth: 1,
            children: []
          }
        ]
      },
      {
        id: 'toc-5',
        title: 'Part II Return',
        chapterIndex: 4,
        anchor: 'tp-ch-4',
        depth: 0,
        children: []
      }
    ])
  })

  it('识别全部特殊标题（层级 2）', () => {
    const specials = [
      '序言',
      '序',
      '前言',
      '引言',
      '导言',
      '楔子',
      '序幕',
      '尾声',
      '后记',
      '附录',
      '番外',
      '终章',
      '自序',
      '译序',
      '跋'
    ]
    const text = specials.map((title) => `${title}\n正文。`).join('\n')
    const book = parseUtf8(text)
    expect(book.chapters.map((c) => c.title)).toEqual(specials)
    for (const chapter of book.chapters) {
      expect(chapter.html).toContain(`<h2 class="tp-ch-title">${chapter.title}</h2>`)
    }
    expect(book.summary.toc).toHaveLength(specials.length)
    expect(book.summary.toc.every((item) => item.depth === 0 && item.children.length === 0)).toBe(true)
  })

  it('特殊标题带附言时整行识别；超过 30 字符不算标题', () => {
    const book = parseUtf8('后记 一些说明\n写在后记里的话。\n番外 二\n番外正文。\n终章 结束。\n尾声\n正文。')
    expect(book.chapters.map((c) => c.title)).toEqual(['后记 一些说明', '番外 二', '尾声'])
    expect(book.chapters[0]!.html).toContain('<p>写在后记里的话。</p>')
    // 「终章 结束。」以句号结尾，是正文，被并入「番外 二」的段落
    expect(book.chapters[1]!.html).toContain('<p>番外正文。终章 结束。</p>')

    // 超过 30 字符的「序言…」不按特殊标题处理
    const tooLong = `序言${'很'.repeat(30)}\n正文。`
    const longBook = parseUtf8(tooLong)
    expect(longBook.chapters).toHaveLength(1)
    expect(longBook.chapters[0]!.title).toBe('我的 测试 书籍')
    expect(longBook.chapters[0]!.html).not.toContain('tp-ch-title')
  })

  it('以「第X章」开头的长句或句末标点行不算标题', () => {
    const longLine = `第一章 ${'很长'.repeat(30)}` // 63 字符，无句末标点
    const sentenceLine = '第二章 他转身离开教室，没有再回头。' // 有句末标点
    const maxLine = `第三章 ${'题'.repeat(56)}` // 恰好 60 字符
    const text = [longLine, sentenceLine, maxLine, '第十二章', '真正的正文。'].join('\n')
    const book = parseUtf8(text)

    expect(book.chapters).toHaveLength(3)
    expect(book.chapters[0]!.title).toBe('我的 测试 书籍')
    expect(book.chapters[0]!.html.startsWith('<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>')).toBe(true)
    expect(book.chapters[0]!.html).not.toContain('<h')
    expect(book.chapters[1]!.title).toBe(maxLine)
    expect(book.chapters[1]!.html).toContain(`<h2 class="tp-ch-title">${maxLine}</h2>`)
    expect(book.chapters[2]!.title).toBe('第十二章')
  })

  it('「回」为层级 2，英文标题不区分大小写，book 为层级 1', () => {
    const text = [
      '第一回 开端',
      '故事开始。',
      '第二部 发展',
      '继续发展。',
      'CHAPTER 2 Rising',
      'More text.',
      'book 3 Finale',
      'The end.'
    ].join('\n')
    const book = parseUtf8(text)
    expect(book.chapters.map((c) => c.title)).toEqual([
      '第一回 开端',
      '第二部 发展',
      'CHAPTER 2 Rising',
      'book 3 Finale'
    ])
    expect(book.chapters[0]!.html).toContain('<h2 class="tp-ch-title">第一回 开端</h2>')
    expect(book.chapters[1]!.html).toContain('<h1 class="tp-ch-title">第二部 发展</h1>')
    expect(book.chapters[2]!.html).toContain('<h2 class="tp-ch-title">CHAPTER 2 Rising</h2>')
    expect(book.chapters[3]!.html).toContain('<h1 class="tp-ch-title">book 3 Finale</h1>')
    // 栈算法：第一回(2) 为根，第二部(1) 弹出第一回后为根，
    // CHAPTER(2) 挂在第二部(1) 下，book(1) 弹出 CHAPTER 与第二部后为根
    expect(
      book.summary.toc.map((t) => [
        t.id,
        t.title,
        t.depth,
        t.children.map((child) => [child.id, child.title, child.depth])
      ])
    ).toEqual([
      ['toc-1', '第一回 开端', 0, []],
      ['toc-2', '第二部 发展', 0, [['toc-3', 'CHAPTER 2 Rising', 1]]],
      ['toc-4', 'book 3 Finale', 0, []]
    ])
  })

  it('第一个标题之前的正文形成无标题章节，并按栈嵌套目录', () => {
    const text = [
      '卷首说明。',
      '',
      '第一章 开始',
      '正文一。',
      '第一节 细节',
      '细节正文。',
      '第二章 继续',
      '正文二。'
    ].join('\n')
    const book = parseUtf8(text)

    expect(book.chapters.map((c) => c.title)).toEqual([
      '我的 测试 书籍',
      '第一章 开始',
      '第一节 细节',
      '第二章 继续'
    ])
    expect(book.chapters[0]!.html).toBe('<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>卷首说明。</p></section>')
    expect(book.chapters[0]!.lead).toBe('卷首说明。')
    expect(book.chapters[0]!.html).not.toContain('<h')

    expect(book.summary.toc).toEqual([
      {
        id: 'toc-1',
        title: '我的 测试 书籍',
        chapterIndex: 0,
        anchor: 'tp-ch-0',
        depth: 0,
        children: []
      },
      {
        id: 'toc-2',
        title: '第一章 开始',
        chapterIndex: 1,
        anchor: 'tp-ch-1',
        depth: 0,
        children: [
          {
            id: 'toc-3',
            title: '第一节 细节',
            chapterIndex: 2,
            anchor: 'tp-ch-2',
            depth: 1,
            children: []
          }
        ]
      },
      {
        id: 'toc-4',
        title: '第二章 继续',
        chapterIndex: 3,
        anchor: 'tp-ch-3',
        depth: 0,
        children: []
      }
    ])
  })

  it('detectHeadings=false：整篇为无标题章节，标题样式的行按正文处理', () => {
    const book = parseUtf8('第一章 起点\n正文一。\n第二章 转折\n正文二。', { detectHeadings: false })
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0]!.title).toBe('我的 测试 书籍')
    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>第一章 起点正文一。第二章 转折正文二。</p></section>'
    )
    expect(book.summary.toc).toHaveLength(1)
    expect(book.summary.toc[0]!.title).toBe('我的 测试 书籍')
    expect(book.summary.chapters[0]!.blockCount).toBe(1)
  })

  it('章节数超过上限抛出 TOO_LARGE；恰好达到上限可以解析', () => {
    const build = (count: number): Buffer => {
      const lines: string[] = []
      for (let i = 1; i <= count; i++) {
        lines.push(`第${i}章 标题${i}`, '正文。')
      }
      return Buffer.from(lines.join('\n'), 'utf8')
    }

    const error = captureError(() => parseTxt(build(LIMITS.maxChapters + 1), ctx, opts()))
    expect(error).toBeInstanceOf(BookError)
    expect((error as BookError).code).toBe('TOO_LARGE')
    expect((error as BookError).message).toBe('章节数量过多，超出首版上限')

    const ok = parseTxt(build(LIMITS.maxChapters), ctx, opts())
    expect(ok.chapters).toHaveLength(LIMITS.maxChapters)
    expect(ok.summary.chapters).toHaveLength(LIMITS.maxChapters)
  })
})

describe('parseTxt 段落整理', () => {
  it('mergeLines：中文直接相连、西文补空格、缩进行另起段落', () => {
    const text = [
      '夜色渐深',
      '风从窗外吹进来',
      '',
      'The quick brown',
      'fox jumps over',
      'the lazy dog.',
      '',
      '第一段',
      '继续第一段',
      '  两个空格缩进的新段落',
      '它的续行',
      '\u3000全角空格缩进的新段落',
      '\t制表符缩进的新段落',
      'Mixed 中英文',
      'English'
    ].join('\n')
    const book = parseUtf8(text)
    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0">' +
        '<p>夜色渐深风从窗外吹进来</p>' +
        '<p>The quick brown fox jumps over the lazy dog.</p>' +
        '<p>第一段继续第一段</p>' +
        '<p>两个空格缩进的新段落它的续行</p>' +
        '<p>全角空格缩进的新段落</p>' +
        '<p>制表符缩进的新段落Mixed 中英文English</p>' +
        '</section>'
    )
    expect(book.summary.chapters[0]!.blockCount).toBe(6)
  })

  it('mergeLines：数字与字母边界补空格，中文与西文边界直接相连', () => {
    const book = parseUtf8('版本号 Version 2\nRelease\n候选版\nHello\n世界')
    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>版本号 Version 2 Release候选版Hello世界</p></section>'
    )
  })

  it('mergeLines=false：每个非空行独立成段，空行与 CRLF 被忽略', () => {
    const text = '第一行\r\n第二行\r\n\r\n  第三行\r\n第四行\r\n'
    const book = parseUtf8(text, { mergeLines: false })
    expect(book.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><p>第一行</p><p>第二行</p><p>第三行</p><p>第四行</p></section>'
    )
    expect(book.summary.chapters[0]!.blockCount).toBe(4)
  })

  it('HTML 转义：脚本与特殊字符成为文本而不是标签', () => {
    const text = '看这里 <script>alert(1)</script> 以及 a & b > c "引号" 和 <b>粗体</b>'
    const book = parseUtf8(text)
    const html = book.chapters[0]!.html
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
    expect(html).toContain(
      '<p>看这里 &lt;script&gt;alert(1)&lt;/script&gt; 以及 a &amp; b &gt; c &quot;引号&quot; 和 &lt;b&gt;粗体&lt;/b&gt;</p>'
    )
  })

  it('标题文本同样转义', () => {
    const book = parseUtf8('Chapter 1 <script>&"x"\nBody.\n\nBook 2 <i>x</i>\nMore.')
    expect(book.chapters[0]!.html).toContain(
      '<h2 class="tp-ch-title">Chapter 1 &lt;script&gt;&amp;&quot;x&quot;</h2>'
    )
    expect(book.chapters[1]!.html).toContain('<h1 class="tp-ch-title">Book 2 &lt;i&gt;x&lt;/i&gt;</h1>')
    expect(book.chapters[0]!.html).not.toContain('<script>')
  })

  it('超长段落完整保留；lead 取章节标题或首段前 40 字符', () => {
    const longPara = `${'长'.repeat(5000)}。`
    const book = parseUtf8(`第一章 长夜\n${longPara}`)
    const chapter = book.chapters[0]!
    expect(chapter.html).toBe(
      `<section class="tp-ch" data-ch="0" id="tp-ch-0"><h2 class="tp-ch-title">第一章 长夜</h2><p>${longPara}</p></section>`
    )
    expect(chapter.lead).toBe('第一章 长夜')
    expect(book.summary.chapters[0]!.charCount).toBe(5006)
    expect(book.summary.chapters[0]!.wordCount).toBe(5005)
    expect(book.summary.chapters[0]!.blockCount).toBe(2)
    expect(book.summary.totalChars).toBe(5006)
    expect(book.summary.totalWords).toBe(5005)

    const untitled = parseUtf8('长'.repeat(100))
    expect(untitled.chapters[0]!.lead).toBe('长'.repeat(40))
  })
})

describe('parseTxt 编码', () => {
  it('自动探测并解码 GB18030', () => {
    const text = [
      '第一章 山雨欲来',
      '',
      '山间的雨下了一整夜，屋檐下的水声一直没有停。',
      '',
      '第二章 天亮',
      '',
      '天亮了，云从东边慢慢散开。'
    ].join('\n')
    const bytes = iconv.encode(text, 'gb18030')
    const book = parseTxt(bytes, ctx, opts())

    expect(book.summary.txt).toEqual({
      options: opts(),
      detectedEncoding: 'gb18030',
      confident: true
    })
    expect(book.summary.warnings).toEqual([])
    expect(book.chapters.map((c) => c.title)).toEqual(['第一章 山雨欲来', '第二章 天亮'])
    expect(book.chapters[0]!.html).toContain('<p>山间的雨下了一整夜，屋檐下的水声一直没有停。</p>')
  })

  it('自动探测并解码带 BOM 的 UTF-16LE，以及无 BOM 的 UTF-16LE', () => {
    const text = '第一章 远处\n\n夜色里传来钟声。'
    const withBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    const book = parseTxt(withBom, ctx, opts())
    expect(book.summary.txt).toEqual({ options: opts(), detectedEncoding: 'utf-16le', confident: true })
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0]!.title).toBe('第一章 远处')
    expect(book.chapters[0]!.html).toContain('<p>夜色里传来钟声。</p>')

    const asciiText = 'Chapter 1\nThe UTF-16LE text without BOM.'
    const noBom = Buffer.from(asciiText, 'utf16le')
    const noBomBook = parseTxt(noBom, ctx, opts())
    expect(noBomBook.summary.txt?.detectedEncoding).toBe('utf-16le')
    expect(noBomBook.summary.txt?.confident).toBe(true)
    expect(noBomBook.chapters[0]!.html).toBe(
      '<section class="tp-ch" data-ch="0" id="tp-ch-0"><h2 class="tp-ch-title">Chapter 1</h2><p>The UTF-16LE text without BOM.</p></section>'
    )
  })

  it('手动指定编码：summary.txt 记录选项与实际编码', () => {
    const gbText = '这是手动指定编码的测试文本，内容足够长以完成解析。'
    const manualGb = parseTxt(iconv.encode(gbText, 'gb18030'), ctx, opts({ encoding: 'gb18030' }))
    expect(manualGb.summary.txt).toEqual({
      options: opts({ encoding: 'gb18030' }),
      detectedEncoding: 'gb18030',
      confident: true
    })
    expect(manualGb.summary.warnings).toEqual([])
    expect(manualGb.chapters[0]!.html).toContain(gbText)

    const utf8Text = '这是按 UTF-8 手动选择后解析的文本。'
    const manualUtf8 = parseTxt(Buffer.from(utf8Text, 'utf8'), ctx, opts({ encoding: 'utf-8' }))
    expect(manualUtf8.summary.txt).toEqual({
      options: opts({ encoding: 'utf-8' }),
      detectedEncoding: 'utf-8',
      confident: true
    })
    expect(manualUtf8.summary.warnings).toEqual([])
    expect(manualUtf8.chapters[0]!.html).toContain(utf8Text)

    const u16Text = 'UTF-16LE 手动指定：你好，世界。'
    const u16Bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(u16Text, 'utf16le')])
    const manualU16 = parseTxt(u16Bytes, ctx, opts({ encoding: 'utf-16le' }))
    expect(manualU16.summary.txt).toEqual({
      options: opts({ encoding: 'utf-16le' }),
      detectedEncoding: 'utf-16le',
      confident: true
    })
    expect(manualU16.chapters[0]!.html).toContain(u16Text)
  })

  it('手动指定 utf-8 但字节非法：非严格解码并警告 ENCODING_MISMATCH', () => {
    const gbText = '这是用 GB18030 编码的中文内容，却被手动指定为 UTF-8 解码。'
    const bytes = iconv.encode(gbText, 'gb18030')
    const book = parseTxt(bytes, ctx, opts({ encoding: 'utf-8' }))

    expect(book.summary.txt?.options.encoding).toBe('utf-8')
    expect(book.summary.txt?.detectedEncoding).toBe('utf-8')
    expect(book.summary.txt?.confident).toBe(false)
    expect(book.summary.warnings).toHaveLength(1)
    expect(book.summary.warnings[0]).toEqual({
      code: 'ENCODING_MISMATCH',
      message: '按所选编码解码时遇到无法识别的字节，请确认编码是否正确'
    })
    expect(book.chapters.length).toBeGreaterThan(0)
    expect(book.chapters[0]!.html).toContain('\uFFFD')
  })

  it('手动选择其他编码时不拦截（即使与自动探测结果不同）', () => {
    const text = '这是 UTF-8 字节，但用户手动选择了 GB18030 解码。'
    const book = parseTxt(Buffer.from(text, 'utf8'), ctx, opts({ encoding: 'gb18030' }))
    expect(book.summary.txt).toEqual({
      options: opts({ encoding: 'gb18030' }),
      detectedEncoding: 'gb18030',
      confident: true
    })
    expect(book.summary.warnings).toEqual([])
    expect(book.chapters.length).toBeGreaterThan(0)
  })

  it('自动探测不确定时给出 ENCODING_UNCERTAIN 警告', () => {
    const book = parseUtf8('你好')
    expect(book.summary.txt).toEqual({
      options: opts(),
      detectedEncoding: 'utf-8',
      confident: false
    })
    expect(book.summary.warnings).toEqual([
      {
        code: 'ENCODING_UNCERTAIN',
        message: '未能确定文本编码，可在「样式」面板的文本来源里手动选择后重新解析'
      }
    ])
  })

  it('纯 ASCII 文本自动探测可信且无警告', () => {
    const book = parseUtf8('Hello TypePage')
    expect(book.summary.txt?.confident).toBe(true)
    expect(book.summary.warnings).toEqual([])
  })

  it('指纹由字节与选项共同决定', () => {
    const bytes = Buffer.from('第一章 起点\n正文。', 'utf8')
    const a = parseTxt(bytes, ctx, opts())
    const b = parseTxt(bytes, ctx, opts())
    const c = parseTxt(bytes, ctx, opts({ mergeLines: false }))
    expect(a.summary.fingerprint).toBe(
      `txt-${hashBytes(bytes)}-${hashString(stableStringify(opts()))}`
    )
    expect(a.summary.fingerprint).toBe(b.summary.fingerprint)
    expect(c.summary.fingerprint).not.toBe(a.summary.fingerprint)
  })
})
