import { describe, expect, it } from 'vitest'
import postcss from 'postcss'
import { scopeChapterCss } from '../../src/main/books/css-scope'

function createCtx(
  chapterIndex = 0,
  cssPath = 'OEBPS/styles/book.css',
  resources: string[] = []
): {
  chapterIndex: number
  cssPath: string
  resolveResource: (path: string) => string | null
} {
  const available = new Set(resources)
  return {
    chapterIndex,
    cssPath,
    resolveResource: (path) => {
      if (!available.has(path)) return null
      const encoded = path
        .split('/')
        .map((segment) => encodeURIComponent(segment))
        .join('/')
      return `typepage://book/b1/${encoded}`
    }
  }
}

describe('scopeChapterCss', () => {
  it('把规则包进 @scope，改写 html/body/:root、id 与 [id="x"]，丢弃 :host', () => {
    const css = `
      @charset "utf-8";
      @namespace url(http://www.w3.org/1999/xhtml);
      html { color: black; }
      body { font-weight: bold; }
      :root { margin: 0; }
      body p, div#intro, [id="note"] { color: red; }
      #sec\\ 1 { color: blue; }
      :host { display: none; }
      :host(.x) { color: red; }
      .ok, :host-context(.theme) { color: red; }
      .keep { color: green; }
    `
    const result = scopeChapterCss(css, createCtx(0))

    expect(result.kept).toContain('@scope (.tp-ch[data-ch="0"]) {')
    expect(result.kept).not.toContain('@charset')
    expect(result.kept).not.toContain('@namespace')
    expect(result.kept).not.toContain('html')
    expect(result.kept).not.toContain('body')
    expect(result.kept).not.toContain(':root')
    expect(result.kept).not.toContain(':host')
    expect(result.kept).not.toContain('display: none')

    expect(result.kept).toContain(':scope {')
    expect(result.kept).toContain(':scope p')
    expect(result.kept).toContain('#tp-ch-0--intro')
    expect(result.kept).toContain('[id="tp-ch-0--note"]')
    expect(result.kept).toContain('#tp-ch-0--sec\\ 1')
    expect(result.kept).toContain('.keep')
    expect(result.kept).not.toContain('.ok')
    // charset + namespace + 两个 :host 规则
    expect(result.droppedRules).toBeGreaterThanOrEqual(4)
  })

  it('删除 @import/@font-face/@page，展开 @media print/all，丢弃 screen，保留 @supports', () => {
    const css = `
      @import url("other.css");
      @font-face { font-family: X; src: url(x.woff); }
      @page { margin: 2cm; }
      @media print { body { color: black; } }
      @media all { .all { display: block; } }
      @media screen { .screen { display: none; } }
      @supports (display: grid) { .grid { display: grid; } }
    `
    const result = scopeChapterCss(css, createCtx(0))

    expect(result.kept).not.toContain('@import')
    expect(result.kept).not.toContain('@font-face')
    expect(result.kept).not.toContain('@page')
    expect(result.kept).not.toContain('.screen')
    expect(result.kept).not.toContain('display: none')

    // print 展开后 body 规则进入 @scope
    expect(result.kept).toContain(`@scope (.tp-ch[data-ch="0"]) {`)
    expect(result.kept).toContain('color: black')
    expect(result.kept).toContain(':scope {')
    expect(result.kept).toContain('.all')
    expect(result.kept).toContain('display: block')

    // @supports 保留在 @scope 之外
    expect(result.kept).toContain('@supports (display: grid)')
    expect(result.kept).toContain('.grid')
    expect(result.kept).toContain('display: grid')
    expect(result.kept.indexOf('@scope')).toBeLessThan(result.kept.indexOf('@supports'))

    expect(result.droppedRules).toBe(4)
  })

  it('@keyframes 改名并同步 animation / animation-name，且位于 @scope 之外', () => {
    const css = `
      @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      @-webkit-keyframes fade { 0% { opacity: 0; } 100% { opacity: 1; } }
      .spin { animation: spin 1.5s ease-in-out infinite; animation-name: spin, fade; -webkit-animation: fade 1s linear; }
      .box { animation: 2s cubic-bezier(0.1, 0.2, 0.3, 1) spin, fade 1s; }
    `
    const result = scopeChapterCss(css, createCtx(4))

    expect(result.kept).toContain('@keyframes tp-ch-4-spin')
    expect(result.kept).toContain('@-webkit-keyframes tp-ch-4-fade')
    expect(result.kept).not.toContain('@keyframes spin')
    expect(result.kept).toContain('animation: tp-ch-4-spin 1.5s ease-in-out infinite')
    expect(result.kept).toContain('animation-name: tp-ch-4-spin, tp-ch-4-fade')
    expect(result.kept).toContain('-webkit-animation: tp-ch-4-fade 1s linear')
    expect(result.kept).toMatch(
      /animation:\s*2s cubic-bezier\(0\.1, 0\.2, 0\.3, 1\) tp-ch-4-spin, tp-ch-4-fade 1s/
    )

    // @keyframes 是顶层节点（@scope 之外），@scope 内部不含 @keyframes
    const root = postcss.parse(result.kept)
    const topLevel = root.nodes.map((node) => (node.type === 'atrule' ? node.name : node.type))
    expect(topLevel).toContain('scope')
    expect(topLevel).toContain('keyframes')
    expect(topLevel).toContain('-webkit-keyframes')
    const scopeNode = root.nodes.find((node) => node.type === 'atrule' && node.name === 'scope')
    expect(scopeNode?.toString() ?? '').not.toContain('@keyframes')
  })

  it('清洗危险声明并改写 url() 资源引用', () => {
    const resources = ['OEBPS/images/a.png', 'OEBPS/images/中 文.png']
    const css = `
      .a {
        background-image: url("../images/a.png");
        background: url("../images/a.png") no-repeat, url("data:image/png;base64,AAAA") center;
        list-style-image: url("../images/missing.png");
        border-image-source: url("https://remote.example/x.png");
        width: expression(alert(1));
        color: blue;
        behavior: url(x.htc);
        -moz-binding: url(x.xml);
        background-image: url("javascript:alert(1)");
        cursor: url("//evil.example/c.cur"), auto;
      }
      .b { background-image: url("../images/%E4%B8%AD%20%E6%96%87.png"); }
    `
    const result = scopeChapterCss(css, createCtx(0, 'OEBPS/styles/book.css', resources))

    expect(result.kept).toContain('url("typepage://book/b1/OEBPS/images/a.png")')
    expect(result.kept).toContain('no-repeat')
    expect(result.kept).toContain('url("data:image/png;base64,AAAA") center')
    expect(result.kept).toContain(
      'url("typepage://book/b1/OEBPS/images/%E4%B8%AD%20%E6%96%87.png")'
    )
    expect(result.kept).toContain('color: blue')

    expect(result.kept).not.toContain('missing.png')
    expect(result.kept).not.toContain('remote.example')
    expect(result.kept).not.toContain('expression')
    expect(result.kept).not.toContain('javascript:')
    expect(result.kept).not.toContain('behavior')
    expect(result.kept).not.toContain('-moz-binding')
    expect(result.kept).not.toContain('evil.example')
    expect(result.kept).not.toContain('list-style-image')
    expect(result.kept).not.toContain('border-image-source')
    expect(result.kept).not.toContain('width:')
    expect(result.kept).not.toContain('cursor')
  })

  it('unified 删除字体、行距、颜色、对齐、缩进与 margin 等冲突属性，保留字重等结构样式', () => {
    const css = `
      p {
        font: 12pt/1.5 serif;
        font-family: "Songti";
        font-size: 12pt;
        font-stretch: condensed;
        line-height: 1.5;
        letter-spacing: 0.1em;
        word-spacing: 2px;
        color: #333;
        background-color: #fff;
        text-align: justify;
        text-indent: 2em;
        text-justify: inter-ideograph;
        margin: 0 auto;
        margin-top: 1em;
        margin-right: 0;
        margin-bottom: 1em;
        margin-left: 0;
        margin-block: 1em;
        margin-block-start: 1em;
        margin-block-end: 1em;
        margin-inline: 0;
        margin-inline-start: 0;
        margin-inline-end: 0;
        text-size-adjust: none;
        -webkit-text-size-adjust: 100%;
        text-autospace: normal;
        text-spacing-trim: space-all;
        font-weight: 700;
        font-style: italic;
        text-decoration: underline;
        vertical-align: super;
        display: block;
        break-inside: avoid;
        page-break-after: always;
        orphans: 2;
        widows: 2;
        width: 80%;
        max-width: 100%;
        border: 1px solid #333;
        list-style: square;
        white-space: pre-wrap;
      }
    `
    const result = scopeChapterCss(css, createCtx(1))

    expect(result.kept).toContain('color: #333')
    expect(result.kept).toContain('font-size: 12pt')
    expect(result.kept).toContain('line-height: 1.5')
    expect(result.kept).toContain('margin: 0 auto')
    expect(result.kept).toContain('text-indent: 2em')

    // unified 中冲突属性全部消失
    for (const forbidden of [
      'font: 12pt',
      'font-family',
      'font-size',
      'font-stretch',
      'line-height',
      'letter-spacing',
      'word-spacing',
      'color: #333',
      'background-color',
      'text-align',
      'text-indent',
      'text-justify',
      'text-size-adjust',
      '-webkit-text-size-adjust',
      'text-autospace',
      'text-spacing-trim',
      'margin'
    ]) {
      expect(result.unified).not.toContain(forbidden)
    }
    expect(result.unified).not.toMatch(/(^|[;{\s])font\s*:/)

    // 结构样式保留
    for (const keptProp of [
      'font-weight: 700',
      'font-style: italic',
      'text-decoration: underline',
      'vertical-align: super',
      'display: block',
      'break-inside: avoid',
      'page-break-after: always',
      'orphans: 2',
      'widows: 2',
      'width: 80%',
      'max-width: 100%',
      'border: 1px solid #333',
      'list-style: square',
      'white-space: pre-wrap'
    ]) {
      expect(result.unified).toContain(keptProp)
    }
    expect(result.unified).toContain('@scope (.tp-ch[data-ch="1"]) {')
  })

  it('选择器列表里非法选择器只删那一个', () => {
    const css = `.a, div[=x], .b { color: red; } .only-ok { color: blue; }`
    const result = scopeChapterCss(css, createCtx(0))
    expect(result.kept).toContain('.a')
    expect(result.kept).toContain('.b')
    expect(result.kept).not.toContain('=x')
    expect(result.kept).toContain('.only-ok')
    expect(result.droppedRules).toBe(1)
  })

  it('CSS 解析失败时返回空串并给出 note', () => {
    const result = scopeChapterCss('}}} not valid {', createCtx(0))
    expect(result.kept).toBe('')
    expect(result.unified).toBe('')
    expect(result.droppedRules).toBeGreaterThanOrEqual(1)
    expect(result.notes.length).toBeGreaterThan(0)
    expect(result.notes.join(' ')).toContain('无法解析')
  })

  it('单份 CSS 超过 1 MB 时直接丢弃并给出 note', () => {
    const huge = 'a { color: red; }\n' + '/*' + 'x'.repeat(1024 * 1024) + '*/'
    const result = scopeChapterCss(huge, createCtx(0))
    expect(result.kept).toBe('')
    expect(result.unified).toBe('')
    expect(result.notes.join(' ')).toContain('1 MB')
  })
})
