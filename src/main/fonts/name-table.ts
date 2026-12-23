import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'

export interface FontNames {
  /** 首选 CSS 族名 */
  family: string
  /** 界面显示名，优先中文 */
  displayName: string
  /** 全部去重后的名称，用于搜索 */
  names: string[]
}

/** 读取 name 表的 nameID：1 族名、2 子族、4 全名、6 PostScript 名、16 排版族名、17 排版子族 */
const WANTED_NAME_IDS = new Set([1, 2, 4, 6, 16, 17])

const SFNT_TRUETYPE = 0x00010000
const SFNT_OTTO = 0x4f54544f // 'OTTO'
const SFNT_TRUE = 0x74727565 // 'true'（部分 Apple TrueType 字体）
const TAG_TTCF = 0x74746366 // 'ttcf'
const TAG_NAME = 'name'

const MAX_NAME_RECORDS = 10_000
const MAX_DIRECTORY_TABLES = 4096
const MAX_TTC_FONTS = 1024
const MAX_NAME_TABLE_BYTES = 8 * 1024 * 1024

const LANG_EN_US = 0x0409
const LANG_ZH_CN = 0x0804

interface NameTableRef {
  offset: number
  length: number
}

interface NameRecord {
  platform: number
  language: number
  nameId: number
  value: string
}

// Mac OS Roman 高半区（0x80–0xFF）到 Unicode 的映射
const MAC_ROMAN_HIGH =
  '\u00C4\u00C5\u00C7\u00C9\u00D1\u00D6\u00DC\u00E1' + // 80–87
  '\u00E0\u00E2\u00E4\u00E3\u00E5\u00E7\u00E9\u00E8' + // 88–8F
  '\u00EA\u00EB\u00ED\u00EC\u00EE\u00EF\u00F1\u00F3' + // 90–97
  '\u00F2\u00F4\u00F6\u00F5\u00FA\u00F9\u00FB\u00FC' + // 98–9F
  '\u2020\u00B0\u00A2\u00A3\u00A7\u2022\u00B6\u00DF' + // A0–A7
  '\u00AE\u00A9\u2122\u00B4\u00A8\u2260\u00C6\u00D8' + // A8–AF
  '\u221E\u00B1\u2264\u2265\u00A5\u00B5\u2202\u03A3' + // B0–B7
  '\u03A0\u03C0\u222B\u00AA\u00BA\u03A9\u00E6\u00F8' + // B8–BF
  '\u00BF\u00A1\u00AC\u221A\u0192\u2248\u2206\u00AB' + // C0–C7
  '\u00BB\u2026\u00A0\u00C0\u00C3\u00D5\u0152\u0153' + // C8–CF
  '\u2013\u2014\u201C\u201D\u2018\u2019\u00F7\u25CA' + // D0–D7
  '\u00FF\u0178\u2044\u20AC\u2039\u203A\uFB01\uFB02' + // D8–DF
  '\u2021\u00B7\u201A\u201E\u2030\u00C2\u00CA\u00C1' + // E0–E7
  '\u00CB\u00C8\u00CD\u00CE\u00CF\u00CC\u00D3\u00D4' + // E8–EF
  '\uF8FF\u00D2\u00DA\u00DB\u00D9\u0131\u02C6\u02DC' + // F0–F7
  '\u00AF\u02D8\u02D9\u02DA\u00B8\u02DD\u02DB\u02C7' // F8–FF

/** 大端 u16，越界返回 null */
function u16(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 2 > bytes.length) return null
  return (bytes[offset] << 8) | bytes[offset + 1]
}

