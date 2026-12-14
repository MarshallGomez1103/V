import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { OrganizedRecording } from '../api/organizedLibrary'
import { SuggestGroups } from './SuggestGroups'

const loose = (id: string, filename: string): OrganizedRecording => ({ media_asset_id: id, project_id: 'p-' + id, project_name: 'P', filename, media_type: 'audio', duration_ms: 1000, created_at: '2026-11-01', folder_id: null, latest_job: null })
const recordings = [loose('m1', 'Clase 1.wav'), loose('m2', 'Clase 2.wav'), loose('m3', 'Idea 2026-11-03.wav'), loose('m4', 'Nota 2026-11-03.wav'), loose('m5', 'Sola.wav')]
const folders = [{ id: 'f1', name: 'Reunion', upload_project_id: 'pu', parent_id: null }]
const setup = (props: Partial<Parameters<typeof SuggestGroups>[0]> = {}) => {
  const onAccept = vi.fn(() => Promise.resolve(true))
  const onClose = vi.fn()
  render(<SuggestGroups recordings={recordings} folders={folders} busy={false} onAccept={onAccept} onClose={onClose} {...props} />)
  return { onAccept, onClose }
}
afterEach(cleanup)

it('shows each proposal with its recordings and an editable name, and assigns nothing yet', () => {
  const { onAccept } = setup()
  const clase = screen.getByRole('group', { name: /Nombre parecido.*Clase/ })
  expect(within(clase).getByRole<HTMLInputElement>('textbox', { name: 'Nombre de la carpeta' }).value).toBe('Clase')
  expect(within(clase).getByText('Clase 1.wav')).toBeDefined()
  const date = screen.getByRole('group', { name: /Misma fecha.*2026-11-03/ })
  expect(within(date).getByRole<HTMLInputElement>('textbox', { name: 'Nombre de la carpeta' }).value).toBe('Audios del 2026-11-03')
  expect(screen.queryByText('Sola.wav')).toBeNull()
  expect(onAccept).not.toHaveBeenCalled()
})

it('accepts exactly the ids of the group with the edited name', async () => {
  const { onAccept } = setup()
  const clase = screen.getByRole('group', { name: /Nombre parecido.*Clase/ })
  fireEvent.change(within(clase).getByRole('textbox', { name: 'Nombre de la carpeta' }), { target: { value: '  Algebra  ' } })
  fireEvent.click(within(clase).getByRole('button', { name: 'Crear «Algebra» y mover 2 audios' }))
  await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1))
  expect(onAccept).toHaveBeenCalledWith('Algebra', ['m1', 'm2'])
  expect(await screen.findByText('«Algebra» creado con 2 audios')).toBeDefined()
})

it('dismissing a proposal assigns nothing and removes only that proposal', () => {
  const { onAccept } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Descartar sugerencia «Clase»' }))
  expect(screen.queryByRole('group', { name: /Nombre parecido/ })).toBeNull()
  expect(screen.getByRole('group', { name: /Misma fecha/ })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Descartar sugerencia «Audios del 2026-11-03»' }))
  expect(screen.getByText('No hay sugerencias de carpetas para los audios sueltos.')).toBeDefined()
  expect(onAccept).not.toHaveBeenCalled()
})

it('closing the dialog assigns nothing', () => {
  const { onAccept, onClose } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(onClose).toHaveBeenCalled()
  expect(onAccept).not.toHaveBeenCalled()
})

it('blocks a name that already belongs to a folder or is empty', () => {
  setup()
  const clase = screen.getByRole('group', { name: /Nombre parecido.*Clase/ })
  const input = within(clase).getByRole('textbox', { name: 'Nombre de la carpeta' })
  fireEvent.change(input, { target: { value: 'reunión' } })
  expect(within(clase).getByText('Ya existe una carpeta con ese nombre.')).toBeDefined()
  expect(within(clase).getByRole<HTMLButtonElement>('button', { name: /^Crear/ }).disabled).toBe(true)
  fireEvent.change(input, { target: { value: '   ' } })
  expect(within(clase).getByRole<HTMLButtonElement>('button', { name: /^Crear/ }).disabled).toBe(true)
})

it('keeps the proposal and the typed name when the owner reports a failure', async () => {
  setup({ onAccept: vi.fn(() => Promise.resolve(false)) })
  const clase = screen.getByRole('group', { name: /Nombre parecido.*Clase/ })
  fireEvent.change(within(clase).getByRole('textbox', { name: 'Nombre de la carpeta' }), { target: { value: 'Algebra' } })
  fireEvent.click(within(clase).getByRole('button', { name: /^Crear/ }))
  await waitFor(() => expect(within(screen.getByRole('group', { name: /Nombre parecido/ })).getByRole<HTMLInputElement>('textbox', { name: 'Nombre de la carpeta' }).value).toBe('Algebra'))
  expect(screen.queryByText(/creada con/)).toBeNull()
})

it('disables the actions while the owner is busy', () => {
  setup({ busy: true })
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: /^Crear/ }).every((button) => button.disabled)).toBe(true)
})

it('gives every name field a valid, unique DOM id even when the group key has spaces or colons', () => {
  setup({ recordings: [loose('m1', 'Reunion de equipo 1.wav'), loose('m2', 'Reunion de equipo 2.wav'), loose('m3', 'Idea 2026-11-03.wav'), loose('m4', 'Nota 2026-11-03.wav')] })
  const inputs = screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Nombre de la carpeta' })
  expect(inputs.length).toBe(2)
  const ids = inputs.map((input) => input.id)
  for (const id of ids) expect(id).not.toMatch(/\s/)
  expect(new Set(ids).size).toBe(ids.length)
})
