import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { TrashedRecording } from '../api/recordingTrash'
import { TrashScreen } from './TrashScreen'

const rows: TrashedRecording[] = [
  { media_asset_id: 'm1', project_id: 'p1', filename: 'clase 1.wav', duration_ms: 61000, trashed_at: '2026-12-14T10:00:00+00:00', folder_id: 'f1', folder_name: 'Corte 1' },
  { media_asset_id: 'm2', project_id: 'p2', filename: 'aviso.wav', duration_ms: null, trashed_at: '2026-12-13T10:00:00+00:00', folder_id: null, folder_name: null },
]
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

interface Call { url: string; body: unknown; action: string | null }

function serve(initial: TrashedRecording[], fail?: { path: string; code: string }) {
  let current = initial
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Promise.resolve(json({ recordings: current }))
    const body = JSON.parse(init.body as string) as { media_asset_ids: string[] }
    calls.push({ url, body, action: new Headers(init.headers).get('X-VOZ-Action') })
    if (fail && url.endsWith(fail.path)) return Promise.resolve(json({ detail: { code: fail.code, message: 'x' } }, 409))
    current = current.filter((row) => !body.media_asset_ids.includes(row.media_asset_id))
    return Promise.resolve(json({}))
  }))
  return calls
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('lists the trash with where each recording goes back to', async () => {
  serve(rows)
  render(<TrashScreen />)
  const table = await screen.findByRole('table', { name: 'Audios en la papelera' })
  const first = within(table).getByText('clase 1.wav').closest('tr')
  const second = within(table).getByText('aviso.wav').closest('tr')
  expect(first?.textContent).toContain('Corte 1')
  expect(second?.textContent).toContain('—')
  expect(screen.queryByRole('button', { name: /Restaurar/ })).toBeNull()
})

it('says when the trash is empty', async () => {
  serve([])
  render(<TrashScreen />)
  expect(await screen.findByText('La papelera está vacía.')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Vaciar papelera' })).toBeNull()
})

it('restores the ticked recordings', async () => {
  const calls = serve(rows)
  render(<TrashScreen />)
  const table = await screen.findByRole('table', { name: 'Audios en la papelera' })
  fireEvent.click(within(table).getByRole('checkbox', { name: /clase 1\.wav/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar 1 audio' }))
  expect(await screen.findByText('1 audio restaurado')).toBeDefined()
  await waitFor(() => expect(screen.queryByText('clase 1.wav')).toBeNull())
  expect(calls).toEqual([{ url: '/api/library/trash/restore', body: { media_asset_ids: ['m1'] }, action: null }])
})

it('erases for good only after confirming, with the action header', async () => {
  const calls = serve(rows)
  render(<TrashScreen />)
  const table = await screen.findByRole('table', { name: 'Audios en la papelera' })
  fireEvent.click(within(table).getByRole('checkbox', { name: /aviso\.wav/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar 1 audio para siempre' }))
  const dialog = await screen.findByRole('dialog', { name: '¿Eliminar 1 audio para siempre?' })
  expect(calls).toEqual([])
  expect(within(dialog).getByText(/No se puede deshacer/)).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar 1 audio para siempre' }))
  expect(await screen.findByText('1 audio eliminado para siempre')).toBeDefined()
  expect(calls).toEqual([{ url: '/api/library/trash/erase', body: { media_asset_ids: ['m2'] }, action: 'erase-recordings' }])
})

it('empties the whole trash after confirming', async () => {
  const calls = serve(rows)
  render(<TrashScreen />)
  await screen.findByRole('table', { name: 'Audios en la papelera' })
  fireEvent.click(screen.getByRole('button', { name: 'Vaciar papelera' }))
  const dialog = await screen.findByRole('dialog', { name: '¿Vaciar la papelera?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Vaciar papelera' }))
  expect(await screen.findByText('La papelera está vacía.')).toBeDefined()
  expect(calls[0]?.body).toEqual({ media_asset_ids: ['m1', 'm2'] })
})

it('explains a failed erase and keeps the recordings', async () => {
  serve(rows, { path: '/erase', code: 'recording_erase_failed' })
  render(<TrashScreen />)
  await screen.findByRole('table', { name: 'Audios en la papelera' })
  fireEvent.click(screen.getByRole('button', { name: 'Vaciar papelera' }))
  const dialog = await screen.findByRole('dialog', { name: '¿Vaciar la papelera?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Vaciar papelera' }))
  expect(await screen.findByText(/No se pudieron borrar los archivos de un audio/)).toBeDefined()
  expect(screen.getByText('clase 1.wav')).toBeDefined()
})
