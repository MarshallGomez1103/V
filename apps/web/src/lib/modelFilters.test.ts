import { describe, expect, it } from 'vitest'

import type { ModelView, PublishedFigure } from '../api/models'
import {
  applyModelFilters,
  filterOptions,
  isFiltered,
  languageMatch,
  NO_FILTERS,
  type ModelFilters,
} from './modelFilters'

function model(overrides: Partial<ModelView> & Pick<ModelView, 'model_id'>): ModelView {
  return {
    key: 'faster-whisper:' + overrides.model_id,
    provider_id: 'faster-whisper',
    kind: 'asr',
    requires: null,
    runtime_available: true,
    display_name: 'Whisper ' + overrides.model_id,
    source: 'Systran/faster-whisper-' + overrides.model_id,
    revision: 'abc',
    license: 'MIT',
    multilingual: true,
    profile: 'fast',
    size_bytes: 1000,
    installed: false,
    disk_bytes: null,
    external: [],
    languages: [],
    device: 'gpu_preferred',
    license_id: 'MIT',
    published_quality: [],
    ...overrides,
  }
}

const fleurs = (value: number): PublishedFigure[] => [
  { metric: 'wer', value, dataset: 'FLEURS', language: 'es', source_url: 'https://x.org', note: '' },
]

const SMALL = model({ model_id: 'small', size_bytes: 500, published_quality: fleurs(0.056) })
const TINY = model({ model_id: 'tiny', size_bytes: 75, installed: true, published_quality: fleurs(0.159) })
const TURBO = model({ model_id: 'turbo', size_bytes: 1600 })
const PIPER = model({
  model_id: 'piper-es',
  key: 'sherpa-onnx-tts:piper-es',
  provider_id: 'sherpa-onnx-tts',
  kind: 'tts',
  display_name: 'Piper Spanish',
  multilingual: false,
  languages: ['es'],
  device: 'cpu_only',
  license_id: null,
  capabilities: ['cpu', 'synthesis'],
})
const ALL = [TURBO, SMALL, TINY, PIPER]
const catalogOrder = (a: ModelView, b: ModelView) => ALL.indexOf(a) - ALL.indexOf(b)

function run(filters: Partial<ModelFilters>): string[] {
  return applyModelFilters(ALL, { ...NO_FILTERS, ...filters }, catalogOrder, 'es').map(
    (item) => item.model_id,
  )
}

describe('filtros de modelos', () => {
  it('sin filtros deja todo en el orden del catálogo', () => {
    expect(run({})).toEqual(['turbo', 'small', 'tiny', 'piper-es'])
    expect(isFiltered(NO_FILTERS)).toBe(false)
    expect(isFiltered({ ...NO_FILTERS, sort: 'size' })).toBe(false)
  })

  it('busca en el nombre, el id y la fuente', () => {
    expect(run({ text: 'piper' })).toEqual(['piper-es'])
    expect(run({ text: 'SYSTRAN/faster-whisper-tiny' })).toEqual(['tiny'])
  })

  it('el idioma acepta los que lo declaran y, como coincidencia débil, los multilingües', () => {
    expect(run({ language: 'es' })).toEqual(['turbo', 'small', 'tiny', 'piper-es'])
    expect(run({ language: 'fr' })).toEqual(['turbo', 'small', 'tiny'])
    expect(languageMatch(PIPER, 'es')).toBe('listed')
    expect(languageMatch(TURBO, 'es')).toBe('multilingual')
    expect(languageMatch(PIPER, 'en')).toBeNull()
  })

  it('combina tarea, dispositivo, tamaño, licencia e instalados con Y', () => {
    expect(run({ group: 'synthesis' })).toEqual(['piper-es'])
    expect(run({ device: 'cpu_only' })).toEqual(['piper-es'])
    expect(run({ device: 'gpu_preferred', maxBytes: 600 })).toEqual(['small', 'tiny'])
    expect(run({ licenseId: 'MIT', installedOnly: true })).toEqual(['tiny'])
  })

  it('ordena por cifra publicada y deja al final los que no tienen', () => {
    expect(run({ sort: 'figure' })).toEqual(['small', 'tiny', 'turbo', 'piper-es'])
    expect(run({ sort: 'size' })).toEqual(['tiny', 'small', 'piper-es', 'turbo'])
  })

  it('las opciones salen de los valores presentes', () => {
    expect(filterOptions(ALL)).toEqual({ languages: ['es'], licenseIds: ['MIT'] })
  })

  it('una respuesta antigua sin los campos nuevos no rompe nada', () => {
    const old: ModelView = { ...TURBO }
    delete old.languages
    delete old.device
    delete old.published_quality
    expect(applyModelFilters([old], { ...NO_FILTERS, device: 'cpu_only' }, catalogOrder, 'es')).toEqual([old])
  })
})
