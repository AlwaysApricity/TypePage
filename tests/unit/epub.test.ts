import { describe, expect, it } from 'vitest'
import { strToU8 } from 'fflate'
import { LIMITS } from '../../src/shared/constants'
import { hashBytes } from '../../src/shared/util/hash'
import { BookError, type BookErrorCode } from '../../src/main/books/errors'
import { parseEpub } from '../../src/main/books/epub'
import { unzipBook } from '../../src/main/books/zip'
import { buildEpub, buildXhtml, buildZip, imageBytes } from '../helpers/epub-builder'

function parse(bytes: Uint8Array, fileName = 'test.epub') {
  return parseEpub(bytes, { bookId: 'book1', fileName })
}

function decode(bytes: Uint8Array | undefined): string {
  return bytes ? new TextDecoder().decode(bytes) : ''
}

function expectBookError(fn: () => unknown, code: BookErrorCode, messageIncludes?: string): BookError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(BookError)
    const bookError = err as BookError
    expect(bookError.code).toBe(code)
    if (messageIncludes) expect(bookError.message).toContain(messageIncludes)
    return bookError
  }
  throw new Error(`预期抛出 BookError(${code})，但函数正常返回`)
}

function warningCodes(book: ReturnType<typeof parse>): string[] {
  return book.summary.warnings.map((warning) => warning.code)
}

