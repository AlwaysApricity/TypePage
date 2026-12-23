import { readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc', '.otc'])
const MAX_DEPTH = 4

/** 递归扫描目录，收集字体文件；目录不可读时静默跳过 */
async function scanDirectory(dir: string, depth: number, out: Map<string, string>): Promise<void> {
  if (depth > MAX_DEPTH) return
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (depth < MAX_DEPTH) await scanDirectory(fullPath, depth + 1, out)
      continue
    }
    if (!entry.isFile() && !entry.isSymbolicLink()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!FONT_EXTENSIONS.has(ext)) continue
    out.set(fullPath, fullPath)
  }
}

/** 枚举 macOS 系统与用户字体文件（不依赖 system_profiler） */
export async function listMacFontFiles(): Promise<string[]> {
  const dirs = ['/System/Library/Fonts', '/Library/Fonts']
  try {
    dirs.push(path.join(os.homedir(), 'Library', 'Fonts'))
  } catch {
    // 无法取得主目录时忽略用户字体目录
  }

  const found = new Map<string, string>()
  for (const dir of dirs) {
    await scanDirectory(dir, 0, found)
  }
  return [...found.values()]
}
