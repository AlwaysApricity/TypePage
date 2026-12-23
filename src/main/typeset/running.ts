import type { PageGeometry } from '@shared/settings/validate'
import { escapeHtml } from '@shared/typeset/document'
import type { BookMetadata, RunningLine, RunningSettings } from '@shared/types'

const FONT = "'Segoe UI','Microsoft YaHei UI','PingFang SC','Helvetica Neue',sans-serif"
const COLOR = '#626B66'
/**
 * 页眉页脚框的几何由 Chromium 决定（实测）：
 * 页眉框底端 = 正文区顶端 + 14.5pt，flex-end 时文字基线 = 框底 − 8.25pt；
 * 页脚框顶端 = 正文区底端 − 14.5pt，flex-start 时文字基线 = 框顶 + 8.5pt。
 * 下面两个内边距把文字分别放到正文区上方 17.25pt 与下方 17pt 处，落在页边距之内。
 */
const HEADER_BOTTOM_PADDING = '29.7pt'
const FOOTER_TOP_PADDING = '22.8pt'

function renderFields(line: RunningLine, metadata: BookMetadata): string {
  const parts: string[] = []
  const push = (text: string): void => {
    if (text) parts.push(escapeHtml(text))
  }
  for (let i = 0; i < line.fields.length; i++) {
    const field = line.fields[i]
    const next = line.fields[i + 1]
    if (field === 'pageNumber' && next === 'totalPages') {
      parts.push('<span class="pageNumber"></span> / <span class="totalPages"></span>')
      i++
      continue
    }
    if (field === 'pageNumber') parts.push('<span class="pageNumber"></span>')
    else if (field === 'totalPages') parts.push('<span class="totalPages"></span>')
    else if (field === 'title') push(metadata.title)
    else if (field === 'author') push(metadata.author ?? '')
  }
  return parts.join(' · ')
}

function template(line: RunningLine, metadata: BookMetadata, geometry: PageGeometry, kind: 'header' | 'footer'): string {
  if (!line.enabled) return '<div></div>'
  const justify = line.align === 'left' ? 'flex-start' : line.align === 'right' ? 'flex-end' : 'center'
  const vertical = kind === 'header' ? `align-items:flex-end;padding-bottom:${HEADER_BOTTOM_PADDING}` : `align-items:flex-start;padding-top:${FOOTER_TOP_PADDING}`
  const side = `padding-left:${geometry.margins.left}mm;padding-right:${geometry.margins.right}mm`
  const content = renderFields(line, metadata)
  return (
    `<div style="width:100%;height:100%;box-sizing:border-box;display:flex;justify-content:${justify};${vertical};${side};` +
    `margin:0;font-size:8pt;font-family:${FONT};color:${COLOR};white-space:nowrap;overflow:hidden;">` +
    `<span style="overflow:hidden;text-overflow:ellipsis;">${content}</span></div>`
  )
}

/** 生成 printToPDF 的页眉页脚模板；两者都关闭时返回 null（不显示页眉页脚） */
export function buildRunningTemplates(
  running: RunningSettings,
  metadata: BookMetadata,
  geometry: PageGeometry
): { header: string; footer: string } | null {
  if (!running.header.enabled && !running.footer.enabled) return null
  return {
    header: template(running.header, metadata, geometry, 'header'),
    footer: template(running.footer, metadata, geometry, 'footer')
  }
}
