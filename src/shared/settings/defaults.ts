import type { Preset, SettingsState, TextStyle, TypesetSettings } from '../types'
import { leafPaths } from './paths'

/** 正文默认字体：中文宋体、西文 Times New Roman；实际可用性在打开字体列表后确认 */
export const DEFAULT_FONT_CJK = 'SimSun'
export const DEFAULT_FONT_LATIN = 'Times New Roman'

function text(partial: Partial<TextStyle> & Pick<TextStyle, 'sizePt' | 'lineHeight'>): TextStyle {
  return {
    font: { cjk: DEFAULT_FONT_CJK, latin: DEFAULT_FONT_LATIN },
    weight: 400,
    italic: false,
    align: 'justify',
    letterSpacingEm: 0,
    indentChars: 0,
    spaceBeforePt: 0,
    spaceAfterPt: 0,
    ...partial
  }
}

export const DEFAULT_SETTINGS: TypesetSettings = {
  typography: {
    body: text({ sizePt: 12, lineHeight: 1.8, indentChars: 2 }),
    heading: text({
      sizePt: 18,
      lineHeight: 1.4,
      weight: 700,
      align: 'center',
      letterSpacingEm: 0.05,
      spaceBeforePt: 24,
      spaceAfterPt: 18,
      font: { cjk: 'SimHei', latin: 'Arial' }
    }),
    quote: text({
      sizePt: 11,
      lineHeight: 1.7,
      font: { cjk: 'KaiTi', latin: 'Times New Roman' }
    })
  },
  page: {
    paper: 'A5',
    widthMm: 148,
    heightMm: 210,
    orientation: 'portrait',
    margins: { top: 18, right: 16, bottom: 18, left: 16 },
    linked: false,
    gutterMm: 0
  },
  style: {
    strategy: 'keep',
    chapterBreak: true,
    imageCenter: true,
    imageMaxWidthPct: 100,
    showCover: true
  },
  running: {
    header: { enabled: false, fields: ['title'], align: 'center' },
    footer: { enabled: true, fields: ['pageNumber', 'totalPages'], align: 'center' }
  }
}

export function cloneSettings(settings: TypesetSettings): TypesetSettings {
  return structuredClone(settings)
}

export function makeSettingsState(values: TypesetSettings = DEFAULT_SETTINGS, explicit: string[] = []): SettingsState {
  return { values: cloneSettings(values), explicit: [...explicit] }
}

/** 所有可被模板设置的路径 */
export const ALL_PATHS: string[] = leafPaths(DEFAULT_SETTINGS)

/** 模板会覆盖的路径：文字、样式与页眉页脚；纸张与边距始终生效，无需标记 */
export const PRESET_EXPLICIT_PATHS: string[] = ALL_PATHS.filter(
  (path) => path.startsWith('typography.') || path.startsWith('style.') || path.startsWith('running.')
)

function preset(id: string, name: string, description: string, settings: TypesetSettings): Preset {
  return { id, name, description, builtin: true, settings, explicit: [...PRESET_EXPLICIT_PATHS] }
}