/** 大端 u32，越界返回 null */
function u32(bytes: Uint8Array, offset: number): number | null {
  if (offset < 0 || offset + 4 > bytes.length) return null
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

/** 读取 4 字节 ASCII 标签，越界返回 null */
function tagAt(bytes: Uint8Array, offset: number): string | null {
  if (offset < 0 || offset + 4 > bytes.length) return null
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}

function isSfntVersion(version: number | null): boolean {
  return version === SFNT_TRUETYPE || version === SFNT_OTTO || version === SFNT_TRUE
}

/** UTF-16BE 解码；长度为奇数或越界时返回 null */
function decodeUtf16be(bytes: Uint8Array, start: number, byteLength: number): string | null {
  if (byteLength <= 0 || byteLength % 2 !== 0) return null
  if (start < 0 || start + byteLength > bytes.length) return null
  let out = ''
  for (let i = 0; i < byteLength; i += 2) {
    out += String.fromCharCode((bytes[start + i] << 8) | bytes[start + i + 1])
  }
  return out
}

/** Mac OS Roman 解码；越界时返回 null */
function decodeMacRoman(bytes: Uint8Array, start: number, byteLength: number): string | null {
  if (byteLength <= 0 || start < 0 || start + byteLength > bytes.length) return null
  let out = ''
  for (let i = 0; i < byteLength; i++) {
    const byte = bytes[start + i]
    out += byte < 0x80 ? String.fromCharCode(byte) : MAC_ROMAN_HIGH[byte - 0x80]
  }
  return out
}

/** 去掉控制字符与首尾空白；只剩空白时返回空串 */
function sanitizeName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\ufeff]/g, '').trim()
}

type RecordPredicate = (record: NameRecord) => boolean

const isWindows = (record: NameRecord): boolean => record.platform === 3
const isWindowsEn = (record: NameRecord): boolean => record.platform === 3 && record.language === LANG_EN_US
const isWindowsZh = (record: NameRecord): boolean => record.platform === 3 && record.language === LANG_ZH_CN
const isMacintosh = (record: NameRecord): boolean => record.platform === 1

/** 按 nameID 优先级依次查找符合条件的第一条名称 */
function pickName(records: NameRecord[], ids: readonly number[], predicate?: RecordPredicate): string | null {
  for (const id of ids) {
    for (const record of records) {
      if (record.nameId === id && (!predicate || predicate(record))) return record.value
    }
  }
  return null
}

function buildFontNames(records: NameRecord[]): FontNames | null {
  if (records.length === 0) return null

  // CSS 族名：Windows/en-US 的排版族名优先，其次普通族名，再退到任意可读名称
  const family =
    pickName(records, [16], isWindowsEn) ??
    pickName(records, [1], isWindowsEn) ??
    pickName(records, [16, 1], isWindows) ??
    pickName(records, [16, 1], isMacintosh) ??
    pickName(records, [16, 1]) ??
    pickName(records, [4, 6, 2, 17])

  if (!family) return null

  // 显示名：zh-CN 的排版族名/族名优先，其次 en-US，都没有则跟随 family
  const displayName =
    pickName(records, [16], isWindowsZh) ??
    pickName(records, [1], isWindowsZh) ??
    pickName(records, [16], isWindowsEn) ??
    pickName(records, [1], isWindowsEn) ??
    family

  const names: string[] = []
  const seen = new Set<string>()
  const add = (value: string): void => {
    if (value && !seen.has(value)) {
      seen.add(value)
      names.push(value)
    }
  }
  add(family)
  add(displayName)
  for (const record of records) add(record.value)

  return { family, displayName, names }
}

