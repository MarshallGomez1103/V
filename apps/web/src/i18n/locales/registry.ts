import { deCatalog } from './de'
import { enCatalog } from './en'
import { esCatalog } from './es'
import { frCatalog } from './fr'
import { itCatalog } from './it'
import { jaCatalog } from './ja'
import { koCatalog } from './ko'
import { ptCatalog } from './pt'
import { ruCatalog } from './ru'
import type { LocaleDefinition } from './types'
import { zhCatalog } from './zh'

/** Registered UI locales in menu order. Additional beta locales append here. */
export const LOCALES = [
  { code: 'es', nativeName: 'Español', bcp47: 'es-CO', catalog: esCatalog },
  { code: 'en', nativeName: 'English', bcp47: 'en-US', catalog: enCatalog },
  { code: 'fr', nativeName: 'Français', bcp47: 'fr-FR', beta: true, catalog: frCatalog },
  { code: 'pt', nativeName: 'Português', bcp47: 'pt-BR', beta: true, catalog: ptCatalog },
  { code: 'ru', nativeName: 'Русский', bcp47: 'ru-RU', beta: true, catalog: ruCatalog },
  { code: 'zh', nativeName: '简体中文', bcp47: 'zh-CN', beta: true, catalog: zhCatalog },
  { code: 'ja', nativeName: '日本語', bcp47: 'ja-JP', beta: true, catalog: jaCatalog },
  { code: 'ko', nativeName: '한국어', bcp47: 'ko-KR', beta: true, catalog: koCatalog },
  { code: 'de', nativeName: 'Deutsch', bcp47: 'de-DE', beta: true, catalog: deCatalog },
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
