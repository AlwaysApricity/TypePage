import type { SettingsState, TypesetSettings } from '../types'

/** 读取形如 typography.body.sizePt 的点分路径 */
export function getByPath(source: unknown, path: string): unknown {
  let current: unknown = source
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

/** 不可变地写入点分路径；中间层会被浅拷贝 */
export function setByPath<T extends object>(source: T, path: string, value: unknown): T {
  const keys = path.split('.')
  const clone: Record<string, unknown> = { ...(source as Record<string, unknown>) }
  let cursor = clone
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i]!
    const next = cursor[key]
    if (next === null || typeof next !== 'object') return source
    const copy: Record<string, unknown> = { ...(next as Record<string, unknown>) }
    cursor[key] = copy
    cursor = copy
  }
  cursor[keys[keys.length - 1]!] = value
  return clone as T
}

/** 列出对象的所有叶子路径（数组视为叶子） */
export function leafPaths(source: unknown, prefix = ''): string[] {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return prefix ? [prefix] : []
  const out: string[] = []
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    out.push(...leafPaths(value, prefix ? `${prefix}.${key}` : key))
  }
  return out
}

/** 两份设置之间取值不同的叶子路径 */
export function changedPaths(a: TypesetSettings, b: TypesetSettings): string[] {
  return leafPaths(a).filter((path) => getByPath(a, path) !== getByPath(b, path))
}

export function addExplicit(explicit: readonly string[], path: string): string[] {
  return explicit.includes(path) ? [...explicit] : [...explicit, path]
}

export function isExplicit(explicit: readonly string[], path: string): boolean {
  return explicit.includes(path)
}

/** 合并两份显式列表并去重 */
export function mergeExplicit(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())]
}

/** 把一组路径对应的值从 source 拷到 target（不可变），返回新对象 */
export function pickInto<T extends object>(target: T, source: T, paths: readonly string[]): T {
  let out = target
  for (const path of paths) {
    out = setByPath(out, path, getByPath(source, path))
  }
  return out
}

export function sameSettings(a: SettingsState, b: SettingsState): boolean {
  return changedPaths(a.values, b.values).length === 0 && a.explicit.length === b.explicit.length && a.explicit.every((p) => b.explicit.includes(p))
}
