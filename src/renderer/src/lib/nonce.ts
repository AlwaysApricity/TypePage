let nonce = ''

export function setCspNonce(value: string): void {
  nonce = value
}

/** 当前页面 CSP 的脚本 nonce；快速预览 iframe 里那段可信脚本要用它 */
export function getCspNonce(): string {
  return nonce
}
