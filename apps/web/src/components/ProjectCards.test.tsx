import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LibraryItem } from '../api/library'
import { ProjectCards } from './ProjectCards'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const item = (over: Partial<LibraryItem> & { project_id: string; name: string }): LibraryItem => ({
  created_at: '2026-10-01T10:00:00Z',
  media: { media_asset_id: 'm-' + over.project_id, filename: 'a.wav', duration_ms: 6_420_000 },
  latest_job: {
    id: 'job-' + over.project_id,
    state: 'COMPLETED',
    transcript_id: 't-' + over.project_id,
    model_id: 'turbo',
    created_at: '2026-10-01T10:00:00Z',
  },
  speaker_count: 3,
  segment_count: 1312,
  ...over,
})

const ITEMS: LibraryItem[] = [
  item({ project_id: 'p1', name: 'Clase de cálculo' }),
  item({ project_id: 'p2', name: 'Entrevista', created_at: '2026-10-02T10:00:00Z', speaker_count: 2 }),
  item({ project_id: 'p3', name: 'Sin trabajo', latest_job: null, speaker_count: null }),
]

function renderCards(items: LibraryItem[] = ITEMS, handlers: Partial<Parameters<typeof ProjectCards>[0]> = {}) {
  const onReload = vi.fn()
  const onOpen = vi.fn()
  render(<ProjectCards items={items} count={() => 2} onReload={onReload} onOpen={onOpen} {...handlers} />)
  return { onReload, onOpen }
}

describe('ProjectCards', () => {
  it('shows one card per project with its name and recording count, and opens it', () => {
    const { onOpen } = renderCards()
    const card = screen.getByRole('button', { name: 'Abrir proyecto Entrevista' })
    expect(card.textContent).toContain('Entrevista')
    expect(card.textContent).toContain('2 audios')
    fireEvent.click(card)
    expect(onOpen).toHaveBeenCalledWith(ITEMS[1])
    expect(screen.getAllByRole('button', { name: /^Abrir proyecto / })).toHaveLength(3)
  })

  it('renombra con un modal y recarga; rechaza nombres vacíos', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    const { onReload } = renderCards()

    fireEvent.click(screen.getByRole('button', { name: 'Renombrar Entrevista' }))
    const dialog = await screen.findByRole('dialog', { name: 'Renombrar proyecto' })
    const input = within(dialog).getByRole('textbox', { name: 'Nombre' })
    fireEvent.change(input, { target: { value: '   ' } })
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Guardar nombre' }).disabled).toBe(true)

    fireEvent.change(input, { target: { value: '  Entrevista final ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }))
    await waitFor(() => {
      expect(onReload).toHaveBeenCalledTimes(1)
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/projects/p2')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Entrevista final' })
  })

  it('muestra el error del servidor al renombrar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: { code: 'project_name_invalid', message: 'x' } }), {
            status: 422,
          }),
        ),
      ),
    )
    renderCards()
    fireEvent.click(screen.getByRole('button', { name: 'Renombrar Entrevista' }))
    const dialog = await screen.findByRole('dialog', { name: 'Renombrar proyecto' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Otro' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }))
    expect(await within(dialog).findByText('El nombre del proyecto no es válido.')).toBeDefined()
  })

  it.each([
    ['Renombrar Entrevista', 'Renombrar proyecto'],
    ['Eliminar Entrevista', 'Eliminar «Entrevista»'],
  ])('Escape cierra el modal de «%s» sin enviar nada', async (opener, heading) => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    renderCards()

    fireEvent.click(screen.getByRole('button', { name: opener }))
    const dialog = await screen.findByRole('dialog', { name: heading })
    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' })

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: heading })).toBeNull()
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('eliminar explica qué se borra y envía DELETE con su cabecera', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal('fetch', fetchMock)
    const { onReload } = renderCards()

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar Entrevista' }))
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar «Entrevista»' })
    expect(within(dialog).getByText(/copias de los audios que V guardó/)).toBeDefined()
    expect(within(dialog).getByText(/Tus archivos originales, los que elegiste desde tu equipo, no se tocan/)).toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar para siempre' }))
    await waitFor(() => {
      expect(onReload).toHaveBeenCalledTimes(1)
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/projects/p2')
    expect(init.method).toBe('DELETE')
    expect((init.headers as Record<string, string>)['X-VOZ-Action']).toBe('delete-project')
  })

  it('un proyecto con trabajo en curso no se elimina: explica por qué', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: { code: 'project_busy', message: 'x' } }), {
            status: 409,
          }),
        ),
      ),
    )
    const { onReload } = renderCards()
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar Entrevista' }))
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar «Entrevista»' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar para siempre' }))
    expect(await within(dialog).findByText(/Hay una transcripción en curso en este proyecto/)).toBeDefined()
    expect(onReload).not.toHaveBeenCalled()
  })
})

it('explica cómo eliminar un proyecto con audios organizados', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ detail: { code: 'project_has_organized_recordings' } }), { status: 409 }))))
  renderCards()
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar Entrevista' }))
  const dialog = await screen.findByRole('dialog', { name: 'Eliminar «Entrevista»' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar para siempre' }))
  expect(await within(dialog).findByText(/saca sus audios de los proyectos y elimina los proyectos asociados/)).toBeDefined()
})
