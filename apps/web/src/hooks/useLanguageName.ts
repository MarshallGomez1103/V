import { localeOf, useI18n } from '../i18n/i18n'

/** Nombre del idioma en el idioma de la interfaz; el código si el navegador no lo conoce. */
export function useLanguageName() {
  const { lang } = useI18n()
  let names: Intl.DisplayNames | null = null
  try {
    names = new Intl.DisplayNames(localeOf(lang), { type: 'language' })
  } catch {
    names = null
  }
  return (code: string): string => {
    try {
      return names?.of(code) ?? code
    } catch {
      return code
    }
  }
}