/** 解析单个 name 表（从 base 开始、长度为 length 的字节） */
function parseNameTable(bytes: Uint8Array, base: number, length: number): FontNames | null {
  if (base < 0 || length < 6 || base + length > bytes.length) return null

  const count = u16(bytes, base + 2)
  const stringOffset = u16(bytes, base + 4)
  if (count === null || stringOffset === null) return null
  if (count === 0 || count > MAX_NAME_RECORDS) return null

  const recordsSize = count * 12
  if (6 + recordsSize > length) return null
  if (stringOffset < 6 + recordsSize || stringOffset > length) return null

  const storageLength = length - stringOffset
  const records: NameRecord[] = []

  for (let i = 0; i < count; i++) {
    const position = base + 6 + i * 12
    const platform = u16(bytes, position)
    const encoding = u16(bytes, position + 2)
    const language = u16(bytes, position + 4)
    const nameId = u16(bytes, position + 6)
    const strLength = u16(bytes, position + 8)
    const strOffset = u16(bytes, position + 10)
    if (
      platform === null ||
      encoding === null ||
      language === null ||
      nameId === null ||
      strLength === null ||
      strOffset === null
    ) {
      continue
    }
    if (!WANTED_NAME_IDS.has(nameId) || strLength === 0) continue
    // 字符串越界：该记录无效
    if (strOffset + strLength > storageLength) continue

    const start = base + stringOffset + strOffset
    let decoded: string | null = null
    if (platform === 3) {
      // Windows：0/1/10 均为 UTF-16BE 字符串
      if (encoding === 0 || encoding === 1 || encoding === 10) decoded = decodeUtf16be(bytes, start, strLength)
    } else if (platform === 0) {
      // Unicode 平台：0–4、6 为 UTF-16BE；5 是变体序列，跳过
      if (encoding <= 6 && encoding !== 5) decoded = decodeUtf16be(bytes, start, strLength)
    } else if (platform === 1) {
      // Macintosh Roman 作为补充
      if (encoding === 0) decoded = decodeMacRoman(bytes, start, strLength)
    }
    if (decoded === null) continue

    const value = sanitizeName(decoded)
    if (!value) continue
    records.push({ platform, language, nameId, value })
  }

  return buildFontNames(records)
}

/** 在字体文件的字节中定位 name 表（fontOffset 为 offset table 起点） */
function findNameTable(bytes: Uint8Array, fontOffset: number): NameTableRef | null {
  if (fontOffset < 0 || fontOffset + 12 > bytes.length) return null
  if (!isSfntVersion(u32(bytes, fontOffset))) return null

  const numTables = u16(bytes, fontOffset + 4)
  if (numTables === null || numTables === 0 || numTables > MAX_DIRECTORY_TABLES) return null

  const recordsStart = fontOffset + 12
  const recordsSize = numTables * 16
  if (recordsStart + recordsSize > bytes.length) return null

  for (let i = 0; i < numTables; i++) {
    const recordOffset = recordsStart + i * 16
    if (tagAt(bytes, recordOffset) !== TAG_NAME) continue
    const tableOffset = u32(bytes, recordOffset + 8)
    const tableLength = u32(bytes, recordOffset + 12)
    if (tableOffset === null || tableLength === null) return null
    if (tableLength < 6 || tableLength > MAX_NAME_TABLE_BYTES) return null
    if (tableOffset > bytes.length || tableLength > bytes.length - tableOffset) return null
    return { offset: tableOffset, length: tableLength }
  }
  return null
}

/** 读取 TTC 头部列出的各字体 offset table 起始偏移 */
function readTtcOffsets(bytes: Uint8Array): number[] | null {
  const numFonts = u32(bytes, 8)
  if (numFonts === null || numFonts === 0 || numFonts > MAX_TTC_FONTS) return null
  if (12 + numFonts * 4 > bytes.length) return null
  const offsets: number[] = []
  for (let i = 0; i < numFonts; i++) {
    const offset = u32(bytes, 12 + i * 4)
    if (offset !== null) offsets.push(offset)
  }
  return offsets
}

/** 合并 TTC 中多个字体的解析结果：族名/显示名取第一个，名称合并去重 */
function mergeFaces(faces: FontNames[]): FontNames | null {
  if (faces.length === 0) return null
  const first = faces[0]
  if (!first) return null

  const names: string[] = []
  const seen = new Set<string>()
  const add = (value: string): void => {
    if (value && !seen.has(value)) {
      seen.add(value)
      names.push(value)
    }
  }
  add(first.family)
  add(first.displayName)
  for (const face of faces) {
    for (const name of face.names) add(name)
    add(face.family)
    add(face.displayName)
  }
  return { family: first.family, displayName: first.displayName, names }
}

