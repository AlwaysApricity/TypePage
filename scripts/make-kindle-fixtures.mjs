// Optional integration fixtures. Set EBOOK_CONVERT to calibre's executable if it is not on PATH.
// This tool never runs during installation, regular tests, packaging or book import.
// Regeneration replaces committed samples. Calibre generates fresh IDs and timestamps.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadImage } from '@napi-rs/canvas'

const root = path.resolve(import.meta.dirname, '..')
const source = path.join(root, 'resources/sample/typepage-sample.epub')
const out = path.join(root, 'tests/fixtures/kindle')
const candidates = process.platform === 'win32'
  ? ['Calibre2', 'Calibre Zen'].map(folder => path.join(process.env.ProgramFiles ?? 'C:\\Program Files', folder, 'ebook-convert.exe'))
  : ['/Applications/calibre.app/Contents/MacOS/ebook-convert']
const executable = process.env.EBOOK_CONVERT || candidates.find(file => existsSync(file)) || 'ebook-convert'
const work = await mkdtemp(path.join(tmpdir(), 'typepage-kindle-'))

// Check the actual PDB headers. A .mobi filename alone cannot distinguish old and combined output.
async function convert(input, name, versions, args = []) {
  const target = path.join(work, name)
  try {
    execFileSync(executable, [input, target, ...args], {
      env: { ...process.env, CALIBRE_CONFIG_DIRECTORY: path.join(work, 'profile'), CALIBRE_OVERRIDE_LANG: 'en' },
      cwd: work, windowsHide: true, timeout: 120000, encoding: 'utf8'
    })
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('找不到 ebook-convert。请将 EBOOK_CONVERT 设为该程序的完整路径。')
    throw error
  }
  const data = await readFile(target)
  assert.equal(data.toString('ascii', 60, 68), 'BOOKMOBI', name)
  const offsets = Array.from({ length: data.readUInt16BE(76) }, (_, i) => data.readUInt32BE(78 + 8 * i))
  const records = offsets.map((start, i) => data.subarray(start, offsets[i + 1]))
  const headers = records.filter(r => r.toString('ascii', 16, 20) === 'MOBI')
  assert.deepEqual(headers.map(h => h.readUInt32BE(36)), versions, name)
  assert.ok(headers.every(h => h.readUInt16BE(12) === 0), 'Expected unencrypted sample')
  console.log(name, versions.join('+'), data.length, 'bytes')
  return { target, records }
}

try {
  const old = await convert(source, 'sample-old.mobi', [6], ['--mobi-file-type=old'])
  const hybrid = await convert(source, 'sample-both.mobi', [6, 8], ['--mobi-file-type=both'])
  const svg = await convert(source, 'sample.azw3', [8])

  // The sample has exactly one portrait SVG. Reuse its MOBI raster as an explicit
  // cover to exercise EXTH cover offsets independently of the front matter.
  const covers = []
  for (const record of old.records) {
    if (record[0] !== 0xff || record[1] !== 0xd8) continue
    const image = await loadImage(record)
    if (image.height > image.width) covers.push(record)
  }
  assert.equal(covers.length, 1, 'Expected one portrait illustration in the sample')
  const cover = path.join(work, 'cover.jpg')
  await writeFile(cover, covers[0])
  const explicit = await convert(source, 'sample-cover.mobi', [6], [
    '--mobi-file-type=old', '--remove-first-image', '--cover=' + cover
  ])
  const raster = await convert(explicit.target, 'sample-raster.azw3', [8])
  await mkdir(out, { recursive: true })
  for (const { target } of [old, hybrid, svg, explicit, raster]) {
    await copyFile(target, path.join(out, path.basename(target)))
  }
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 4 })
}
