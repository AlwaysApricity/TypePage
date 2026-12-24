import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { BATCH_LIMIT, type BatchSelection } from '@shared/batch'
import { formatFromFileName } from '@shared/formats'
import { BookError } from './books/errors'

export function inputKey(file: string): string {
  return process.platform === 'win32' ? file.toLowerCase() : file
}

/** 只列举路径。书籍在轮到自己时才读取，避免一次把整个书库加载到内存。 */
export async function collectBooks(selected: string[]): Promise<BatchSelection> {
  const visited = new Set<string>()
  const paths: string[] = []
  let skipped = 0
  function add(file: string) {
    if (!formatFromFileName(file) || visited.has(inputKey(file))) {
      skipped++
      return
    }
    if (paths.length >= BATCH_LIMIT) throw new BookError('TOO_LARGE', '每批最多添加 5,000 本书')
    visited.add(inputKey(file))
    paths.push(file)
  }

  // 不跟随目录链接。排序后扫描，确保同名书的编号稳定。
  const folders: string[] = []
  for (const file of selected) {
    const full = path.resolve(file)
    const info = await lstat(full).catch(() => null)
    if (info?.isDirectory()) folders.push(full)
    else if (info && !info.isFile()) skipped++
    else add(full) // 选择后被移动的书仍可在队列中看到单独的失败原因。
  }
  for (let i = 0; i < folders.length; i++) {
    const folder = folders[i]
    if (visited.has(inputKey(folder))) continue
    visited.add(inputKey(folder))
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => null)
    if (!entries) {
      skipped++
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) folders.push(file)
      else if (entry.isFile() && formatFromFileName(file)) add(file)
    }
  }
  return { paths, skipped }
}
