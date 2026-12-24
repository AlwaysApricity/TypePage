import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodePalmDoc } from '../../src/main/books/palmdoc'
import { LIMITS } from '../../src/shared/constants'

describe('PalmDOC 正文解压', () => {
  it.each([
    ['sample-old.mobi', [6]],
    ['sample-cover.mobi', [6]],
    ['sample-both.mobi', [6, 8]],
    ['sample.azw3', [8]],
    ['sample-raster.azw3', [8]]
  ] as const)('逐个解压 %s 中的全部版本', (file, expected) => {
    const data = readFileSync(new URL('../fixtures/kindle/' + file, import.meta.url))
    const offsets = Array.from({ length: data.readUInt16BE(76) }, (_, i) => data.readUInt32BE(78 + 8 * i))
    const records = offsets.map((offset, i) => data.subarray(offset, offsets[i + 1]))
    const versions: number[] = []
    for (const [index, header] of records.entries()) {
      if (header.toString('ascii', 16, 20) !== 'MOBI') continue
      versions.push(header.readUInt32BE(36))
      const length = header.readUInt32BE(4)
      const text = decodePalmDoc(
        records.slice(index + 1, index + 1 + header.readUInt16BE(8)),
        header.readUInt16BE(0), header.readUInt16BE(0xf2), length
      )
      expect(text.length).toBe(length)
      const html = new TextDecoder('utf-8', { fatal: true }).decode(text)
      for (const phrase of ['清晨的雾气还没散尽', '一张全开的纸平铺在案上', '折好的书帖码成一摞', '我的书里夹过很多东西']) {
        expect(html).toContain(phrase)
      }
    }
    expect(versions).toEqual(expected)
  })

  it('不压缩时也跳过多字节重叠和多个后缀，支持逆向多字节长度', () => {
    const first = Buffer.concat([
      Buffer.from([0xe4, 0xb9, 0xa6, 2]), // 书，末两字节与下一条记录重叠
      Buffer.alloc(128), Buffer.from([0x81, 2]), // 130 字节
      Buffer.from([0x00, 0x82])
    ])
    const second = Buffer.from([0xb9, 0xa6, 0, 0x81, 0x81])
    expect(decodePalmDoc([first, second], 1, 0b1011, 3).toString()).toBe('书')
  })

  it('支持原字节组、控制字符、重叠回溯和空格缩写', () => {
    const input = Buffer.from([0, 9, 3, 0x01, 0x88, 0xff, 65, 0x80, 0x0f, 0xe2])
    const expected = Buffer.concat([Buffer.from([0, 9, 1, 0x88, 0xff]), Buffer.from('A'.repeat(11) + ' b')])
    expect(decodePalmDoc([input], 2, 0, expected.length)).toEqual(expected)
  })

  it('不允许回溯到前一条记录或读取被剥离的尾部', () => {
    expect(() => decodePalmDoc([Buffer.from('A'), Buffer.from([0x80, 8])], 2, 0, 4))
      .toThrow(expect.objectContaining({ code: 'CORRUPT' }))
    expect(() => decodePalmDoc([Buffer.from([1, 0x81])], 2, 2, 1))
      .toThrow(expect.objectContaining({ code: 'CORRUPT' }))
  })

  it.each([
    [[65], 1, 0, 0], // 原始记录过长
    [[65], 2, 0, 2], // 声明长度过大
    [[1], 2, 0, 1], // 缺少原字节
    [[0x80], 2, 0, 3], // 缺少回溯参数
    [[0x80, 0], 2, 0, 3], // 回溯距离为零
    [[65, 0x80, 8], 2, 0, 3], // 回溯后输出越界
    [[0xff], 2, 0, 1], // 展开空格后输出越界
    [[3], 1, 1, 0], // 重叠尾部长度越界
    [[0x80], 2, 2, 0], // 后缀长度为零
    [[0x82], 2, 2, 0], // 后缀长度越界
    [[0x81, 0, 0, 0, 0], 2, 2, 0] // 无效变长整数
  ] as const)('拒绝损坏记录 %j，压缩方式 %i，尾标 %i，长度 %i', (input, compression, flags, length) => {
    expect(() => decodePalmDoc([Buffer.from(input)], compression, flags, length))
      .toThrow(expect.objectContaining({ code: 'CORRUPT' }))
  })

  it('分配内存前拒绝过大书籍和未知压缩方式', () => {
    expect(() => decodePalmDoc([], 1, 0, LIMITS.maxSingleEntryBytes + 1))
      .toThrow(expect.objectContaining({ code: 'TOO_LARGE' }))
    expect(() => decodePalmDoc([], 17480, 0, 0))
      .toThrow(expect.objectContaining({ code: 'UNSUPPORTED_FORMAT' }))
  })
})
