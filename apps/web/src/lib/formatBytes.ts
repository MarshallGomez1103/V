import { getLang, localeOf } from '../i18n/i18n'

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'] as const

/** Human-readable decimal size formatted with Intl.NumberFormat for the active locale. */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  const decimals = unit >= 3 && value < 100 ? 1 : 0
  const text = new Intl.NumberFormat(localeOf(getLang()), {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value)
  return text + '\u00a0' + UNITS[unit]
}
