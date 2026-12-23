import { execFile } from 'node:child_process'
import path from 'node:path'
import { TextDecoder } from 'node:util'

const FONT_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
  'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'
] as const

const FONT_EXT_RE = /\.(?:ttf|otf|ttc|otc)$/i
const MAX_REG_OUTPUT_BYTES = 32 * 1024 * 1024

/** 调用 reg query 并把输出按原始字节返回（编码随控制台代码页变化） */
function queryRegistry(key: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      'reg',
      ['query', key],
      { encoding: 'buffer', windowsHide: true, maxBuffer: MAX_REG_OUTPUT_BYTES },
      (error, stdout) => {
        if (error) reject(error)
        else resolve(stdout)
      }
    )
  })
}

let gbkDecoder: TextDecoder | null | undefined

/** 解码行尾字段：纯 ASCII 直接取字节，含高位字节时按 GB18030（中文系统代码页）解码 */
function decodeField(bytes: Uint8Array): string {
  let ascii = true
  for (const byte of bytes) {
    if (byte >= 0x80) {
      ascii = false
      break
    }
  }
  if (!ascii) {
    if (gbkDecoder === undefined) {
      try {
        gbkDecoder = new TextDecoder('gb18030')
      } catch {
        gbkDecoder = null
      }
    }
    if (gbkDecoder) return gbkDecoder.decode(bytes)
  }
  let out = ''
  for (const byte of bytes) out += String.fromCharCode(byte)
  return out
}

function isAsciiWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09
}

interface LineToken {
  start: number
  end: number
}

function tokenizeLine(line: Uint8Array): LineToken[] {
  const tokens: LineToken[] = []
  let i = 0
  while (i < line.length) {
    while (i < line.length && isAsciiWhitespace(line[i])) i++
    if (i >= line.length) break
    const start = i
    while (i < line.length && !isAsciiWhitespace(line[i])) i++
    tokens.push({ start, end: i })
  }
  return tokens
}

/** 是否为注册表数据类型字段（REG_SZ、REG_EXPAND_SZ、REG_MULTI_SZ 等） */
function isRegTypeToken(line: Uint8Array, token: LineToken): boolean {
  if (token.end - token.start < 5) return false
  if (line[token.start] !== 0x52 || line[token.start + 1] !== 0x45 || line[token.start + 2] !== 0x47 || line[token.start + 3] !== 0x5f) {
    return false
  }
  for (let i = token.start + 4; i < token.end; i++) {
    const byte = line[i]
    const isUpper = byte >= 0x41 && byte <= 0x5a
    const isDigit = byte >= 0x30 && byte <= 0x39
    if (!isUpper && !isDigit && byte !== 0x5f) return false
  }
  return true
}

/**
 * 逐行扫描 reg 输出：定位 REG_* 类型字段，把其后的全部内容当作文件名。
 * 不依赖左侧的本地化值名，也不整体解码整行；文件名可以包含空格。
 */
function parseRegistryOutput(data: Uint8Array, systemRoot: string): string[] {
  const fontsDir = path.join(systemRoot, 'Fonts')
  const files: string[] = []
  let lineStart = 0

  for (let i = 0; i <= data.length; i++) {
    if (i < data.length && data[i] !== 0x0a) continue
    let lineEnd = i
    if (lineEnd > lineStart && data[lineEnd - 1] === 0x0d) lineEnd--
    const line = data.subarray(lineStart, lineEnd)
    lineStart = i + 1
    if (line.length === 0) continue

    const tokens = tokenizeLine(line)
    // 至少要有「值名 / 类型 / 文件名」三个字段
    if (tokens.length < 3) continue

    let typeIndex = -1
    for (let t = 1; t < tokens.length - 1; t++) {
      const token = tokens[t]
      if (token && isRegTypeToken(line, token)) typeIndex = t
    }
    if (typeIndex < 0) continue

    const typeToken = tokens[typeIndex]
    if (!typeToken) continue
    if (typeToken.end >= line.length) continue

    const rawName = decodeField(line.subarray(typeToken.end, line.length)).replace(/^"+|"+$/g, '').trim()
    if (!rawName || !FONT_EXT_RE.test(rawName)) continue

    const fullPath = path.isAbsolute(rawName) ? rawName : path.join(fontsDir, rawName)
    files.push(path.normalize(fullPath))
  }

  return files
}

/** 枚举 Windows 系统字体与当前用户字体文件（去重后的路径列表）；失败时返回空数组并告警 */
export async function listWindowsFontFiles(): Promise<string[]> {
  const systemRoot = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
  const results = await Promise.allSettled(FONT_KEYS.map((key) => queryRegistry(key)))
  const files = new Map<string, string>()

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      // HKLM 是系统字体主键；HKCU 键可能不存在（没有用户安装的字体）
      if (index === 0) {
        const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
        console.warn('[fonts] 读取系统字体注册表失败：', reason)
      }
      return
    }
    for (const file of parseRegistryOutput(result.value, systemRoot)) {
      const key = file.toLowerCase()
      if (!files.has(key)) files.set(key, file)
    }
  })

  return [...files.values()]
}