describe('parseEpub 目录与元数据', () => {
  it('解析 EPUB 3 两级 nav 目录、元数据、标题与标题元素', () => {
    const bytes = buildEpub({
      title: '测试 &amp; 书名',
      authors: ['张三', '李四'],
      language: 'zh-CN',
      publisher: '测试出版社',
      description: '<p>简介&nbsp;内容 &amp; 更多</p>',
      nav: [
        {
          title: '第一章',
          href: 'text/ch1.xhtml',
          children: [
            { title: '第一节', href: 'text/ch1.xhtml#s1' },
            { title: '不存在的片段', href: 'text/ch1.xhtml#nope' },
            { title: '非正文章节', href: 'notes/extra.xhtml' }
          ]
        },
        { title: '第二章', href: 'text/ch2.xhtml' }
      ],
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          title: '文件标题一',
          body: '<h1 id="s1" class="orig">原书标题一</h1><p>第一章正文内容。</p><p id="p2">第二段。</p>'
        },
        {
          id: 'ch2',
          href: 'text/ch2.xhtml',
          title: '文件标题二',
          body: '<p>没有标题的章节。</p>'
        }
      ],
      manifestExtra: [{ id: 'extra', href: 'notes/extra.xhtml', mediaType: 'application/xhtml+xml' }],
      extraFiles: {
        'OEBPS/notes/extra.xhtml': buildXhtml({ title: '注', body: '<p>不在 spine 中</p>' })
      }
    })

    const book = parse(bytes)
    const { metadata, toc, chapters, warnings } = book.summary

    expect(metadata.title).toBe('测试 & 书名')
    expect(metadata.author).toBe('张三、李四')
    expect(metadata.language).toBe('zh-CN')
    expect(metadata.publisher).toBe('测试出版社')
    expect(metadata.description).toBe('简介 内容 & 更多')
    expect(metadata.coverPath).toBeUndefined()

    expect(warnings).toEqual([])
    expect(chapters).toHaveLength(2)
    expect(chapters[0]).toMatchObject({
      index: 0,
      id: 'tp-ch-0',
      title: '第一章',
      href: 'OEBPS/text/ch1.xhtml'
    })
    expect(chapters[1]).toMatchObject({
      index: 1,
      id: 'tp-ch-1',
      title: '第二章',
      href: 'OEBPS/text/ch2.xhtml'
    })

    // 标题元素：目录片段指向 h1（即使标题文本来自目录开头）
    expect(book.chapters[0]!.html).toContain(
      '<h1 id="tp-ch-0--s1" class="orig tp-ch-title">原书标题一</h1>'
    )
    expect(book.chapters[0]!.lead).toBe('第一章')
    expect(book.chapters[1]!.html).not.toContain('tp-ch-title')

    // 目录树
    expect(toc).toHaveLength(2)
    expect(toc[0]).toMatchObject({
      id: 'toc-1',
      title: '第一章',
      chapterIndex: 0,
      anchor: 'tp-ch-0',
      depth: 0
    })
    expect(toc[0]!.children.map((child) => ({
      id: child.id,
      title: child.title,
      chapterIndex: child.chapterIndex,
      anchor: child.anchor,
      depth: child.depth
    }))).toEqual([
      { id: 'toc-2', title: '第一节', chapterIndex: 0, anchor: 'tp-ch-0--s1', depth: 1 },
      { id: 'toc-3', title: '不存在的片段', chapterIndex: 0, anchor: 'tp-ch-0', depth: 1 },
      { id: 'toc-4', title: '非正文章节', chapterIndex: -1, anchor: undefined, depth: 1 }
    ])
    expect(toc[1]).toMatchObject({
      id: 'toc-5',
      title: '第二章',
      chapterIndex: 1,
      anchor: 'tp-ch-1',
      depth: 0,
      children: []
    })

    expect(book.summary.format).toBe('epub')
    expect(book.summary.fingerprint).toBe(`epub-${hashBytes(bytes)}`)
    expect(book.summary.isSample).toBeUndefined()
  })

  it('目录标题优先，其次 h1–h6、<title>、文件名；无目录时按标题生成并提示', () => {
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/t1.xhtml',
          title: '文档标题一',
          body: '<p>没有标题的段落。</p>'
        },
        {
          id: 'ch2',
          href: 'text/无题.xhtml',
          html: '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>无标题章节正文。</p></body></html>'
        },
        {
          id: 'ch3',
          href: 'text/t3.xhtml',
          title: '文档标题三',
          body: '<h2>小标题来自正文</h2><p>内容。</p>'
        }
      ]
    })

    const book = parse(bytes)
    const { toc, chapters, warnings } = book.summary

    expect(chapters.map((chapter) => chapter.title)).toEqual([
      '文档标题一',
      '无题',
      '小标题来自正文'
    ])
    expect(warningCodes(book)).toContain('TOC_GENERATED')
    expect(warnings.find((warning) => warning.code === 'TOC_GENERATED')?.message).toBe(
      '原书没有目录，已按标题生成'
    )
    expect(toc).toEqual([
      { id: 'toc-1', title: '文档标题一', chapterIndex: 0, anchor: 'tp-ch-0', depth: 0, children: [] },
      { id: 'toc-2', title: '无题', chapterIndex: 1, anchor: 'tp-ch-1', depth: 0, children: [] },
      { id: 'toc-3', title: '小标题来自正文', chapterIndex: 2, anchor: 'tp-ch-2', depth: 0, children: [] }
    ])
    // 标题来自 h2 时加上 tp-ch-title
    expect(book.chapters[2]!.html).toContain('<h2 class="tp-ch-title">小标题来自正文</h2>')
  })

  it('解析 EPUB 2 NCX 目录并去掉空项', () => {
    const bytes = buildEpub({
      title: 'NCX 书',
      ncx: [
        {
          title: '序章',
          href: 'text/ch1.xhtml',
          children: [{ title: '小节', href: 'text/ch1.xhtml#sec' }]
        },
        { title: '终章', href: 'text/ch2.xhtml' },
        { title: '   ', href: 'text/ch2.xhtml' }
      ],
      chapters: [
        { id: 'ch1', href: 'text/ch1.xhtml', body: '<h1 id="sec">原H1</h1><p>正文一。</p>' },
        { id: 'ch2', href: 'text/ch2.xhtml', body: '<p>正文二。</p>' }
      ]
    })

    const book = parse(bytes)
    const { toc, chapters } = book.summary

    expect(warningCodes(book)).not.toContain('TOC_GENERATED')
    expect(chapters.map((chapter) => chapter.title)).toEqual(['序章', '终章'])
    expect(toc).toHaveLength(2)
    expect(toc[0]).toMatchObject({ id: 'toc-1', title: '序章', chapterIndex: 0, anchor: 'tp-ch-0', depth: 0 })
    expect(toc[0]!.children).toHaveLength(1)
    expect(toc[0]!.children[0]).toMatchObject({
      id: 'toc-2',
      title: '小节',
      chapterIndex: 0,
      anchor: 'tp-ch-0--sec',
      depth: 1
    })
    expect(toc[1]).toMatchObject({ id: 'toc-3', title: '终章', chapterIndex: 1, anchor: 'tp-ch-1' })
    expect(book.chapters[0]!.html).toContain('class="tp-ch-title"')
  })
})