/** 四套内置模板：纸张、字体、字号、行距、缩进、页边距都不同 */
export const BUILTIN_PRESETS: Preset[] = [
  preset('classic', '经典书刊', '宋体正文、首行缩进、页码居中', {
    typography: {
      body: text({ sizePt: 12, lineHeight: 1.8, indentChars: 2 }),
      heading: text({
        sizePt: 18,
        lineHeight: 1.4,
        weight: 700,
        align: 'center',
        letterSpacingEm: 0.05,
        spaceBeforePt: 24,
        spaceAfterPt: 18,
        font: { cjk: 'SimHei', latin: 'Arial' }
      }),
      quote: text({ sizePt: 11, lineHeight: 1.7, font: { cjk: 'KaiTi', latin: 'Times New Roman' } })
    },
    page: {
      paper: 'A5',
      widthMm: 148,
      heightMm: 210,
      orientation: 'portrait',
      margins: { top: 18, right: 16, bottom: 18, left: 16 },
      linked: false,
      gutterMm: 0
    },
    style: { strategy: 'unify', chapterBreak: true, imageCenter: true, imageMaxWidthPct: 100, showCover: true },
    running: {
      header: { enabled: false, fields: ['title'], align: 'center' },
      footer: { enabled: true, fields: ['pageNumber', 'totalPages'], align: 'center' }
    }
  }),
  preset('modern', '现代简约', '无缩进、段后留白、标题左对齐', {
    typography: {
      body: text({
        sizePt: 11,
        lineHeight: 1.7,
        indentChars: 0,
        spaceAfterPt: 6,
        font: { cjk: 'Microsoft YaHei', latin: 'Segoe UI' }
      }),
      heading: text({
        sizePt: 16,
        lineHeight: 1.45,
        weight: 600,
        align: 'left',
        letterSpacingEm: 0.02,
        spaceBeforePt: 20,
        spaceAfterPt: 12,
        font: { cjk: 'Microsoft YaHei', latin: 'Segoe UI' }
      }),
      quote: text({
        sizePt: 10.5,
        lineHeight: 1.6,
        spaceBeforePt: 8,
        spaceAfterPt: 8,
        font: { cjk: 'Microsoft YaHei', latin: 'Segoe UI' }
      })
    },
    page: {
      paper: 'A5',
      widthMm: 148,
      heightMm: 210,
      orientation: 'portrait',
      margins: { top: 16, right: 16, bottom: 16, left: 16 },
      linked: true,
      gutterMm: 0
    },
    style: { strategy: 'unify', chapterBreak: true, imageCenter: true, imageMaxWidthPct: 100, showCover: true },
    running: {
      header: { enabled: true, fields: ['title'], align: 'left' },
      footer: { enabled: true, fields: ['pageNumber'], align: 'right' }
    }
  }),
  preset('large', '大字阅读', '18pt 正文、宽松行距、页边更窄', {
    typography: {
      body: text({ sizePt: 18, lineHeight: 2, indentChars: 2 }),
      heading: text({
        sizePt: 22,
        lineHeight: 1.4,
        weight: 700,
        align: 'center',
        letterSpacingEm: 0.05,
        spaceBeforePt: 24,
        spaceAfterPt: 18,
        font: { cjk: 'SimHei', latin: 'Arial' }
      }),
      quote: text({ sizePt: 16, lineHeight: 1.8, font: { cjk: 'KaiTi', latin: 'Times New Roman' } })
    },
    page: {
      paper: 'A5',
      widthMm: 148,
      heightMm: 210,
      orientation: 'portrait',
      margins: { top: 15, right: 15, bottom: 15, left: 15 },
      linked: true,
      gutterMm: 0
    },
    style: { strategy: 'unify', chapterBreak: true, imageCenter: true, imageMaxWidthPct: 100, showCover: true },
    running: {
      header: { enabled: false, fields: ['title'], align: 'center' },
      footer: { enabled: true, fields: ['pageNumber', 'totalPages'], align: 'center' }
    }
  }),
  preset('eink', '墨水屏', '140×187 mm、微软雅黑正文、无页眉', {
    typography: {
      body: text({
        sizePt: 13,
        lineHeight: 1.9,
        indentChars: 2,
        font: { cjk: 'Microsoft YaHei', latin: 'Segoe UI' }
      }),
      heading: text({
        sizePt: 17,
        lineHeight: 1.45,
        weight: 700,
        align: 'center',
        letterSpacingEm: 0.04,
        spaceBeforePt: 20,
        spaceAfterPt: 14,
        font: { cjk: 'SimHei', latin: 'Arial' }
      }),
      quote: text({ sizePt: 12, lineHeight: 1.75, font: { cjk: 'KaiTi', latin: 'Times New Roman' } })
    },
    page: {
      paper: 'custom',
      widthMm: 140,
      heightMm: 187,
      orientation: 'portrait',
      margins: { top: 16, right: 16, bottom: 16, left: 16 },
      linked: true,
      gutterMm: 0
    },
    style: { strategy: 'unify', chapterBreak: true, imageCenter: true, imageMaxWidthPct: 100, showCover: true },
    running: {
      header: { enabled: false, fields: ['title'], align: 'center' },
      footer: { enabled: true, fields: ['pageNumber'], align: 'center' }
    }
  })
]

export function findBuiltinPreset(id: string): Preset | undefined {
  return BUILTIN_PRESETS.find((p) => p.id === id)
}
