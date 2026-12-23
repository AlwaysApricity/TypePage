import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FontInfo } from '@shared/types'
import {
  addUserFont,
  clearFontCaches,
  getUserFontBytes,
  hasSystemFont,
  initUserFonts,
  listSystemFonts,
  listUserFonts,
  removeUserFont,
  searchFonts
} from '../../src/main/fonts'
import { readFontNames, readFontNamesFromFile } from '../../src/main/fonts/name-table'

// ---------------------------------------------------------------------------
// 合成字体辅助函数
// ---------------------------------------------------------------------------

const EN = 0x0409
const ZH = 0x0804
const SFNT_TRUETYPE = 0x00010000
const SFNT_OTTO = 0x4f54544f
/** SFNT 头 12 字节 + 单条表目录 16 字节 */
const NAME_TABLE_OFFSET = 12 + 16
const NAME_RECORD_OFFSET = NAME_TABLE_OFFSET + 6

interface NameSpec {
  nameId: number
  value: string
  platform?: number
  encoding?: number
  language?: number
}

function encodeUtf16be(text: string): Buffer {
  const buffer = Buffer.alloc(text.length * 2)
  for (let i = 0; i < text.length; i++) buffer.writeUInt16BE(text.charCodeAt(i), i * 2)
  return buffer
}

function buildNameTable(entries: NameSpec[]): Buffer {
  const recordSize = 12
  const stringOffset = 6 + entries.length * recordSize
  const records: Buffer[] = []
  const strings: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const platform = entry.platform ?? 3
    const encoding = entry.encoding ?? (platform === 1 ? 0 : 1)
    const language = entry.language ?? (platform === 3 ? EN : 0)
    const data = platform === 1 ? Buffer.from(entry.value, 'latin1') : encodeUtf16be(entry.value)
    const record = Buffer.alloc(recordSize)
    record.writeUInt16BE(platform, 0)
    record.writeUInt16BE(encoding, 2)
    record.writeUInt16BE(language, 4)
    record.writeUInt16BE(entry.nameId, 6)
    record.writeUInt16BE(data.length, 8)
    record.writeUInt16BE(offset, 10)
    records.push(record)
    strings.push(data)
    offset += data.length
  }

  const header = Buffer.alloc(6)
  header.writeUInt16BE(0, 0)
  header.writeUInt16BE(entries.length, 2)
  header.writeUInt16BE(stringOffset, 4)
  return Buffer.concat([header, ...records, ...strings])
}

function buildTtf(nameTable: Buffer, sfntVersion = SFNT_TRUETYPE): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt32BE(sfntVersion >>> 0, 0)
  header.writeUInt16BE(1, 4)
  const record = Buffer.alloc(16)
  record.write('name', 0, 'ascii')
  record.writeUInt32BE(0, 4)
  record.writeUInt32BE(NAME_TABLE_OFFSET, 8)
  record.writeUInt32BE(nameTable.length, 12)
  return Buffer.concat([header, record, nameTable])
}

function buildFont(specs: NameSpec[], sfntVersion = SFNT_TRUETYPE): Buffer {
  return buildTtf(buildNameTable(specs), sfntVersion)
}

/** 构造 TTC：每个字体的表目录中的 name 表偏移使用文件内的绝对偏移 */
function buildTtc(faceSpecs: NameSpec[][], sfntVersion = SFNT_TRUETYPE): Buffer {
  const nameTables = faceSpecs.map((specs) => buildNameTable(specs))
  const count = nameTables.length
  const headerSize = 12 + count * 4
  const faceOffsets: number[] = []
  let cursor = headerSize
  for (const table of nameTables) {
    faceOffsets.push(cursor)
    cursor += 12 + 16 + table.length
  }

  const header = Buffer.alloc(headerSize)
  header.write('ttcf', 0, 'ascii')
  header.writeUInt32BE(0x00010000, 4)
  header.writeUInt32BE(count, 8)

  const parts: Buffer[] = [header]
  nameTables.forEach((table, i) => {
    const faceStart = faceOffsets[i]
    header.writeUInt32BE(faceStart, 12 + i * 4)
    const faceHeader = Buffer.alloc(12)
    faceHeader.writeUInt32BE(sfntVersion, 0)
    faceHeader.writeUInt16BE(1, 4)
    const record = Buffer.alloc(16)
    record.write('name', 0, 'ascii')
    record.writeUInt32BE(0, 4)
    record.writeUInt32BE(faceStart + 12 + 16, 8)
    record.writeUInt32BE(table.length, 12)
    parts.push(faceHeader, record, table)
  })
  return Buffer.concat(parts)
}

