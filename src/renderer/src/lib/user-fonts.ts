import * as React from 'react'
import type { FontInfo } from '@shared/types'

/**
 * 把用户添加的本地字体登记到界面文档里，字体选择器才能用它们预览示例文字。
 * 书籍内容所在的 iframe 与排版窗口各自生成 @font-face，不依赖这里。
 */
export function useUserFontFaces(fonts: readonly FontInfo[]): void {
  React.useEffect(() => {
    const usable = fonts.filter((font) => font.source === 'user' && font.url)
    if (usable.length === 0) return
    const style = document.createElement('style')
    style.textContent = usable
      .map((font) => `@font-face{font-family:"${font.family.replace(/["\\]/g, '\\$&')}";src:url("${font.url}");font-display:swap}`)
      .join('\n')
    document.head.appendChild(style)
    return () => style.remove()
  }, [fonts])
}
