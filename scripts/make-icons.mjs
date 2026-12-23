// npm run icons — 用同一个矢量图生成多分辨率 Windows 和 macOS 图标。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'

const output = new URL('../build/', import.meta.url)
await mkdir(output, { recursive: true })
const svg = await readFile(new URL('../resources/icon.svg', import.meta.url))
const image = await loadImage(svg)
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024]
const png = new Map()
for (const size of sizes) {
  const canvas = createCanvas(size, size)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, size, size)
  png.set(size, canvas.toBuffer('image/png'))
}

// ICO 中每个目录项指向一张透明 PNG。长度 256 用单字节 0 表示。
const winSizes = sizes.filter((size) => size <= 256)
const dir = Buffer.alloc(6 + 16 * winSizes.length)
dir.writeUInt16LE(1, 2)
dir.writeUInt16LE(winSizes.length, 4)
let offset = dir.length
winSizes.forEach((size, index) => {
  const position = 6 + index * 16
  dir[position] = dir[position + 1] = size === 256 ? 0 : size
  dir.writeUInt16LE(1, position + 4)
  dir.writeUInt16LE(32, position + 6)
  dir.writeUInt32LE(png.get(size).length, position + 8)
  dir.writeUInt32LE(offset, position + 12)
  offset += png.get(size).length
})
await writeFile(new URL('icon.ico', output), Buffer.concat([dir, ...winSizes.map((size) => png.get(size))]))

// ICNS 的普通和 Retina 图标分别标记像素密度，块长度包含 8 字节头。
function chunk(type, data) {
  const header = Buffer.alloc(8)
  header.write(type, 0, 'ascii')
  header.writeUInt32BE(data.length + 8, 4)
  return Buffer.concat([header, data])
}
const macSizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic11: 32, ic12: 64, ic13: 256, ic14: 512, ic10: 1024 }
const images = Object.entries(macSizes).map(([type, size]) => chunk(type, png.get(size)))
await writeFile(new URL('icon.icns', output), chunk('icns', Buffer.concat(images)))
await writeFile(new URL('icon.png', output), png.get(1024))
