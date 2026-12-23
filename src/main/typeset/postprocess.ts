import { PDFDocument } from 'pdf-lib'

export interface PdfMeta {
  /** 精确的页面尺寸（PDF 点） */
  widthPt: number
  heightPt: number
  title: string
  author?: string
}

/**
 * 排版结果的后处理：
 * 1. 把每页 MediaBox 改成设置的精确尺寸（Chromium 会把纸张对齐到 300dpi 网格，A5 偏差约 0.18mm）；
 * 2. 封面单独打印（无页眉页脚），用它替换正文文档的第 1 页占位，正文页码保持与实际页序一致；
 * 3. 写入标题、作者等元数据。
 * 内容流原样保留，文本层不受影响。
 */
export async function finalizePdf(body: Uint8Array, cover: Uint8Array | null, meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.load(body, { updateMetadata: false })
  const pageCount = doc.getPageCount()
  if (pageCount === 0) throw new Error('排版结果没有页面')
  for (let i = 0; i < pageCount; i++) {
    doc.getPage(i).setMediaBox(0, 0, meta.widthPt, meta.heightPt)
  }
  if (cover) {
    doc.removePage(0)
    const coverDoc = await PDFDocument.load(cover, { updateMetadata: false })
    coverDoc.getPage(0).setMediaBox(0, 0, meta.widthPt, meta.heightPt)
    const [coverPage] = await doc.copyPages(coverDoc, [0])
    doc.insertPage(0, coverPage)
  }
  doc.setTitle(meta.title)
  doc.setAuthor(meta.author ?? '')
  doc.setCreator('TypePage')
  doc.setProducer('TypePage')
  return doc.save()
}