describe('parseEpub 封面', () => {
  it('短章即使含有封面同图也必须保留，目录下标不偏移', () => {
    const book = parse(buildEpub({
      chapters: [
        { href: 'one.xhtml', body: '<h1>第一章</h1><p>原文</p><img src="cover.png" />' },
        { href: 'two.xhtml', body: '<h1>第二章</h1><p>更多正文</p>' }
      ],
      nav: [{ title: '第一章', href: 'one.xhtml' }, { title: '第二章', href: 'two.xhtml' }],
      coverImage: { href: 'cover.png', properties: 'cover-image', bytes: imageBytes() }
    }))
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['第一章', '第二章'])
    expect(book.chapters[0]!.html).toContain('原文')
    expect(book.summary.toc.map((entry) => entry.chapterIndex)).toEqual([0, 1])
  })

  it('不剔除唯一可读取的图文章节', () => {
    const book = parse(buildEpub({
      chapters: [{ href: 'cover.xhtml', body: '<img src="cover.png">' }],
      extraFiles: { 'OEBPS/cover.png': imageBytes() }
    }))
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0]!.html).toContain('cover.png')
    expect(book.summary.metadata.coverPath).toBeUndefined()
  })

  it('已声明封面时，首章只有其他插图也保留', () => {
    const book = parse(buildEpub({
      chapters: [
        { href: 'plate.xhtml', body: '<img src="map.png" alt="地图">' },
        { href: 'one.xhtml', body: '<p>正文</p>' }
      ],
      coverImage: { href: 'cover.png', properties: 'cover-image', bytes: imageBytes('cover') },
      extraFiles: { 'OEBPS/map.png': imageBytes('map') }
    }))
    expect(book.chapters[0]!.html).toContain('map.png')
    expect(book.summary.metadata.coverPath).toBe('OEBPS/cover.png')
  })

  it.each([
    ['titlepage.xhtml', '<svg><title>书名</title><image href="photo.jpg" /></svg>'],
    ['art.xhtml', '<section epub:type="cover"><img src="photo.jpg" /></section>'],
    ['art.xhtml', '<p>封面</p><img src="photo.jpg" />']
  ])('以文件名或语义明确标记的封面仍去重 #%#', (href, body) => {
    const book = parse(buildEpub({
      chapters: [{ href, body }, { href: 'one.xhtml', body: '<p>保留的正文</p>' }],
      extraFiles: { 'OEBPS/photo.jpg': imageBytes() }
    }))
    expect(book.summary.metadata.coverPath).toBe('OEBPS/photo.jpg')
    expect(book.chapters).toHaveLength(1)
    expect(book.chapters[0]!.html).toContain('保留的正文')
  })

  it('通过 properties="cover-image" 识别封面并加入资源表', () => {
    const coverBytes = imageBytes('cover-prop')
    const bytes = buildEpub({
      title: '封面一',
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<h1>第一章</h1><p>正文内容。</p>' }],
      coverImage: {
        id: 'cov',
        href: 'images/cover.png',
        mediaType: 'image/png',
        properties: 'cover-image',
        bytes: coverBytes
      }
    })
    const book = parse(bytes)
    expect(book.summary.metadata.coverPath).toBe('OEBPS/images/cover.png')
    expect(book.summary.chapters).toHaveLength(1)
    const resource = book.resources.get('OEBPS/images/cover.png')
    expect(resource?.mime).toBe('image/png')
    expect(resource?.bytes).toEqual(coverBytes)
  })

  it('通过 EPUB 2 <meta name="cover"> 识别封面', () => {
    const coverBytes = imageBytes('cover-meta')
    const bytes = buildEpub({
      title: '封面二',
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<h1>第一章</h1><p>正文内容。</p>' }],
      coverImage: {
        id: 'cov2',
        href: 'images/cover2.jpg',
        mediaType: 'image/jpeg',
        bytes: coverBytes
      },
      coverMetaId: 'cov2'
    })
    const book = parse(bytes)
    expect(book.summary.metadata.coverPath).toBe('OEBPS/images/cover2.jpg')
    expect(book.summary.chapters).toHaveLength(1)
    expect(book.resources.get('OEBPS/images/cover2.jpg')?.mime).toBe('image/jpeg')
  })

  it('第一个 spine 文档像封面页时提取封面并剔除该章节', () => {
    const coverBytes = imageBytes('cover-page')
    const bytes = buildEpub({
      title: '封面三',
      chapters: [
        {
          id: 'coverpage',
          href: 'text/cover.xhtml',
          body: '<div><img src="../images/cover3.png" alt="封面"/></div>'
        },
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          body: '<h1>第一章</h1><p>这是真正的正文内容，字数足够多，不会被误判为封面。</p>'
        }
      ],
      extraFiles: {
        'OEBPS/images/cover3.png': coverBytes
      }
    })
    const book = parse(bytes)
    expect(book.summary.metadata.coverPath).toBe('OEBPS/images/cover3.png')
    expect(book.summary.chapters).toHaveLength(1)
    expect(book.summary.chapters[0]).toMatchObject({
      index: 0,
      id: 'tp-ch-0',
      title: '第一章',
      href: 'OEBPS/text/ch1.xhtml'
    })
    expect(book.chapters[0]!.index).toBe(0)
    expect(book.resources.get('OEBPS/images/cover3.png')?.bytes).toEqual(coverBytes)
  })
})

