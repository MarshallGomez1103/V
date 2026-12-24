import { useCallback, useSyncExternalStore } from 'react'

import { enCatalog } from './locales/en'
import {
  isLang,
  LANGS,
  LOCALE_BY_CODE,
  LOCALES,
  type Lang,
} from './locales/registry'
import type { LocaleDefinition } from './locales/types'
import { type MessageKey } from './messages'

export { isLang, LANGS, LOCALES, type Lang, type LocaleDefinition }
export type Vars = Readonly<Record<string, string | number>>
export type Translate = (key: MessageKey, vars?: Vars) => string

/** Base keys with plural variants (`_one`/`_other`/etc.) resolved via Intl.PluralRules. */
export type PluralKey = Extract<MessageKey, `${string}_one`> extends `${infer Base}_one`
  ? Base
  : never

const STORAGE_KEY = 'voz.lang'
const pluralRulesCache = new Map<string, Intl.PluralRules>()

function pluralRulesFor(bcp47: string): Intl.PluralRules {
  let cached = pluralRulesCache.get(bcp47)
  if (cached === undefined) {
    cached = new Intl.PluralRules(bcp47)
    pluralRulesCache.set(bcp47, cached)
  }
  return cached
}

function stored(): Lang | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value !== null && isLang(value) ? value : null
  } catch {
    return null
  }
}

/** Saved language; otherwise match navigator language prefix against registered locales. */
export function detectLang(): Lang {
  const saved = stored()
  if (saved !== null) {
    return saved
  }
  const preferred = (typeof navigator === 'undefined' ? '' : navigator.language).toLowerCase()
  const base = preferred.split('-')[0]?.split('_')[0] ?? ''
  return isLang(base) ? base : 'en'
}

let current: Lang = detectLang()
const listeners = new Set<() => void>()

function syncDocument(lang: Lang) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang
  }
}
syncDocument(current)

export function getLang(): Lang {
  return current
}

export function setLang(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    // Private mode or blocked storage: language still updates in memory.
  }
  if (lang === current) {
    return
  }
  current = lang
  syncDocument(lang)
  listeners.forEach((listener) => {
    listener()
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function fill(template: string, vars: Vars | undefined): string {
  if (vars === undefined) {
    return template
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole,
  )
}

function lookup(lang: Lang, key: MessageKey): string {
  const catalog = LOCALE_BY_CODE[lang].catalog
  if (Object.hasOwn(catalog, key)) {
    const value = catalog[key]
    if (value !== undefined) {
      return value
    }
  }
  return enCatalog[key]
}

/** Translate outside React (API error messages) using the active language. */
export function translate(key: MessageKey, vars?: Vars): string {
  return fill(lookup(current, key), vars)
}

export function translateIn(lang: Lang, key: MessageKey, vars?: Vars): string {
  return fill(lookup(lang, key), vars)
}

/** Error message by stable code (`prefix + code`), falling back to `fallback`. */
export function translateCode(
  prefix: string,
  code: string,
  fallback: MessageKey,
  vars?: Vars,
): string {
  const key = prefix + code
  const catalog = LOCALE_BY_CODE[current].catalog
  if (Object.hasOwn(catalog, key) || Object.hasOwn(enCatalog, key)) {
    return translate(key as MessageKey, vars)
  }
  return translate(fallback, { code, ...vars })
}

/** Select plural variant using Intl.PluralRules with `_other` fallback. */
export function pluralKey(base: PluralKey, n: number, lang: Lang = current): MessageKey {
  const category = pluralRulesFor(localeOf(lang)).select(n)
  const candidate = `${base}_${category}`
  const catalog = LOCALE_BY_CODE[lang].catalog
  if (Object.hasOwn(catalog, candidate) || Object.hasOwn(enCatalog, candidate)) {
    return candidate as MessageKey
  }
  return `${base}_other` as MessageKey
}

/** Plural helper with `{n}` automatically passed to the template. */
export function translatePlural(base: PluralKey, n: number, vars?: Vars): string {
  return translate(pluralKey(base, n, current), { n, ...vars })
}

export interface I18n {
  lang: Lang
  t: Translate
  /** Plural with `{n}` available in the template. */
  tn: (base: PluralKey, n: number, vars?: Vars) => string
  setLang: (lang: Lang) => void
}

/** Active language and translator; re-renders on language change. */
export function useI18n(): I18n {
  const lang = useSyncExternalStore(subscribe, getLang)
  const t = useCallback<Translate>((key, vars) => translateIn(lang, key, vars), [lang])
  const tn = useCallback<I18n['tn']>(
    (base, n, vars) => translateIn(lang, pluralKey(base, n, lang), { n, ...vars }),
    [lang],
  )
  return { lang, t, tn, setLang }
}

/** BCP 47 tag for `Intl` / `toLocale*`. */
export function localeOf(lang: Lang): string {
  return LOCALE_BY_CODE[lang].bcp47
}
