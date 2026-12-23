import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// PDF.js 的 worker 必须以独立文件存在（electron.vite.config.ts 里把 assetsInlineLimit 设为 0）
GlobalWorkerOptions.workerSrc = workerUrl

/** 页首多少个字符内出现章节开头才算「另起一页」的章首 */
const HEAD_CHARS = 200

function normalize(text: string): string {
  return text.replace(/\s+/g, '')
}

/**
 * 一份已打开的 PDF。只在渲染进程里使用，负责按需取页、渲染到画布、读取文本层。
 * 关闭书籍或换书时调用 destroy()，释放 worker。
 */
export class PdfHandle {
  private readonly pages = new Map<number, Promise<PDFPageProxy>>()
  private readonly texts = new Map<number, Promise<string>>()
  private destroyed = false

  private constructor(
    private readonly doc: PDFDocumentProxy,
    readonly pageCount: number
  ) {}

  static async open(bytes: Uint8Array): Promise<PdfHandle> {
    const task = getDocument({
      // PDF.js 会把缓冲区转交给 worker；复制一份，保留原件供导出与校验使用
      data: bytes.slice(),
      // 页面 CSP 不允许 eval
      isEvalSupported: false,
      useSystemFonts: false,
      disableAutoFetch: true,
      disableStream: true
    })
    const doc = await task.promise
    return new PdfHandle(doc, doc.numPages)
  }

  /** 页面尺寸，PDF 点 */
  async sizeOf(pageNumber: number): Promise<{ width: number; height: number }> {
    const viewport = (await this.page(pageNumber)).getViewport({ scale: 1 })
    return { width: viewport.width, height: viewport.height }
  }

  /** 把一页渲染到画布；cssWidth 为画布显示宽度（CSS 像素），dpr 为设备像素比 */
  async render(pageNumber: number, canvas: HTMLCanvasElement, cssWidth: number, dpr: number): Promise<RenderTask> {
    const page = await this.page(pageNumber)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: (cssWidth / base.width) * dpr })
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('无法创建画布上下文')
    return page.render({ canvasContext: context, viewport, background: '#ffffff' })
  }

  /** 一页的正文文本（已去掉空白与页眉页脚），用于定位章节起始页 */
  textOf(pageNumber: number, contentTopPt: number, contentBottomPt: number): Promise<string> {
    let pending = this.texts.get(pageNumber)
    if (!pending) {
      pending = this.extract(pageNumber, contentTopPt, contentBottomPt)
      this.texts.set(pageNumber, pending)
    }
    return pending
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return
    this.destroyed = true
    this.pages.clear()
    this.texts.clear()
    await this.doc.destroy()
  }

  private page(pageNumber: number): Promise<PDFPageProxy> {
    let pending = this.pages.get(pageNumber)
    if (!pending) {
      pending = this.doc.getPage(pageNumber)
      this.pages.set(pageNumber, pending)
    }
    return pending
  }

  private async extract(pageNumber: number, contentTopPt: number, contentBottomPt: number): Promise<string> {
    const content = await (await this.page(pageNumber)).getTextContent()
    const items: Array<{ str: string; x: number; y: number }> = []
    for (const item of content.items) {
      if (!('str' in item)) continue
      const text = item as TextItem
      const x = Number(text.transform[4] ?? 0)
      const y = Number(text.transform[5] ?? 0)
      // 页眉在正文区上方、页脚在正文区下方；坐标原点在页面左下角
      if (y > contentTopPt + 0.5 || y < contentBottomPt - 0.5) continue
      items.push({ str: text.str, x, y })
    }
    items.sort((a, b) => (Math.abs(a.y - b.y) > 1 ? b.y - a.y : a.x - b.x))
    return normalize(items.map((item) => item.str).join(''))
  }
}

export interface ChapterProbe {
  index: number
  lead: string
}

export interface LocateOptions {
  /** 每章另起一页：要求章节开头出现在页首 */
  chapterBreak: boolean
  /** 正文起始页（封面之后的第一页） */
  startPage: number
  /** 正文区上沿与下沿，PDF 点 */
  contentTopPt: number
  contentBottomPt: number
  signal?: { cancelled: boolean }
}

/**
 * 用文本层定位每章的起始页，返回 章节下标 → 页码。
 * 章节按顺序查找；找不到可识别开头的章节沿用前一章的页码。
 */
export async function locateChapters(handle: PdfHandle, chapters: readonly ChapterProbe[], options: LocateOptions): Promise<Record<number, number>> {
  const result: Record<number, number> = {}
  let cursor = options.startPage
  let previous = options.startPage
  for (let i = 0; i < chapters.length; i++) {
    const chapter = chapters[i]!
    const lead = normalize(chapter.lead)
    const nextLead = i + 1 < chapters.length ? normalize(chapters[i + 1]!.lead) : ''
    let page = 0
    let fallback = 0
    if (lead) {
      for (let p = cursor; p <= handle.pageCount; p++) {
        if (options.signal?.cancelled) return result
        const text = await handle.textOf(p, options.contentTopPt, options.contentBottomPt)
        const head = options.chapterBreak ? text.slice(0, HEAD_CHARS) : text
        if (head.includes(lead)) {
          page = p
          break
        }
        // 章首不在页首（开头是大图或大留白）时退而求其次，在整页里找
        if (!fallback && text.includes(lead)) fallback = p
        // 下一章已经出现，这一章却没有：说明它的开头没有可识别的文字
        if (nextLead && head.includes(nextLead)) break
      }
    }
    if (!page) page = fallback || previous
    result[chapter.index] = page
    previous = page
    cursor = page
  }
  return result
}
