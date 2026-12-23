/**
 * 书内路径解析：把相对路径解析成以书根目录为基准的规范路径。
 * 全程在内存中处理，路径不会落到磁盘，因此越界路径直接拒绝即可。
 */

/** 去掉查询串与片段，并做百分号解码 */
export function decodeHref(href: string): string {
  const cut = href.split('#')[0]?.split('?')[0] ?? ''
  try {
    return decodeURIComponent(cut)
  } catch {
    return cut
  }
}

export function hrefFragment(href: string): string | undefined {
  const hash = href.indexOf('#')
  if (hash < 0) return undefined
  const fragment = href.slice(hash + 1)
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

export function dirName(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}

/**
 * 以 baseFile 所在目录为基准解析相对路径。
 * 返回以 / 分隔的规范路径；越过书根目录时返回 null。
 */
export function resolveBookPath(baseFile: string, relative: string): string | null {
  if (!relative) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(relative)) return null // 带协议的绝对地址
  if (relative.startsWith('//')) return null
  const decoded = decodeHref(relative).replace(/\\/g, '/')
  const baseDir = dirName(baseFile)
  const stack: string[] = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(part)
  }
  const path = stack.join('/')
  if (!path || path.includes('\u0000')) return null
  return path
}

/** 是否为远程或协议地址（http、https、data、blob、javascript 等） */
export function isExternalUrl(url: string): boolean {
  const trimmed = url.trim()
  if (trimmed.startsWith('//')) return true
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
}

/** 把书内路径编码成 typepage://book/<bookId>/<path> 形式，保留斜杠 */
export function toResourceUrl(bookId: string, path: string): string {
  const encoded = path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `typepage://book/${encodeURIComponent(bookId)}/${encoded}`
}