describe('parseEpub 资源路径与 CSS', () => {
  it('处理子目录、百分号编码与中文空格、同名图片不同地址以及 CSS url() 图片', () => {
    const bytes = buildEpub({
      title: '资源测试',
      chapters: [
        {
          id: 'ch1',
          href: 'text/a/%E7%AC%AC%201%20%E7%AB%A0.xhtml',
          cssLinks: ['../../styles/book.css'],
          body: '<h1>第一章</h1><p>这里是较长的正文内容，用来避免被误判为封面页。我们需要至少三十个字，所以再多写一些文字，凑够字数要求。</p><p><img src="../../images/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png" alt="图A"/></p>'
        },
        {
          id: 'ch2',
          href: 'text/b/ch2.xhtml',
          body: '<h1>第二章</h1><p><img src="../../other/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png" alt="图B"/></p>'
        }
      ],
      manifestExtra: [
        { id: 'svg-pic', href: 'images/pic', mediaType: 'image/svg+xml' },
        { id: 'tiff-pic', href: 'images/scan.tiff', mediaType: 'image/tiff' }
      ],
      extraFiles: {
        'OEBPS/images/中文 图.png': imageBytes('img-main'),
        'OEBPS/other/中文 图.png': imageBytes('img-other'),
        'OEBPS/styles/book.css': '.bg { background-image: url("../images/css-bg.png"); }',
        'OEBPS/images/css-bg.png': imageBytes('css-bg'),
        'OEBPS/images/pic': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        'OEBPS/images/scan.tiff': imageBytes('tiff')
      }
    })

    const book = parse(bytes)
    expect(book.summary.chapters[0]!.href).toBe('OEBPS/text/a/第 1 章.xhtml')

    expect(book.chapters[0]!.html).toContain(
      'src="typepage://book/book1/OEBPS/images/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png"'
    )
    expect(book.chapters[1]!.html).toContain(
      'src="typepage://book/book1/OEBPS/other/%E4%B8%AD%E6%96%87%20%E5%9B%BE.png"'
    )

    const mainResource = book.resources.get('OEBPS/images/中文 图.png')
    const otherResource = book.resources.get('OEBPS/other/中文 图.png')
    expect(mainResource?.bytes).toEqual(imageBytes('img-main'))
    expect(otherResource?.bytes).toEqual(imageBytes('img-other'))
    expect(mainResource?.mime).toBe('image/png')

    // CSS 里 url() 引用的图片在资源表里且声明已改写
    expect(book.resources.has('OEBPS/images/css-bg.png')).toBe(true)
    expect(book.chapters[0]!.css[0]).toContain(
      'url("typepage://book/book1/OEBPS/images/css-bg.png")'
    )

    // manifest 指定媒体类型的无扩展名图片
    expect(book.resources.get('OEBPS/images/pic')?.mime).toBe('image/svg+xml')
    // 不支持的图片类型不放进资源表
    expect(book.resources.has('OEBPS/images/scan.tiff')).toBe(false)
  })

  it('合并章节样式：链接 CSS 去重、内联样式单独处理，产出 css 与 cssUnified', () => {
    const bytes = buildEpub({
      title: '样式书',
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          cssLinks: ['../styles/a.css', '../styles/a.css'],
          inlineCss: '.note { background-image: url("../images/bg.png"); }',
          body: '<h1 id="sec">标题</h1><p>正文</p>'
        }
      ],
      extraFiles: {
        'OEBPS/styles/a.css': `body { color: #222; font-weight: bold; }
          #sec { color: red; font-style: italic; }
          p { font-size: 14pt; margin: 1em; }`,
        'OEBPS/images/bg.png': imageBytes('bg')
      }
    })
    const book = parse(bytes)
    const chapter = book.chapters[0]!
    expect(chapter.css).toHaveLength(2)
    expect(chapter.cssUnified).toHaveLength(2)

    expect(chapter.css[0]).toContain('@scope (.tp-ch[data-ch="0"])')
    expect(chapter.css[0]).toContain(':scope')
    expect(chapter.css[0]).toContain('#tp-ch-0--sec')
    expect(chapter.css[0]).toContain('color: #222')
    expect(chapter.css[0]).toContain('font-size: 14pt')
    expect(chapter.css[0]).toContain('margin: 1em')

    expect(chapter.cssUnified![0]).toContain('font-weight: bold')
    expect(chapter.cssUnified![0]).toContain('font-style: italic')
    expect(chapter.cssUnified![0]).not.toContain('color: #222')
    expect(chapter.cssUnified![0]).not.toContain('font-size')
    expect(chapter.cssUnified![0]).not.toContain('margin')

    expect(chapter.css[1]).toContain('url("typepage://book/book1/OEBPS/images/bg.png")')
    expect(book.resources.has('OEBPS/images/bg.png')).toBe(true)
    expect(warningCodes(book)).not.toContain('CSS_DROPPED')
    expect(warningCodes(book)).not.toContain('CSS_TRUNCATED')
  })

  it('CSS 解析失败时给出 CSS_DROPPED warning', () => {
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          inlineCss: '}}} not valid {',
          body: '<h1>标题</h1><p>正文</p>'
        }
      ]
    })
    const book = parse(bytes)
    expect(warningCodes(book)).toContain('CSS_DROPPED')
    expect(book.summary.warnings.find((w) => w.code === 'CSS_DROPPED')?.message).toBe(
      '部分书内样式无法解析，已忽略'
    )
  })

  it('每章 CSS 超过 512 KB 时截断并给出 CSS_TRUNCATED warning', () => {
    const huge = '.a { color: red; }\np { content: "' + 'x'.repeat(600 * 1024) + '"; }\n.c { color: blue; }'
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          inlineCss: huge,
          body: '<h1>标题</h1><p>正文</p>'
        }
      ]
    })
    const book = parse(bytes)
    expect(warningCodes(book)).toContain('CSS_TRUNCATED')
    expect(book.summary.warnings.find((w) => w.code === 'CSS_TRUNCATED')?.message).toBe(
      '书内样式过大，已截断部分规则'
    )
    const kept = book.chapters[0]!.css.join('')
    expect(kept.length).toBeLessThanOrEqual(512 * 1024)
    expect(kept).toContain('.a')
    expect(kept).toContain('color: red')
    expect(kept).not.toContain('.c')
  })
})

