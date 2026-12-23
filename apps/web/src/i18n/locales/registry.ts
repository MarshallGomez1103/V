import { enCatalog } from './en'
import { esCatalog } from './es'
import { itCatalog } from './it'
import type { LocaleDefinition } from './types'

/** Registered UI locales in menu order. Additional beta locales append here. */
export const LOCALES = [
  { code: 'es', nativeName: 'Español', bcp47: 'es-CO', catalog: esCatalog },
  { code: 'en', nativeName: 'English', bcp47: 'en-US', catalog: enCatalog },
  { code: 'it', nativeName: 'Italiano', bcp47: 'it-IT', beta: true, catalog: itCatalog },
] as const satisfies readonly LocaleDefinition[]

export type Lang = (typeof LOCALES)[number]['code']

export const LANGS: readonly Lang[] = LOCALES.map((entry) => entry.code)

export const LOCALE_BY_CODE: Readonly<Record<Lang, LocaleDefinition>> = Object.fromEntries(
  LOCALES.map((entry) => [entry.code, entry]),
) as Record<Lang, LocaleDefinition>

export function isLang(value: string): value is Lang {
  return Object.hasOwn(LOCALE_BY_CODE, value)
}
