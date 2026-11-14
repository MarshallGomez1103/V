/** Deterministic folder proposals from file names only: no model, no network. Proposals assign nothing by themselves. */
export interface SuggestInput { id: string; filename: string }
export interface SuggestedGroup {
  /** Stable identity of the proposal (kind and value). */
  key: string
  /** 'prefix': recordings share the start of their name; 'date': the name carries the same date. */
  kind: 'prefix' | 'date'
  /** Folder name for 'prefix'; ISO date (YYYY-MM-DD) for 'date'. */
  value: string
  ids: string[]
}

export const MIN_GROUP_SIZE = 2

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const DATE_YMD = /(?<!\d)(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?!\d)/
const DATE_DMY = /(?<!\d)(\d{2})[-_.](\d{2})[-_.](20\d{2})(?!\d)/

function isoDate(year: string, month: string, day: string): string | null {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  const iso = `${year}-${month}-${day}`
  return date.toISOString().slice(0, 10) === iso ? iso : null
}

/** The stem is the name without extension, date and trailing numbers; the date is the first valid one written in the name. */
function describe(filename: string) {
  const base = filename.replace(/\.[^./\\]{1,5}$/, '')
  let date: string | null = null
  let rest = base
  for (const [pattern, order] of [[DATE_YMD, [1, 2, 3]], [DATE_DMY, [3, 2, 1]]] as const) {
    const match = pattern.exec(base)
    const found = match ? isoDate(match[order[0]] ?? '', match[order[1]] ?? '', match[order[2]] ?? '') : null
    if (match && found) { date = found; rest = base.replace(match[0], ' '); break }
  }
  const words = rest.split(/[\s_\-.()[\]]+/).filter((word) => word !== '')
  while (words.length > 0 && /^\d+$/.test(words[words.length - 1] ?? '')) words.pop()
  const hasLetter = words.some((word) => /\p{L}/u.test(word))
  const stem = words.join(' ').slice(0, 200)
  return { date, words, stem: hasLetter && stem.length >= 2 ? stem : '' }
}

export function suggestGroups(items: SuggestInput[]): SuggestedGroup[] {
  const described = items.map((item) => ({ id: item.id, ...describe(item.filename) }))
  const taken = new Set<string>()
  const groups = new Map<string, SuggestedGroup>()
  const collect = (candidates: typeof described, keyOf: (entry: (typeof described)[number]) => string | null, valueOf: (entry: (typeof described)[number]) => string, kind: 'prefix' | 'date') => {
    const buckets = new Map<string, typeof described>()
    for (const entry of candidates) {
      const key = keyOf(entry)
      if (key) buckets.set(key, [...(buckets.get(key) ?? []), entry])
    }
    for (const [key, entries] of buckets) {
      if (entries.length < MIN_GROUP_SIZE) continue
      const id = kind + ':' + key
      const existing = groups.get(id)
      if (existing) existing.ids.push(...entries.map((entry) => entry.id))
      else groups.set(id, { key: id, kind, value: valueOf(entries[0]!), ids: entries.map((entry) => entry.id) })
      entries.forEach((entry) => taken.add(entry.id))
    }
  }
  // 1) the whole stem is equal; 2) the first word is equal (leftovers only); 3) the date is equal (leftovers only).
  collect(described, (entry) => entry.stem === '' ? null : fold(entry.stem), (entry) => capitalize(entry.stem), 'prefix')
  const firstWord = (entry: (typeof described)[number]) => {
    const word = entry.words[0] ?? ''
    return entry.stem !== '' && word.length >= 3 && /\p{L}/u.test(word) ? fold(word) : null
  }
  collect(described.filter((entry) => !taken.has(entry.id)), firstWord, (entry) => capitalize(entry.words[0] ?? ''), 'prefix')
  collect(described.filter((entry) => !taken.has(entry.id) && entry.date !== null), (entry) => entry.date, (entry) => entry.date ?? '', 'date')
  const order = (group: SuggestedGroup) => (group.kind === 'prefix' ? 0 : 1)
  return [...groups.values()].sort((a, b) => order(a) - order(b) || (a.kind === 'date' ? a.value.localeCompare(b.value) : 0))
}