describe('parseEpub 链接、ID 与恶意内容', () => {
  it('重复 id 跨章不冲突，跨章链接、章内锚点、非 spine 链接与外部链接均按规则改写', () => {
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          body: `<h1 id="sec">第一章</h1>
            <p id="intro">正文</p>
            <a href="ch2.xhtml#sec">到第二章</a>
            <a href="ch2.xhtml">到第二章开头</a>
            <a href="../notes/extra.xhtml">外部文档</a>
            <a href="#intro">本章锚点</a>
            <a href="#nope">坏锚点</a>
            <a href="https://example.com">外链</a>`
        },
        {
          id: 'ch2',
          href: 'text/ch2.xhtml',
          body: '<h1 id="sec">第二章</h1><p>内容</p>'
        }
      ],
      manifestExtra: [{ id: 'extra', href: 'notes/extra.xhtml', mediaType: 'application/xhtml+xml' }],
      extraFiles: {
        'OEBPS/notes/extra.xhtml': buildXhtml({ body: '<p>非 spine 文档</p>' })
      }
    })
    const book = parse(bytes)
    const ch1 = book.chapters[0]!.html
    const ch2 = book.chapters[1]!.html

    expect(ch1).toContain('id="tp-ch-0--sec"')
    expect(ch1).toContain('id="tp-ch-0--intro"')
    expect(ch2).toContain('id="tp-ch-1--sec"')

    expect(ch1).toContain('<a href="#tp-ch-1--sec">到第二章</a>')
    expect(ch1).toContain('<a href="#tp-ch-1">到第二章开头</a>')
    expect(ch1).toContain('<a>外部文档</a>')
    expect(ch1).toContain('<a href="#tp-ch-0--intro">本章锚点</a>')
    expect(ch1).toContain('<a>坏锚点</a>')
    expect(ch1).toContain('<a href="https://example.com" rel="noreferrer noopener" data-tp-external="1">外链</a>')
  })

  it('清除恶意内容并给出 SCRIPT_REMOVED warning，正常内容保留', () => {
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          cssLinks: ['https://remote.example/style.css'],
          body: `<script>alert(1)</script>
            <h1 onclick="evil()">安全标题</h1>
            <p onmouseover="x()">正常段落</p>
            <iframe src="https://evil.example/frame"></iframe>
            <object data="https://evil.example/o"></object>
            <embed src="https://evil.example/e"/>
            <form action="https://evil.example"><input name="q"/></form>
            <p><a href="javascript:alert(1)">坏链接</a></p>
            <img src="https://remote.example/x.png" alt="远程图" onerror="alert(1)"/>
            <svg viewBox="0 0 10 10"><script>alert(2)</script><image xlink:href="../images/ok.png"/></svg>`
        }
      ],
      extraFiles: {
        'OEBPS/images/ok.png': imageBytes('ok')
      }
    })
    const book = parse(bytes)
    const html = book.chapters[0]!.html

    expect(html).not.toContain('<script')
    expect(html).not.toContain('alert(')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onmouseover')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<object')
    expect(html).not.toContain('<embed')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('<link')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('src="https://remote.example')
    expect(html).not.toContain('<link')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('evil.example')

    expect(html).toContain('安全标题')
    expect(html).toContain('正常段落')
    expect(html).toContain('<img src="typepage://book/book1/OEBPS/images/ok.png"')

    expect(warningCodes(book)).toContain('SCRIPT_REMOVED')
    expect(book.summary.warnings.find((w) => w.code === 'SCRIPT_REMOVED')?.message).toBe(
      '已移除书内脚本与外部资源'
    )
  })

  it('缺失图片显示 tp-missing 占位并给出 IMAGE_MISSING warning', () => {
    const bytes = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          body: '<h1>标题</h1><p>文字<img src="../images/none.png" alt="无"/></p>'
        }
      ]
    })
    const book = parse(bytes)
    expect(book.chapters[0]!.html).toContain(
      '<span class="tp-missing" data-tp-href="../images/none.png">图片缺失：none.png</span>'
    )
    expect(warningCodes(book)).toContain('IMAGE_MISSING')
    expect(book.summary.warnings.find((w) => w.code === 'IMAGE_MISSING')?.message).toBe(
      '有 1 张图片缺失或无法显示'
    )
  })
})

