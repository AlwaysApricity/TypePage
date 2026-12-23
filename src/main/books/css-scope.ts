import postcss, { type ChildNode, type Container, type Declaration, type Root } from 'postcss'
import selectorParser from 'postcss-selector-parser'
import { isExternalUrl, resolveBookPath } from '@shared/util/path'

export interface ScopeChapterCssContext {
  chapterIndex: number
  /** 该份 CSS 在书内的规范路径；内联 <style> 时为章节文档路径 */
  cssPath: string
  /** 书内资源是否存在：传入规范路径，返回 typepage:// 地址或 null */
  resolveResource: (path: string) => string | null
}

export interface ScopeChapterCssResult {
  /** 保留原书样式时使用（已包进 @scope） */
  kept: string
  /** 统一排版时使用（在 kept 基础上去掉冲突声明） */
  unified: string
  droppedRules: number
  notes: string[]
}

const MAX_CSS_BYTES = 1024 * 1024

/** 统一排版时需要移除的冲突属性（含 margin 的全部长短写法） */
const UNIFIED_DROP_PROPS = new Set([
  'font',
  'font-family',
  'font-size',
  'font-stretch',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'color',
  'background-color',
  'text-align',
  'text-indent',
  'text-justify',
  'text-size-adjust',
  '-webkit-text-size-adjust',
  'text-autospace',
  'text-spacing-trim'
])

const MARGIN_PROP_RE = /^margin(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/

const DANGEROUS_VALUE_RE = /expression\s*\(|javascript:|behavior|-moz-binding|progid:/i
const URL_RE = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)'"\s]*))\s*\)/gi
const HOST_RE = /:host(?:-context)?(?![-\w])/i

const DROP_AT_RULES = new Set(['import', 'charset', 'namespace', 'font-face', 'page'])

function cssEscapeIdent(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    const ch = value[i]!
    if (code === 0) {
      out += '\uFFFD'
      continue
    }
    if ((code >= 0x1 && code <= 0x1f) || code === 0x7f) {
      out += `\\${code.toString(16)} `
      continue
    }
    if (i === 0 && code >= 0x30 && code <= 0x39) {
      out += `\\${code.toString(16)} `
      continue
    }
    if (i === 1 && code >= 0x30 && code <= 0x39 && value.charCodeAt(0) === 0x2d) {
      out += `\\${code.toString(16)} `
      continue
    }
    if (i === 0 && code === 0x2d && value.length === 1) {
      out += `\\${code.toString(16)} `
      continue
    }
    if (
      code >= 0x80 ||
      code === 0x2d ||
      code === 0x5f ||
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    ) {
      out += ch
      continue
    }
    out += `\\${ch}`
  }
  return out
}

/** 按顶层分隔符拆分（忽略括号、方括号、引号内的分隔符） */
function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let escaped = false
  let start = 0
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') {
      if (depth > 0) depth--
    } else if (ch === separator && depth === 0) {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts
}

function splitWhitespaceTopLevel(input: string): string[] {
  const tokens: string[] = []
  let depth = 0
  let quote: string | null = null
  let escaped = false
  let current = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      current += ch
      escaped = true
      continue
    }
    if (quote) {
      current += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(' || ch === '[') {
      depth++
      current += ch
      continue
    }
    if (ch === ')' || ch === ']') {
      if (depth > 0) depth--
      current += ch
      continue
    }
    if (/\s/.test(ch) && depth === 0) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  return tokens
}

function unquoteToken(token: string): { name: string; quote: string | null } {
  const t = token.trim()
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    return { name: t.slice(1, -1), quote: t[0]! }
  }
  return { name: t, quote: null }
}

function rewriteAnimationValue(value: string, keyframeMap: Map<string, string>): string {
  if (keyframeMap.size === 0) return value
  let changed = false
  const parts = splitTopLevel(value, ',').map((part) => {
    const tokens = splitWhitespaceTopLevel(part)
    if (tokens.length === 0) return part.trim()
    let partChanged = false
    const next = tokens.map((token) => {
      const { name, quote } = unquoteToken(token)
      const mapped = keyframeMap.get(name)
      if (!mapped) return token
      partChanged = true
      return quote ? `${quote}${mapped}${quote}` : mapped
    })
    if (partChanged) changed = true
    return partChanged ? next.join(' ') : part.trim()
  })
  return changed ? parts.join(', ') : value
}

