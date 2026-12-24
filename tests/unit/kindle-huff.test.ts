import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LIMITS } from '../../src/shared/constants'
import { parseKindle } from '../../src/main/books/kindle'
import { decodeHuff } from '../../src/main/books/kindle-huff'
import { readKindle, type KindleContainer } from '../../src/main/books/kindle-records'
import { decodePalmDoc } from '../../src/main/books/palmdoc'

// 8 位短码按 255 - id 排列。数组表示嵌套的词条编号，Buffer 表示字面值。
type Phrase = Buffer | number[]
const codes = (...ids: number[]) => Buffer.from(ids.map(id => 255 - id))
const glyphs = [Buffer.from('纸'), Buffer.from('A')]
const table = 24
const ranges = table + 1024
function sample(text: Buffer[], length: number, dictionary: Phrase[] = glyphs, bits = 8, flags = 0) {
  const header = Buffer.alloc(244)
  header.writeUInt16BE(17480)
  header.writeUInt32BE(length, 4)
  header.writeUInt16BE(text.length, 8)
  header.writeUInt16BE(4096, 10)
  header.write('MOBI', 16)
  header.writeUInt32BE(header.length - 16, 20)
  header.writeUInt32BE(65001, 28)
  header.writeUInt32BE(6, 36)
  header.writeUInt32BE(text.length + 1, 112)
  header.writeUInt16BE(flags, 242)

  const huff = Buffer.alloc(ranges + 256)
  huff.write('HUFF')
  huff.writeUInt32BE(24, 4)
  huff.writeUInt32BE(table, 8)
  huff.writeUInt32BE(ranges, 12)
  for (let i = 0; i < 256; i++) huff.writeUInt32BE(0xff88, table + i * 4)
  const records = [header, ...text, huff]
  for (let i = 0; i < dictionary.length; i += 2 ** bits) {
    const page = dictionary.slice(i, i + 2 ** bits)
    const offsets = Buffer.alloc(16 + page.length * 2)
    offsets.write('CDIC')
    offsets.writeUInt32BE(16, 4)
    offsets.writeUInt32BE(dictionary.length, 8)
    offsets.writeUInt32BE(bits, 12)
    let pos = 2 * page.length
    const entries = page.map((phrase, j) => {
      offsets.writeUInt16BE(pos, 16 + 2 * j)
      const literal = Buffer.isBuffer(phrase)
      const data = literal ? phrase : codes(...phrase)
      const descriptor = Buffer.alloc(2)
      descriptor.writeUInt16BE(data.length | (literal ? 0x8000 : 0))
      pos += 2 + data.length
      return Buffer.concat([descriptor, data])
    })
    records.push(Buffer.concat([offsets, ...entries]))
  }
  header.writeUInt32BE(records.length - text.length - 1, 116)
  return readKindle(pack(records))
}

function pack(records: Buffer[]) {
  const pdb = Buffer.alloc(78 + 8 * records.length)
  pdb.write('BOOKMOBI', 60)
  pdb.writeUInt16BE(records.length, 76)
  let pos = pdb.length
  records.forEach((record, i) => {
    pdb.writeUInt32BE(pos, 78 + 8 * i)
    pos += record.length
  })
  return Buffer.concat([pdb, ...records])
}

