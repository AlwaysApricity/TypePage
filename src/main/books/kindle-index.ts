import { corrupt, tooLarge, type KindleContainer } from './kindle-records'

// INDX 的 TAGX 描述字段编码，IDXT 定位每条记录。所有游标都限制在当前条目内。
interface Entry {
  key: string
  values: Record<number, number[]>
}

function variable(bytes: Buffer, p: { at: number }, end: number) {
  let result = 0
  for (let i = 0; i < 5 && p.at < end; i++) {
    const byte = bytes[p.at++]
    result = result * 128 + (byte & 127)
    if (byte & 128) return result
  }
  corrupt()
}

function entry(data: Buffer, from: number, end: number, schema: Buffer): Entry {
  const controls = schema.readUInt32BE(8)
  const keyEnd = from + 1 + data[from]
  const p = { at: keyEnd + controls }
  if (p.at > end) corrupt()
  const values: Entry['values'] = {}
  const fields: { tag: number; count: number; bytes: number }[] = []
  let control = keyEnd
  for (let i = 12; i < schema.length; i += 4) {
    if (schema[i + 3] & 1) {
      control++
      continue
    }
    const tag = schema[i]
    const mask = schema[i + 2]
    if (control >= keyEnd + controls || !mask) corrupt()
    const active = data[control] & mask
    if (!active) continue
    // 多位掩码全 1 时，后续变长整数描述数据的字节数，而非重复次数。
    const extended = active === mask && (mask & (mask - 1)) !== 0
    const bytes = extended ? variable(data, p, end) : 0
    const count = extended ? 0 : (active / (mask & -mask)) * schema[i + 1]
    if (bytes > 4096 || count > 1024) tooLarge()
    fields.push({ tag, count, bytes })
  }
  for (const field of fields) {
    const items: number[] = []
    const until = p.at + field.bytes
    if (until > end) corrupt()
    while (items.length < field.count || p.at < until) items.push(variable(data, p, field.bytes ? until : end))
    values[field.tag] = items
  }
  return { key: data.toString('utf8', from + 1, keyEnd), values }
}

/** 只读取本次需要的索引。正文、图片和 HUFF 字典不会因为查询目录再被加载一次。 */
export function kindleIndex(book: KindleContainer, field: number, maxEntries: number) {
  const entries: Entry[] = []
  const labels = new Map<number, string>()
  const { header, records, start } = book
  if (field + 4 > header.readUInt32BE(20) + 16 || [0, 0xffffffff].includes(header.readUInt32BE(field))) {
    return { entries, labels }
  }
  const first = start + header.readUInt32BE(field)
  const root = records[first]
  if (!root || root.length < 56 || root.toString('latin1', 0, 4) !== 'INDX') corrupt()
  const parts = root.readUInt32BE(24)
  const strings = root.readUInt32BE(52)
  if (first + parts + strings >= records.length) corrupt()
  const at = root.readUInt32BE(4)
  if (at + 12 > root.length || root.toString('latin1', at, at + 4) !== 'TAGX') corrupt()
  const size = root.readUInt32BE(at + 4)
  if (size < 12 || size % 4 || size > 4096 || at + size > root.length) corrupt()
  const schema = root.subarray(at, at + size)
  for (let part = 1; part <= parts; part++) {
    const data = records[first + part]
    if (data.length < 28 || data.toString('latin1', 0, 4) !== 'INDX') corrupt()
    const idxt = data.readUInt32BE(20)
    const count = data.readUInt32BE(24)
    if (idxt + 4 + count * 2 > data.length || data.toString('latin1', idxt, idxt + 4) !== 'IDXT') corrupt()
    if (entries.length + count > maxEntries) tooLarge()
    for (let i = 0; i < count; i++) {
      const pos = idxt + 4 + i * 2
      const from = data.readUInt16BE(pos)
      const end = i + 1 === count ? idxt : data.readUInt16BE(pos + 2)
      if (from >= end || end > idxt) corrupt()
      entries.push(entry(data, from, end, schema))
    }
  }
  // CNCX 字符串按记录号和字节偏移寻址。只解码导航项实际引用的标题。
  if (field === 244) {
    for (const { values } of entries) {
      const address = values[3]?.[0]
      if (address === undefined || labels.has(address)) continue
      const page = Math.floor(address / 65536)
      if (page >= strings) continue
      const data = records[first + parts + 1 + page]
      const p = { at: address % 65536 }
      const length = variable(data, p, data.length)
      if (p.at + length > data.length) corrupt()
      labels.set(address, data.toString('utf8', p.at, p.at + Math.min(length, 1024)))
    }
  }
  return { entries, labels }
}
