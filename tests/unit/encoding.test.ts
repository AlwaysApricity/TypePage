import { describe, expect, it } from 'vitest'
import iconv from 'iconv-lite'
import { decodeText, detectEncoding } from '../../src/main/books/encoding'

describe('detectEncoding', () => {
  it('BOM：UTF-8', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('中文内容', 'utf8')])
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-8', confident: true, hasBom: true })
    expect(decodeText(bytes, 'utf-8')).toBe('中文内容')
  })

  it('BOM：UTF-16LE', () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('中文 Hello', 'utf16le')])
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-16le', confident: true, hasBom: true })
    expect(decodeText(bytes, 'utf-16le')).toBe('中文 Hello')
  })

  it('BOM：UTF-16BE', () => {
    const bytes = Buffer.concat([Buffer.from([0xfe, 0xff]), iconv.encode('中文 Hello', 'utf-16be')])
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-16be', confident: true, hasBom: true })
    expect(decodeText(bytes, 'utf-16be')).toBe('中文 Hello')
  })

  it('无 BOM 的 UTF-8：非 ASCII 字节足够多时可信', () => {
    const text = '这是一段足够长的中文文本，用来确认 UTF-8 编码。'
    const bytes = Buffer.from(text, 'utf8')
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-8', confident: true, hasBom: false })
    expect(decodeText(bytes, 'utf-8')).toBe(text)
  })

  it('纯 ASCII 判为可信的 UTF-8', () => {
    const bytes = Buffer.from('Hello, TypePage! 123', 'utf8')
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-8', confident: true, hasBom: false })
  })

  it('无 BOM 的 UTF-8：非 ASCII 字节在 1–15 之间时不确定', () => {
    // 「你好」6 个非 ASCII 字节
    expect(detectEncoding(Buffer.from('你好', 'utf8'))).toEqual({
      encoding: 'utf-8',
      confident: false,
      hasBom: false
    })
    // 6×2 + 3 = 15 个非 ASCII 字节
    expect(detectEncoding(Buffer.from('é'.repeat(6) + '中', 'utf8'))).toEqual({
      encoding: 'utf-8',
      confident: false,
      hasBom: false
    })
    // 8×2 = 16 个非 ASCII 字节，达到可信阈值
    expect(detectEncoding(Buffer.from('é'.repeat(8), 'utf8'))).toEqual({
      encoding: 'utf-8',
      confident: true,
      hasBom: false
    })
  })

  it('GB18030：解码干净时可信，并能还原原文', () => {
    const text = '这是用 GB18030 编码保存的中文文本，包含标点、数字 123 与英文 mixed。'
    const bytes = iconv.encode(text, 'gb18030')
    expect(detectEncoding(bytes)).toEqual({ encoding: 'gb18030', confident: true, hasBom: false })
    expect(decodeText(bytes, 'gb18030')).toBe(text)
  })

  it('GB18030：替换字符占比过高时不确定', () => {
    const bytes = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
    expect(detectEncoding(bytes)).toEqual({ encoding: 'gb18030', confident: false, hasBom: false })
    expect(decodeText(bytes, 'gb18030')).toContain('\uFFFD')
  })

  it('GB18030：控制字符占比过高时不确定', () => {
    // 严格 UTF-8 因末尾 0xff 失败；10 个 C0 控制字符 / 101 个字符 ≈ 9.9% > 2%
    const bytes = Buffer.concat([Buffer.alloc(10, 0x01), Buffer.alloc(90, 0x41), Buffer.from([0xff])])
    expect(detectEncoding(bytes)).toEqual({ encoding: 'gb18030', confident: false, hasBom: false })
  })

  it('无 BOM 的 UTF-16LE：按 NUL 位序识别', () => {
    const text = 'Hello UTF-16LE, this is plain ASCII text.'
    const bytes = Buffer.from(text, 'utf16le')
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-16le', confident: true, hasBom: false })
    expect(decodeText(bytes, 'utf-16le')).toBe(text)
  })

  it('无 BOM 的 UTF-16BE：按 NUL 位序识别', () => {
    const text = 'Hello UTF-16BE, this is plain ASCII text.'
    const bytes = iconv.encode(text, 'utf-16be')
    expect(detectEncoding(bytes)).toEqual({ encoding: 'utf-16be', confident: true, hasBom: false })
    expect(decodeText(bytes, 'utf-16be')).toBe(text)
  })

  it('空输入按 UTF-8 处理且不抛错', () => {
    expect(detectEncoding(Buffer.alloc(0))).toEqual({ encoding: 'utf-8', confident: true, hasBom: false })
    expect(decodeText(Buffer.alloc(0), 'utf-8')).toBe('')
  })
})

describe('decodeText', () => {
  it('去掉所有 NUL 字符', () => {
    const bytes = Buffer.from('a\u0000b\u0000c', 'utf8')
    expect(decodeText(bytes, 'utf-8')).toBe('abc')
  })

  it('去掉开头 BOM（即使输入是仅含 BOM 的字节）', () => {
    expect(decodeText(Buffer.from([0xef, 0xbb, 0xbf]), 'utf-8')).toBe('')
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('正文', 'utf8')])
    expect(decodeText(withBom, 'utf-8')).toBe('正文')
  })

  it('按指定编码非严格解码，非法字节变为替换字符', () => {
    const bytes = iconv.encode('中文', 'gb18030')
    const decoded = decodeText(bytes, 'utf-8')
    expect(decoded).toContain('\uFFFD')
  })
})
