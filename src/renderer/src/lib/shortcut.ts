const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** 快捷键提示：Windows 用 Ctrl，macOS 用 Command */
export function shortcut(key: string, options: { shift?: boolean } = {}): string {
  const shift = options.shift ? (isMac ? '⇧' : 'Shift+') : ''
  return `${isMac ? '⌘' : 'Ctrl+'}${shift}${key}`
}

export const isMacPlatform = isMac