describe('Kindle HUFF/CDIC', () => {
  it('跨多个字典页、正文记录复用嵌套词条，并剥离多字节和索引尾部', () => {
    const trailer = Buffer.from([0x00, 0x44, 0x82])
    const text = [codes(3), codes(2, 3)].map(record => Buffer.concat([record, trailer]))
    const expected = Buffer.from('纸A纸A纸纸A纸A纸A纸')
    const input = sample(text, expected.length, [...glyphs, [0, 1], [2, 2, 0]], 1, 3)
    expect(decodeHuff(input)).toEqual(expected)
    // 双版本容器的活动头可能不在第一条记录。
    expect(decodeHuff({ ...input, start: 2, records: [Buffer.alloc(0), Buffer.alloc(0), ...input.records] })).toEqual(expected)
  })

  it('处理跨字节的 1、9、10 位变长码和末尾填充位', () => {
    // 1 → 纸，011111111 → A，0000000000 → B，1 → 纸，最后三位填充。
    const input = sample([Buffer.from([0xbf, 0xc0, 0x08])], 8, [...glyphs, Buffer.from('B')])
    const huff = input.records[2]
    for (let i = 0; i < 256; i++) huff.writeUInt32BE(i < 128 ? 9 : 0x181, table + 4 * i)
    huff.writeUInt32BE(255, ranges + 8 * 8)
    huff.writeUInt32BE(256, ranges + 8 * 8 + 4)
    huff.writeUInt32BE(2, ranges + 9 * 8 + 4)
    expect(decodeHuff(input).toString()).toBe('纸AB纸')
  })

  it('跨五个字节读取未对齐的无符号 32 位码', () => {
    // 0 → 纸，0x80000001 → A，剩余七位不足以构成完整的长码。
    const input = sample([Buffer.from([0x40, 0, 0, 0, 0xff])], 4)
    const huff = input.records[2]
    for (let i = 0; i < 256; i++) huff.writeUInt32BE(i < 128 ? 0x81 : 31, table + i * 4)
    huff.writeUInt32BE(0x7fffffff, ranges + 30 * 8)
    huff.writeUInt32BE(0x80000002, ranges + 31 * 8 + 4)
    expect(decodeHuff(input).toString()).toBe('纸A')
  })

  it.each(['sample-old.mobi', 'sample.azw3', 'sample-both.mobi'])('重编码 %s 后正文、章节和目录一致', async fileName => {
    const data = readFileSync(new URL('../fixtures/kindle/' + fileName, import.meta.url))
    const format = fileName.endsWith('.azw3') ? 'azw3' : 'mobi'
    const ctx = { fileName, bookId: 'abc123' }
    const original = await parseKindle(data, ctx, format)
    const book = readKindle(data)
    const plain = decodePalmDoc(book.textRecords, book.compression, book.flags, book.length)
    const encoded = Buffer.from(plain.map(byte => 255 - byte))
    const entries = Array.from({ length: 256 }, (_, i) => Buffer.from([i]))
    // 保留原书的正文记录数及其他索引，仅替换活动版本的压缩方式、正文和词典。
    const text = book.textRecords.map((_, i) => encoded.subarray(4096 * i, 4096 * (i + 1)))
    const dictionary = sample(text, plain.length, entries).records.slice(text.length + 1)
    book.header.writeUInt16BE(17480)
    book.header.writeUInt16BE(0, 242)
    book.header.writeUInt32BE(book.records.length - book.start, 112)
    book.header.writeUInt32BE(dictionary.length, 116)
    book.records.splice(book.start + 1, book.count, ...text)
    const converted = pack([...book.records, ...dictionary])
    expect(decodeHuff(readKindle(converted)).equals(plain)).toBe(true)
    const parsed = await parseKindle(converted, ctx, format)
    expect(parsed.chapters).toEqual(original.chapters)
    expect(parsed.summary.toc).toEqual(original.summary.toc)
    expect(parsed.summary.metadata).toEqual(original.summary.metadata)
  })

  it.each<[string, (input: KindleContainer) => void]>([
    ['HUFF 记录指向正文', b => b.header.writeUInt32BE(1, 112)],
    ['记录数越界', b => b.header.writeUInt32BE(3, 116)],
    ['无效 HUFF 标识', b => b.records[2][0] = 0],
    ['前缀表截断', b => b.records[2].writeUInt32BE(0xffffffff, 8)],
    ['码段表截断', b => b.records[2].writeUInt32BE(0xffffffff, 12)],
    ['零位码', b => b.records[2].writeUInt32BE(0, table + 255 * 4)],
    ['非法字典编号', b => b.textRecords[0][0] = 12],
    ['无效 CDIC 标识', b => b.records[3][0] = 0],
    ['词条偏移覆盖索引', b => b.records[3].writeUInt16BE(0, 16)],
    ['词条偏移越界', b => b.records[3].writeUInt16BE(0xffff, 16)],
    ['词条数据截断', b => b.records[3].writeUInt16BE(0xffff, 20)],
    ['记录尾部截断', b => b.flags = 2],
    ['正文小于声明长度', b => b.length = 4],
    ['正文超过声明长度', b => b.length = 2]
  ])('拒绝%s', (_, damage) => {
    const input = sample([codes(0)], 3)
    damage(input)
    expect(() => decodeHuff(input)).toThrow(expect.objectContaining({ code: 'CORRUPT' }))
  })

  it('拒绝直接、间接循环及空词条', () => {
    for (const dictionary of [[[0]], [[1], [0]], [Buffer.alloc(0)]]) {
      expect(() => decodeHuff(sample([codes(0)], 1, dictionary))).toThrow(expect.objectContaining({ code: 'CORRUPT' }))
    }
  })

  it('限制字典规模、递归深度与正文长度', () => {
    const nested: Phrase[] = Array.from({ length: 70 }, (_, i) => [i + 1])
    const deep = sample([codes(0)], 1, [...nested, Buffer.from('A')])
    const huge = sample([codes(0)], 3)
    huge.records[3].writeUInt32BE(0xffffffff, 8)
    const tooLong = sample([codes(0)], 3)
    tooLong.length = LIMITS.maxSingleEntryBytes + 1
    for (const input of [deep, huge, tooLong]) {
      expect(() => decodeHuff(input)).toThrow(expect.objectContaining({ code: 'TOO_LARGE' }))
    }
  })
})
