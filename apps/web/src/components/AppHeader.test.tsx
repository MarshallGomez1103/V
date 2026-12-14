import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setLang } from '../i18n/i18n'
import { MESSAGES } from '../i18n/messages'
import { HOME } from '../lib/navigation'
import { AppHeader } from './AppHeader'

afterEach(cleanup)

/** Llamadas a `/api/shutdown` (la cabecera también mira si hay una versión nueva). */
const shutdownCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => url === '/api/shutdown')

it('impide cerrar V durante una importación y permite cerrar al terminar', async () => {
  setLang('es')
  const fetchMock = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetchMock)
  const { rerender } = render(<AppHeader route={HOME} onNavigate={() => undefined} {...{ uploadActive: true }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar servidor' }))
  const dialog = await screen.findByRole('dialog', { name: '¿Cerrar V?' })
  expect(within(dialog).getByText('Espera a que termine la importación para cerrar V.')).toBeDefined()
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cerrar servidor' })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(shutdownCalls(fetchMock)).toHaveLength(0)
  rerender(<AppHeader route={HOME} onNavigate={() => undefined} {...{ uploadActive: false }} />)
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  expect(shutdownCalls(fetchMock)).toHaveLength(1)
  vi.unstubAllGlobals()
})

it('bloquea un diálogo ya abierto si empieza una importación', async () => {
  setLang('en')
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const { rerender } = render(<AppHeader route={HOME} onNavigate={() => undefined} uploadActive={false} />)
  fireEvent.click(screen.getByRole('button', { name: 'Close server' }))
  const dialog = await screen.findByRole('dialog', { name: 'Close V?' })
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Close server' })
  expect(confirm.disabled).toBe(false)
  rerender(<AppHeader route={HOME} onNavigate={() => undefined} uploadActive />)
  expect(within(dialog).getByText('Wait for the import to finish before closing V.')).toBeDefined()
  expect(confirm.disabled).toBe(true)
  fireEvent.click(confirm)
  expect(shutdownCalls(fetchMock)).toHaveLength(0)
  vi.unstubAllGlobals()
  setLang('es')
})

describe('marca V en la cabecera', () => {
  it('muestra el glifo V como enlace a Inicio, con "V" como nombre accesible', () => {
    render(<AppHeader route={HOME} onNavigate={() => undefined} />)

    const banner = screen.getByRole('banner', { name: 'V' })
    const home = within(banner).getByRole('link', { name: 'V, ir al inicio' })
    expect(within(home).getByText('V')).toBeDefined()
    // El glifo es decorativo: el texto lo aporta el nombre.
    const mark = home.querySelector('svg.voz-brand__mark')
    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    expect(mark?.querySelector('polygon')).not.toBeNull()
    expect(banner.textContent).not.toContain('VOZ')
  })

  it('en inglés conserva la marca V', () => {
    setLang('en')
    render(<AppHeader route={HOME} onNavigate={() => undefined} />)

    expect(screen.getByRole('link', { name: 'V, go to the home page' })).toBeDefined()
    expect(screen.getByRole('navigation', { name: 'V sections' })).toBeDefined()
  })

  it('ningún texto de la interfaz (es/en) dice "VOZ"', () => {
    const offenders = Object.entries(MESSAGES).filter(([, pair]) =>
      pair.some((text) => /\bVOZ\b/.test(text)),
    )
    expect(offenders.map(([key]) => key)).toEqual([])
  })

  it('el título del documento usa la marca V en ambos idiomas', () => {
    expect(MESSAGES['app.title']).toEqual(['V · Voz local', 'V · Local Voice AI'])
  })
})
