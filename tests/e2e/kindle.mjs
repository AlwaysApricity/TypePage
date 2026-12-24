// 默认使用仓库中源自《纸上小记》的 Kindle 测试书，也可指定其中几本。
// node tests/e2e/kindle.mjs [--exe=release/win-unpacked/TypePage.exe] [sample-old.mobi sample.azw3 ...]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const fixtures = path.join(root, 'tests/fixtures/kindle')
const output = path.join(root, 'tests/e2e/artifacts/kindle')
const args = process.argv.slice(2)
const exe = args.find(arg => arg.startsWith('--exe='))?.slice(6)
const files = args.filter(arg => !arg.startsWith('--')).map(arg => path.resolve(arg))
if (!files.length) {
  const names = await readdir(fixtures).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const name of names.sort()) {
    if (/^sample.*\.(mobi|azw3)$/i.test(name)) files.push(path.join(fixtures, name))
  }
}
assert.ok(files.length, '未找到 Kindle 样书。请先运行 node scripts/make-kindle-fixtures.mjs 或传入样书路径。')
await mkdir(output, { recursive: true })
const sample = JSON.parse(await readFile(path.join(root, 'resources/sample/src/book.json'), 'utf8'))
const phrases = ['清晨的雾气还没散尽', '一张全开的纸平铺在案上', '折好的书帖码成一摞', '我的书里夹过很多东西']
const addition = '纸张的纤维保存了昨日的光。'
const bodyPt = 16
const compact = value => value.replace(/\s+/gu, '')

async function inspectPdf(file, result) {
  const doc = await getDocument({ data: new Uint8Array(await readFile(file)), isEvalSupported: false, verbosity: 0 }).promise
  try {
    result.pages = doc.numPages
    const { info } = await doc.getMetadata()
    assert.equal(info.Title, sample.title, '导出标题应来自书籍元数据')
    let text = ''
    let bodyChars = 0
    for (let n = 1; n <= doc.numPages; n++) {
      const sheet = await doc.getPage(n)
      if (n === 1) {
        // 旧版使用 JPEG，KF8 也可直接使用 SVG。封面页必须包含实际绘图内容。
        const { fnArray } = await sheet.getOperatorList()
        const raster = fnArray.some(op => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject)
        const paths = fnArray.filter(op => op === OPS.constructPath).length
        assert.ok(raster || paths > 2, 'PDF 首张缺少封面图形')
      } else {
        for (const item of (await sheet.getTextContent()).items) {
          if (!('str' in item)) continue
          text += compact(item.str)
          if (Math.abs(item.height - bodyPt) < .2) bodyChars += item.str.match(/\p{Script=Han}/gu)?.length ?? 0
        }
      }
      sheet.cleanup()
    }
    // 双格式 MOBI 若错误拼接了两套正文，此处也会失败。
    let previous = -1
    for (const phrase of phrases) {
      const at = text.indexOf(phrase)
      assert.ok(at > previous, 'PDF 正文缺失或顺序错误：' + phrase)
      assert.equal(at, text.lastIndexOf(phrase), 'PDF 正文重复：' + phrase)
      previous = at
    }
    assert.ok(text.includes(addition), 'PDF 未包含修改后的段落')
    result.bodyCharsAt16pt = bodyChars
    assert.ok(bodyChars > 1800, '16 pt 正文不足，实际命中 ' + bodyChars + ' 个汉字')
  } finally { await doc.destroy() }
}

