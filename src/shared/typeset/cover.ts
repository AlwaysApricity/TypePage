import type { BookMetadata, CoverTheme } from '../types'

export const coverColors: Record<CoverTheme, [string, string, string]> = {
  pine: ['#103d38', '#f6f1d8', '#e1c185'],
  linen: ['#f4e7ce', '#442b24', '#b95b36'],
  ink: ['#152240', '#faf5ef', '#9cbdea']
}

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** 纸张比例和语言独立于界面。装饰用矢量路径，书名、作者仍保留文本层。 */
export function designedCover(metadata: BookMetadata): string {
  const { title, author = '', coverTheme = 'linen' } = metadata
  const [background, ink, detail] = coverColors[coverTheme]
  const lines = Array.from({ length: 21 }, (_, i) => {
    const y = i * 7
    return `<path d="M-5 ${60 + y} C 74 ${-52 + y * 1.6} 146 ${142 + y * .5} 210 ${34 + y} S 337 ${-24 + y * 1.1} 410 ${88 + y * .9}" />`
  }).join('')
  const scale = (s: string, max: number, ratio: number): number => Math.min(max, Math.sqrt(ratio / Math.max(1, s.length)))
  return `<div style="width:100%;height:100%;container-type:size;background:${background};color:${ink};display:grid;place-items:center;overflow:hidden">
    <div style="width:87%;height:90%;position:relative;box-sizing:border-box;border:0.22cqmin solid ${detail};display:flex;align-items:center;flex-direction:column;text-align:center;overflow:hidden">
      <svg width="100%" height="33%" style="position:absolute;bottom:0" viewBox="0 -18 400 178" preserveAspectRatio="none" fill="none" stroke="${detail}" stroke-width="0.9">${lines}</svg>
      <div style="margin:8cqh auto 5cqh;flex:none;border-radius:50%;background:${detail};width:7cqmin;height:7cqmin"></div>
      <div style="max-width:82%;font:600 ${scale(title, 8.6, 1080)}cqmin/1.18 Georgia,'Songti SC',SimSun,serif;text-wrap:balance;overflow-wrap:anywhere">${escape(title)}</div>
      <div style="margin:4cqh 0 3cqh;width:10cqmin;border-bottom:0.35cqmin solid ${detail}"></div>
      <div style="max-width:80%;font:${scale(author, 3.6, 460)}cqmin/1.4 Georgia,'Songti SC',SimSun,serif;letter-spacing:.07em;overflow-wrap:anywhere">${escape(author)}</div>
    </div>
  </div>`
}
