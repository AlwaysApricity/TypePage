import { describe, expect, it } from 'vitest'
import { sanitizeChapterHtml, sanitizeInlineStyle, type HtmlRewriteContext } from '../../src/main/books/html'

interface CtxOptions {
  chapterIndex?: number
  docPath?: string
  resources?: string[]
  links?: Record<string, number>
  knownIds?: Set<string>
}

function createCtx(options: CtxOptions = {}): HtmlRewriteContext {
  const chapterIndex = options.chapterIndex ?? 0
  const resources = new Set(options.resources ?? [])
  const links = options.links ?? {}
  return {
    bookId: 'book1',
    chapterIndex,
    docPath: options.docPath ?? 'OEBPS/text/ch1.xhtml',
    resolveResource: (path) => {
      if (!resources.has(path)) return null
      const encoded = path
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')
      return `typepage://book/book1/${encoded}`
    },
    resolveLink: (targetPath, fragment) => {
      const index = links[targetPath]
      if (index === undefined) return null
      return fragment ? `#tp-ch-${index}--${fragment}` : `#tp-ch-${index}`
    },
    knownIds: options.knownIds
  }
}

describe('sanitizeChapterHtml', () => {
  it('移除脚本、事件属性、嵌入对象、危险链接与远程资源，保留正常内容', () => {
    const html = `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第一章</title>
  <link rel="stylesheet" href="../styles/book.css"/>
  <link rel="stylesheet" href="https://cdn.example.com/remote.css"/>
  <style>.a{color:red}</style>
  <style>.b{color:blue}</style>
  <meta http-equiv="refresh" content="0;url=https://evil.example"/>
</head>
<body>
  <script>alert('xss')</script>
  <h1 id="top" onclick="evil()">第一章</h1>
  <p class="lead" style="color: red; position: fixed; background: url(x.png); font-weight: bold" onmouseover="x()">正文 <em>强调</em> 文本</p>
  <iframe src="https://evil.example/frame"></iframe>
  <object data="https://evil.example/o"></object>
  <embed src="https://evil.example/e"/>
  <form action="https://evil.example"><input name="q"/></form>
  <p><a href="javascript:alert(1)">坏链接</a> <a href="vbscript:msgbox(1)">坏2</a> <a href="#top">到顶部</a></p>
  <img src="https://cdn.example.com/pic.png" alt="远程图" onerror="alert(1)"/>
  <!-- secret comment -->
  <table><tr><td colspan="2">格</td></tr></table>
</body>
</html>`

    const ctx = createCtx()
    const { html: out, notes } = sanitizeChapterHtml(html, ctx)

    expect(out.startsWith('<section class="tp-ch" data-ch="0" id="tp-ch-0">')).toBe(true)
    expect(out.endsWith('</section>')).toBe(true)

    // 危险内容全部消失
    expect(out).not.toContain('<script')
    expect(out).not.toContain('alert(')
    expect(out).not.toContain('<iframe')
    expect(out).not.toContain('<object')
    expect(out).not.toContain('<embed')
    expect(out).not.toContain('<form')
    expect(out).not.toContain('<input')
    expect(out).not.toContain('<style')
    expect(out).not.toContain('<link')
    expect(out).not.toContain('<meta')
    expect(out).not.toContain('onclick')
    expect(out).not.toContain('onmouseover')
    expect(out).not.toContain('onerror')
    expect(out).not.toContain('javascript:')
    expect(out).not.toContain('vbscript:')
    expect(out).not.toContain('evil.example')
    expect(out).not.toContain('<!--')
    expect(out).not.toContain('<title')

    // 正常内容保留
    expect(out).toContain('<h1 id="tp-ch-0--top">第一章</h1>')
    expect(out).toContain('class="lead"')
    expect(out).toContain('style="color: red; font-weight: bold"')
    expect(out).not.toContain('position')
    expect(out).not.toContain('url(')
    expect(out).toContain('正文 <em>强调</em> 文本')
    expect(out).toContain('<a href="#tp-ch-0--top">到顶部</a>')
    expect(out).toContain('<a>坏链接</a>')
    expect(out).toContain('colspan="2"')
    expect(out).toContain(
      '<span class="tp-missing" data-tp-href="https://cdn.example.com/pic.png">外部图片已移除</span>'
    )

    // 计数与提取的样式
    expect(notes.removedScripts).toBeGreaterThanOrEqual(6)
    expect(notes.removedRemote).toBe(2)
    expect(notes.missingImages).toBe(0)
    expect(notes.droppedElements).toBe(0)
    expect(notes.cssBlocks).toEqual(['.a{color:red}', '.b{color:blue}'])
    expect(notes.stylesheets).toEqual(['../styles/book.css', 'https://cdn.example.com/remote.css'])
  })

  it('解析书内图片、缺失占位、远程与 data 图片、svg 转换和独立图片 figure 包裹', () => {
    const resources = [
      'OEBPS/images/a.png',
      'OEBPS/images/图 1.png',
      'OEBPS/images/arc.png'
    ]
    const ctx = createCtx({ resources })
    const html = `
      <p><img src="../images/a.png" alt="A" width="100" height="50" srcset="a.png 2x" loading="lazy" decoding="async" usemap="#m" ismap longdesc="x"/></p>
      <p><img src="../images/%E5%9B%BE%201.png" alt="中文"/></p>
      <div>  <img src="../images/missing%20file.png" alt="缺"/>  </div>
      <p><img src="https://remote.example/x.png" alt="远程"/></p>
      <p><img src="data:image/png;base64,iVBORw0KGgo=" alt="data"/></p>
      <p><img src="javascript:alert(1)" alt="坏"/></p>
      <svg viewBox="0 0 10 10"><image xlink:href="../images/arc.png" width="10" height="20"/></svg>
      <svg viewBox="0 0 10 10"><image href="../images/a.png"/><image href="../images/arc.png"/></svg>
      <figure><img src="../images/a.png" alt="已有图"/><figcaption>图注</figcaption></figure>
    `
    const { html: out, notes } = sanitizeChapterHtml(html, ctx)

    // 有效图片改写为 typepage:// 并保留 alt/width/height，去掉多余属性
    expect(out).toContain(
      '<figure class="tp-figure"><img src="typepage://book/book1/OEBPS/images/a.png" alt="A" width="100" height="50"></figure>'
    )
    expect(out).not.toContain('srcset')
    expect(out).not.toContain('loading')
    expect(out).not.toContain('decoding')
    expect(out).not.toContain('usemap')
    expect(out).not.toContain('ismap')
    expect(out).not.toContain('longdesc')

    // 百分号编码与中文空格路径
    expect(out).toContain(
      'src="typepage://book/book1/OEBPS/images/%E5%9B%BE%201.png"'
    )

    // 缺失图片 → 占位 span（原来的 div 现在包含文字，不再包成 figure）
    expect(out).toContain(
      '<span class="tp-missing" data-tp-href="../images/missing%20file.png">图片缺失：missing file.png</span>'
    )
    expect(notes.missingImages).toBe(1)

    // 远程图片 → 占位 span；javascript 图片直接丢弃
    expect(out).toContain(
      '<span class="tp-missing" data-tp-href="https://remote.example/x.png">外部图片已移除</span>'
    )
    expect(notes.removedRemote).toBe(1)
    expect(out).not.toContain('javascript:')

    // data:image 保留
    expect(out).toContain('src="data:image/png;base64,iVBORw0KGgo="')

    // svg：单图转 img（后续由 img 逻辑解析为 typepage://），多图丢弃
    expect(out).toContain('src="typepage://book/book1/OEBPS/images/arc.png"')
    expect(out).not.toContain('<svg')
    expect(out).not.toContain('<image')
    // 多图 svg 丢弃 + javascript 图片丢弃
    expect(notes.droppedElements).toBe(2)

    // 已有 figure 不动
    expect(out).toContain('<figure><img src="typepage://book/book1/OEBPS/images/a.png" alt="已有图"')
    expect(out).toContain('<figcaption>图注</figcaption>')
    // 恰好 4 个 figure：p1、p2、data、已有 figure（data 图片独立成图）
    expect((out.match(/<figure/g) ?? []).length).toBe(4)
  })

  it('改写 id、name 锚点、章内片段、跨章链接与外部链接', () => {
    const knownIds = new Set<string>()
    const links: Record<string, number> = {
      'OEBPS/text/ch2.xhtml': 2,
      'OEBPS/text/ch3.xhtml': 3
    }
    const ctx = createCtx({
      chapterIndex: 2,
      docPath: 'OEBPS/text/ch2.xhtml',
      links,
      knownIds
    })
    const html = `
      <p id="sec1">A</p>
      <p id="sec 1">B</p>
      <a name="anchor1"></a>
      <a href="#sec1">ok</a>
      <a href="#missing">no</a>
      <a href="#anchor1">name</a>
      <a href="ch3.xhtml#part">cross</a>
      <a href="ch3.xhtml">cross2</a>
      <a href="other.xhtml">no spine</a>
      <a href="https://example.com" target="_blank" download ping="https://x">ext</a>
      <a href="mailto:a@b.com">mail</a>
      <a href="javascript:alert(1)">bad</a>
      <a href="//evil.example/x">proto</a>
    `
    const { html: out } = sanitizeChapterHtml(html, ctx)

    expect(knownIds.has('sec1')).toBe(true)
    expect(knownIds.has('sec 1')).toBe(true)
    expect(knownIds.has('anchor1')).toBe(true)

    expect(out).toContain('id="tp-ch-2--sec1"')
    expect(out).toContain('id="tp-ch-2--sec 1"')
    expect(out).toContain('<a id="tp-ch-2--anchor1"></a>')
    expect(out).not.toContain('name="anchor1"')

    expect(out).toContain('<a href="#tp-ch-2--sec1">ok</a>')
    expect(out).toContain('<a>no</a>')
    expect(out).toContain('<a href="#tp-ch-2--anchor1">name</a>')
    expect(out).toContain('<a href="#tp-ch-3--part">cross</a>')
    expect(out).toContain('<a href="#tp-ch-3">cross2</a>')
    expect(out).toContain('<a>no spine</a>')

    expect(out).toContain(
      '<a href="https://example.com" rel="noreferrer noopener" data-tp-external="1">ext</a>'
    )
    expect(out).toContain(
      '<a href="mailto:a@b.com" rel="noreferrer noopener" data-tp-external="1">mail</a>'
    )
    expect(out).not.toContain('target=')
    expect(out).not.toContain('download')
    expect(out).not.toContain('ping=')
    expect(out).toContain('<a>bad</a>')
    expect(out).toContain('<a>proto</a>')
    expect(out).not.toContain('evil.example')
  })

  it('跨章重复 id 改写后不冲突', () => {
    const first = sanitizeChapterHtml('<p id="sec">A</p><a href="#sec">go</a>', createCtx({ chapterIndex: 0 }))
    const second = sanitizeChapterHtml('<p id="sec">B</p><a href="#sec">go</a>', createCtx({ chapterIndex: 1 }))
    expect(first.html).toContain('id="tp-ch-0--sec"')
    expect(first.html).toContain('href="#tp-ch-0--sec"')
    expect(second.html).toContain('id="tp-ch-1--sec"')
    expect(second.html).toContain('href="#tp-ch-1--sec"')
  })

  it('标签映射、允许的属性与 MathML 子集', () => {
    const html = `
      <strike>删</strike><tt>等</tt><center>中</center>
      <font color="red">字</font><big>大</big><acronym title="x">缩写</acronym><noframes>降级</noframes>
      <p lang="zh" dir="ltr" title="提示" class="c" id="p1">文<rt>注</rt></p>
      <details open><summary>摘</summary><p>内容</p></details>
      <ol start="3" reversed type="a"><li value="5">项</li></ol>
      <time datetime="2020-01-01">日</time>
      <table><colgroup span="2"><col span="1"/></colgroup><tr><th rowspan="2">头</th></tr></table>
      <math><mrow><mi>x</mi><mo>+</mo><mn>1</mn><mfrac><msup><mi>a</mi><mn>2</mn></msup><mn>3</mn></mfrac></mrow></math>
      <!-- 注释 -->
      <p><bdi>bid</bdi><wbr/><ruby>汉<rp>(</rp><rt>han</rt><rp>)</rp></ruby></p>
    `
    const { html: out } = sanitizeChapterHtml(html, createCtx())

    expect(out).toContain('<s>删</s><code>等</code><div>中</div>')
    expect(out).toContain('字大缩写降级')
    expect(out).not.toContain('<font')
    expect(out).not.toContain('<big')
    expect(out).not.toContain('<acronym')
    expect(out).not.toContain('<noframes')
    expect(out).toContain('<p lang="zh" dir="ltr" title="提示" class="c" id="tp-ch-0--p1">文<rt>注</rt></p>')
    expect(out).toContain('<details open><summary>摘</summary><p>内容</p></details>')
    expect(out).toContain('<ol start="3" reversed type="a"><li value="5">项</li></ol>')
    expect(out).toContain('<time datetime="2020-01-01">日</time>')
    expect(out).toContain('<colgroup span="2"><col span="1" /></colgroup>')
    expect(out).toContain('<th rowspan="2">头</th>')
    expect(out).toContain('<math><mrow><mi>x</mi><mo>+</mo><mn>1</mn><mfrac><msup><mi>a</mi><mn>2</mn></msup><mn>3</mn></mfrac></mrow></math>')
    expect(out).toContain('<ruby>汉<rp>(</rp><rt>han</rt><rp>)</rp></ruby>')
    expect(out).not.toContain('<!--')
    expect(out).not.toContain('font')
  })

  it('内联 style 声明清洗', () => {
    expect(sanitizeInlineStyle('color: red; position: fixed; background: url(a.png); font-weight: bold')).toBe(
      'color: red; font-weight: bold'
    )
    expect(sanitizeInlineStyle('width: expression(alert(1)); color: blue')).toBe('color: blue')
    expect(sanitizeInlineStyle('behavior: url(x.htc); -moz-binding: url(x.xml); color: green')).toBe('color: green')
    expect(sanitizeInlineStyle('background-image: url(javascript:alert(1))')).toBe('')
    expect(sanitizeInlineStyle('color: red !important')).toBe('color: red !important')
    expect(sanitizeInlineStyle('position: absolute; top: 0')).toBe('position: absolute; top: 0')
  })
})
