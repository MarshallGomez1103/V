import { deCatalog } from './de'
import { enCatalog } from './en'
import { esCatalog } from './es'
import { frCatalog } from './fr'
import type { LocaleDefinition } from './types'

/** Registered UI locales in menu order. Additional beta locales append here. */
export const LOCALES = [
  { code: 'es', nativeName: 'Español', bcp47: 'es-CO', catalog: esCatalog },
  { code: 'en', nativeName: 'English', bcp47: 'en-US', catalog: enCatalog },
  { code: 'fr', nativeName: 'Français', bcp47: 'fr-FR', beta: true, catalog: frCatalog },
] as const satisfies readonly LocaleDefinition[]

export type Lang = (typeof LOCALES)[number]['code']

export const LANGS: readonly Lang[] = LOCALES.map((entry) => entry.code)

export const LOCALE_BY_CODE: Readonly<Record<Lang, LocaleDefinition>> = Object.fromEntries(
  LOCALES.map((entry) => [entry.code, entry]),
) as Record<Lang, LocaleDefinition>

export function isLang(value: string): value is Lang {
  return Object.hasOwn(LOCALE_BY_CODE, value)
}
