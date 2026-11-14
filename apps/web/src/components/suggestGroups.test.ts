import { expect, it } from 'vitest'

import { suggestGroups } from './suggestGroups'

const files = (...names: string[]) => names.map((filename, index) => ({ id: 'm' + String(index + 1), filename }))

it('groups recordings that share the same name without numbering', () => {
  const groups = suggestGroups(files('Clase de algebra 1.wav', 'Clase de algebra 2.mp3', 'clase de álgebra 3.m4a', 'Entrevista.wav'))
  expect(groups).toEqual([{ key: 'prefix:clase de algebra', kind: 'prefix', value: 'Clase de algebra', ids: ['m1', 'm2', 'm3'] }])
})

it('groups by the first word when the rest of the names differ', () => {
  const groups = suggestGroups(files('Clase algebra 1.wav', 'Clase calculo 1.wav', 'Podcast.wav'))
  expect(groups).toEqual([{ key: 'prefix:clase', kind: 'prefix', value: 'Clase', ids: ['m1', 'm2'] }])
})

it('groups by the date written in the name, in several notations', () => {
  const groups = suggestGroups(files('Idea 2026-11-03.wav', 'nota 20261103_101500.m4a', 'tema 03-11-2026.mp3', 'otro 2026-11-04.wav'))
  expect(groups).toEqual([{ key: 'date:2026-11-03', kind: 'date', value: '2026-11-03', ids: ['m1', 'm2', 'm3'] }])
})

it('ignores impossible dates and never groups a single recording', () => {
  expect(suggestGroups(files('a 2026-13-45.wav', 'b 2026-13-45.wav', 'solo.wav'))).toEqual([])
})

it('prefers the shared name over the date and keeps every id in one group only', () => {
  const groups = suggestGroups(files('WhatsApp Audio 2026-11-03 at 10.15.20.wav', 'WhatsApp Audio 2026-11-04 at 09.00.01.wav', 'x 2026-11-03.wav', 'y 2026-11-03.wav'))
  expect(groups.map((group) => [group.kind, group.ids])).toEqual([['prefix', ['m1', 'm2']], ['date', ['m3', 'm4']]])
  const all = groups.flatMap((group) => group.ids)
  expect(new Set(all).size).toBe(all.length)
})

it('is deterministic and does not depend on the input order of groups', () => {
  const input = files('Clase 1.wav', 'Reunion 1.wav', 'Clase 2.wav', 'Reunion 2.wav')
  expect(suggestGroups(input)).toEqual(suggestGroups(input))
  expect(suggestGroups(input).map((group) => group.value)).toEqual(['Clase', 'Reunion'])
})

it('returns nothing for names that are only numbers or very short', () => {
  expect(suggestGroups(files('1.wav', '2.wav', 'a.wav', 'b.wav'))).toEqual([])
})

it('merges first-word leftovers into the group with the same name instead of repeating it', () => {
  const groups = suggestGroups(files('Clase 1.wav', 'Clase 2.wav', 'Clase algebra 1.wav', 'Clase calculo 1.wav'))
  expect(groups).toHaveLength(1)
  expect(groups[0]).toMatchObject({ value: 'Clase', ids: ['m1', 'm2', 'm3', 'm4'] })
})

it('proposes names that start with a capital letter even when the file names do not', () => {
  expect(suggestGroups(files('fisica_1.wav', 'fisica_2.wav', 'algebra_a.wav', 'algebra_b.wav')).map((group) => group.value)).toEqual(['Fisica', 'Algebra'])
})