describe('parseEpub 错误与边界', () => {
  it('非 ZIP 文件 → UNSUPPORTED_FORMAT', () => {
    expectBookError(
      () => parse(strToU8('这不是一个压缩包')),
      'UNSUPPORTED_FORMAT',
      '这不是有效的 EPUB 文件'
    )
  })

  it('缺少 META-INF/container.xml → CORRUPT', () => {
    const bytes = buildEpub({
      omitContainer: true,
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<p>x</p>' }]
    })
    expectBookError(() => parse(bytes), 'CORRUPT', '缺少 META-INF/container.xml')
  })

  it('存在 encryption.xml 或 rights.xml → DRM', () => {
    for (const flag of ['encryption', 'rights'] as const) {
      const bytes = buildEpub({
        ...(flag === 'encryption' ? { encryption: true } : { rights: true }),
        chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<p>x</p>' }]
      })
      expectBookError(() => parse(bytes), 'DRM', '受 DRM 保护')
    }
  })

  it('固定版式（meta 或 itemref properties）→ FIXED_LAYOUT', () => {
    const byMeta = buildEpub({
      prePaginatedMeta: true,
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<p>x</p>' }]
    })
    expectBookError(() => parse(byMeta), 'FIXED_LAYOUT', '固定版式 EPUB')

    const byItemref = buildEpub({
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          body: '<p>x</p>',
          itemrefProperties: 'rendition:layout-pre-paginated'
        }
      ]
    })
    expectBookError(() => parse(byItemref), 'FIXED_LAYOUT', '固定版式 EPUB')
  })

  it('OPF 缺失或 spine 为空 → EMPTY', () => {
    const missingOpf = buildZip({
      mimetype: 'application/epub+zip',
      'META-INF/container.xml':
        '<container><rootfiles><rootfile full-path="OEBPS/missing.opf"/></rootfiles></container>'
    })
    expectBookError(() => parse(missingOpf), 'EMPTY', '没有可排版的正文内容')

    const emptySpine = buildEpub({ chapters: [] })
    expectBookError(() => parse(emptySpine), 'EMPTY', '没有可排版的正文内容')
  })

  it('章节数量超过上限 → TOO_LARGE', () => {
    const bytes = buildEpub({
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<p>x</p>' }],
      spineItemrefs: Array.from({ length: LIMITS.maxChapters + 1 }, () => ({ idref: 'ch1' }))
    })
    expectBookError(() => parse(bytes), 'TOO_LARGE', '章节数量超出首版上限')
  })

  it('缺失章节文件被跳过并给出 CHAPTERS_SKIPPED warning', () => {
    const bytes = buildEpub({
      chapters: [
        { id: 'ch1', href: 'text/ch1.xhtml', body: '<h1>第一章</h1><p>内容一。</p>' },
        { id: 'ch2', href: 'text/ch2.xhtml', body: '<h1>第二章</h1><p>内容二。</p>', missingFile: true },
        { id: 'ch3', href: 'text/ch3.xhtml', body: '<h1>第三章</h1><p>内容三。</p>' }
      ]
    })
    const book = parse(bytes)
    expect(book.summary.chapters).toHaveLength(2)
    expect(book.summary.chapters.map((c) => ({ index: c.index, href: c.href }))).toEqual([
      { index: 0, href: 'OEBPS/text/ch1.xhtml' },
      { index: 1, href: 'OEBPS/text/ch3.xhtml' }
    ])
    expect(warningCodes(book)).toContain('CHAPTERS_SKIPPED')
    expect(book.summary.warnings.find((w) => w.code === 'CHAPTERS_SKIPPED')?.message).toBe(
      '有 1 个章节文件无法读取，已跳过'
    )
  })
})

