import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseKindle } from '../../src/main/books/kindle'
import { decodePalmDoc } from '../../src/main/books/palmdoc'
import { readKindle } from '../../src/main/books/kindle-records'

const fixture = (name: string) => readFileSync(new URL('../fixtures/kindle/' + name, import.meta.url))
const parse = (fileName: string, data = fixture(fileName)) =>
  parseKindle(data, { fileName, bookId: 'abc123' }, fileName.endsWith('.azw3') ? 'azw3' : 'mobi')

describe('Kindle 导入到通用排版模型', () => {
  it.each([
    ['sample-old.mobi', 'jpeg'],
    ['sample-cover.mobi', 'jpeg'],
    ['sample-both.mobi', 'svg+xml'],
    ['sample.azw3', 'svg+xml'],
    ['sample-raster.azw3', 'jpeg']
  ])('%s 保留原书顺序、封面和带锚点的目录', async (name, imageType) => {
    const bytes = fixture(name)
    const before = Buffer.from(bytes)
    const { summary, chapters, resources } = await parse(name, bytes)
    const hasStyles = readKindle(bytes).kf8
    expect(bytes.equals(before)).toBe(true)
    expect(summary.format).toBe(name.split('.').pop())
    expect(summary.fingerprint.startsWith(summary.format + '-')).toBe(true)
    expect(summary.metadata).toMatchObject({ title: '纸上小记', author: 'TypePage 示例', language: 'zh' })
    expect(resources.get(summary.metadata.coverPath!)?.mime).toBe('image/' + imageType)
    expect(resources.size).toBe(5)
    expect(chapters).toHaveLength(4)
    expect(summary.toc).toHaveLength(4)
    expect(summary.warnings.filter(w => w.code === 'IMAGE_MISSING' || w.code === 'TOC_GENERATED')).toEqual([])
    for (const [i, chapter] of chapters.entries()) {
      const node = summary.toc[i]
      expect(node.chapterIndex).toBe(i)
      expect(node.children).toHaveLength(2)
      expect(node.title).toBe(chapter.title)
      expect(chapter.html).toContain('tp-ch-title')
      expect(chapter.html).toContain('typepage://book/abc123/')
      expect(chapter.html).not.toMatch(/kindle:|recindex|<script|Table of Contents/)
      if (hasStyles) expect(chapter.css.length).toBeGreaterThan(0)
      for (const child of node.children) {
        expect(child.chapterIndex).toBe(i)
        expect(child.anchor).toContain('tp-ch-' + i + '--')
        expect(chapter.html).toContain('id="' + child.anchor + '"')
      }
    }
    const text = chapters.map(c => c.html).join('')
    expect(text.match(/清晨的雾气还没散尽/g)).toHaveLength(1)
    expect(text.match(/<img /g)).toHaveLength(4)
  })

  it.each(['sample-old.mobi', 'sample.azw3', 'sample-both.mobi'])('拒绝带加密标记的 %s，含合订第二部分', async name => {
    const data = fixture(name)
    readKindle(data).header.writeUInt16BE(2, 12)
    await expect(parse(name, data)).rejects.toMatchObject({ code: 'DRM' })
  })

  it('拒绝混合版本中受保护的第一部分', async () => {
    const data = fixture('sample-both.mobi')
    readKindle(data).records[0].writeUInt16BE(1, 12)
    await expect(parse('dual.mobi', data)).rejects.toMatchObject({ code: 'DRM' })
  })

  it('识别伪装扩展名、截断记录与过大的正文', async () => {
    await expect(parse('x.mobi', Buffer.from('fake'))).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' })
    const data = fixture('sample.azw3')
    await expect(parse('x.azw3', data.subarray(0, 4000))).rejects.toMatchObject({ code: 'CORRUPT' })
    const header = readKindle(data).header
    header.writeUInt32BE(0xffffffff, 4)
    await expect(parse('x.azw3', data)).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('索引和记录范围检查先于排版', async () => {
    const data = fixture('sample.azw3')
    const container = readKindle(data)
    const fdst = container.records[container.header.readUInt32BE(192)]
    fdst.writeUInt32BE(0xffffffff, 8)
    await expect(parse('x.azw3', data)).rejects.toMatchObject({ code: 'CORRUPT' })
    data.writeUInt32BE(0, 86)
    await expect(parse('x.azw3', data)).rejects.toMatchObject({ code: 'CORRUPT' })
  })

  it('目录索引畸形时终止解析，避免越界和死循环', async () => {
    const data = fixture('sample.azw3')
    const { records, header } = readKindle(data)
    const root = records[header.readUInt32BE(248)]
    root.writeUInt32BE(0xffffffff, root.readUInt32BE(4) + 4)
    await expect(parse('x.azw3', data)).rejects.toMatchObject({ code: 'CORRUPT' })
  })

  it('没有 HTML 目录指引的 MOBI 回退到二进制目录', async () => {
    const data = fixture('sample-old.mobi')
    const { header, textRecords, flags, length } = readKindle(data)
    const text = decodePalmDoc(textRecords, 2, flags, length)
    const guide = text.indexOf('type="toc"')
    expect(guide).toBeGreaterThan(0)
    text.write('type="xxx"', guide)
    header.writeUInt16BE(1, 0)
    header.writeUInt16BE(0, 242)
    const rebuilt = Buffer.from(data)
    const { records } = readKindle(rebuilt)
    const content = records.slice(1 + textRecords.length)
    const chunks = textRecords.map((_, i) => text.subarray(i * 4096, (i + 1) * 4096))
    const parts = [header, ...chunks, ...content]
    let offset = data.readUInt32BE(78)
    const table = Buffer.from(data.subarray(0, offset))
    parts.forEach((part, i) => {
      table.writeUInt32BE(offset, 78 + 8 * i)
      offset += part.length
    })
    const { summary } = await parse('nav.mobi', Buffer.concat([table, ...parts]))
    expect(summary.toc).toHaveLength(12)
    expect(summary.toc[0].title).toContain('第一章')
    expect(summary.toc.map(node => node.chapterIndex)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3])
  })

  it('明确拒绝固定版式标记和未知压缩方式', async () => {
    const data = fixture('sample.azw3')
    const header = readKindle(data).header
    header.writeUInt16BE(99, 0)
    await expect(parse('demo.azw3', data)).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' })
    header.writeUInt16BE(2, 0)
    const start = 16 + header.readUInt32BE(20) + 12
    let pos = start
    while (header.readUInt32BE(pos + 4) < 12) pos += header.readUInt32BE(pos + 4)
    header.writeUInt32BE(122, pos)
    header.fill(0, pos + 8, pos + header.readUInt32BE(pos + 4))
    header.write('true', pos + 8)
    await expect(parse('demo.azw3', data)).rejects.toMatchObject({ code: 'FIXED_LAYOUT' })
  })

  it('无 EXTH、无目录、未压缩 Windows-1252 的早期 MOBI 可导入并清理脚本', async () => {
    const text = Buffer.from('<html><body class="book"><h1>Café</h1><p>Été</p><script>bad()</script></body></html>', 'latin1')
    const pdb = Buffer.alloc(96)
    pdb.write('BOOKMOBI', 60)
    pdb.writeUInt16BE(2, 76)
    pdb.writeUInt32BE(96, 78)
    pdb.writeUInt32BE(96 + 132, 86)
    const header = Buffer.alloc(132)
    header.writeUInt16BE(1, 0)
    header.writeUInt32BE(text.length, 4)
    header.writeUInt16BE(1, 8)
    header.write('MOBI', 16)
    header.writeUInt32BE(116, 20)
    header.writeUInt32BE(1252, 28)
    header.writeUInt32BE(6, 36)
    const { summary, chapters } = await parse('ancien.mobi', Buffer.concat([pdb, header, text]))
    expect(summary.metadata.title).toBe('ancien')
    expect(summary.toc[0].title).toBe('Café')
    expect(chapters[0].html).toContain('Été')
    expect(chapters[0].html).not.toContain('bad()')
  })
})