function rewriteSelectorList(
  selectorList: string,
  prefix: string
): { selector: string; dropped: number } {
  const kept: string[] = []
  let dropped = 0
  for (const rawPart of splitTopLevel(selectorList, ',')) {
    const part = rawPart.trim()
    if (!part) continue
    let ast
    try {
      ast = selectorParser().astSync(part)
    } catch {
      dropped++
      continue
    }
    try {
      ast.walk((node) => {
        if (node.type === 'tag') {
          const value = node.value.toLowerCase()
          if (value === 'html' || value === 'body') {
            node.replaceWith(selectorParser.pseudo({ value: ':scope' }))
          }
          return
        }
        if (node.type === 'pseudo') {
          if (node.value.toLowerCase() === ':root') {
            node.replaceWith(selectorParser.pseudo({ value: ':scope' }))
          }
          return
        }
        if (node.type === 'id') {
          const newId = prefix + node.value
          node.value = cssEscapeIdent(newId)
          const withRaws = node as unknown as { raws?: Record<string, unknown> }
          if (withRaws.raws) delete withRaws.raws.value
          return
        }
        if (node.type === 'attribute') {
          if (
            (node.attribute ?? '').toLowerCase() === 'id' &&
            node.operator === '=' &&
            typeof node.value === 'string' &&
            node.value !== ''
          ) {
            const quote = node.quoteMark ?? '"'
            const newValue = prefix + node.value
            const escaped = quote === '"' ? newValue.replace(/"/g, '\\"') : newValue.replace(/'/g, "\\'")
            node.value = newValue
            node.quoteMark = quote
            if (!node.raws) node.raws = {}
            node.raws.value = `${quote}${escaped}${quote}`
          }
        }
      })
    } catch {
      dropped++
      continue
    }
    const rewritten = ast.toString().trim()
    if (!rewritten) {
      dropped++
      continue
    }
    kept.push(rewritten)
  }
  return { selector: kept.join(', '), dropped }
}

function pruneEmpty(container: Container<ChildNode>): void {
  container.each((node) => {
    if (node.type === 'rule' || node.type === 'atrule') {
      pruneEmpty(node)
      const children = (node as RuleLike).nodes
      if (children && children.length === 0) node.remove()
    }
  })
}

// 仅用于 pruneEmpty 的结构类型，避免依赖额外类型导出
interface RuleLike {
  nodes?: ChildNode[]
}

/**
 * 清洗一份书内 CSS 并限定到某一章；同时产出「统一排版」用的去冲突版本。
 */
