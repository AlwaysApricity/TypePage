import * as cheerio from 'cheerio'
import { LIMITS } from '@shared/constants'
import { collapseWhitespace } from '@shared/util/text'
import type { RawTocNode } from './epub'
import { kindleIndex } from './kindle-index'
import { corrupt, tooLarge, type KindleContainer } from './kindle-records'

export interface KindleContent {
  documents: { href: string; raw: string }[]
  toc: RawTocNode[]
  tocPage?: string
  resolve: (uri: string) => string | undefined
}

function documentPath(index: number) {
  return 'section-' + (index + 1) + '.xhtml'
}

function navigation(book: KindleContainer, target: (values: Record<number, number[]>) => string | undefined) {
  const { entries, labels } = kindleIndex(book, 244, 5000)
  const nodes = entries.map(({ values }) => {
    const targetPath = target(values)
    const title = collapseWhitespace(labels.get(values[3]?.[0]) ?? '').slice(0, 200)
    if (!targetPath || !title) return undefined
    const item: RawTocNode = { title, targetPath, fragment: undefined, children: [] }
    return item
  })
  const toc: RawTocNode[] = []
  const levels: number[] = []
  for (const [i, node] of nodes.entries()) {
    if (!node) continue
    const parent = entries[i].values[21]?.[0]
    // 仅允许向前引用已经建立的父项，避免目录循环。
    if (parent !== undefined && parent < i && nodes[parent] && levels[parent] < 6) {
      nodes[parent].children.push(node)
      levels[i] = levels[parent] + 1
    } else {
      toc.push(node)
      levels[i] = 0
    }
  }
  return toc
}

// KF8 的骨架与片段按字节编址。以一次线性拷贝重建每章，最后再解码多字节文字。
export function readKf8(book: KindleContainer, text: Buffer): KindleContent {
  const skeletons = kindleIndex(book, 252, LIMITS.maxChapters).entries
  const fragments = kindleIndex(book, 248, 200_000).entries
  if (!skeletons.length) corrupt()
  const targets = new Map<number, string>()
  const documents: KindleContent['documents'] = []
  let cursor = 0
  let previousEnd = 0
  for (const { values } of skeletons) {
    const [start, size] = values[6] ?? []
    const count = values[1]?.[0]
    if (start === undefined || size === undefined || count === undefined ||
        start < previousEnd || cursor + count > fragments.length) corrupt()
    const href = documentPath(documents.length)
    const pieces = fragments.slice(cursor, cursor + count)
    cursor += count
    const length = pieces.reduce((sum, f) => sum + f.values[6]?.[1], size)
    if (!Number.isSafeInteger(length) || start + length > book.flows[0][1]) corrupt()
    previousEnd = start + length
    const result = Buffer.allocUnsafe(length)
    let from = start
    let to = 0
    for (const { key, values: fragment } of pieces) {
      const [offset, bytes] = fragment[6] ?? []
      const gap = Number(key) - start - to
      const source = start + size + offset
      if (offset === undefined || !Number.isSafeInteger(gap) || gap < 0 ||
          from + gap > start + size || source + bytes > previousEnd) corrupt()
      to += text.copy(result, to, from, from + gap)
      from += gap
      to += text.copy(result, to, source, source + bytes)
      if (fragment[4]) targets.set(fragment[4][0], href)
    }
    to += text.copy(result, to, from, start + size)
    if (to !== length) corrupt()
    documents.push({ href, raw: book.decoder.decode(result) })
  }
  if (cursor !== fragments.length) corrupt()
  const resolve = (uri: string) => {
    const match = /^kindle:pos:fid:([0-9a-v]+):off:[0-9a-v]+$/i.exec(uri)
    return match ? targets.get(parseInt(match[1], 32)) : undefined
  }
  const toc = navigation(book, values => targets.get(values[6]?.[0]))
  const guide = kindleIndex(book, 260, 5000).entries.find(item => item.key.split(/\s/).includes('toc'))?.values
  return { documents, resolve, toc, tocPage: guide && targets.get(guide[6]?.[0] ?? guide[3]?.[0]) }
}

export function readClassic(book: KindleContainer, text: Buffer): KindleContent {
  // 旧版 filepos 也是字节地址，latin1 保持字符串下标与原始记录的字节下标相同。
  const binary = text.toString('latin1')
  const starts = [0]
  const documents: KindleContent['documents'] = []
  let from = 0
  const add = (end: number) => {
    if (documents.length >= LIMITS.maxChapters) tooLarge()
    documents.push({ href: documentPath(documents.length), raw: book.decoder.decode(text.subarray(from, end)) })
  }
  for (const match of binary.matchAll(/<(?:mbp:)?pagebreak\b[^>]*>/gi)) {
    add(match.index)
    starts.push(match.index)
    from = match.index + match[0].length
  }
  add(text.length)
  function position(value: string) {
    const n = Number(value)
    if (!value || !Number.isInteger(n) || n < 0 || n >= text.length) return undefined
    let low = 0
    let high = starts.length
    while (low + 1 < high) {
      const mid = (low + high) >>> 1
      if (starts[mid] > n) high = mid
      else low = mid
    }
    return documents[low]
  }
  const resolve = (uri: string) => position(uri)?.href
  const guide = /<reference\b(?=[^>]*\btype\s*=\s*["']?toc\b)[^>]*\bfilepos\s*=\s*["']?(\d+)/i.exec(binary)
  const contents = guide && position(guide[1])
  const toc: RawTocNode[] = []
  if (contents) {
    const $ = cheerio.load(contents.raw)
    const parents: { node: RawTocNode; indent: number }[] = []
    $('a[filepos]').each((i, link) => {
      if (i >= 5000) return false
      const targetPath = resolve($(link).attr('filepos') ?? '')
      const title = collapseWhitespace($(link).text()).slice(0, 200)
      if (!targetPath || !title) return
      const indent = Math.min(6, $(link).parents('blockquote, li').length)
      const node = { targetPath, title, fragment: undefined, children: [] }
      while (parents.length && parents.at(-1)!.indent >= indent) parents.pop()
      const parent = parents.at(-1)?.node
      if (parent) parent.children.push(node)
      else toc.push(node)
      parents.push({ node, indent })
    })
  }
  if (!toc.length) toc.push(...navigation(book, values => resolve(String(values[1]?.[0]))))
  return { documents, resolve, toc, tocPage: contents?.href }
}
