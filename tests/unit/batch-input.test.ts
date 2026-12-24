import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectBooks } from '../../src/main/batch-input'

describe('批量导入', () => {
  let root: string
  const file = (name: string) => path.join(root, name)
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'typepage-books-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('递归扫描四种格式，按数字排序，忽略隐藏项、目录链接和无关文件', async () => {
    await mkdir(file('子目录'))
    await mkdir(file('.hidden'))
    await symlink(root, file('子目录/链接'), 'junction')
    for (const book of ['10.EPUB', '2.Mobi', '子目录/3.AZW3', '子目录/4.txt', '.hidden/书.epub', '.cache.txt', '笔记.pdf']) {
      await writeFile(file(book), '')
    }
    const result = await collectBooks([root])
    expect(result.paths).toEqual(['2.Mobi', '10.EPUB', '子目录/3.AZW3', '子目录/4.txt'].map(file))
    expect(result.skipped).toBe(0)
  })

  it('合并文件与目录选择，保留已移动文件用于显示失败原因', async () => {
    await writeFile(file('第一本.txt'), '')
    const result = await collectBooks([file('已移动.epub'), file('第一本.txt'), root, file('图片.png')])
    expect(result.paths).toEqual([file('已移动.epub'), file('第一本.txt')])
    expect(result.skipped).toBe(2)
  })
})
