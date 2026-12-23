/** 同步的字符串哈希，用于生成缓存键；不用于安全目的。 */
export function hashString(input: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

/**
 * 同步的字节哈希（两个 32 位 FNV 变体），用于书籍内容指纹；不用于安全目的。
 * 对大文件也足够快：每 4 个字节做一次乘法。
 */
export function hashBytes(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  const len = bytes.length
  let i = 0
  for (; i + 3 < len; i += 4) {
    const v = bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24)
    h1 = Math.imul(h1 ^ v, 16777619)
    h2 = Math.imul(h2 ^ (v >>> 3), 2246822519)
  }
  for (; i < len; i++) {
    h1 = Math.imul(h1 ^ bytes[i]!, 16777619)
    h2 = Math.imul(h2 ^ bytes[i]!, 2246822519)
  }
  h1 ^= len
  h2 ^= len >>> 0
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

/** 稳定的 JSON 序列化：键按字典序排列，保证同一份设置得到同一个键 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`
}
