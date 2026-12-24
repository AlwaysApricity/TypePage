// 端到端冒烟：用构建产物启动真实的 Electron 应用，走完任务书第 8 节的验收流程。
// 用法：node tests/e2e/run.mjs [--no-build] [--only=<段落名>]
// 产物（截图、导出的 PDF、report.json）写入 tests/e2e/artifacts/。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const artifacts = path.join(root, 'tests/e2e/artifacts')
const fixtures = path.join(root, 'tests/fixtures/generated')
const sampleFile = path.join(root, 'resources/sample/typepage-sample.epub')
const userData = path.join(os.tmpdir(), `typepage-e2e-${Date.now()}`)
const args = process.argv.slice(2)
const noBuild = args.includes('--no-build')
const only = args.find((item) => item.startsWith('--only='))?.slice('--only='.length) ?? null

const results = []
const consoleIssues = []
const externalRequests = []
let section = ''

function run(script) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { cwd: root, encoding: 'utf-8' })
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr)
    throw new Error(`${script} 执行失败`)
  }
}

function check(name, ok, detail = '') {
  results.push({ section, name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${section}] ${name}${detail ? ` — ${detail}` : ''}`)
}

function begin(name) {
  section = name
  console.log(`\n=== ${name} ===`)
}

function skip(name) {
  return only !== null && only !== name
}

if (!noBuild) {
  const build = spawnSync(process.execPath, [path.join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'], { cwd: root, encoding: 'utf-8' })
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr)
    process.exit(1)
  }
}
if (!existsSync(path.join(root, 'out/main/index.js'))) {
  console.error('缺少构建产物，请先运行 npm run build')
  process.exit(1)
}
if (!existsSync(path.join(fixtures, 'manifest.json'))) run('make-fixtures.mjs')
if (!existsSync(sampleFile)) run('build-sample.mjs')
// 真实书籍及编辑测试共用这个目录的独立子目录，不能一并删除。
await mkdir(artifacts, { recursive: true })

/** 快速预览的 iframe 文档；等它完成布局后再返回 */
async function quickFrame(page, expected = '') {
  for (let i = 0; i < 150; i++) {
    const frame = page.frames().find((item) => item.url() === 'about:srcdoc')
    if (frame) {
      const ready = await frame.evaluate((text) => {
        const chapter = document.querySelector('.tp-ch')
        return document.readyState === 'complete' && chapter?.getBoundingClientRect().height > 0 && chapter.textContent.includes(text)
      }, expected).catch(() => false)
      if (ready) return frame
    }
    await page.waitForTimeout(100)
  }
  console.error('快速预览未就绪', await page.locator('iframe[title="快速预览"]').evaluateAll((elements) =>
    elements.map((iframe) => ({ width: iframe.clientWidth, height: iframe.clientHeight, bytes: iframe.srcdoc.length }))
  ))
  for (const frame of page.frames()) {
    if (frame.parentFrame()) console.error(frame.url(), await frame.evaluate(() => ({
      ready: document.readyState, h: document.querySelector('.tp-ch')?.getBoundingClientRect().height,
      text: document.querySelector('.tp-ch')?.textContent.slice(0, 30)
    })).catch(() => '已卸载'))
  }
  return null
}

/** 视口顶部第一个文字块的文本，用来验证「保持阅读位置」 */
async function topBlockText(frame) {
  // iframe 随外层画布一起滚动和缩放，不能用 frame 内的 y=0 代替视口顶边。
  const visibleTop = await frame.page().locator('iframe[title="快速预览"]').evaluate((iframe) => {
    const rect = iframe.getBoundingClientRect()
    const viewport = iframe.closest('[aria-label="预览画布"]').getBoundingClientRect()
    return Math.max(0, (viewport.top - rect.top) * iframe.offsetWidth / rect.width)
  })
  return frame.evaluate((y) => {
    const blocks = Array.from(document.querySelectorAll('.tp-doc p,.tp-doc h1,.tp-doc h2,.tp-doc h3,.tp-doc li,.tp-doc figure'))
    const top = blocks.find((el) => el.getBoundingClientRect().bottom > y + 4)
    return top ? (top.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 24) : ''
  }, visibleTop)
}

async function waitTypeset(page, timeout = 180000) {
  await page.waitForFunction(
    () => {
      const footer = document.querySelector('footer')
      const text = footer?.textContent ?? ''
      return /已排版 · \d+ 页/.test(text) && !/正在/.test(text)
    },
    null,
    { timeout }
  )
  return page.evaluate(() => {
    const match = /已排版 · (\d+) 页/.exec(document.querySelector('footer')?.textContent ?? '')
    return match ? Number(match[1]) : 0
  })
}

async function setFontSize(page, value) {
  await page.getByRole('tab', { name: '文字' }).click()
  await page.getByRole('radio', { name: '正文', exact: true }).click()
  const input = page.getByRole('textbox', { name: '字号', exact: true })
  await input.fill(String(value))
  await input.press('Enter')
}

async function openViaDialog(page, app, filePath, expectedTitle) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
  }, filePath)
  await page.getByRole('button', { name: '打开电子书' }).click()
  if (expectedTitle) {
    await page.waitForFunction(
      (name) => document.querySelector('[data-testid="book-title"]')?.textContent === name,
      expectedTitle, { timeout: 60000 }
    )
  }
}

// 每次模拟保存对话框只允许消费一次目标文件，取消和额外调用绝不复用旧路径。
async function exportViaDialog(page, app, filePath) {
  await app.evaluate(({ dialog }, target) => {
    const save = dialog.showSaveDialog
    dialog.showSaveDialog = async () => {
      dialog.showSaveDialog = save
      return target ? { canceled: false, filePath: target } : { canceled: true }
    }
  }, filePath)
  await page.getByRole('button', { name: '导出 PDF', exact: true }).click()
  const message = filePath ? '已导出 ' + path.basename(filePath) : '已取消导出'
  await page.getByText(message, { exact: false }).first().waitFor({ timeout: 120000 })
}

async function title(page) {
  return page.getByTestId('book-title').innerText()
}

/** 目录里的章节按钮；名称用精确匹配，避开「展开/收起『…』」开关按钮 */
function tocItem(page, name) {
  return page.getByRole('navigation', { name: '目录' }).getByRole('button', { name, exact: true })
}

async function readPdf(filePath) {
  const bytes = await readFile(filePath)
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const pages = []
  for (let i = 0; i < doc.getPageCount(); i++) pages.push(doc.getPage(i).getSize())
  return { bytes, pageCount: doc.getPageCount(), pages, title: doc.getTitle(), author: doc.getAuthor(), producer: doc.getProducer() }
}

/** 用 PDF.js 在 Node 里读取文本层，确认中文可搜索、可复制 */
async function extractText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise
  try {
    const texts = []
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent()
      texts.push(content.items.filter((item) => 'str' in item).map((item) => item.str).join('').replace(/\s+/g, ''))
    }
    return texts
  } finally {
    await doc.destroy()
  }
}

const app = await electron.launch({ args: [root, `--user-data-dir=${userData}`], cwd: root })
let exitCode = 1
let exportedA4 = null
try {
  await app.evaluate(({ dialog }) => {
    globalThis.unexpectedSaves = []
    dialog.showSaveDialog = async (...args) => {
      globalThis.unexpectedSaves.push(args.at(-1)?.defaultPath)
      return { canceled: true }
    }
  })
  const page = await app.firstWindow()
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') consoleIssues.push(`[${message.type()}] ${message.text()}`)
  })
  page.on('pageerror', (error) => consoleIssues.push(`[pageerror] ${error.message}`))
  page.on('request', (request) => {
    const url = request.url()
    if (!/^(typepage:|data:|blob:|about:)/.test(url)) externalRequests.push(url)
  })
  await page.setViewportSize({ width: 1360, height: 800 })
  await page.waitForLoadState('domcontentloaded')

  if (!skip('启动页')) {
    begin('启动页')
    await page.getByRole('heading', { name: 'TypePage' }).waitFor({ timeout: 30000 })
    check('显示字标、打开按钮与拖放提示', (await page.getByText('拖入电子书，开始排版').isVisible()) && (await page.getByRole('button', { name: '打开电子书' }).isVisible()))
    const formats = await page.getByTestId('supported-formats').locator('li:visible').allTextContents()
    check('显示四种支持的电子书格式', formats.join(' ') === 'EPUB MOBI AZW3 TXT', formats.join(' / '))
    check('首次使用提供「打开示例书」', await page.getByRole('button', { name: '打开示例书' }).isVisible())
    await page.screenshot({ path: path.join(artifacts, '01-start.png') })
  }

  if (!skip('示例书与快速预览')) {
    begin('示例书与快速预览')
    await page.getByRole('button', { name: '打开示例书' }).click()
    await page.getByRole('button', { name: '导出 PDF' }).waitFor({ timeout: 60000 })
    await page.waitForTimeout(600)
    const frame = await quickFrame(page)
    const info = frame
      ? await frame.evaluate(() => ({
          chars: (document.body.textContent ?? '').replace(/\s+/g, '').length,
          images: Array.from(document.images).map((img) => img.naturalWidth),
          scripts: document.scripts.length,
          handlers: Array.from(document.querySelectorAll('*')).filter((el) => Array.from(el.attributes).some((attr) => attr.name.startsWith('on'))).length,
          bodyFont: getComputedStyle(document.querySelector('.tp-ch p')).fontSize
        }))
      : null
    const highlighted = (await page.locator('nav[aria-label="目录"] button[aria-current="true"]').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
    check(
      '目录显示章节层级并高亮当前章',
      (await tocItem(page, '第二章 折页与留白').isVisible()) &&
        (await tocItem(page, '一、一折一页的秩序').isVisible()) &&
        highlighted[0] === '第一章 纸从何处来',
      `高亮：${highlighted.join(' / ')}`
    )
    check('快速预览渲染当前章', !!info && info.chars > 100, info ? `字符 ${info.chars}，图片 ${info.images.length} 张` : '找不到预览 iframe')
    check('快速预览图片加载成功', !!info && info.images.length > 0 && info.images.every((width) => width > 0), info ? info.images.join(',') : '')
    check('默认正文 12pt', !!info && info.bodyFont === '16px', info?.bodyFont)
    await page.screenshot({ path: path.join(artifacts, '02-workbench-quick.png') })

    // 阅读位置保持：先滚动，再改字号
    await page.locator('[aria-label="预览画布"]').evaluate((el) => {
      el.scrollTop = 700
    })
    await page.waitForTimeout(500)
    const before = frame ? await topBlockText(frame) : ''
    await setFontSize(page, 18)
    await page.waitForTimeout(1200)
    const frame2 = await quickFrame(page)
    const after = frame2 ? await topBlockText(frame2) : ''
    const size2 = frame2 ? await frame2.evaluate(() => getComputedStyle(document.querySelector('.tp-ch p')).fontSize) : ''
    check('字号改为 18pt 后快速预览立即更新', size2 === '24px', size2)
    check('调整后保持阅读位置', before !== '' && before === after, `「${before}」→「${after}」`)
    await page.screenshot({ path: path.join(artifacts, '03-quick-18pt.png') })

    await page.getByRole('button', { name: '撤销' }).click()
    await page.waitForTimeout(1200)
    const frame3 = await quickFrame(page)
    const size3 = frame3 ? await frame3.evaluate(() => getComputedStyle(document.querySelector('.tp-ch p')).fontSize) : ''
    check('撤销后字号恢复 12pt', size3 === '16px', size3)
  }

  if (!skip('PDF 预览与导出')) {
    begin('PDF 预览与导出')
    if (!(await page.getByTestId('book-title').isVisible().catch(() => false))) {
      await page.getByRole('button', { name: '打开示例书' }).click()
      await page.getByRole('button', { name: '导出 PDF' }).waitFor({ timeout: 60000 })
    }
    await page.getByRole('radio', { name: 'PDF 预览' }).click()
    const pages12 = await waitTypeset(page)
    check('PDF 排版完成并显示页数', pages12 > 5, `${pages12} 页`)
    const pixels = await page.waitForFunction(() => {
      const canvas = document.querySelector('[aria-label="预览画布"] canvas')
      if (!canvas?.width || !canvas.height) return false
      // 在独立画布上检查非透明深色像素，避免重复回读干扰应用自身的渲染。
      const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true })
      ctx.drawImage(canvas, 0, 0)
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let dark = 0
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] && data[i] < 128) dark++
      return dark > 500 && { width: canvas.width, height: canvas.height, dark }
    }, null, { timeout: 60000, polling: 100 })
    const canvasInfo = await pixels.jsonValue()
    await pixels.dispose()
    check('PDF.js 渲染出页面', !!canvasInfo && canvasInfo.dark > 500, canvasInfo ? `画布 ${canvasInfo.width}×${canvasInfo.height}，深色像素 ${canvasInfo.dark}` : '')
    check('封面独立成页', (await page.locator('footer').innerText()).startsWith('封面') && (await page.getByRole('textbox', { name: '跳转到页码' }).inputValue()) === '1')
    await page.screenshot({ path: path.join(artifacts, '04-workbench-pdf.png') })

    // 目录跳转
    await tocItem(page, '第三章 书脊上的线').click()
    await page.waitForFunction(() => /第 3 章/.test(document.querySelector('footer')?.textContent ?? ''), null, { timeout: 30000 })
    await page.waitForTimeout(1200)
    const pageInput = page.getByRole('textbox', { name: '跳转到页码' })
    const jumpPage = Number(await pageInput.inputValue())
    check('目录跳转到对应章节起始页', jumpPage >= 2 && jumpPage <= pages12, `第 ${jumpPage} 页`)
    await page.screenshot({ path: path.join(artifacts, '05-pdf-chapter3.png') })

    // 页码输入跳转：跳到第三章的前一页，应当落在第二章里
    const backPage = jumpPage - 1
    await pageInput.fill(String(backPage))
    await pageInput.press('Enter')
    await page.waitForFunction(() => /第 2 章/.test(document.querySelector('footer')?.textContent ?? ''), null, { timeout: 30000 })
    check('输入页码可跳转', (await pageInput.inputValue()) === String(backPage), `第 ${backPage} 页`)

    // 导出
    const exportPath = path.join(artifacts, 'sample-a5-12pt.pdf')
    await exportViaDialog(page, app, exportPath)
    const pdf = await readPdf(exportPath)
    const a5 = pdf.pages[0]
    check('导出文件页数与预览一致', pdf.pageCount === pages12, `${pdf.pageCount} 页`)
    check('纸张尺寸为 A5（148 × 210 mm）', Math.abs(a5.width - 419.53) < 0.5 && Math.abs(a5.height - 595.28) < 0.5, `${a5.width.toFixed(2)} × ${a5.height.toFixed(2)} pt`)
    check('写入标题与作者元数据', pdf.title === '纸上小记' && pdf.author.includes('TypePage'), `${pdf.title} / ${pdf.author}`)
    const texts = await extractText(pdf.bytes)
    const matchPage = texts.findIndex((text) => text.includes('第三章书脊上的线')) + 1
    check('中文文本层可搜索且与目录跳转一致', matchPage > 0 && matchPage === jumpPage, `命中第 ${matchPage} 页`)
    check('页脚页码在文本层中', texts.slice(1).every((text, i) => text.endsWith(`${i + 2}/${pdf.pageCount}`)))

    // 换纸张：A5 → A4
    await page.getByRole('tab', { name: '页面' }).click()
    await page.getByRole('combobox', { name: '纸张尺寸' }).click()
    await page.getByRole('option', { name: /A4/ }).click()
    const pagesA4 = await waitTypeset(page)
    const exportA4 = path.join(artifacts, 'sample-a4-12pt.pdf')
    await exportViaDialog(page, app, exportA4)
    const pdfA4 = await readPdf(exportA4)
    exportedA4 = { path: exportA4, bytes: pdfA4.bytes }
    const a4 = pdfA4.pages[0]
    check('换成 A4 后页数减少', pagesA4 < pages12 && pdfA4.pageCount === pagesA4, `A5 ${pages12} 页 → A4 ${pagesA4} 页`)
    check('A4 实际尺寸为 210 × 297 mm', Math.abs(a4.width - 595.28) < 0.5 && Math.abs(a4.height - 841.89) < 0.5, `${a4.width.toFixed(2)} × ${a4.height.toFixed(2)} pt`)
    await page.screenshot({ path: path.join(artifacts, '06-pdf-a4.png') })
    await exportViaDialog(page, app, null)
    check('取消导出保留当前书籍和版式', await title(page) === '纸上小记' && await waitTypeset(page) === pagesA4)
  }

  if (!skip('中文 TXT')) {
    begin('中文 TXT')
    await openViaDialog(page, app, path.join(fixtures, 'gb18030.txt'), 'gb18030')
    if (exportedA4) {
      await waitTypeset(page)
      check('换书重排不覆盖已导出的 A4 文件', (await readFile(exportedA4.path)).equals(exportedA4.bytes))
    }
    await page.getByRole('radio', { name: '快速预览' }).click()
    const frame = await quickFrame(page, '序言')
    const text = frame ? await frame.evaluate(() => (document.body.textContent ?? '').replace(/\s+/g, '')) : ''
    check('GB18030 中文正确解码', text.startsWith('序言这是一段用GB18030编码保存的中文测试文本'), text.slice(0, 30))
    await tocItem(page, '第一章 纸的温度').click()
    const chapter = await quickFrame(page, '冬天写字，墨迹干得慢')
    check('识别出章节标题并能逐章阅读', !!chapter && await chapter.locator('.tp-ch-title').innerText() === '第一章 纸的温度')
    await openViaDialog(page, app, path.join(fixtures, 'no-heading.txt'), 'no-heading')
    await page.getByRole('navigation', { name: '目录' }).getByText(/1 章/).waitFor()
    const frame2 = await quickFrame(page, '没有任何章节标题的普通文本')
    const text2 = frame2 ? await frame2.evaluate(() => (document.querySelector('.tp-ch')?.textContent ?? '').replace(/\s+/g, '').length) : 0
    check('无标题文本按单篇展示', text2 > 50 && (await page.locator('nav[aria-label="目录"]').innerText()).includes('1 章'))
  }

  if (!skip('错误提示与隔离')) {
    begin('错误提示与隔离')
    await openViaDialog(page, app, path.join(fixtures, 'hostile.epub'), '混合内容的测试书')
    await page.getByRole('radio', { name: '快速预览' }).click()
    await tocItem(page, '第二章 混合内容').click()
    const frame = await quickFrame(page, '清洗之后，这一节仍然应当可读')
    const info = frame
      ? await frame.evaluate(() => ({
          scripts: document.scripts.length,
          handlers: Array.from(document.querySelectorAll('*')).filter((el) => Array.from(el.attributes).some((attr) => attr.name.startsWith('on'))).length,
          iframes: document.querySelectorAll('iframe,object,embed,form').length,
          remoteImages: Array.from(document.images).filter((img) => !img.src.startsWith('typepage:')).length
        }))
      : null
    check('带脚本的测试书可以打开', !!info, info ? JSON.stringify(info) : '找不到预览 iframe')
    check('书内脚本、事件属性与嵌入对象被移除', !!info && info.scripts === 1 && info.handlers === 0 && info.iframes === 0 && info.remoteImages === 0)
    check('没有任何外部网络请求', externalRequests.length === 0, externalRequests.slice(0, 3).join(' '))

    const errors = [
      ['drm.epub', /DRM/],
      ['broken.epub', /损坏|无法解析|异常/],
      ['fixed-layout.epub', /固定版式/],
      ['not-a-book.epub', /损坏|无法解析|异常/],
      ['not-a-zip.epub', /不是有效的 EPUB/]
    ]
    for (const [file, pattern] of errors) {
      // 清除上一个错误，避免重复文案命中上一轮的提示。
      await page.getByRole('button', { name: '关闭提示' }).evaluateAll((buttons) => buttons.forEach((button) => button.click()))
      const before = await title(page)
      await openViaDialog(page, app, path.join(fixtures, file))
      const shown = await page
        .waitForFunction((source) => new RegExp(source).test(document.body.innerText), pattern.source, { timeout: 30000 })
        .then(() => true)
        .catch(() => false)
      const after = await title(page)
      check(`${file} 给出明确中文提示并保留已打开的书籍`, shown && before === after, `${before} → ${after}`)
    }
  }

  if (!skip('长书响应与重排')) {
    begin('长书响应与重排')
    await openViaDialog(page, app, path.join(fixtures, 'long.txt'), 'long')
    await page.getByRole('radio', { name: '快速预览' }).click()
    await page.getByRole('tab', { name: '页面' }).click()
    await page.getByRole('combobox', { name: '纸张尺寸' }).click()
    await page.getByRole('option', { name: /A5/ }).click()
    await page.waitForTimeout(1500)
    check('长书在快速预览下不自动排版', (await page.locator('footer').innerText()).includes('快速预览'))
    await page.getByRole('radio', { name: 'PDF 预览' }).click()
    const startedAt = performance.now()
    // 排版进行中测量界面帧率
    const fps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0
          const start = performance.now()
          const tick = () => {
            frames++
            if (performance.now() - start < 2000) requestAnimationFrame(tick)
            else resolve((frames * 1000) / (performance.now() - start))
          }
          requestAnimationFrame(tick)
        })
    )
    const pages12 = await waitTypeset(page, 240000)
    check('长书排版完成', pages12 > 100, `${pages12} 页，等待预览 ${((performance.now() - startedAt) / 1000).toFixed(1)} 秒（含 2 秒响应采样）`)
    const canvases = page.locator('[aria-label="预览画布"] canvas')
    await canvases.first().waitFor({ state: 'attached' })
    const mounted = await canvases.count()
    check('只为可见区域及邻页挂载画布', mounted > 0 && mounted <= 8, `${mounted} / ${pages12}`)
    check('排版期间界面保持响应', fps > 20, `${fps.toFixed(0)} fps`)
    await setFontSize(page, 18)
    const pages18 = await waitTypeset(page, 240000)
    check('12pt → 18pt 后页数增加', pages18 > pages12, `${pages12} 页 → ${pages18} 页`)
    await page.getByRole('button', { name: '撤销' }).click()
    const pagesBack = await waitTypeset(page, 240000)
    check('撤销后页数恢复', pagesBack === pages12, `${pagesBack} 页`)
    const exportPath = path.join(artifacts, 'long-a5-12pt.pdf')
    await exportViaDialog(page, app, exportPath)
    const info = await stat(exportPath)
    check('长书导出成功', info.size > 500_000, `${(info.size / 1024 / 1024).toFixed(2)} MB`)
  }

  if (!skip('窄窗口')) {
    begin('窄窗口')
    if (!(await page.getByTestId('book-title').isVisible())) {
      await page.getByRole('button', { name: '打开示例书' }).click()
      await page.getByTestId('book-title').waitFor()
    }
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(800)
    const layout = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="目录"]')
      const inspector = document.querySelector('aside[aria-label="版式设置"]')
      const canvas = document.querySelector('[aria-label="预览画布"]')
      return {
        nav: nav ? nav.getBoundingClientRect().toJSON() : null,
        inspector: inspector ? inspector.getBoundingClientRect().toJSON() : null,
        canvas: canvas ? canvas.getBoundingClientRect().toJSON() : null,
        exportVisible: !!document.querySelector('button[aria-label="导出 PDF"]')
      }
    })
    check('1024 × 700 下目录自动收起、检查器停靠、导出可用', layout.nav === null && layout.inspector !== null && layout.canvas.width > 600 && layout.exportVisible, JSON.stringify({ canvas: Math.round(layout.canvas.width), inspector: Math.round(layout.inspector.width) }))
    await page.screenshot({ path: path.join(artifacts, '07-narrow-1024.png') })
  }

  if (results.length === 0) throw new Error('没有匹配的测试段落：' + only)
  begin('运行检查')
  const unexpected = await app.evaluate(() => globalThis.unexpectedSaves)
  check('没有未经点击的额外导出', unexpected.length === 0, unexpected.join(', '))
  const pageErrors = consoleIssues.filter((line) => line.startsWith('[pageerror]'))
  check('没有未处理的渲染异常', pageErrors.length === 0, pageErrors.join(', '))
  console.log('\n=== 控制台 ===')
  if (consoleIssues.length === 0) console.log('无错误或警告')
  for (const line of consoleIssues) console.log(line)
  exitCode = results.every((item) => item.ok) ? 0 : 1
} catch (error) {
  console.error('运行出错：', error)
  for (const line of consoleIssues) console.log(line)
} finally {
  await app.close().catch(() => undefined)
  await rm(userData, { recursive: true, force: true }).catch(() => undefined)
}

const passed = results.filter((item) => item.ok).length
await writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ passed, total: results.length, results, consoleIssues, externalRequests }, null, 2))
console.log(`\n${passed}/${results.length} 项通过`)
process.exit(exitCode)
