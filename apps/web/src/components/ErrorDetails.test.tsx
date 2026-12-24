import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setLang } from '../i18n/i18n'
import { ErrorDetails } from './ErrorDetails'

afterEach(() => {
  setLang('es')
  vi.restoreAllMocks()
})

describe('ErrorDetails', () => {
  it('shows the plain message, stable error code, actionable hint, and copies safe details', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    render(
      <ErrorDetails
        code="model_missing"
        message="El modelo elegido no está instalado en este equipo."
        defaultOpen
      />,
    )

    expect(screen.getByText('El modelo elegido no está instalado en este equipo.')).toBeDefined()
    expect(screen.getByText('model_missing')).toBeDefined()
    expect(screen.getByText(/Modelos/)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Copiar detalles' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const copied = writeText.mock.calls[0]?.[0] as string
    expect(copied).toContain('model_missing')
    expect(copied).toContain('El modelo elegido no está instalado en este equipo.')
    expect(copied).not.toContain('/home/')
    expect(await screen.findByText('Detalles copiados')).toBeDefined()
  })

  it('uses a safe fallback when code is null or unknown', () => {
    const { rerender } = render(<ErrorDetails code={null} message="Falló." defaultOpen />)
    expect(screen.getByText('unknown')).toBeDefined()
    expect(screen.getByText(/Vuelve a intentarlo/)).toBeDefined()

    rerender(<ErrorDetails code="brand_new_code" message="Falló." defaultOpen />)
    expect(screen.getByText('brand_new_code')).toBeDefined()
    expect(screen.getByText(/Vuelve a intentarlo/)).toBeDefined()
  })

  it('toggles technical code visibility when clicking Show/Hide details', () => {
    render(<ErrorDetails code="gpu_lost" message="Falló." />)
    expect(screen.queryByText('gpu_lost')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalles' }))
    expect(screen.getByText('gpu_lost')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar detalles' }))
    expect(screen.queryByText('gpu_lost')).toBeNull()
  })

  it('reports when clipboard copy fails without throwing', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    })

    render(<ErrorDetails code="timeout" message="Se agotó el tiempo." />)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar detalles' }))

    expect(await screen.findByText('No se pudieron copiar los detalles.')).toBeDefined()
  })

  it('previews a redacted GitHub issue payload before opening a new tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: 'ok', version: '0.2.0' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

    render(<ErrorDetails code="model_missing" message="Secret transcript text must not leak." />)
    fireEvent.click(screen.getByRole('button', { name: 'Reportar en GitHub' }))

    expect(await screen.findByText('Vista previa del reporte en GitHub')).toBeDefined()
    expect(openSpy).not.toHaveBeenCalled()
    expect(await screen.findByText(/V version: 0\.2\.0/)).toBeDefined()
    expect(screen.getByLabelText('Contenido').textContent).not.toContain('Secret transcript')

    fireEvent.click(screen.getByRole('button', { name: 'Abrir en GitHub' }))
    expect(openSpy).toHaveBeenCalledTimes(1)
    const [url, target, features] = openSpy.mock.calls[0] ?? []
    expect(String(url)).toContain('https://github.com/MarshallGomez1103/V/issues/new?')
    expect(String(url)).toContain('model_missing')
    expect(String(url)).not.toContain('Secret')
    expect(target).toBe('_blank')
    expect(features).toBe('noopener,noreferrer')
  })

  it('resets copied status when the error changes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const { rerender } = render(<ErrorDetails code="timeout" message="Uno." />)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar detalles' }))
    expect(await screen.findByText('Detalles copiados')).toBeDefined()

    rerender(<ErrorDetails code="gpu_lost" message="Dos." />)
    expect(screen.queryByText('Detalles copiados')).toBeNull()
  })
})
