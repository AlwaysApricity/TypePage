import { batch } from './batch'
import { assistant } from './assistant'
import { messages } from './messages'
import { explorer } from './explorer'
import { editor } from './editor'
import { inspector } from './inspector'
import { menu } from './menu'
import { workspace } from './workspace'

export const locales = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語' } as const
export type Locale = keyof typeof locales
let locale: Locale = 'zh-CN'
const strings: Record<string, readonly [string, string, string]> = { ...messages, ...explorer, ...workspace, ...menu, ...inspector, ...editor, ...assistant, ...batch }
export function setLocale(value: string | null): Locale {
  locale = value && Object.hasOwn(locales, value) ? value as Locale : 'zh-CN'
  return locale
}
export function getLocale(): Locale { return locale }
export function t(source: string, ...params: (string | number)[]): string {
  const row = Object.hasOwn(strings, source) ? strings[source] : undefined
  const text = !row || locale === 'zh-CN' ? source : row[locale === 'zh-TW' ? 0 : locale === 'en' ? 1 : 2]
  return params.length ? text.replace(/\{(\d+)\}/g, (_, i) => String(params[Number(i)] ?? '')) : text
}