export function scopeChapterCss(css: string, ctx: ScopeChapterCssContext): ScopeChapterCssResult {
  const notes: string[] = []
  const overLimit =
    css.length > MAX_CSS_BYTES || new TextEncoder().encode(css).length > MAX_CSS_BYTES
  if (overLimit) {
    return { kept: '', unified: '', droppedRules: 0, notes: ['样式文件超过 1 MB，已忽略'] }
  }

  let parsedRoot: Root
  try {
    parsedRoot = postcss.parse(css)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return {
      kept: '',
      unified: '',
      droppedRules: 1,
      notes: [`样式无法解析，已忽略：${detail}`]
    }
  }

  if (parsedRoot.nodes.length === 0) {
    return { kept: '', unified: '', droppedRules: 0, notes }
  }

  const prefix = `tp-ch-${ctx.chapterIndex}--`
  const keyframePrefix = `tp-ch-${ctx.chapterIndex}-`
  const scopeSelector = `(.tp-ch[data-ch="${ctx.chapterIndex}"])`
  const keyframeMap = new Map<string, string>()

  // 第一遍：收集并改写 @keyframes 名称（声明里的引用可能在 keyframes 之前）
  parsedRoot.walkAtRules((atRule) => {
    const name = atRule.name.toLowerCase()
    if (name !== 'keyframes' && name !== '-webkit-keyframes') return
    const rawParams = atRule.params.trim()
    if (!rawParams) return
    const { name: keyframeName, quote } = unquoteToken(rawParams)
    if (!keyframeName) return
    const mapped = `${keyframePrefix}${keyframeName}`
    keyframeMap.set(keyframeName, mapped)
    atRule.params = quote ? `${quote}${mapped}${quote}` : mapped
    if (atRule.raws.params) delete atRule.raws.params
  })

  const sanitizeDecl = (decl: Declaration): boolean => {
    const propLower = decl.prop.toLowerCase()
    if (propLower === 'behavior' || propLower === '-moz-binding') return false
    let value = decl.value
    if (DANGEROUS_VALUE_RE.test(`${propLower}:${value}`)) return false

    if (
      propLower === 'animation' ||
      propLower === 'animation-name' ||
      propLower === '-webkit-animation' ||
      propLower === '-webkit-animation-name'
    ) {
      value = rewriteAnimationValue(value, keyframeMap)
    }

    let failed = false
    const replaced = value.replace(URL_RE, (match, dq?: string, sq?: string, uq?: string) => {
      const rawUrl = (dq ?? sq ?? uq ?? '').trim()
      if (!rawUrl) {
        failed = true
        return match
      }
      if (/^data:image\//i.test(rawUrl)) return match
      if (isExternalUrl(rawUrl)) {
        failed = true
        return match
      }
      const resolvedPath = resolveBookPath(ctx.cssPath, rawUrl)
      const resolvedUrl = resolvedPath ? ctx.resolveResource(resolvedPath) : null
      if (!resolvedUrl) {
        failed = true
        return match
      }
      return `url("${resolvedUrl.replace(/"/g, '\\"')}")`
    })
    if (failed) return false
    if (replaced !== decl.value) {
      decl.value = replaced
      if (decl.raws.value) delete decl.raws.value
    }
    return true
  }

  const droppedState = { count: 0 }

  const emitNodes = (
    nodes: ChildNode[],
    targetScoped: Root,
    targetOuter: Root
  ): void => {
    for (const node of nodes) {
      if (node.type === 'rule') {
        const rule = node
        if (HOST_RE.test(rule.selector)) {
          droppedState.count++
          continue
        }
        if (rule.selector.includes('&')) {
          // 不处理 CSS 嵌套，直接丢弃，避免作用域泄漏
          droppedState.count++
          continue
        }
        const { selector, dropped } = rewriteSelectorList(rule.selector, prefix)
        droppedState.count += dropped
        if (!selector) {
          droppedState.count++
          continue
        }
        if (selector !== rule.selector) {
          rule.selector = selector
          if (rule.raws.selector) delete rule.raws.selector
        }
        const toRemove: ChildNode[] = []
        rule.each((child) => {
          if (child.type !== 'decl') {
            toRemove.push(child)
            return
          }
          if (!sanitizeDecl(child)) toRemove.push(child)
        })
        for (const child of toRemove) child.remove()
        if (!rule.nodes || rule.nodes.length === 0) continue
        targetScoped.append(rule)
        continue
      }

      if (node.type === 'atrule') {
        const atRule = node
        const name = atRule.name.toLowerCase()

        if (DROP_AT_RULES.has(name)) {
          droppedState.count++
          continue
        }

        if (name === 'media') {
          const params = atRule.params.replace(/\s+/g, ' ').trim().toLowerCase()
          if (params === 'print' || params === 'all') {
            emitNodes([...(atRule.nodes ?? [])], targetScoped, targetOuter)
          } else {
            droppedState.count++
          }
          continue
        }

        if (name === 'supports') {
          const innerScoped = postcss.root()
          const innerOuter = postcss.root()
          emitNodes([...(atRule.nodes ?? [])], innerScoped, innerOuter)
          if (innerScoped.nodes.length === 0 && innerOuter.nodes.length === 0) continue
          const supports = postcss.atRule({ name: 'supports', params: atRule.params })
          if (innerScoped.nodes.length > 0) {
            const innerScope = postcss.atRule({ name: 'scope', params: scopeSelector })
            innerScope.append(innerScoped.nodes)
            supports.append(innerScope)
          }
          if (innerOuter.nodes.length > 0) supports.append(innerOuter.nodes)
          targetOuter.append(supports)
          continue
        }

        if (name === 'keyframes' || name === '-webkit-keyframes') {
          atRule.walkDecls((decl) => {
            if (!sanitizeDecl(decl)) decl.remove()
          })
          targetOuter.append(atRule)
          continue
        }

        // 其余 at-rule（@layer、@container、@viewport 等）首版不支持，整块丢弃
        droppedState.count++
        continue
      }
      // 注释与根级声明直接忽略
    }
  }

  const scopedRoot = postcss.root()
  const outerRoot = postcss.root()
  emitNodes([...parsedRoot.nodes], scopedRoot, outerRoot)

  const outputRoot = postcss.root()
  if (scopedRoot.nodes.length > 0) {
    const scopeAtRule = postcss.atRule({ name: 'scope', params: scopeSelector })
    scopeAtRule.append(scopedRoot.nodes)
    outputRoot.append(scopeAtRule)
  }
  if (outerRoot.nodes.length > 0) {
    outputRoot.append(outerRoot.nodes)
  }
  const kept = outputRoot.nodes.length > 0 ? outputRoot.toString().trim() : ''

  if (!kept) {
    return { kept: '', unified: '', droppedRules: droppedState.count, notes }
  }

  // unified：在 kept 基础上删除冲突声明
  const unifiedRoot = outputRoot.clone()
  unifiedRoot.walkDecls((decl) => {
    const prop = decl.prop.toLowerCase()
    if (UNIFIED_DROP_PROPS.has(prop) || MARGIN_PROP_RE.test(prop)) decl.remove()
  })
  pruneEmpty(unifiedRoot)
  const unified = unifiedRoot.nodes.length > 0 ? unifiedRoot.toString().trim() : ''

  return { kept, unified, droppedRules: droppedState.count, notes }
}