/** 一份中英文齐全的字体名称：en-US 与 zh-CN 各有族名、子族、全名等 */
function sampleSpecs(options?: { typographic?: boolean }): NameSpec[] {
  const specs: NameSpec[] = [
    { nameId: 1, value: 'Test Sans', language: EN },
    { nameId: 2, value: 'Regular', language: EN },
    { nameId: 4, value: 'Test Sans Regular', language: EN },
    { nameId: 6, value: 'TestSans-Regular', language: EN },
    { nameId: 1, value: '测试黑体', language: ZH },
    { nameId: 2, value: '常规', language: ZH },
    { nameId: 4, value: '测试黑体 常规', language: ZH },
    { platform: 1, encoding: 0, language: 0, nameId: 1, value: 'Test Sans Mac' }
  ]
  if (options?.typographic !== false) {
    specs.push(
      { nameId: 16, value: 'Test Sans Typo', language: EN },
      { nameId: 16, value: '测试黑体 排版', language: ZH },
      { nameId: 17, value: 'Regular', language: EN }
    )
  }
  return specs
}

const tempFiles = new Map<string, Buffer>()

async function writeTempFont(name: string, data: Buffer): Promise<string> {
  const filePath = path.join(tempDir, name)
  await fs.writeFile(filePath, data)
  tempFiles.set(filePath, data)
  return filePath
}

// ---------------------------------------------------------------------------
// 共享临时目录
// ---------------------------------------------------------------------------

let tempDir = ''

beforeAll(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'typepage-fonts-'))
})

