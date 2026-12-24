import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  detectLang,
  getLang,
  isLang,
  LOCALES,
  localeOf,
  pluralKey,
  setLang,
  translate,
  translateCode,
  translateIn,
  translatePlural,
} from './i18n'
import { MESSAGES, type MessageKey } from './messages'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  setLang('es')
})

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort()
}

describe('catálogo de mensajes', () => {
  const entries = Object.entries(MESSAGES) as [MessageKey, readonly [string, string]][]

  it('todo mensaje existe en español e inglés', () => {
    expect(entries.length).toBeGreaterThan(400)
    for (const [key, [es, en]] of entries) {
      expect(es.trim(), key + ' (es)').not.toBe('')
      expect(en.trim(), key + ' (en)').not.toBe('')
    }
  })

  it('cada clave trae exactamente una versión en español y una en inglés', () => {
    for (const [key, pair] of entries) {
      expect(pair, key).toHaveLength(2)
      expect(pair.every((text) => typeof text === 'string'), key).toBe(true)
    }
  })

  it('ambas versiones usan las mismas variables', () => {
    for (const [key, [es, en]] of entries) {
      expect(placeholders(en), key).toEqual(placeholders(es))
    }
  })

  it('las variantes plurales vienen por pares', () => {
    const keys = new Set(entries.map(([key]) => key as string))
    for (const key of keys) {
      if (key.endsWith('_one')) {
        expect(keys.has(key.slice(0, -4) + '_other'), key).toBe(true)
      }
    }
  })

  it('el inglés no se quedó con el español sin traducir (salvo nombres propios)', () => {
    const same = entries.filter(([, [es, en]]) => es === en && /[a-záéíóúñ]{5,}/i.test(es))
    // Solo marcas y términos que se escriben igual en ambos idiomas.
    expect(same.length).toBeLessThan(25)
  })

  it('la cadena de la referencia visual no aparece en ningún texto', () => {
    const forbidden = ['eleven' + 'labs', 'buzz']
    for (const [key, [es, en]] of entries) {
      for (const word of forbidden) {
        expect((es + ' ' + en).toLowerCase(), key).not.toContain(word)
      }
    }
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(locale.catalog)) {
        for (const word of forbidden) {
          expect(value.toLowerCase(), `${locale.code}:${key}`).not.toContain(word)
        }
      }
    }
  })
})

