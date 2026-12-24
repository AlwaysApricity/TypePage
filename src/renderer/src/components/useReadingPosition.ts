import * as React from 'react'
import { CANVAS_PADDING_PX } from '@shared/constants'

/**
 * 记录滚动位置对应的文档坐标，避免缩小内容后浏览器先将 scrollTop 截至底部。
 * 快速预览按正文像素定位，PDF 按含间隙的页高定位。换书或换章时由原导航逻辑定位。
 */
export function useReadingPosition(
  scroller: React.RefObject<HTMLDivElement | null>, documentKey: unknown, unit: number
): void {
  const position = React.useRef<{ key: unknown; offset: number } | null>(null)
  React.useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !documentKey || !unit) return
    const previous = position.current
    if (previous && previous.key === documentKey) {
      el.scrollTop = CANVAS_PADDING_PX + previous.offset * (previous.offset < 0 ? 1 : unit)
    }
    const save = () => {
      const top = el.scrollTop - CANVAS_PADDING_PX
      position.current = { key: documentKey, offset: top < 0 ? top : top / unit }
    }
    save()
    el.addEventListener('scroll', save, { passive: true })
    return () => el.removeEventListener('scroll', save)
  }, [scroller, documentKey, unit])
}
