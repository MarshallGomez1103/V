import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { LibraryFolder, OrganizedRecording } from '../api/organizedLibrary'
import { AddExistingDialog } from './AddExistingDialog'

const target: LibraryFolder = { id: 'f1', name: 'Clases', upload_project_id: 'pu1', parent_id: null }
const folders: LibraryFolder[] = [target, { id: 'f2', name: 'Entrevistas', upload_project_id: 'pu2', parent_id: null }]
const rec = (n: number, filename: string, folder_id: string | null): OrganizedRecording => ({
  media_asset_id: 'm' + n, project_id: 'p' + n, project_name: 'P' + n, filename, media_type: 'audio',
  duration_ms: 1000, created_at: '2026-11-01', folder_id, latest_job: null,
})
const recordings = [
  rec(1, 'canción-uno.wav', null),
  rec(2, 'reunión.wav', null),
  rec(3, 'entrevista-uno.wav', 'f2'),
  rec(4, 'ya-esta-aqui.wav', 'f1'),
]
afterEach(cleanup)

function setup(overrides: Partial<Parameters<typeof AddExistingDialog>[0]> = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  render(<AddExistingDialog folder={target} folders={folders} recordings={recordings} busy={false} onConfirm={onConfirm} onClose={onClose} {...overrides} />)
  return { onConfirm, onClose, dialog: screen.getByRole('dialog', { name: 'Agregar audios que ya tienen en V' }) }
}

it('lists loose recordings and recordings from other folders, never the ones already in the folder', () => {
  const { dialog } = setup()
  expect(within(dialog).getByText('canción-uno.wav')).toBeDefined()
  expect(within(dialog).getByText('reunión.wav')).toBeDefined()
  expect(within(dialog).getByText('entrevista-uno.wav')).toBeDefined()
  expect(within(dialog).queryByText('ya-esta-aqui.wav')).toBeNull()
})

it('shows where each recording is now and says that nothing is copied', () => {
  const { dialog } = setup()
  expect(within(dialog).getAllByText('Audios sueltos').length).toBeGreaterThanOrEqual(2)
  expect(within(dialog).getByText('Entrevistas')).toBeDefined()
  expect(within(dialog).getByText(/no se copian/i)).toBeDefined()
  expect(within(dialog).getByText(/se mueven a «Clases»/)).toBeDefined()
})

it('filters by file name ignoring accents and case', () => {
  const { dialog } = setup()
  fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Buscar audio o carpeta' }), { target: { value: 'CANCION' } })
  expect(within(dialog).getByText('canción-uno.wav')).toBeDefined()
  expect(within(dialog).queryByText('reunión.wav')).toBeNull()
})

it('filters by current folder name and reports an empty search', () => {
  const { dialog } = setup()
  const search = within(dialog).getByRole('searchbox', { name: 'Buscar audio o carpeta' })
  fireEvent.change(search, { target: { value: 'entrevistas' } })
  expect(within(dialog).getByText('entrevista-uno.wav')).toBeDefined()
  expect(within(dialog).queryByText('reunión.wav')).toBeNull()
  fireEvent.change(search, { target: { value: 'zzz' } })
  expect(within(dialog).getByText('Ningún audio coincide con la búsqueda.')).toBeDefined()
})

it('select all only selects the rows that match the search', () => {
  const { dialog, onConfirm } = setup()
  fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Buscar audio o carpeta' }), { target: { value: 'reunion' } })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar todos los visibles' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 1 audio' }))
  expect(onConfirm).toHaveBeenCalledWith(['m2'])
})

it('confirms exactly the chosen ids and the button states the count', () => {
  const { dialog, onConfirm } = setup()
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Agregar' })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar canción-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar entrevista-uno.wav' }))
  expect(within(dialog).getByText('2 audios seleccionados')).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 2 audios' }))
  expect(onConfirm).toHaveBeenCalledTimes(1)
  expect(onConfirm).toHaveBeenCalledWith(['m1', 'm3'])
})

it('keeps a selection made before filtering and counts it in the button', () => {
  const { dialog, onConfirm } = setup()
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar canción-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar reunión.wav' }))
  fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Buscar audio o carpeta' }), { target: { value: 'reunion' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 2 audios' }))
  expect(onConfirm).toHaveBeenCalledWith(['m1', 'm2'])
})

it('cancelling assigns nothing', () => {
  const { dialog, onConfirm, onClose } = setup()
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar canción-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onConfirm).not.toHaveBeenCalled()
})

it('shows an empty state and disables the confirm button when nothing else exists', () => {
  const { dialog } = setup({ recordings: [rec(4, 'ya-esta-aqui.wav', 'f1')] })
  expect(within(dialog).getByText('No hay otros audios en V para agregar.')).toBeDefined()
  expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Agregar' }).disabled).toBe(true)
})

it('disables the confirm button while busy so a double click cannot send twice', () => {
  const { dialog, onConfirm } = setup({ busy: true })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar canción-uno.wav' }))
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Agregar 1 audio' })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(onConfirm).not.toHaveBeenCalled()
})

it('ignores selected ids that disappeared from the list', () => {
  const onConfirm = vi.fn()
  const props = { folder: target, folders, busy: false, onConfirm, onClose: vi.fn() }
  const { rerender } = render(<AddExistingDialog {...props} recordings={recordings} />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar canción-uno.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar reunión.wav' }))
  rerender(<AddExistingDialog {...props} recordings={recordings.filter((item) => item.media_asset_id !== 'm1')} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agregar 1 audio' }))
  expect(onConfirm).toHaveBeenCalledWith(['m2'])
})
