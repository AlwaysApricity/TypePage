import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { FontInfo } from '@shared/types'
import { readFontNamesFromFile } from './name-table'
import { listMacFontFiles } from './system-mac'
import { listWindowsFontFiles } from './system-win'

const MAX_ENUMERATION_CONCURRENCY = 16
const MAX_USER_FONT_BYTES = 80 * 1024 * 1024

const USER_FONT_MIME: Record<string, string> = {
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.ttc': 'font/collection',
  '.otc': 'font/collection'
}

function cloneFontInfo(font: FontInfo): FontInfo {
  return { ...font, names: [...font.names] }
}

function cloneFontInfos(fonts: readonly FontInfo[]): FontInfo[] {
  return fonts.map(cloneFontInfo)
}

/** 并发上限受控的 map，结果顺序与输入一致 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const runner = async (): Promise<void> => {
    while (true) {
      const current = nextIndex
      nextIndex++
      if (current >= items.length) return
      results[current] = await worker(items[current])
    }
  }

  const runners: Promise<void>[] = []
  const count = Math.min(limit, items.length)
  for (let i = 0; i < count; i++) runners.push(runner())
  await Promise.all(runners)
  return results
}

// ---------------------------------------------------------------------------
// 系统字体
// ---------------------------------------------------------------------------

let systemFontsCache: FontInfo[] | null = null
let systemFontsPending: Promise<FontInfo[]> | null = null
let cacheEpoch = 0

async function loadSystemFonts(): Promise<FontInfo[]> {
  try {
    let files: string[] = []
    if (process.platform === 'win32') files = await listWindowsFontFiles()
    else if (process.platform === 'darwin') files = await listMacFontFiles()
    if (files.length === 0) return []

    const parsed = await mapWithConcurrency(files, MAX_ENUMERATION_CONCURRENCY, async (filePath) => {
      const names = await readFontNamesFromFile(filePath)
      return names ? { names, filePath } : null
    })

    // 按族名去重，保留名称信息更全的那个
    const byFamily = new Map<string, FontInfo>()
    for (const item of parsed) {
      if (!item) continue
      const family = item.names.family.trim()
      if (!family) continue
      const displayName = item.names.displayName.trim() || family
      const names = item.names.names.length > 0 ? [...item.names.names] : [family]
      if (!names.includes(family)) names.unshift(family)

      const info: FontInfo = {
        id: `sys:${family}`,
        family,
        displayName,
        names,
        source: 'system'
      }
      const key = family.toLowerCase()
      const existing = byFamily.get(key)
      if (!existing || info.names.length > existing.names.length) byFamily.set(key, info)
    }

    const result = [...byFamily.values()]
    result.sort((a, b) => {
      const byDisplay = a.displayName.localeCompare(b.displayName, 'zh-Hans-CN')
      return byDisplay !== 0 ? byDisplay : a.family.localeCompare(b.family, 'zh-Hans-CN')
    })
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('[fonts] 枚举系统字体失败：', message)
    return []
  }
}

export async function listSystemFonts(options?: { refresh?: boolean }): Promise<FontInfo[]> {
  if (options?.refresh) {
    cacheEpoch++
    systemFontsCache = null
    systemFontsPending = null
  }
  if (systemFontsCache) return cloneFontInfos(systemFontsCache)

  if (!systemFontsPending) {
    const epoch = cacheEpoch
    systemFontsPending = loadSystemFonts()
      .then((fonts) => {
        if (epoch === cacheEpoch) systemFontsCache = fonts
        return fonts
      })
      .finally(() => {
        if (epoch === cacheEpoch) systemFontsPending = null
      })
  }

  const fonts = await systemFontsPending
  return cloneFontInfos(fonts)
}

export function hasSystemFont(family: string): boolean {
  if (!systemFontsCache) return false
  const target = family.trim().toLowerCase()
  if (!target) return false
  return systemFontsCache.some((font) => font.family.toLowerCase() === target)
}

export function clearFontCaches(): void {
  cacheEpoch++
  systemFontsCache = null
  systemFontsPending = null
}

// ---------------------------------------------------------------------------
// 用户字体
// ---------------------------------------------------------------------------

interface UserFontRecord {
  index: number
  filePath: string
  // 外置磁盘暂未挂载或文件缺失时，保留路径和序号，不提供字体资源。
  entry?: { info: FontInfo; mime: string }
}

const userFontsByPath = new Map<string, UserFontRecord>()
let nextUserFontIndex = 1
let manifestFile: string | null = null
let pendingWrite: Promise<void> = Promise.resolve()

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function findUserRecord(id: string): UserFontRecord | undefined {
  for (const record of userFontsByPath.values()) {
    if (id === `user:${record.index}`) return record
  }
  return undefined
}

/** 用户字体始终留在原位置。串行写入快照，避免连续增删时旧清单覆盖新清单。 */
function persistUserFonts(): Promise<void> {
  const file = manifestFile
  if (!file) return Promise.resolve()
  const fonts = Array.from(userFontsByPath.values(), ({ index, filePath }) => ({ index, filePath }))
  const snapshot = JSON.stringify({ version: 1, nextIndex: nextUserFontIndex, fonts }, null, 2)
  pendingWrite = pendingWrite.then(async () => {
    const tmp = file + '.tmp'
    try {
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(tmp, snapshot, { encoding: 'utf-8', mode: 0o600 })
      await rename(tmp, file)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined)
      console.warn('[fonts] 保存用户字体清单失败', error)
    }
  })
  return pendingWrite
}

function validIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value < Number.MAX_SAFE_INTEGER
}

/** 启动时先恢复所有编号，再用与手动添加相同的校验重新读取可用字体。 */
export async function initUserFonts(directory: string): Promise<void> {
  await pendingWrite
  userFontsByPath.clear()
  manifestFile = path.resolve(directory, 'user-fonts.json')
  nextUserFontIndex = 1
  try {
    const raw = JSON.parse(await readFile(manifestFile, 'utf-8'))
    if (raw?.version !== 1 || !Array.isArray(raw.fonts)) throw new Error('无效的字体清单')
    if (validIndex(raw.nextIndex)) nextUserFontIndex = raw.nextIndex
    const used = new Set<number>()
    for (const item of raw.fonts) {
      if (!validIndex(item?.index)) continue
      nextUserFontIndex = Math.max(nextUserFontIndex, item.index + 1)
      if (used.has(item.index) || typeof item.filePath !== 'string' || !path.isAbsolute(item.filePath)) continue
      if (!USER_FONT_MIME[path.extname(item.filePath).toLowerCase()]) continue
      const key = pathKey(item.filePath)
      if (userFontsByPath.has(key)) continue
      used.add(item.index)
      userFontsByPath.set(key, { index: item.index, filePath: item.filePath })
    }
  } catch (error) {
    // 旧版模板可能引用未持久化的 TypePageUser1 等族名，缺少映射时不要把这些编号分配给新字体。
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' ||
      await stat(path.join(directory, 'typepage-store.json')).catch(() => null)) nextUserFontIndex = Date.now()
    return
  }
  await mapWithConcurrency([...userFontsByPath.values()], MAX_ENUMERATION_CONCURRENCY, async ({ filePath }) => {
    await addUserFont(filePath).catch(() => undefined)
  })
}

export async function addUserFont(filePath: string): Promise<FontInfo> {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new Error('无法读取字体文件：路径为空')
  }

  const resolved = path.resolve(filePath)
  const ext = path.extname(resolved).toLowerCase()
  const mime = USER_FONT_MIME[ext]
  if (!mime) {
    throw new Error('不是受支持的字体格式（仅支持 TTF、OTF、TTC、OTC）')
  }

  // 同一路径重复添加时直接返回已有条目
  const key = pathKey(resolved)
  const existing = userFontsByPath.get(key)?.entry
  if (existing) return cloneFontInfo(existing.info)

  const fileInfo = await stat(resolved).catch(() => null)
  if (!fileInfo) throw new Error('无法读取字体文件：文件不存在或无法访问')
  if (!fileInfo.isFile()) throw new Error('无法读取字体文件：不是常规文件')
  if (fileInfo.size > MAX_USER_FONT_BYTES) throw new Error('字体文件过大，不能超过 80 MB')

  const names = await readFontNamesFromFile(resolved)
  if (!names) throw new Error('不是受支持的字体格式，或字体文件已损坏')

  // 解析期间可能有并发添加同一路径，再次检查
  const known = userFontsByPath.get(key)
  if (known?.entry) return cloneFontInfo(known.entry.info)
  const index = known?.index ?? nextUserFontIndex++
  const family = `TypePageUser${index}`
  const baseName = path.basename(resolved, path.extname(resolved))
  const displayName = names.displayName.trim() || names.family.trim() || baseName

  const mergedNames: string[] = []
  const seen = new Set<string>()
  const addName = (value: string): void => {
    const trimmed = value.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      mergedNames.push(trimmed)
    }
  }
  for (const name of names.names) addName(name)
  addName(names.family)
  addName(displayName)
  addName(baseName)

  const info: FontInfo = {
    id: `user:${index}`,
    family,
    displayName,
    names: mergedNames,
    source: 'user',
    url: `typepage://font/${index}`,
    filePath: resolved
  }
  userFontsByPath.set(key, { index, filePath: resolved, entry: { info, mime } })
  if (!known) await persistUserFonts()
  return cloneFontInfo(info)
}

export async function removeUserFont(id: string): Promise<void> {
  const record = findUserRecord(id)
  if (!record) return
  userFontsByPath.delete(pathKey(record.filePath))
  await persistUserFonts()
}

export function listUserFonts(): FontInfo[] {
  return [...userFontsByPath.values()].flatMap(({ entry }) => entry ? [cloneFontInfo(entry.info)] : [])
}

export async function getUserFontBytes(id: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const entry = findUserRecord(id)?.entry
  if (!entry || !entry.info.filePath) return null
  try {
    const fileInfo = await stat(entry.info.filePath)
    if (!fileInfo.isFile() || fileInfo.size > MAX_USER_FONT_BYTES) return null
    const data = await readFile(entry.info.filePath)
    if (data.length > MAX_USER_FONT_BYTES) return null
    return {
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      mime: entry.mime
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 搜索
// ---------------------------------------------------------------------------

export function searchFonts(fonts: FontInfo[], query: string): FontInfo[] {
  const needle = (query ?? '').trim().toLowerCase()
  if (!needle) return [...fonts]
  return fonts.filter((font) => {
    if (font.family.toLowerCase().includes(needle)) return true
    if (font.displayName.toLowerCase().includes(needle)) return true
    return font.names.some((name) => name.toLowerCase().includes(needle))
  })
}
