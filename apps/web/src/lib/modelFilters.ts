/**
 * Filtros del gestor de modelos (ADR-0013): funciones puras sobre la lista que
 * ya trae GET /api/models. Se combinan con Y; nada se calcula ni se estima.
 */
import { modelGroup, type ModelGroup, type ModelView, type PublishedFigure } from '../api/models'

export type DeviceFilter = 'any' | 'gpu_preferred' | 'cpu_only'
export type SortKey = 'catalog' | 'name' | 'size' | 'figure'

export interface ModelFilters {
  text: string
  group: ModelGroup | 'all'
  language: string
  device: DeviceFilter
  maxBytes: number | null
  licenseId: string
  installedOnly: boolean
  sort: SortKey
}

export const NO_FILTERS: ModelFilters = {
  text: '',
  group: 'all',
  language: '',
  device: 'any',
  maxBytes: null,
  licenseId: '',
  installedOnly: false,
  sort: 'catalog',
}

/** La única pareja (conjunto, idioma) con cifras publicadas hoy en el catálogo. */
export const FIGURE_DATASET = 'FLEURS'

export function isFiltered(filters: ModelFilters): boolean {
  return (Object.keys(NO_FILTERS) as (keyof ModelFilters)[]).some(
    (key) => key !== 'sort' && filters[key] !== NO_FILTERS[key],
  )
}

/** 'listed': el modelo declara el idioma; 'multilingual': no lo lista, pero es multilingüe. */
export type LanguageMatch = 'listed' | 'multilingual' | null

export function languageMatch(model: ModelView, language: string): LanguageMatch {
  const languages = model.languages ?? []
  if (languages.includes(language)) {
    return 'listed'
  }
  return model.multilingual && languages.length === 0 ? 'multilingual' : null
}

export function figureFor(model: ModelView, language: string): PublishedFigure | null {
  return (
    (model.published_quality ?? []).find(
      (figure) => figure.dataset === FIGURE_DATASET && figure.language === language,
    ) ?? null
  )
}

function matches(model: ModelView, filters: ModelFilters): boolean {
  const text = filters.text.trim().toLocaleLowerCase()
  const device = model.device ?? 'cpu_only'
  return (
    (text === '' ||
      [model.display_name, model.model_id, model.source ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(text),
      )) &&
    (filters.group === 'all' || modelGroup(model) === filters.group) &&
    (filters.language === '' || languageMatch(model, filters.language) !== null) &&
    // Todo modelo funciona en CPU; «acelerado por GPU» y «solo CPU» se excluyen.
    (filters.device === 'any' || device === filters.device) &&
    (filters.maxBytes === null || model.size_bytes <= filters.maxBytes) &&
    (filters.licenseId === '' || model.license_id === filters.licenseId) &&
    (!filters.installedOnly || model.installed)
  )
}

/**
 * Los modelos que pasan los filtros, en el orden pedido. Con `compareCatalog`
 * se conserva el orden de siempre; sin cifra publicada se va al final.
 */
export function applyModelFilters(
  models: readonly ModelView[],
  filters: ModelFilters,
  compareCatalog: (a: ModelView, b: ModelView) => number,
  figureLanguage: string,
): ModelView[] {
  const list = models.filter((model) => matches(model, filters))
  const compare = (a: ModelView, b: ModelView): number => {
    switch (filters.sort) {
      case 'name':
        return a.display_name.localeCompare(b.display_name)
      case 'size':
        return a.size_bytes - b.size_bytes
      case 'figure': {
        const left = figureFor(a, figureLanguage)?.value ?? Infinity
        const right = figureFor(b, figureLanguage)?.value ?? Infinity
        return left === right ? compareCatalog(a, b) : left < right ? -1 : 1
      }
      default:
        return compareCatalog(a, b)
    }
  }
  return list.sort(compare)
}

/** Idiomas y licencias presentes, para construir las opciones de los filtros. */
export function filterOptions(models: readonly ModelView[]): {
  languages: string[]
  licenseIds: string[]
} {
  const languages = new Set<string>()
  const licenseIds = new Set<string>()
  for (const model of models) {
    for (const code of model.languages ?? []) {
      languages.add(code)
    }
    if (model.license_id) {
      licenseIds.add(model.license_id)
    }
  }
  return { languages: [...languages].sort(), licenseIds: [...licenseIds].sort() }
}
