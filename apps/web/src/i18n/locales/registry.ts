import { enCatalog } from './en'
import { esCatalog } from './es'
import { ruCatalog } from './ru'
import type { LocaleDefinition } from './types'

/** Registered UI locales in menu order. Additional beta locales append here. */
export const LOCALES = [
  { code: 'es', nativeName: 'Español', bcp47: 'es-CO', catalog: esCatalog },
  { code: 'en', nativeName: 'English', bcp47: 'en-US', catalog: enCatalog },
  { code: 'ru', nativeName: 'Русский', bcp47: 'ru-RU', beta: true, catalog: ruCatalog },
] as const satisfies readonly LocaleDefinition[]

export type Lang = (typeof LOCALES)[number]['code']

export const LANGS: readonly Lang[] = LOCALES.map((entry) => entry.code)

export const LOCALE_BY_CODE: Readonly<Record<Lang, LocaleDefinition>> = Object.fromEntries(
  LOCALES.map((entry) => [entry.code, entry]),
) as Record<Lang, LocaleDefinition>

export function isLang(value: string): value is Lang {
  return Object.hasOwn(LOCALE_BY_CODE, value)
}
