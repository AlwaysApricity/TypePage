import { LIMITS } from '@shared/constants'
import { BookError } from './errors'

function corrupt(): never {
  throw new BookError('CORRUPT', 'Kindle 电子书已损坏或内容不完整')
}

/** 从记录末尾剥离索引等附加数据，返回压缩正文的结束位置。 */
export function textEnd(record: Buffer, flags: number): number {
  let end = record.length
  for (let bits = flags >>> 1; bits; bits >>>= 1) {
    if (!(bits & 1)) continue
    // 逆向读取变长整数。总长度包括长度字段本身，最高位为 1 的字节是起点。
    let size = 0
    let width = 0
    for (;;) {
      if (width >= end || width >= 4) corrupt()
      const byte = record[end - 1 - width]
      size |= (byte & 0x7f) << (7 * width++)
      if (byte & 0x80) break
    }
    if (size < width || size > end) corrupt()
    end -= size
  }
  if (flags & 1) {
    // 跨记录的多字节字符已经在下一条记录中，跳过补齐字节和长度标记。
    if (!end) corrupt()
    end -= 1 + (record[end - 1] & 3)
    if (end < 0) corrupt()
  }
  return end
}

/** 一次分配正文，按记录重置滑动窗口。length 是 PalmDOC 标头声明的解压后总字节数。 */
export function decodePalmDoc(records: Buffer[], compression: number, trailingFlags: number, length: number): Buffer {
  if (compression !== 1 && compression !== 2) {
    throw new BookError('UNSUPPORTED_FORMAT', '暂不支持这种 Kindle 压缩方式')
  }
  if (length > LIMITS.maxSingleEntryBytes) throw new BookError('TOO_LARGE', 'Kindle 电子书超出解析上限')
  if (!Number.isSafeInteger(length) || length < 0 ||
      !Number.isInteger(trailingFlags) || trailingFlags < 0 || trailingFlags > 0xffff) corrupt()

  const output = Buffer.alloc(length)
  let pos = 0
  for (const record of records) {
    const end = textEnd(record, trailingFlags)
    if (compression === 1) {
      if (pos + end > length) corrupt()
      pos += record.copy(output, pos, 0, end)
      continue
    }
    const start = pos
    for (let i = 0; i < end;) {
      const byte = record[i++]
      if (byte >= 1 && byte <= 8) {
        if (i + byte > end || pos + byte > length) corrupt()
        for (let j = 0; j < byte; j++) output[pos++] = record[i++]
      } else if (byte < 0x80) {
        if (pos >= length) corrupt()
        output[pos++] = byte
      } else if (byte < 0xc0) {
        if (i >= end) corrupt()
        const pair = ((byte & 0x3f) << 8) | record[i++]
        const distance = pair >>> 3
        const count = (pair & 7) + 3
        if (!distance || distance > pos - start || pos + count > length) corrupt()
        // 引用可与输出重叠，例如距离为 1 的连续重复字符。
        for (let j = 0; j < count; j++) {
          output[pos] = output[pos - distance]
          pos++
        }
      } else {
        if (pos + 2 > length) corrupt()
        output[pos++] = 0x20
        output[pos++] = byte ^ 0x80
      }
    }
  }
  if (pos !== length) corrupt()
  return output
}