/** 解析 TTF / OTF / TTC / OTC 的 name 表；失败返回 null */
export function readFontNames(bytes: Uint8Array): FontNames | null {
  try {
    if (!bytes || bytes.length < 12) return null
    const signature = u32(bytes, 0)

    if (signature === TAG_TTCF) {
      const offsets = readTtcOffsets(bytes)
      if (!offsets) return null
      const faces: FontNames[] = []
      for (const offset of offsets) {
        const ref = findNameTable(bytes, offset)
        if (!ref) continue
        const parsed = parseNameTable(bytes, ref.offset, ref.length)
        if (parsed) faces.push(parsed)
      }
      return mergeFaces(faces)
    }

    if (!isSfntVersion(signature)) return null
    const ref = findNameTable(bytes, 0)
    if (!ref) return null
    return parseNameTable(bytes, ref.offset, ref.length)
  } catch {
    return null
  }
}

/** 从文件指定位置读取 length 字节；越界或读不满返回 null */
async function readSlice(handle: FileHandle, fileSize: number, position: number, length: number): Promise<Uint8Array | null> {
  if (!Number.isInteger(position) || !Number.isInteger(length)) return null
  if (position < 0 || length < 0 || position > fileSize || length > fileSize - position) return null
  if (length === 0) return new Uint8Array(0)
  const buffer = Buffer.allocUnsafe(length)
  const { bytesRead } = await handle.read(buffer, 0, length, position)
  if (bytesRead !== length) return null
  return buffer
}

/** 从已打开的文件中读取单个字体的 name 表并解析 */
async function readFaceFromFile(handle: FileHandle, fileSize: number, fontOffset: number): Promise<FontNames | null> {
  if (fontOffset < 0 || fontOffset + 12 > fileSize) return null

  const header = await readSlice(handle, fileSize, fontOffset, 12)
  if (!header) return null
  if (!isSfntVersion(u32(header, 0))) return null

  const numTables = u16(header, 4)
  if (numTables === null || numTables === 0 || numTables > MAX_DIRECTORY_TABLES) return null

  const directorySize = numTables * 16
  if (fontOffset + 12 + directorySize > fileSize) return null
  const directory = await readSlice(handle, fileSize, fontOffset + 12, directorySize)
  if (!directory) return null

  for (let i = 0; i < numTables; i++) {
    const recordOffset = i * 16
    if (tagAt(directory, recordOffset) !== TAG_NAME) continue
    const tableOffset = u32(directory, recordOffset + 8)
    const tableLength = u32(directory, recordOffset + 12)
    if (tableOffset === null || tableLength === null) return null
    if (tableLength < 6 || tableLength > MAX_NAME_TABLE_BYTES) return null
    if (tableOffset > fileSize || tableLength > fileSize - tableOffset) return null
    const table = await readSlice(handle, fileSize, tableOffset, tableLength)
    if (!table) return null
    return parseNameTable(table, 0, table.length)
  }
  return null
}

/** 只读文件开头的必要片段来解析（用于大字体文件） */
export async function readFontNamesFromFile(filePath: string): Promise<FontNames | null> {
  let handle: FileHandle | null = null
  try {
    handle = await open(filePath, 'r')
    const info = await handle.stat()
    if (!info.isFile() || info.size < 12) return null
    const fileSize = info.size

    const head = await readSlice(handle, fileSize, 0, 12)
    if (!head) return null
    const signature = u32(head, 0)

    if (signature === TAG_TTCF) {
      const numFonts = u32(head, 8)
      if (numFonts === null || numFonts === 0 || numFonts > MAX_TTC_FONTS) return null
      const offsetsSize = numFonts * 4
      if (12 + offsetsSize > fileSize) return null
      const offsetBytes = await readSlice(handle, fileSize, 12, offsetsSize)
      if (!offsetBytes) return null
      const faces: FontNames[] = []
      for (let i = 0; i < numFonts; i++) {
        const fontOffset = u32(offsetBytes, i * 4)
        if (fontOffset === null) continue
        const names = await readFaceFromFile(handle, fileSize, fontOffset)
        if (names) faces.push(names)
      }
      return mergeFaces(faces)
    }

    if (!isSfntVersion(signature)) return null
    return await readFaceFromFile(handle, fileSize, 0)
  } catch {
    return null
  } finally {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // 忽略关闭失败
      }
    }
  }
}
