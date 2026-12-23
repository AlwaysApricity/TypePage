/**
 * TXT 字节流的编码探测与解码。
 * 只依赖 Node 内置的 TextDecoder（utf-8 / gb18030 / utf-16le / utf-16be），可在 vitest 的 Node 环境直接运行。
 */

export type DetectedEncoding = 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be'

/** 严格按 UTF-8 解码是否成功（不产生替换字符） */
export function canDecodeUtf8Strict(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

/**
 * 通过 NUL 字节占比与位序判断无 BOM 的 UTF-16。
 * 以 1 开始计数：UTF-16LE 的 ASCII 高位 0x00 落在第 2、4…位（下标 1、3…），UTF-16BE 落在第 1、3…位（下标 0、2…）。
 */
function detectUtf16ByNul(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const len = bytes.length
  if (len < 2) return null
  let nulCount = 0
  let nulAtEvenIndex = 0
  let nulAtOddIndex = 0
  for (let i = 0; i < len; i++) {
    if (bytes[i] === 0) {
      nulCount++
      if (i % 2 === 0) nulAtEvenIndex++
      else nulAtOddIndex++
    }
  }
  if (nulCount === 0 || nulCount / len < 0.2) return null
  if (nulAtOddIndex >= nulCount * 0.8) return 'utf-16le'
  if (nulAtEvenIndex >= nulCount * 0.8) return 'utf-16be'
  return null
}

export function detectEncoding(bytes: Uint8Array): { encoding: DetectedEncoding; confident: boolean; hasBom: boolean } {
  // 1. BOM 优先
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8', confident: true, hasBom: true }
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: 'utf-16le', confident: true, hasBom: true }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: 'utf-16be', confident: true, hasBom: true }
  }

  // 2. 无 BOM 的 UTF-16：NUL 本身是合法 UTF-8，因此必须先于严格 UTF-8 判断，否则纯英文 UTF-16 会被误判为 UTF-8
  const utf16 = detectUtf16ByNul(bytes)
  if (utf16 !== null) {
    return { encoding: utf16, confident: true, hasBom: false }
  }

  // 3. 严格 UTF-8 解码成功 → UTF-8
  if (canDecodeUtf8Strict(bytes)) {
    let nonAscii = 0
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i]! >= 0x80) nonAscii++
    }
    // 纯 ASCII 或非 ASCII 字节足够多时可信；1–15 个非 ASCII 字节太短，可能是 GB18030 的偶然合法序列
    const confident = nonAscii === 0 || nonAscii >= 16
    return { encoding: 'utf-8', confident, hasBom: false }
  }

  // 4. 其余按 GB18030 处理，用替换字符与控制字符占比评估置信度
  const text = new TextDecoder('gb18030').decode(bytes)
  let badCount = 0
  let controlCount = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd) {
      badCount++
    } else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      controlCount++
    }
  }
  const total = text.length
  const confident = total === 0 || (badCount / total <= 0.05 && controlCount / total <= 0.02)
  return { encoding: 'gb18030', confident, hasBom: false }
}

/** 按指定编码解码文本：去掉开头的 BOM 与所有 NUL 字符 */
export function decodeText(bytes: Uint8Array, encoding: DetectedEncoding): string {
  let text = new TextDecoder(encoding).decode(bytes)
  while (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1)
  }
  return text.replace(/\u0000/g, '')
}
