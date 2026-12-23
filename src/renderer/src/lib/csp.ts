/**
 * 页面级 CSP。
 * 正式包里用一次性 nonce 允许「快速预览」iframe 里那段可信脚本；开发时 Vite 需要内联脚本，放宽为 unsafe-inline。
 * 书籍内容只出现在 sandbox iframe 与隔离的排版窗口里，不会进入这个页面的 DOM。
 */
export function installCsp(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const dev = import.meta.env.DEV
  const scriptSrc = dev ? "'self' 'unsafe-inline' 'unsafe-eval'" : `'self' 'nonce-${nonce}'`
  const connectSrc = dev ? "'self' ws: http://localhost:* http://127.0.0.1:*" : "'self'"
  const content = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: typepage:",
    "font-src 'self' data: typepage:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
  const meta = document.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  meta.content = content
  document.head.prepend(meta)
  return nonce
}
