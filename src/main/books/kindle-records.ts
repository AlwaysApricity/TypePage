import { LIMITS } from '@shared/constants'
import type { BookMetadata } from '@shared/types'
import { BookError } from './errors'

export function corrupt(): never {
  throw new BookError('CORRUPT', 'Kindle 电子书已损坏或内容不完整')
}

export function tooLarge(): never {
  throw new BookError('TOO_LARGE', 'Kindle 电子书超出解析上限')
}

/** Palm Database 中只有记录起点，下一条的起点同时是本条的终点。 */
function splitRecords(data: Buffer): Buffer[] {
  if (data.length < 78 || data.toString('latin1', 60, 68) !== 'BOOKMOBI') {
    throw new BookError('UNSUPPORTED_FORMAT', '这不是有效的 MOBI 或 AZW3 文件')
  }
  const count = data.readUInt16BE(76)
  const tableEnd = 78 + count * 8
  if (!count || tableEnd > data.length) corrupt()
  const records: Buffer[] = []
  let start = data.readUInt32BE(78)
  if (start < tableEnd) corrupt()
  for (let i = 1; i <= count; i++) {
    const end = i === count ? data.length : data.readUInt32BE(78 + i * 8)
    if (end < start || end > data.length) corrupt()
    records.push(data.subarray(start, end))
    start = end
  }
  return records
}

function readHeader(records: Buffer[], start: number) {
  const header = records[start]
  if (!header || header.length < 116 || header.toString('latin1', 16, 20) !== 'MOBI') corrupt()
  if (header.readUInt16BE(12) !== 0) {
    throw new BookError('DRM', '这本 Kindle 电子书受 DRM 保护，无法导入')
  }
  const headerEnd = 16 + header.readUInt32BE(20)
  if (headerEnd > header.length || headerEnd < 112) corrupt()
  const kf8 = header.readUInt32BE(36) >= 8
  const count = header.readUInt16BE(8)
  const length = header.readUInt32BE(4)
  if (start + count >= records.length || (kf8 && headerEnd < 256)) corrupt()
  if (length > LIMITS.maxSingleEntryBytes) tooLarge()

  const decoder = new TextDecoder(header.readUInt32BE(28) === 1252 ? 'windows-1252' : 'utf-8')
  const decode = (bytes: Uint8Array) => decoder.decode(bytes).replace(/\0/g, '').trim()
  const fields = new Map<number, Buffer[]>()
  if (headerEnd >= 132 && (header.readUInt32BE(128) & 64)) {
    if (header.toString('latin1', headerEnd, headerEnd + 4) !== 'EXTH') corrupt()
    const limit = headerEnd + header.readUInt32BE(headerEnd + 4)
    const entries = header.readUInt32BE(headerEnd + 8)
    if (limit > header.length || limit < headerEnd + 12) corrupt()
    if (entries > 10000) tooLarge()
    let cursor = headerEnd + 12
    for (let i = 0; i < entries; i++) {
      if (cursor + 8 > limit) corrupt()
      const tag = header.readUInt32BE(cursor)
      const size = header.readUInt32BE(cursor + 4)
      if (size < 8 || cursor + size > limit) corrupt()
      const values = fields.get(tag) ?? []
      values.push(header.subarray(cursor + 8, cursor + size))
      fields.set(tag, values)
      cursor += size
    }
  }
  const field = (id: number) => fields.get(id)?.map(decode).filter(Boolean).join(', ')
  const number = (id: number) => {
    const data = fields.get(id)?.[0]
    if (!data) return undefined
    if (data.length !== 4) corrupt()
    const value = data.readUInt32BE()
    return value === 0xffffffff ? undefined : value
  }
  if (/^(true|1|yes)$/i.test(field(122) ?? '')) {
    throw new BookError('FIXED_LAYOUT', '暂不支持固定版式的 Kindle 电子书')
  }
  const titleAt = header.readUInt32BE(84)
  const metadata: BookMetadata = {
    title: field(503) || decode(header.subarray(titleAt, titleAt + header.readUInt32BE(88))),
    author: field(100), language: field(524), publisher: field(101), description: field(103)
  }
  return {
    start, header, kf8, count, length, decoder, metadata,
    compression: header.readUInt16BE(0),
    flags: headerEnd >= 244 ? header.readUInt16BE(242) : 0,
    boundary: number(121), cover: number(201), thumbnail: number(202),
    firstResource: header.readUInt32BE(108)
  }
}

export function readKindle(bytes: Uint8Array) {
  const records = splitRecords(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const primary = readHeader(records, 0)
  // 双版本 MOBI 共用第一组资源。只读一次正文，优先保留 KF8 的结构与样式。
  const active = !primary.kf8 && primary.boundary !== undefined ? readHeader(records, primary.boundary) : primary
  if (active !== primary && (!active.kf8 || active.start <= primary.count)) corrupt()
  const { start, count, length, compression, header, kf8 } = active
  if (!count || !length) throw new BookError('EMPTY', '这本 Kindle 电子书没有可排版的正文')
  if (![1, 2, 17480].includes(compression)) {
    throw new BookError('UNSUPPORTED_FORMAT', '暂不支持这种 Kindle 压缩方式')
  }
  const flows: [number, number][] = []
  if (kf8 && header.readUInt32BE(192) === 0xffffffff && header.readUInt32BE(196) <= 1) {
    flows.push([0, length])
  } else if (kf8) {
    const fdst = records[start + header.readUInt32BE(192)]
    if (!fdst || fdst.length < 12 || fdst.toString('latin1', 0, 4) !== 'FDST') corrupt()
    const n = fdst.readUInt32BE(8)
    if (!n || 12 + n * 8 > fdst.length) corrupt()
    if (n > LIMITS.maxZipEntries) tooLarge()
    for (let i = 0; i < n; i++) {
      const a = fdst.readUInt32BE(12 + i * 8)
      const b = fdst.readUInt32BE(16 + i * 8)
      if (a < (flows.at(-1)?.[1] ?? 0) || a > b || b > length) corrupt()
      flows.push([a, b])
    }
  }
  return {
    ...active, records, flows,
    firstResource: primary.firstResource,
    cover: active.cover ?? primary.cover, thumbnail: active.thumbnail ?? primary.thumbnail,
    textRecords: records.slice(start + 1, start + count + 1)
  }
}

export type KindleContainer = ReturnType<typeof readKindle>