describe('zip 限制', () => {
  it('含 ../、反斜杠越界或 NUL 的条目被跳过，内部 .. 被规范化', () => {
    const bytes = buildZip({
      mimetype: 'application/epub+zip',
      '../evil.txt': 'bad',
      '..\\win.txt': 'bad',
      'a/../b.txt': 'normalized',
      'OEBPS/ok.txt': 'ok'
    })
    const map = unzipBook(bytes)
    expect(map.has('evil.txt')).toBe(false)
    expect(map.has('../evil.txt')).toBe(false)
    expect(map.has('win.txt')).toBe(false)
    expect(map.has('OEBPS/ok.txt')).toBe(true)
    expect(decode(map.get('OEBPS/ok.txt'))).toBe('ok')
    expect(map.has('b.txt')).toBe(true)
    expect(decode(map.get('b.txt'))).toBe('normalized')
  })

  it('条目数超限 → TOO_LARGE', () => {
    const entries: Record<string, string> = {}
    for (let i = 0; i < LIMITS.maxZipEntries + 1; i++) entries[`f${i}.txt`] = 'x'
    const bytes = buildZip(entries)
    expectBookError(() => unzipBook(bytes), 'TOO_LARGE', '电子书体积超出首版上限')
  })

  it('单条目未压缩大小超限 → TOO_LARGE', () => {
    const big = new Uint8Array(LIMITS.maxSingleEntryBytes + 1)
    const bytes = buildZip({ 'big.bin': big })
    expectBookError(() => unzipBook(bytes), 'TOO_LARGE', '电子书体积超出首版上限')
  })

  it('截断的 zip → CORRUPT', () => {
    const valid = buildEpub({
      chapters: [{ id: 'ch1', href: 'text/ch1.xhtml', body: '<p>x</p>' }]
    })
    const truncated = valid.slice(0, Math.floor(valid.length / 2))
    expectBookError(() => unzipBook(truncated), 'CORRUPT', 'EPUB 文件已损坏')
    expectBookError(() => parse(truncated), 'CORRUPT')
  })
})

describe('parseEpub 字数统计', () => {
  it('统计 ChapterSummary 的 wordCount/charCount/blockCount 与全书合计', () => {
    const bytes = buildEpub({
      title: '统计书',
      chapters: [
        {
          id: 'ch1',
          href: 'text/ch1.xhtml',
          body: `<h1>Title Words</h1>
            <p>你好，世界！Hello world 123.</p>
            <p>第二段：abc def.</p>
            <ul><li>项目一</li><li>Item two</li></ul>
            <blockquote>引用</blockquote>
            <hr/>`
        }
      ]
    })
    const book = parse(bytes)
    const chapter = book.summary.chapters[0]!
    expect(chapter.title).toBe('Title Words')
    expect(chapter.wordCount).toBe(21)
    expect(chapter.charCount).toBe(53)
    expect(chapter.blockCount).toBe(7)
    expect(book.summary.totalWords).toBe(21)
    expect(book.summary.totalChars).toBe(53)
    expect(book.chapters[0]!.lead).toBe('Title Words')
  })
})
