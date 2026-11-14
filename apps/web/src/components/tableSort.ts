import { translate } from '../i18n/i18n'

/** Texto accesible del orden de columnas (Carbon lo trae en inglés). */
export function sortLabel(
  _id: string,
  args?: { header?: unknown; sortDirection?: unknown; isSortHeader?: boolean },
): string {
  const header = typeof args?.header === 'string' ? args.header : ''
  if (!args?.isSortHeader || args.sortDirection === 'NONE') {
    return translate('mm.sort.asc', { header })
  }
  return args.sortDirection === 'ASC'
    ? translate('mm.sort.desc', { header })
    : translate('mm.sort.clear', { header })
}

export interface ColumnSort {
  key: string
  direction: 'ASC' | 'DESC'
}

/** Header click cycle, as Carbon's DataTable did: ascending, descending, unsorted. */
export function nextSort(current: ColumnSort | null, key: string): ColumnSort | null {
  if (current?.key !== key) {
    return { key, direction: 'ASC' }
  }
  return current.direction === 'ASC' ? { key, direction: 'DESC' } : null
}

/** Numbers by value, text by locale (numeric collation when both look numeric). */
export function sortCells(a: string | number, b: string | number, direction: 'ASC' | 'DESC') {
  const order =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), 'en', {
          numeric: !isNaN(parseFloat(String(a))) && !isNaN(parseFloat(String(b))),
        })
  return direction === 'ASC' ? order : -order
}
