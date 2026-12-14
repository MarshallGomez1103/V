import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { setLang } from '../i18n/i18n'
import { UpdateAction } from './UpdateAction'

beforeEach(() => {
  setLang('es')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) })

function stubServer(check: unknown, apply: unknown = { state: 'updated', behind: 2, reason: null }) {
  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (url === '/api/update' && init?.method === 'POST') return json(200, apply)
    if (url === '/api/update') return json(200, check)
    if (url === '/api/shutdown') return json(202, { status: 'stopping' })
    return json(404, {})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

it('no muestra nada si V ya está al día o no es una copia de git', async () => {
  const fetchMock = stubServer({ state: 'up_to_date', behind: 0, reason: null })
  render(<UpdateAction jobActive={false} onClosed={() => undefined} />)

  await vi.waitFor(() => {
    expect(fetchMock).toHaveBeenCalled()
  })
  expect(screen.queryByRole('button', { name: 'Actualizar V' })).toBeNull()
})

it('actualiza con la cabecera propia y después ofrece cerrar V para reabrirlo', async () => {
  const fetchMock = stubServer({ state: 'available', behind: 2, reason: null })
  const onClosed = vi.fn()
  render(<UpdateAction jobActive onClosed={onClosed} />)

  fireEvent.click(await screen.findByRole('button', { name: 'Actualizar V' }))
  const dialog = await screen.findByRole('dialog', { name: 'Hay una versión nueva de V' })
  expect(within(dialog).getByText(/Hay 2 cambios nuevos en main/)).toBeDefined()
  expect(within(dialog).getByText(/la versión nueva se usa al reabrir V/)).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Actualizar' }))

  const done = await screen.findByRole('dialog', { name: 'V se actualizó' })
  const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
  expect((post?.[1] as RequestInit).headers).toMatchObject({ 'X-VOZ-Action': 'update' })
  fireEvent.click(within(done).getByRole('button', { name: 'Cerrar V' }))
  await vi.waitFor(() => {
    expect(onClosed).toHaveBeenCalledTimes(1)
  })
})

it('explica por qué no se pudo actualizar y deja la carpeta como estaba', async () => {
  stubServer(
    { state: 'available', behind: 1, reason: null },
    { state: 'blocked', behind: 1, reason: 'local_changes' },
  )
  render(<UpdateAction jobActive={false} onClosed={() => undefined} />)

  fireEvent.click(await screen.findByRole('button', { name: 'Actualizar V' }))
  const dialog = await screen.findByRole('dialog', { name: 'Hay una versión nueva de V' })
  expect(within(dialog).getByText(/Hay 1 cambio nuevo en main/)).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Actualizar' }))

  expect(await within(dialog).findByText(/Hay archivos de V modificados/)).toBeDefined()
})

it('no deja actualizar durante una importación', async () => {
  const fetchMock = stubServer({ state: 'available', behind: 1, reason: null })
  render(<UpdateAction jobActive={false} uploadActive onClosed={() => undefined} />)

  fireEvent.click(await screen.findByRole('button', { name: 'Actualizar V' }))
  const dialog = await screen.findByRole('dialog', { name: 'Hay una versión nueva de V' })
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Actualizar' })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false)
})
