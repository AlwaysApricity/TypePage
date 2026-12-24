import { LIMITS } from '@shared/constants'
import { corrupt, tooLarge, type KindleContainer } from './kindle-records'
import { textEnd } from './palmdoc'

// 每个词条只需两个 32 位正文坐标。即使是极端输入，缓存也不会超过 8 MiB。
const MAX_PHRASES = 1 << 20
const MAX_DEPTH = 64

function readDictionary(input: KindleContainer) {
  const { records, start, count, header } = input
  if (header.length < 120 || header.readUInt32BE(20) < 104) corrupt()
  const first = start + header.readUInt32BE(112)
  const parts = header.readUInt32BE(116)
  if (first <= start + count || parts < 2 || first + parts > records.length) corrupt()
  const huff = records[first]
  if (huff.length < 24 || huff.toString('latin1', 0, 4) !== 'HUFF' || huff.readUInt32BE(4) !== 24) corrupt()
  const prefix = huff.readUInt32BE(8)
  const ranges = huff.readUInt32BE(12)
  if (prefix < 24 || ranges < 24 || prefix + 1024 > huff.length || ranges + 256 > huff.length ||
      (prefix < ranges + 256 && ranges < prefix + 1024)) corrupt()

  const pages = records.slice(first + 1, first + parts)
  if (pages[0].length < 16) corrupt()
  const total = pages[0].readUInt32BE(8)
  const bits = pages[0].readUInt32BE(12)
  if (total > MAX_PHRASES) tooLarge()
  if (!total || bits > 16) corrupt()
  const capacity = 2 ** bits
  if (Math.ceil(total / capacity) !== pages.length) corrupt()
  for (const [index, page] of pages.entries()) {
    if (page.length < 16 || page.toString('latin1', 0, 4) !== 'CDIC' || page.readUInt32BE(4) !== 16 ||
        page.readUInt32BE(8) !== total || page.readUInt32BE(12) !== bits) corrupt()
    const n = Math.min(capacity, total - index * capacity)
    const dataStart = 16 + 2 * n
    if (dataStart > page.length) corrupt()
    for (let i = 0; i < n; i++) {
      const at = 16 + page.readUInt16BE(16 + 2 * i)
      if (at < dataStart || at + 2 > page.length) corrupt()
      const size = page.readUInt16BE(at) & 0x7fff
      if (at + 2 + size > page.length) corrupt()
    }
  }
  return { huff, prefix, ranges, pages, capacity, total }
}

/** 从任意位开始读取无符号 32 位窗口。最后一组缺少的位以零补齐。 */
function peek(data: Buffer, bit: number): number {
  const i = bit >>> 3
  const shift = bit & 7
  const word = (data[i] << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0)
  return ((word << shift) | ((data[i + 4] ?? 0) >>> (8 - shift))) >>> 0
}

/** HUFF 给出位串到词条编号的映射。CDIC 词条可直接存放原文，也可引用其他词条。 */
export function decodeHuff(input: KindleContainer): Buffer {
  if (input.length > LIMITS.maxSingleEntryBytes) tooLarge()
  if (!Number.isSafeInteger(input.length) || input.length <= 0 || input.compression !== 17480) corrupt()
  const { huff, prefix, ranges, pages, capacity, total } = readDictionary(input)
  const output = Buffer.alloc(input.length)
  const starts = new Int32Array(total).fill(-1)
  const sizes = new Uint32Array(total)
  let cursor = 0

  function expand(data: Buffer, depth: number): void {
    if (depth > MAX_DEPTH) tooLarge()
    const bits = data.length * 8
    let bit = 0
    while (bit < bits) {
      const word = peek(data, bit)
      const entry = huff.readUInt32BE(prefix + 4 * (word >>> 24))
      let width = entry & 31
      if (!width) corrupt()
      let base = entry >>> 8
      if (!(entry & 0x80)) {
        // 短码可直接查表，长码从起始长度向下查找首个包含当前前缀的码段。
        while (width <= 32 && (word >>> (32 - width)) < huff.readUInt32BE(ranges + 8 * (width - 1))) width++
        if (width > 32) corrupt()
        base = huff.readUInt32BE(ranges + 8 * (width - 1) + 4)
      }
      bit += width
      if (bit > bits) break // 每个记录、压缩词条单独按字节对齐
      const id = base - (word >>> (32 - width))
      if (id < 0 || id >= total) corrupt()

      // 直接复用前一次展开在正文中的区间，避免为每个词条复制一份解压结果。
      const prior = starts[id]
      if (prior === -2) corrupt() // 当前递归链上再次命中同一词条
      if (prior >= 0) {
        const size = sizes[id]
        if (cursor + size > output.length) corrupt()
        output.copyWithin(cursor, prior, prior + size)
        cursor += size
        continue
      }
      const page = pages[Math.floor(id / capacity)]
      const at = 16 + page.readUInt16BE(16 + 2 * (id % capacity))
      const descriptor = page.readUInt16BE(at)
      const size = descriptor & 0x7fff
      const before = cursor
      if (descriptor & 0x8000) {
        if (cursor + size > output.length) corrupt()
        cursor += page.copy(output, cursor, at + 2, at + 2 + size)
      } else {
        starts[id] = -2
        expand(page.subarray(at + 2, at + 2 + size), depth + 1)
      }
      if (before === cursor) corrupt()
      starts[id] = before
      sizes[id] = cursor - before
    }
  }

  for (const record of input.textRecords) expand(record.subarray(0, textEnd(record, input.flags)), 0)
  if (cursor !== input.length) corrupt()
  return output
}
