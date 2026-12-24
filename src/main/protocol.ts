import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { protocol } from 'electron'
import { getBook } from './books/registry'
import { getUserFontBytes } from './fonts'
import type { TypesetEngine } from './typeset/engine'

export const SCHEME = 'typepage'

/** 正式包的界面页面地址。用自定义协议而不是 file://，PDF.js 的 module worker 才能按同源加载 */
export const APP_URL = `${SCHEME}://app/index.html`

const RENDERER_ROOT = path.join(__dirname, '../renderer')

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf'
}

/** 在 app ready 之前登记自定义协议：需要被视为标准、安全的来源，并允许被 fetch 与跨源字体加载 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
    }
  ])
}

function notFound(): Response {
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}

function resourceResponse(body: Uint8Array, mime: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': mime,
      // 界面与预览 iframe 是不透明源，字体等资源需要显式允许跨源读取
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
    }
  })
}

/**
 * typepage:// 协议：
 * - app/<路径>：正式包的界面文件（只读，限制在 out/renderer 之内）
 * - typeset/<任务号>：隐藏排版窗口加载的整书 HTML（只在内存中，按随机任务号读取）
 * - book/<书籍号>/<书内路径>：书籍图片资源，只读
 * - font/<序号>：用户选择的本地字体文件
 */
export function registerProtocolHandlers(engine: Pick<TypesetEngine, 'getDocument'>): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const host = url.hostname
      const pathname = url.pathname.replace(/^\//, '')

      if (host === 'app') {
        const file = path.normalize(path.join(RENDERER_ROOT, decodeURIComponent(pathname) || 'index.html'))
        if (!file.startsWith(RENDERER_ROOT + path.sep)) return notFound()
        try {
          const body = await readFile(file)
          return new Response(body, {
            status: 200,
            headers: {
              'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff'
            }
          })
        } catch {
          return notFound()
        }
      }

      if (host === 'typeset') {
        const html = engine.getDocument(decodeURIComponent(pathname))
        if (!html) return notFound()
        return new Response(html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        })
      }

      if (host === 'book') {
        const segments = pathname.split('/')
        const bookId = decodeURIComponent(segments.shift() ?? '')
        const resourcePath = segments.map(decodeURIComponent).join('/')
        const resource = getBook(bookId)?.resources.get(resourcePath)
        if (!resource) return notFound()
        return resourceResponse(resource.bytes, resource.mime)
      }

      if (host === 'font') {
        const font = await getUserFontBytes(`user:${decodeURIComponent(pathname)}`)
        if (!font) return notFound()
        return resourceResponse(font.bytes, font.mime)
      }

      return notFound()
    } catch (error) {
      console.error('[protocol] 处理失败', error)
      return notFound()
    }
  })
}