async function run(file, index) {
  const original = await readFile(file)
  const profile = await mkdtemp(path.join(tmpdir(), 'typepage-kindle-'))
  const format = path.extname(file).slice(1).toLowerCase()
  const prefix = index + '-' + path.basename(file).replace(/[^\w.-]/g, '_')
  const result = { file: path.basename(file), errors: [] }
  let app, page
  const role = (type, name) => page.getByRole(type, { name, exact: true })
  const button = name => role('button', name)
  const quick = () => page.frameLocator('iframe[title="快速预览"]').locator('section.tp-ch')
  const errorToast = () => page.locator('[role="status"] > div:has(svg.text-danger) p').first()
  async function start() {
    app = await electron.launch({
      cwd: root, executablePath: exe ? path.resolve(exe) : undefined,
      args: [...(exe ? [] : [root]), '--user-data-dir=' + profile]
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => result.errors.push(error.message))
    await page.setViewportSize({ width: 1400, height: 860 })
  }
  async function choose(target) {
    await app.evaluate(({ dialog }, filename) => {
      dialog.showOpenDialog = async (...args) => {
        globalThis.__extensions = args.at(-1).filters.flatMap(filter => filter.extensions)
        return { canceled: false, filePaths: [filename] }
      }
    }, target)
    await button('打开电子书').click()
  }
  async function locate(text) {
    await role('textbox', '搜索正文').fill(text)
    await page.locator('mark').filter({ hasText: text }).first().click()
    const chapter = quick().filter({ hasText: text })
    await chapter.waitFor()
    return Number(await chapter.getAttribute('data-ch'))
  }
  try {
    await start()
    await choose(file)
    const title = page.getByTestId('book-title')
    await title.or(errorToast()).first().waitFor()
    if (await errorToast().isVisible()) throw new Error('打开失败：' + await errorToast().innerText())
    assert.equal(await title.innerText(), sample.title)
    assert.ok((await app.evaluate(() => globalThis.__extensions)).includes(format), '打开对话框未列出 ' + format)
    assert.ok((await page.locator('header').innerText()).includes(format.toUpperCase()), '工具栏格式错误')
    await quick().waitFor({ state: 'attached' })
    const toc = role('navigation', '目录')
    const items = toc.locator('button[title]:not([aria-label])')
    result.toc = await items.allTextContents()
    assert.ok(result.toc.length >= 4, '目录缺少可跳转的章节')
    await items.filter({ hasText: '书脊上的线' }).first().click()
    await quick().filter({ hasText: '书脊上的线' }).waitFor()
    result.cover = await toc.locator('img[alt="封面"]').evaluate(async image => {
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    })
    assert.ok(result.cover[1] > result.cover[0] && result.cover[0] > 0, '原书封面应为竖版图，正文插图均为横版')
    await button('图片资源').click()
    const pictures = role('region', '书内图片')
    await pictures.getByText('书籍封面', { exact: true }).waitFor()
    result.images = await pictures.locator('img').evaluateAll(async images => {
      await Promise.all(images.map(image => image.decode()))
      return new Set(images.filter(image => image.naturalWidth > 0).map(image => image.src)).size
    })
    assert.ok(result.images >= 1 + sample.images.length, '书内插图丢失，或被同名资源覆盖')

    // 章节和小节的拆分因 Kindle 格式而异，按每章首段定位，不依赖固定章节序号。
    await button('全书搜索').click()
    result.chapterIndexes = []
    for (const phrase of phrases) result.chapterIndexes.push(await locate(phrase))
    assert.ok(result.chapterIndexes.every((v, i, all) => v > (all[i - 1] ?? -1)), '四章正文未按书脊顺序分章')
    await locate(phrases[0])
    await button('编辑章节').click()
    await page.frameLocator('iframe[title="章节编辑器"]').getByRole('textbox', { name: '章节正文' }).waitFor()
    await role('radio', '源码').click()
    const source = page.getByTestId('chapter-source')
    await source.fill((await source.inputValue()) + '\n<p>' + addition + '</p>')
    await button('应用修改').click()
    await quick().filter({ hasText: addition }).waitFor()
    await role('tab', '样式').click()
    await role('radio', '统一排版').click()
    await role('tab', '文字').click()
    const size = role('textbox', '字号')
    await size.fill(String(bodyPt))
    await size.press('Enter')
    const target = path.join(output, prefix + '.pdf')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => {
        dialog.showSaveDialog = async () => { throw new Error('重复触发了保存') }
        return { canceled: false, filePath }
      }
    }, target)
    await button('导出 PDF').click()
    await page.getByText('已导出 ' + path.basename(target)).waitFor({ timeout: 120000 })
    await inspectPdf(target, result)
    await page.getByRole('radio', { name: 'PDF 预览' }).click()
    await page.locator('footer').getByText('已排版 · ' + result.pages + ' 页').waitFor({ timeout: 30000 })
    await page.locator('canvas').first().waitFor()
    await page.screenshot({ path: path.join(output, prefix + '.png'), animations: 'disabled' })
    await page.getByRole('radio', { name: '快速预览' }).click()
    await app.close()
    app = null

    await start()
    const row = role('region', '最近打开').locator('li').filter({ hasText: sample.title })
    await row.waitFor()
    assert.equal((await row.locator(':scope > span').innerText()).toLowerCase(), format, '重启后最近记录的格式错误')
    await row.locator('button[title]').click()
    await quick().waitFor({ state: 'attached' })
    await button('全书搜索').click()
    assert.equal(await locate(addition), result.chapterIndexes[0], '重启后章节草稿未恢复到原章')
    const broken = path.join(profile, '损坏的测试书.' + format)
    await writeFile(broken, original.subarray(0, 30))
    await choose(broken)
    result.badFileMessage = await errorToast().innerText()
    assert.ok(result.badFileMessage.trim() && !/TypeError|RangeError|undefined/.test(result.badFileMessage), '损坏文件应有明确提示')
    await quick().filter({ hasText: addition }).waitFor()
  } catch (error) {
    result.errors.push(error.stack ?? String(error))
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(output, prefix + '-failed.png') }).catch(() => {})
      result.screen = await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')
    }
  } finally {
    await app?.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1 }).catch(() => {})
    await app?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 4 })
    result.sourceUnchanged = original.equals(await readFile(file))
    if (!result.sourceUnchanged) result.errors.push('源文件被改写')
  }
  return result
}

const report = []
for (const [i, file] of files.entries()) {
  const result = await run(file, i + 1)
  report.push(result)
  console.log(result.errors.length ? 'FAIL' : 'PASS', result)
  if (result.errors.length) process.exitCode = 1
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
}
