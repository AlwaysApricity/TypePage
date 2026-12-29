import * as React from 'react'

// 每条山脊向下渐变成书页的弧线。合并为静态路径，切换主题时只更新 CSS 颜色。
function contours(count: number, curve: (t: number) => string) {
  const lines = Array.from({ length: count }, (_, i) => curve(i / (count - 1)))
  return { lines: lines.join(' '), silhouette: lines[0] + 'V250H0Z' }
}

const distance = contours(22, t =>
  `M0 ${161 + 62 * t} Q83 ${162 + 88 * t} 155 ${122 + 88 * t}
   C228 ${79 + 98 * t} 229 ${147 + 48 * t} 318 ${134 + 53 * t}
   S453 ${32 + 87 * t} 532 ${82 + 102 * t}`)

const ridge = contours(31, t =>
  `M0 ${196 + 95 * t} C78 ${191 + 80 * t} 129 ${123 + 155 * t} 225 ${151 + 84 * t}
   S354 ${208 + 16 * t} 430 ${160 + 59 * t} Q482 ${126 + 80 * t} 532 ${131 + 95 * t}`)

const foreground = contours(38, t =>
  `M0 ${237 + 85 * t} C129 ${263 + 70 * t} 236 ${202 + 56 * t} 331 ${170 + 109 * t}
   S445 ${64 + 200 * t} 532 ${112 + 157 * t}`)

export function StartLandscape(): React.JSX.Element {
  return (
    <svg aria-hidden="true" className="tp-landscape pointer-events-none absolute bottom-0 right-0 -z-10 text-brand"
      viewBox="0 0 520 240" fill="none" stroke="currentColor">
      <defs>
        <linearGradient id="tp-sun" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".95" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".26" />
        </linearGradient>
        <clipPath id="tp-sun-edge"><circle cx="338" cy="89" r="41" /></clipPath>
      </defs>
      <g clipPath="url(#tp-sun-edge)" stroke="rgb(var(--tp-toolbar))">
        <circle cx="338" cy="89" r="41" fill="url(#tp-sun)" stroke="none" />
        {Array.from({ length: 12 }, (_, i) =>
          <path key={i} d={`M296 ${84 + i * 4}h84`} strokeWidth={.4 + i * .24} />)}
      </g>
      <path d="M269 96h53m-79 4h48m72-26h51m-23-4h46m-117 43h80" opacity=".36" strokeWidth=".65" />
      <path d="M225 76q6 0 9 5q1-5 8-7m-42 14q4 0 6 3q1-3 5-4m42-24q4-1 7 3q1-4 5-5"
        strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity=".78" />
      <g strokeWidth=".82">
        <path d={distance.lines} opacity=".32" />
        <path d={ridge.silhouette} fill="rgb(var(--tp-toolbar))" stroke="none" />
        <path d={ridge.lines} opacity=".58" />
        <path d={foreground.silhouette} fill="rgb(var(--tp-toolbar))" stroke="none" />
        <path d={foreground.lines} opacity=".77" />
      </g>
    </svg>
  )
}
