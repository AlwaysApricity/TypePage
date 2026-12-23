import type { BookMetadata, ChapterContent, FontInfo, SettingsState } from '../types'
import { designedCover } from './cover'
import { buildStylesheet } from './css'

const KEEP_INLINE = /^(font-weight|font-style|font-variant[a-z-]*|text-decoration[a-z-]*|vertical-align|text-transform)$/i

/** 统一排版：去掉内联样式里与版式冲突的声明，只保留粗细、斜体、上下标等语义 */
export function unifyInlineStyles(html: string): string {
  return html.replace(/\sstyle="([^"]*)"/gi, (_match, value: string) => {
    const kept = value
      .split(';')
      .map((decl) => decl.trim())
      .filter((decl) => {
        const colon = decl.indexOf(':')
        return colon > 0 && KEEP_INLINE.test(decl.slice(0, colon).trim())
      })
      .join(';')
    return kept ? ` style="${kept}"` : ''
  })
}

export function chapterHtml(chapter: ChapterContent, unify: boolean): string {
  return unify ? unifyInlineStyles(chapter.html) : chapter.html
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 文档语言：中文、日文、韩文内容让 Chromium 把引号、破折号等交给 CJK 字体 */
export function documentLang(language?: string): string {
  const lang = (language ?? '').trim().toLowerCase()
  if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(lang)) return lang === 'zh' ? 'zh-CN' : lang
  return 'zh-CN'
}

export interface FontCheck {
  role: string
  family: string
}

export interface TypesetDocumentInput {
  metadata: BookMetadata
  chapters: readonly ChapterContent[]
  settings: SettingsState
  userFonts: readonly FontInfo[]
  nonce: string
  /** slot：正文文档里的封面占位页；full：单独的封面文档；none：不显示封面 */
  cover: 'slot' | 'full' | 'none'
  coverUrl?: string
  fontsToVerify?: FontCheck[]
}

const TYPESET_SCRIPT = (fonts: FontCheck[]) => `
(function(){
  var st = (window.__tp = { ready:false, missingImages:[], fonts:[], error:null });
  var fonts = ${JSON.stringify(fonts).replaceAll('<', '\\u003c')};
  function checkFont(family){
    try {
      var ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return true;
      var sample = '排版 Typography 123';
      function w(ff){ ctx.font = '40px ' + ff; return ctx.measureText(sample).width; }
      var m1 = w('monospace'), s1 = w('serif');
      var m2 = w('"' + family + '", monospace'), s2 = w('"' + family + '", serif');
      return Math.abs(m1 - m2) > 0.01 || Math.abs(s1 - s2) > 0.01;
    } catch (e) { return true; }
  }
  function run(){
    var decodes = [];
    var waits = Array.prototype.map.call(document.images, function(img){
      return new Promise(function(res){
        function fin(ok){
          if (!ok) st.missingImages.push(img.getAttribute('data-tp-src') || img.currentSrc || img.src);
          else if (img.decode) decodes.push(img.decode().catch(function(){}));
          res();
        }
        if (img.complete) { fin(img.naturalWidth > 0); return; }
        img.addEventListener('load', function(){ fin(true); }, { once:true });
        img.addEventListener('error', function(){ fin(false); }, { once:true });
      });
    });
    Promise.all(waits).then(function(){ return Promise.all(decodes); }).then(function(){ return document.fonts.ready; }).then(function(){
      st.fonts = fonts.map(function(f){ return { role: f.role, family: f.family, applied: checkFont(f.family) }; });
      st.ready = true;
    }).catch(function(e){ st.error = String(e); st.ready = true; });
  }
  if (document.readyState === 'complete') run(); else window.addEventListener('load', run);
})();`

function coverSection(metadata: BookMetadata, coverUrl: string | undefined): string {
  if (coverUrl) return `<section class="tp-cover"><img src="${escapeHtml(coverUrl)}" alt=""></section>`
  if (metadata.coverTheme) return `<section class="tp-cover">${designedCover(metadata)}</section>`
  const author = metadata.author ? `<p class="tp-cover-author">${escapeHtml(metadata.author)}</p>` : ''
  return `<section class="tp-cover"><div class="tp-cover-text"><p class="tp-cover-title">${escapeHtml(metadata.title || '未命名')}</p><div class="tp-cover-rule"></div>${author}</div></section>`
}

/**
 * 生成隐藏排版窗口加载的完整 HTML 文档。
 * 内容只来自已清洗的章节 HTML；脚本仅有一段带 nonce 的就绪检测，书内脚本不会进入。
 */
export function buildTypesetDocument(input: TypesetDocumentInput): string {
  const { settings, metadata } = input
  const unify = settings.values.style.strategy === 'unify'
  const css = buildStylesheet({
    settings,
    chapters: input.cover === 'full' ? [] : input.chapters,
    userFonts: input.userFonts,
    mode: 'print',
    cover: input.cover
  })
  const csp = `default-src 'none'; img-src typepage: data:; style-src 'unsafe-inline'; font-src typepage:; script-src 'nonce-${input.nonce}'; form-action 'none'; base-uri 'none'`
  let body: string
  if (input.cover === 'full') {
    body = coverSection(metadata, input.coverUrl)
  } else {
    const slot = input.cover === 'slot' ? '<section class="tp-cover tp-cover-slot"></section>' : ''
    body = `<div class="tp-doc">${slot}${input.chapters.map((ch) => chapterHtml(ch, unify)).join('')}</div>`
  }
  return `<!doctype html>
<html lang="${documentLang(metadata.language)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escapeHtml(metadata.title || 'TypePage')}</title>
<style>
${css}
</style>
</head>
<body>
${body}
<script nonce="${input.nonce}">${TYPESET_SCRIPT(input.fontsToVerify ?? [])}</script>
</body>
</html>`
}