afterAll(async () => {
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------
// name 表解析（内存）
// ---------------------------------------------------------------------------

describe('readFontNames：内存解析', () => {
  it('解析 TTF 的 en-US 与 zh-CN 名称，family 取 en-US 的 nameID 16，displayName 取 zh-CN 的 nameID 16', () => {
    const result = readFontNames(buildFont(sampleSpecs()))
    expect(result).not.toBeNull()
    expect(result!.family).toBe('Test Sans Typo')
    expect(result!.displayName).toBe('测试黑体 排版')
    expect(result!.names).toEqual(
      expect.arrayContaining([
        'Test Sans Typo',
        '测试黑体 排版',
        'Test Sans',
        '测试黑体',
        'Test Sans Regular',
        '测试黑体 常规',
        'TestSans-Regular',
        'Test Sans Mac',
        'Regular',
        '常规'
      ])
    )
    expect(result!.names[0]).toBe('Test Sans Typo')
    expect(result!.names[1]).toBe('测试黑体 排版')
    expect(new Set(result!.names).size).toBe(result!.names.length)
  })

  it('没有排版族名时退回 nameID 1，且不混入无关文件', () => {
    const result = readFontNames(buildFont(sampleSpecs({ typographic: false })))
    expect(result).toEqual({
      family: 'Test Sans',
      displayName: '测试黑体',
      names: expect.arrayContaining(['Test Sans', '测试黑体', 'Test Sans Regular', 'TestSans-Regular', 'Test Sans Mac'])
    })
  })

  it('支持 OpenType CFF（OTTO）版本号', () => {
    const result = readFontNames(buildFont(sampleSpecs({ typographic: false }), SFNT_OTTO))
    expect(result).not.toBeNull()
    expect(result!.family).toBe('Test Sans')
    expect(result!.displayName).toBe('测试黑体')
  })

  it('仅含 Macintosh 名称时也能解析', () => {
    const font = buildFont([{ platform: 1, encoding: 0, language: 0, nameId: 1, value: 'Mac Only Font' }])
    expect(readFontNames(font)).toEqual({
      family: 'Mac Only Font',
      displayName: 'Mac Only Font',
      names: ['Mac Only Font']
    })
  })

  it('TTC 遍历多个字体：family/displayName 取第一个，names 合并去重', () => {
    const ttc = buildTtc([
      sampleSpecs({ typographic: false }),
      [
        { nameId: 1, value: 'Second Family', language: EN },
        { nameId: 4, value: 'Second Family Bold', language: EN },
        { nameId: 6, value: 'SecondFamily-Bold', language: EN },
        { nameId: 1, value: '第二字体', language: ZH }
      ]
    ])
    const result = readFontNames(ttc)
    expect(result).not.toBeNull()
    expect(result!.family).toBe('Test Sans')
    expect(result!.displayName).toBe('测试黑体')
    expect(result!.names).toEqual(
      expect.arrayContaining(['Test Sans', '测试黑体', 'Second Family', '第二字体', 'Second Family Bold', 'SecondFamily-Bold'])
    )
    expect(new Set(result!.names).size).toBe(result!.names.length)
  })

  it('空数据、随机字节与截断数据返回 null 且不抛异常', () => {
    expect(readFontNames(new Uint8Array(0))).toBeNull()
    expect(readFontNames(new Uint8Array([0, 1, 2]))).toBeNull()

    const noise = Buffer.alloc(256)
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 37 + 11) & 0xff
    expect(readFontNames(noise)).toBeNull()

    const valid = buildFont(sampleSpecs())
    for (let length = 0; length < valid.length; length++) {
      expect(readFontNames(valid.subarray(0, length))).toBeNull()
    }
  })

  it('缺少 name 表或表目录越界时返回 null', () => {
    const noName = buildFont([{ nameId: 1, value: 'No Name', language: EN }])
    noName.write('head', 12, 'ascii')
    expect(readFontNames(noName)).toBeNull()

    const tooLong = buildFont([{ nameId: 1, value: 'Too Long', language: EN }])
    tooLong.writeUInt32BE(tooLong.length * 2, 12 + 12)
    expect(readFontNames(tooLong)).toBeNull()

    const tooManyTables = buildFont([{ nameId: 1, value: 'Too Many', language: EN }])
    tooManyTables.writeUInt16BE(0xffff, 4)
    expect(readFontNames(tooManyTables)).toBeNull()
  })

  it('记录数离谱（> 10000）返回 null', () => {
    const font = buildFont([{ nameId: 1, value: 'Huge Count', language: EN }])
    font.writeUInt16BE(10001, NAME_TABLE_OFFSET + 2)
    expect(readFontNames(font)).toBeNull()
  })

  it('字符串偏移越界或 stringOffset 非法时视为无效记录/无效表', () => {
    const badStringOffset = buildFont([{ nameId: 1, value: 'Bad Offset', language: EN }])
    badStringOffset.writeUInt16BE(0xffff, NAME_TABLE_OFFSET + 4)
    expect(readFontNames(badStringOffset)).toBeNull()

    const badRecordOffset = buildFont([{ nameId: 1, value: 'Bad Record', language: EN }])
    badRecordOffset.writeUInt16BE(0xfff0, NAME_RECORD_OFFSET + 10)
    expect(readFontNames(badRecordOffset)).toBeNull()

    // 单条记录越界时只丢弃该记录；还有其他有效记录则仍可解析
    const mixed = buildFont([
      { nameId: 1, value: 'Broken Family', language: EN },
      { nameId: 1, value: 'Good Family', language: EN }
    ])
    mixed.writeUInt16BE(0xfff0, NAME_RECORD_OFFSET + 10)
    const result = readFontNames(mixed)
    expect(result).not.toBeNull()
    expect(result!.family).toBe('Good Family')
    expect(result!.names).not.toContain('Broken Family')
  })

  it('UTF-16BE 字符串长度为奇数时该记录无效', () => {
    const single = buildFont([{ nameId: 1, value: 'Odd Font', language: EN }])
    single.writeUInt16BE(3, NAME_RECORD_OFFSET + 8)
    expect(readFontNames(single)).toBeNull()

    const mixed = buildFont([
      { nameId: 1, value: 'Odd Family', language: EN },
      { nameId: 1, value: 'Even Family', language: EN }
    ])
    mixed.writeUInt16BE(3, NAME_RECORD_OFFSET + 8)
    const result = readFontNames(mixed)
    expect(result).not.toBeNull()
    expect(result!.family).toBe('Even Family')
  })

  it('TTC 头部非法（无字体、数量离谱、偏移越界）返回 null', () => {
    const ttc = Buffer.alloc(24)
    ttc.write('ttcf', 0, 'ascii')
    ttc.writeUInt32BE(0x00010000, 4)
    ttc.writeUInt32BE(2, 8)
    ttc.writeUInt32BE(0xfffffff0, 12)
    ttc.writeUInt32BE(200, 16)
    expect(readFontNames(ttc)).toBeNull()

    const zero = Buffer.from(ttc)
    zero.writeUInt32BE(0, 8)
    expect(readFontNames(zero)).toBeNull()

    const huge = Buffer.from(ttc)
    huge.writeUInt32BE(100_000, 8)
    expect(readFontNames(huge)).toBeNull()

    const truncated = Buffer.from(ttc)
    truncated.writeUInt32BE(4, 8)
    expect(readFontNames(truncated)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// name 表解析（文件）
// ---------------------------------------------------------------------------

describe('readFontNamesFromFile', () => {
  it('只读文件片段即可解析 TTF/OTF/TTC，结果与内存解析一致', async () => {
    const ttf = buildFont(sampleSpecs())
    const otf = buildFont(sampleSpecs({ typographic: false }), SFNT_OTTO)
    const ttc = buildTtc([
      sampleSpecs({ typographic: false }),
      [{ nameId: 1, value: 'Second Family', language: EN }]
    ])

    for (const [name, data] of [
      ['read-ttf.ttf', ttf],
      ['read-otf.otf', otf],
      ['read-ttc.ttc', ttc]
    ] as const) {
      const filePath = await writeTempFont(name, data)
      expect(await readFontNamesFromFile(filePath)).toEqual(readFontNames(data))
    }
  })

  it('文件不存在或内容不是字体时返回 null', async () => {
    expect(await readFontNamesFromFile(path.join(tempDir, 'does-not-exist.ttf'))).toBeNull()
    const garbage = await writeTempFont('garbage.ttf', Buffer.from('this is not a font file', 'utf8'))
    expect(await readFontNamesFromFile(garbage)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 搜索
// ---------------------------------------------------------------------------

function mockFont(partial: Partial<FontInfo> & Pick<FontInfo, 'id' | 'family' | 'displayName'>): FontInfo {
  return { names: [], source: 'system', ...partial }
}

describe('searchFonts', () => {
  const fonts: FontInfo[] = [
    mockFont({ id: 'sys:SimSun', family: 'SimSun', displayName: '宋体', names: ['SimSun', '宋体', 'NSimSun', 'SimSun-ExtB'] }),
    mockFont({
      id: 'sys:Microsoft YaHei',
      family: 'Microsoft YaHei',
      displayName: '微软雅黑',
      names: ['Microsoft YaHei', '微软雅黑', 'MicrosoftYaHei']
    }),
    mockFont({
      id: 'user:1',
      family: 'TypePageUser1',
      displayName: 'Source Han Serif SC',
      names: ['Source Han Serif SC', '思源宋体', 'SourceHanSerifSC-Regular'],
      source: 'user',
      url: 'typepage://font/1'
    })
  ]

  it('空查询返回全部并保持原顺序', () => {
    expect(searchFonts(fonts, '')).toEqual(fonts)
    expect(searchFonts(fonts, '   ')).toEqual(fonts)
    expect(searchFonts(fonts, '')).not.toBe(fonts)
  })

  it('中文名可搜索', () => {
    expect(searchFonts(fonts, '宋体').map((font) => font.id)).toEqual(['sys:SimSun', 'user:1'])
    expect(searchFonts(fonts, '微软雅黑').map((font) => font.id)).toEqual(['sys:Microsoft YaHei'])
    expect(searchFonts(fonts, '思源').map((font) => font.id)).toEqual(['user:1'])
  })

  it('英文名大小写不敏感，并匹配 family 与 displayName', () => {
    expect(searchFonts(fonts, 'simsun').map((font) => font.id)).toEqual(['sys:SimSun'])
    expect(searchFonts(fonts, 'SIMSUN-EXTB').map((font) => font.id)).toEqual(['sys:SimSun'])
    expect(searchFonts(fonts, 'MICROSOFTYAHEI').map((font) => font.id)).toEqual(['sys:Microsoft YaHei'])
    expect(searchFonts(fonts, 'typepageuser1').map((font) => font.id)).toEqual(['user:1'])
    expect(searchFonts(fonts, 'SOURCE HAN').map((font) => font.id)).toEqual(['user:1'])
  })

  it('displayName 与 names 分别参与匹配', () => {
    const onlyDisplay = [mockFont({ id: 'x', family: 'TypePageUser9', displayName: '专题名称', names: ['Alias Only'] })]
    expect(searchFonts(onlyDisplay, '专题')).toHaveLength(1)
    expect(searchFonts(onlyDisplay, 'alias')).toHaveLength(1)
  })

  it('无匹配返回空数组', () => {
    expect(searchFonts(fonts, '不存在的字体')).toEqual([])
    expect(searchFonts(fonts, 'zzzz-no-such-font')).toEqual([])
    expect(searchFonts([], '宋体')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 用户字体
// ---------------------------------------------------------------------------

const USER_A_SPECS: NameSpec[] = [
  { nameId: 1, value: 'User Alpha', language: EN },
  { nameId: 4, value: 'User Alpha Regular', language: EN },
  { nameId: 6, value: 'UserAlpha-Regular', language: EN },
  { nameId: 1, value: '用户阿尔法', language: ZH },
  { platform: 1, encoding: 0, language: 0, nameId: 1, value: 'User Alpha Mac' }
]

const USER_B_SPECS: NameSpec[] = [
  { nameId: 1, value: 'User Beta', language: EN },
  { nameId: 1, value: '用户贝塔', language: ZH }
]

const USER_C1_SPECS: NameSpec[] = [
  { nameId: 1, value: 'User Gamma', language: EN },
  { nameId: 1, value: '用户伽马', language: ZH }
]

const USER_C2_SPECS: NameSpec[] = [
  { nameId: 1, value: 'User Delta', language: EN },
  { nameId: 1, value: '用户德尔塔', language: ZH }
]

describe('用户字体管理', () => {
  let ttfPath = ''
  let otfPath = ''
  let ttcPath = ''
  let ttfBytes: Buffer
  let otfBytes: Buffer
  let ttcBytes: Buffer

  beforeAll(async () => {
    ttfBytes = buildFont(USER_A_SPECS)
    otfBytes = buildFont(USER_B_SPECS, SFNT_OTTO)
    ttcBytes = buildTtc([USER_C1_SPECS, USER_C2_SPECS])
    // 中文 + 空格文件名
    ttfPath = await writeTempFont('测试 字体.ttf', ttfBytes)
    otfPath = await writeTempFont('beta.otf', otfBytes)
    ttcPath = await writeTempFont('gamma.ttc', ttcBytes)
  })

  it('addUserFont 解析名称并生成用户字体条目', async () => {
    const info = await addUserFont(ttfPath)
    expect(info.id).toBe('user:1')
    expect(info.family).toBe('TypePageUser1')
    expect(info.displayName).toBe('用户阿尔法')
    expect(info.source).toBe('user')
    expect(info.url).toBe('typepage://font/1')
    expect(info.filePath).toBe(path.resolve(ttfPath))
    expect(info.names).toEqual(
      expect.arrayContaining([
        'User Alpha',
        '用户阿尔法',
        'User Alpha Regular',
        'UserAlpha-Regular',
        'User Alpha Mac',
        '测试 字体'
      ])
    )
    expect(info.names).not.toContain('测试 字体.ttf')
    expect(listUserFonts()).toHaveLength(1)
    expect(listUserFonts()[0]!.id).toBe('user:1')
  })

  it('同一路径重复添加返回已有条目，不新增也不占用序号', async () => {
    const again = await addUserFont(ttfPath)
    expect(again.id).toBe('user:1')
    expect(again.family).toBe('TypePageUser1')

    // 未规范化的等价路径同样识别为重复添加
    const equivalentPath = path.join(tempDir, 'sub', '..', path.basename(ttfPath))
    const normalized = await addUserFont(equivalentPath)
    expect(normalized.id).toBe('user:1')
    expect(listUserFonts()).toHaveLength(1)
  })

  it('支持 OTF 与 TTC，序号依次递增', async () => {
    const otfInfo = await addUserFont(otfPath)
    expect(otfInfo.id).toBe('user:2')
    expect(otfInfo.family).toBe('TypePageUser2')
    expect(otfInfo.displayName).toBe('用户贝塔')
    expect(otfInfo.url).toBe('typepage://font/2')

    const ttcInfo = await addUserFont(ttcPath)
    expect(ttcInfo.id).toBe('user:3')
    expect(ttcInfo.family).toBe('TypePageUser3')
    expect(ttcInfo.displayName).toBe('用户伽马')
    expect(ttcInfo.names).toEqual(
      expect.arrayContaining(['User Gamma', '用户伽马', 'User Delta', '用户德尔塔', 'gamma'])
    )
    expect(listUserFonts().map((font) => font.id)).toEqual(['user:1', 'user:2', 'user:3'])
  })

  it('getUserFontBytes 返回原始字节与正确的 mime', async () => {
    const ttf = await getUserFontBytes('user:1')
    expect(ttf).not.toBeNull()
    expect(ttf!.mime).toBe('font/ttf')
    expect(Buffer.from(ttf!.bytes).equals(ttfBytes)).toBe(true)

    const otf = await getUserFontBytes('user:2')
    expect(otf).not.toBeNull()
    expect(otf!.mime).toBe('font/otf')
    expect(Buffer.from(otf!.bytes).equals(otfBytes)).toBe(true)

    const ttc = await getUserFontBytes('user:3')
    expect(ttc).not.toBeNull()
    expect(ttc!.mime).toBe('font/collection')
    expect(Buffer.from(ttc!.bytes).equals(ttcBytes)).toBe(true)

    expect(await getUserFontBytes('user:999')).toBeNull()
    expect(await getUserFontBytes('sys:SimSun')).toBeNull()
  })

  it('拒绝不支持的扩展名、不存在的文件、损坏内容与目录', async () => {
    const fakeExt = await writeTempFont('fake.woff', ttfBytes)
    await expect(addUserFont(fakeExt)).rejects.toThrow(/不是受支持的字体格式/)

    await expect(addUserFont(path.join(tempDir, '缺失字体.ttf'))).rejects.toThrow(/无法读取字体文件/)
    await expect(addUserFont('')).rejects.toThrow(/无法读取字体文件/)

    const bad = await writeTempFont('bad.ttf', Buffer.alloc(64, 0x5a))
    await expect(addUserFont(bad)).rejects.toThrow(/不是受支持的字体格式|无法读取字体文件/)

    const dirPath = path.join(tempDir, 'folder.ttf')
    await fs.mkdir(dirPath, { recursive: true })
    await expect(addUserFont(dirPath)).rejects.toThrow(/无法读取字体文件/)

    expect(listUserFonts()).toHaveLength(3)
  })

  it('removeUserFont 移除条目、清理读取映射，且序号不复用', async () => {
    removeUserFont('user:1')
    expect(listUserFonts().map((font) => font.id)).toEqual(['user:2', 'user:3'])
    expect(await getUserFontBytes('user:1')).toBeNull()

    // 重复移除或不存在的 id 不抛错
    removeUserFont('user:1')
    removeUserFont('user:999')

    const readded = await addUserFont(ttfPath)
    expect(readded.id).toBe('user:4')
    expect(readded.family).toBe('TypePageUser4')
    expect(readded.url).toBe('typepage://font/4')
    expect(listUserFonts().map((font) => font.id)).toEqual(['user:2', 'user:3', 'user:4'])
  })

  it('字体文件被删除后 getUserFontBytes 返回 null', async () => {
    const removable = await writeTempFont('to-delete.ttf', ttfBytes)
    const info = await addUserFont(removable)
    expect(info.id).toBe('user:5')
    await fs.rm(removable)
    expect(await getUserFontBytes('user:5')).toBeNull()
    removeUserFont('user:5')
    expect(listUserFonts().map((font) => font.id)).toEqual(['user:2', 'user:3', 'user:4'])
  })

  it('用户字体列表可被 searchFonts 检索', () => {
    const list = listUserFonts()
    expect(searchFonts(list, '用户贝塔').map((font) => font.id)).toEqual(['user:2'])
    expect(searchFonts(list, 'beta.otf').length).toBe(0)
    expect(searchFonts(list, 'user gamma').map((font) => font.id)).toEqual(['user:3'])
  })
})

describe('用户字体清单', () => {
  it('重启后按路径恢复编号、URL 和字体，清单不包含字体副本', async () => {
    const dir = path.join(tempDir, '用户 资料')
    const file = await writeTempFont('持久化 字体.ttf', buildFont(USER_A_SPECS))
    await initUserFonts(dir)
    const font = await addUserFont(file)
    expect(await fs.readdir(dir)).toEqual(['user-fonts.json'])
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'user-fonts.json'), 'utf-8'))
    expect(manifest).toEqual({ version: 1, nextIndex: 2, fonts: [{ index: 1, filePath: file }] })
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([font])
    expect(await addUserFont(file)).toEqual(font)
    expect(Buffer.from((await getUserFontBytes(font.id))!.bytes)).toEqual(tempFiles.get(file))
    await removeUserFont(font.id)
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([])
    expect((await addUserFont(file)).id).toBe('user:2')
  })

  it('文件暂时缺失时隐藏该字体，后续增删保留空位，原路径再次可用时恢复', async () => {
    const dir = path.join(tempDir, 'missing')
    const file = await writeTempFont('移动盘.ttf', buildFont(USER_A_SPECS))
    const other = await writeTempFont('其他字体.otf', buildFont(USER_B_SPECS, SFNT_OTTO))
    await initUserFonts(dir)
    const original = await addUserFont(file)
    await fs.rm(file)
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([])
    expect(await getUserFontBytes(original.id)).toBeNull()
    const added = await addUserFont(other)
    expect(added.family).toBe('TypePageUser2')
    expect(await getUserFontBytes(original.id)).toBeNull()
    await fs.writeFile(file, tempFiles.get(file)!)
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([original, added])
  })

  it('并发增删写入有序，重复文件只登记一次，移除的序号不复用', async () => {
    const dir = path.join(tempDir, 'concurrent')
    const fileA = await writeTempFont('alpha-1.ttf', buildFont(USER_A_SPECS))
    const fileB = await writeTempFont('alpha-2.ttf', buildFont(USER_B_SPECS))
    await initUserFonts(dir)
    const [a, b, duplicate] = await Promise.all([addUserFont(fileA), addUserFont(fileB), addUserFont(fileA)])
    expect(a).toEqual(duplicate)
    expect(a.id).not.toBe(b.id)
    await initUserFonts(dir)
    expect(listUserFonts()).toHaveLength(2)
    await Promise.all([removeUserFont(a.id), removeUserFont(b.id)])
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([])
    expect((await addUserFont(fileB)).id).toBe('user:3')
  })

  it('损坏的清单、相对路径、重复序号和过小的 nextIndex 不会让错误字体占用旧编号', async () => {
    const dir = await fs.mkdtemp(path.join(tempDir, 'invalid-'))
    const manifest = path.join(dir, 'user-fonts.json')
    const file = await writeTempFont('清单检查.ttf', buildFont(USER_A_SPECS))
    const other = await writeTempFont('清单检查2.ttf', buildFont(USER_B_SPECS))
    await fs.writeFile(manifest, '{')
    await initUserFonts(dir)
    expect(listUserFonts()).toEqual([])
    expect((await addUserFont(file)).id).not.toBe('user:1')
    await fs.writeFile(manifest, JSON.stringify({
      version: 1,
      nextIndex: 1,
      fonts: [
        { index: 4, filePath: file }, { index: 4, filePath: other }, null,
        { index: 5, filePath: file }, { index: 6, filePath: 'relative.ttf' }
      ]
    }))
    await initUserFonts(dir)
    expect(listUserFonts().map((font) => font.id)).toEqual(['user:4'])
    expect((await addUserFont(other)).id).toBe('user:7')
  })
})

// ---------------------------------------------------------------------------
// 系统字体（Windows）
// ---------------------------------------------------------------------------

const isWindows = process.platform === 'win32'
const regAvailable = ((): boolean => {
  if (!isWindows) return false
  try {
    const output: Buffer = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'], {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 10_000,
      maxBuffer: 8 * 1024 * 1024
    })
    return output.length > 0
  } catch {
    return false
  }
})()

const describeSystem = isWindows && regAvailable ? describe : describe.skip

describeSystem('listSystemFonts（Windows 本机）', () => {
  it('返回非空、字段完整且 id 唯一的系统字体列表，并支持缓存与失效', async () => {
    clearFontCaches()
    expect(hasSystemFont('Arial')).toBe(false)

    const fonts = await listSystemFonts()
    expect(Array.isArray(fonts)).toBe(true)
    expect(fonts.length).toBeGreaterThan(0)

    const ids = new Set<string>()
    for (const font of fonts) {
      expect(font.id).toBe(`sys:${font.family}`)
      expect(font.source).toBe('system')
      expect(typeof font.family).toBe('string')
      expect(font.family.trim().length).toBeGreaterThan(0)
      expect(typeof font.displayName).toBe('string')
      expect(font.displayName.trim().length).toBeGreaterThan(0)
      expect(Array.isArray(font.names)).toBe(true)
      expect(font.names.length).toBeGreaterThan(0)
      expect(font.names).toContain(font.family)
      expect(font.url).toBeUndefined()
      expect(font.filePath).toBeUndefined()
      expect(ids.has(font.id)).toBe(false)
      ids.add(font.id)
    }

    const samples = fonts.slice(0, 5).map((font) => `${font.displayName}(${font.family})`)
    console.log(`[fonts] 枚举到 ${fonts.length} 个系统字体，例如：${samples.join('、')}`)

    const first = fonts[0]!
    expect(hasSystemFont(first.family)).toBe(true)
    expect(hasSystemFont(first.family.toUpperCase())).toBe(true)
    expect(hasSystemFont('肯定不存在的字体名XYZ')).toBe(false)

    // 命中缓存
    const cached = await listSystemFonts()
    expect(cached).toEqual(fonts)

    // refresh 重新枚举
    const refreshed = await listSystemFonts({ refresh: true })
    expect(refreshed.length).toBeGreaterThan(0)
    expect(hasSystemFont(first.family)).toBe(true)

    // 清缓存后 hasSystemFont 返回 false，直到重新枚举
    clearFontCaches()
    expect(hasSystemFont(first.family)).toBe(false)
    const reloaded = await listSystemFonts()
    expect(reloaded.length).toBeGreaterThan(0)
    expect(hasSystemFont(first.family)).toBe(true)
    clearFontCaches()
  })
})
