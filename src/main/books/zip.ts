import { unzipSync } from 'fflate'
import { LIMITS } from '@shared/constants'
import { BookError } from './errors'

const TOO_LARGE_MESSAGE = '电子书体积超出首版上限（解压后超过 512 MB 或文件超过 6000 个）'

/**
 * 规范化压缩包条目名：
 * - 反斜杠转 `/`，处理 `.` 与 `..`
 * - 含 NUL、越出根目录、目录条目或空路径返回 null（跳过）
 */
export function normalizeZipEntryName(rawName: string): string | null {
  if (rawName.includes('\u0000')) return null
  const replaced = rawName.replace(/\\/g, '/')
  // 目录条目没有内容，直接跳过
  if (replaced.endsWith('/')) return null
  const stack: string[] = []
  for (const part of replaced.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.length > 0 ? stack.join('/') : null
}

/**
 * 带上限的内存解压。返回 规范路径 → 条目。
 * 未压缩大小超限、条目数超限、路径越界时抛 BookError('TOO_LARGE' | 'CORRUPT')
 */
export function unzipBook(bytes: Uint8Array): Map<string, Uint8Array> {
  let entryCount = 0
  let totalBytes = 0
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(bytes, {
      filter(file) {
        const normalized = normalizeZipEntryName(file.name)
        if (normalized === null) return false
        entryCount++
        if (entryCount > LIMITS.maxZipEntries) {
          throw new BookError('TOO_LARGE', TOO_LARGE_MESSAGE)
        }
        const originalSize =
          typeof file.originalSize === 'number' && file.originalSize >= 0
            ? file.originalSize
            : typeof file.size === 'number' && file.size >= 0
              ? file.size
              : 0
        if (originalSize > LIMITS.maxSingleEntryBytes) {
          throw new BookError('TOO_LARGE', TOO_LARGE_MESSAGE)
        }
        totalBytes += originalSize
        if (totalBytes > LIMITS.maxUncompressedBytes) {
          throw new BookError('TOO_LARGE', TOO_LARGE_MESSAGE)
        }
        return true
      }
    })
  } catch (err) {
    if (err instanceof BookError) throw err
    const detail = err instanceof Error ? err.message : String(err)
    throw new BookError('CORRUPT', 'EPUB 文件已损坏，无法解压', detail)
  }

  const result = new Map<string, Uint8Array>()
  // 先加入规范化后的条目；同名冲突时后出现的覆盖先出现的
  for (const [rawName, data] of Object.entries(unzipped)) {
    const normalized = normalizeZipEntryName(rawName)
    if (normalized === null) continue
    result.set(normalized, data)
  }
  return result
}