describe('idioma', () => {
  it('por defecto sigue a navigator.language: español solo si empieza por es', () => {
    window.localStorage.clear()
    const language = vi.spyOn(window.navigator, 'language', 'get')
    language.mockReturnValue('es-CO')
    expect(detectLang()).toBe('es')
    language.mockReturnValue('es')
    expect(detectLang()).toBe('es')
    language.mockReturnValue('en-US')
    expect(detectLang()).toBe('en')
    language.mockReturnValue('pt-BR')
    expect(detectLang()).toBe('pt')
    language.mockReturnValue('sv-SE')
    expect(detectLang()).toBe('en')
  })

  it('lo guardado manda sobre el del navegador', () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-US')
    window.localStorage.setItem('voz.lang', 'es')
    expect(detectLang()).toBe('es')
    window.localStorage.setItem('voz.lang', 'xx')
    expect(detectLang()).toBe('en')
  })

  it('setLang persiste, actualiza <html lang> y cambia las traducciones', () => {
    setLang('en')
    expect(getLang()).toBe('en')
    expect(window.localStorage.getItem('voz.lang')).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(translate('nav.modelos')).toBe('Models')
    setLang('es')
    expect(translate('nav.modelos')).toBe('Modelos')
  })

  it('un localStorage bloqueado no impide cambiar de idioma ni detectarlo', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    expect(() => detectLang()).not.toThrow()
    setLang('en')
    expect(getLang()).toBe('en')
  })

  it('sustituye variables y deja intactas las que faltan', () => {
    expect(translate('import.fileReady', { size: '4 B' })).toBe('Archivo listo · 4 B')
    expect(translate('import.fileReady')).toBe('Archivo listo · {size}')
  })

  it('elige singular o plural', () => {
    expect(translatePlural('seg.count', 1)).toBe('1 segmento')
    expect(translatePlural('seg.count', 5)).toBe('5 segmentos')
    expect(pluralKey('seg.count', 0)).toBe('seg.count_other')
    setLang('en')
    expect(translatePlural('seg.count', 1)).toBe('1 segment')
  })

  it('translateCode usa el mensaje del código o el genérico con el código', () => {
    expect(translateCode('err.job.', 'job_terminal', 'err.job.generic')).toMatch(/ya terminó/)
    expect(translateCode('err.job.', 'rara', 'err.job.generic')).toBe(
      'No se pudo completar la operación (código rara).',
    )
  })

  it('localeOf da una etiqueta BCP 47', () => {
    expect(localeOf('es')).toBe('es-CO')
    expect(localeOf('en')).toBe('en-US')
  })

  it('every registered locale has key and placeholder parity with canonical keys', () => {
    const canonicalKeys = Object.keys(MESSAGES) as MessageKey[]
    for (const locale of LOCALES) {
      expect(isLang(locale.code)).toBe(true)
      const localeKeys = Object.keys(locale.catalog)
      expect(localeKeys.sort(), locale.code).toEqual([...canonicalKeys].sort())
      for (const key of canonicalKeys) {
        const value = locale.catalog[key]
        expect(typeof value === 'string' && value.trim() !== '', `${locale.code}:${key}`).toBe(
          true,
        )
        expect(placeholders(value ?? ''), `${locale.code}:${key}`).toEqual(
          placeholders(MESSAGES[key][1]),
        )
      }
    }
  })

  it('pluralKey uses Intl.PluralRules and falls back to _other', () => {
    expect(pluralKey('seg.count', 1, 'es')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 0, 'es')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 2, 'es')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'en')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 0, 'en')).toBe('seg.count_other')
  })

  it('translateCode resolves newly mapped backend error codes', () => {
    expect(
      translateCode('err.job.', 'diarization_options_invalid', 'err.job.generic'),
    ).not.toContain('código diarization_options_invalid')
    expect(translateCode('err.upload.', 'media_empty', 'err.upload.generic')).not.toBe(
      translate('err.upload.generic'),
    )
    expect(translateCode('err.project.', 'project_busy', 'err.project.generic')).not.toBe(
      translate('err.project.generic'),
    )
    expect(
      translateCode('err.project.', 'project_delete_forbidden', 'err.project.generic'),
    ).not.toBe(translate('err.project.generic'))
    expect(
      translateCode('err.project.', 'project_delete_failed', 'err.project.generic'),
    ).not.toBe(translate('err.project.generic'))
  })

  it('registers all 8 beta locales with BCP-47 tags and Intl plural rules', () => {
    const expected = [
      ['fr', 'fr-FR'],
      ['pt', 'pt-BR'],
      ['ru', 'ru-RU'],
      ['zh', 'zh-CN'],
      ['ja', 'ja-JP'],
      ['ko', 'ko-KR'],
      ['de', 'de-DE'],
      ['it', 'it-IT'],
    ] as const
    for (const [code, bcp47] of expected) {
      expect(isLang(code), code).toBe(true)
      expect(localeOf(code), code).toBe(bcp47)
      const entry = LOCALES.find((item) => item.code === code)
      expect(entry && 'beta' in entry ? entry.beta : false, code).toBe(true)
      expect(translateIn(code, 'app.title').trim(), code).not.toBe('')
    }
    expect(pluralKey('seg.count', 0, 'fr')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 0, 'pt')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 1, 'ru')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 21, 'ru')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 2, 'ru')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'zh')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'ja')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'ko')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'de')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 0, 'de')).toBe('seg.count_other')
    expect(pluralKey('seg.count', 1, 'it')).toBe('seg.count_one')
    expect(pluralKey('seg.count', 0, 'it')).toBe('seg.count_other')
  })

  it('interpolates {n} in speak.counter.words_one for 0 (fr/pt), 21 (ru), and 1 (es/en)', () => {
    expect(translateIn('es', 'speak.counter.words_one', { n: '1' })).toBe('1 palabra')
    expect(translateIn('en', 'speak.counter.words_one', { n: '1' })).toBe('1 word')
    expect(translateIn('fr', 'speak.counter.words_one', { n: '0' })).toMatch(/^0 /)
    expect(translateIn('pt', 'speak.counter.words_one', { n: '0' })).toMatch(/^0 /)
    expect(translateIn('ru', 'speak.counter.words_one', { n: '21' })).toMatch(/^21 /)
  })
})