export interface QuickDocumentInput {
  chapter: ChapterContent
  settings: SettingsState
  userFonts: readonly FontInfo[]
  nonce: string
  language?: string
}

const QUICK_SCRIPT = `
(function(){
  var BLOCK = '.tp-doc p,.tp-doc h1,.tp-doc h2,.tp-doc h3,.tp-doc h4,.tp-doc h5,.tp-doc h6,.tp-doc li,.tp-doc figure,.tp-doc table,.tp-doc pre,.tp-doc hr,.tp-doc .tp-missing';
  var blocks = null;
  var hit = null, oldColor = '';
  function list(){
    if (!blocks) blocks = Array.prototype.slice.call(document.querySelectorAll(BLOCK)).filter(function(el){ return !el.querySelector(BLOCK); });
    return blocks;
  }
  function textOf(el){ return (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40); }
  function reportSize(){ parent.postMessage({ type:'tp:size', height: Math.ceil(document.body.getBoundingClientRect().height) }, '*'); }
  function anchorAt(y){
    var l = list();
    for (var i = 0; i < l.length; i++) {
      var r = l[i].getBoundingClientRect();
      if (r.bottom > y + 4) return { i:i, t:textOf(l[i]), top:r.top, height:r.height, ratio: r.height > 0 ? Math.max(0, Math.min(1, (y - r.top) / r.height)) : 0 };
    }
    return null;
  }
  function restore(a){
    var l = list();
    var el = null;
    if (a && a.t) {
      var best = -1;
      for (var i = 0; i < l.length; i++) {
        if (textOf(l[i]) === a.t && (best < 0 || Math.abs(i - a.i) < Math.abs(best - a.i))) best = i;
      }
      if (best >= 0) el = l[best];
    }
    if (!el && a && typeof a.i === 'number') el = l[Math.min(a.i, l.length - 1)];
    if (!el) { parent.postMessage({ type:'tp:restored', y:null }, '*'); return; }
    var r = el.getBoundingClientRect();
    parent.postMessage({ type:'tp:restored', y: r.top + (a && a.height ? r.height * (a.ratio || 0) : 0) }, '*');
  }
  window.addEventListener('message', function(e){
    var d = e.data || {};
    if (hit && (d.type === 'tp:find' || d.type === 'tp:scrollTo')) {
      hit.style.backgroundColor = oldColor;
      hit = null;
    }
    if (d.type === 'tp:probe') parent.postMessage({ type:'tp:anchor', anchor: anchorAt(d.y) }, '*');
    else if (d.type === 'tp:restore') restore(d.anchor);
    else if (d.type === 'tp:find') {
      var needle = String(d.text || '').toLowerCase();
      var blocksToSearch = list();
      for (var i = 0; i < blocksToSearch.length; i++) {
        var node = blocksToSearch[i];
        if (node.textContent.replace(/\\s+/g, ' ').toLowerCase().indexOf(needle) < 0) continue;
        hit = node;
        oldColor = node.style.backgroundColor;
        node.style.backgroundColor = '#ffe09b80';
        parent.postMessage({ type:'tp:scrolled', y: node.getBoundingClientRect().top - 40 }, '*');
        return;
      }
      parent.postMessage({ type:'tp:scrolled', y:0 }, '*');
    }
    else if (d.type === 'tp:scrollTo') {
      var t = d.id ? document.getElementById(d.id) : null;
      if (!t && d.id) t = list()[0] || null;
      parent.postMessage({ type:'tp:scrolled', y: t ? t.getBoundingClientRect().top - 8 : null }, '*');
    }
  });
  document.addEventListener('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) === '#') {
      var target = document.getElementById(href.slice(1));
      if (target) { e.preventDefault(); target.scrollIntoView(); }
      return;
    }
    e.preventDefault();
  }, true);
  function init(){ reportSize(); parent.postMessage({ type:'tp:ready' }, '*'); }
  if (document.readyState === 'complete') init(); else window.addEventListener('load', init);
  if (window.ResizeObserver) new ResizeObserver(reportSize).observe(document.body);
  Array.prototype.forEach.call(document.images, function(img){ img.addEventListener('load', reportSize); img.addEventListener('error', reportSize); });
})();`

/**
 * 生成快速预览 iframe 的 srcdoc。只含当前一章，样式与正式排版共用同一套生成逻辑。
 * iframe 使用 sandbox="allow-scripts" 的不透明源，书内脚本无法执行，外部请求被 CSP 拦截。
 */
export function buildQuickDocument(input: QuickDocumentInput): string {
  const { settings, chapter } = input
  const unify = settings.values.style.strategy === 'unify'
  const css = buildStylesheet({
    settings,
    chapters: [chapter],
    userFonts: input.userFonts,
    mode: 'quick',
    cover: 'none'
  })
  const csp = `default-src 'none'; img-src typepage: data:; style-src 'unsafe-inline'; font-src typepage:; script-src 'nonce-${input.nonce}'; form-action 'none'; base-uri 'none'`
  return `<!doctype html>
<html lang="${documentLang(input.language)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
${css}
</style>
</head>
<body>
<div class="tp-doc">${chapterHtml(chapter, unify)}</div>
<script nonce="${input.nonce}">${QUICK_SCRIPT}</script>
</body>
</html>`
}
