import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setLang } from '../i18n/i18n'
import type { TrimRange } from '../lib/trimRange'
import { TrimControls } from './TrimControls'

afterEach(() => {
  cleanup()
  setLang('es')
})

function setup(value: TrimRange | null = null, durationMs: number | null = 60_000, currentMs = 0) {
  const onChange = vi.fn()
  const onSeek = vi.fn()
  render(
    <TrimControls durationMs={durationMs} value={value} currentMs={currentMs} onChange={onChange} onSeek={onSeek} />,
  )
  return { onChange, onSeek }
}

describe('TrimControls', () => {
  it('el tope del deslizador cuenta como el final real cuando la duración no es múltiplo de 100 ms', () => {
    const { onChange } = setup({ startMs: 0, endMs: 30_000 }, 60_050)
    // El navegador limita el range al último múltiplo del paso (60 000).
    fireEvent.change(screen.getByRole('slider', { name: 'Fin' }), { target: { value: '60000' } })
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('ArrowRight sobre «Inicio» suma 100 ms', () => {
    const { onChange } = setup({ startMs: 5000, endMs: 20_000 })
    const start = screen.getByRole<HTMLInputElement>('slider', { name: 'Inicio' })
    fireEvent.keyDown(start, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith({ startMs: 5100, endMs: 20_000 })
    fireEvent.keyDown(start, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith({ startMs: 4900, endMs: 20_000 })
  })

  it('los deslizadores son nativos, con paso de 100 ms y valor en mm:ss', () => {
    setup({ startMs: 10_000, endMs: 20_000 })
    const start = screen.getByRole<HTMLInputElement>('slider', { name: 'Inicio' })
    expect(start.type).toBe('range')
    expect(start.step).toBe('100')
    expect(start.getAttribute('aria-valuetext')).toBe('00:10')
    expect(screen.getByRole('slider', { name: 'Fin' }).getAttribute('aria-valuetext')).toBe('00:20')
  })

  it('con Fin igual o antes de Inicio muestra el mensaje y no deja reproducir', () => {
    setup({ startMs: 20_000, endMs: 20_000 })
    expect(screen.getByText('El fin debe ser posterior al inicio.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reproducir tramo' }).hasAttribute('disabled')).toBe(true)
  })

  it('muestra el mensaje en inglés', () => {
    setLang('en')
    setup({ startMs: 0, endMs: 500 })
    expect(screen.getByText('The range must be at least 1 second long.')).toBeTruthy()
  })

  it('«Reproducir tramo» pide reproducir desde el inicio con parada en el fin', () => {
    const { onSeek } = setup({ startMs: 10_000, endMs: 25_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Reproducir tramo' }))
    expect(onSeek).toHaveBeenCalledWith(10_000, 25_000)
  })

  it('«Inicio aquí» y «Fin aquí» toman la posición del reproductor', () => {
    const { onChange } = setup({ startMs: 0, endMs: 30_000 }, 60_000, 12_340)
    fireEvent.click(screen.getByRole('button', { name: 'Inicio aquí' }))
    expect(onChange).toHaveBeenLastCalledWith({ startMs: 12_300, endMs: 30_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Fin aquí' }))
    expect(onChange).toHaveBeenLastCalledWith({ startMs: 0, endMs: 12_300 })
  })

  it('un tramo que cubre toda la grabación vuelve a «sin recorte»', () => {
    const { onChange } = setup({ startMs: 5000, endMs: 60_000 })
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Inicio' }), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith({ startMs: 4900, endMs: 60_000 })
    fireEvent.change(screen.getByRole('slider', { name: 'Inicio' }), { target: { value: '0' } })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('«Quitar recorte» vuelve a la grabación completa', () => {
    const { onChange } = setup({ startMs: 5000, endMs: 20_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Quitar recorte' }))
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('sin recorte lo dice y «Quitar recorte» está deshabilitado', () => {
    setup(null)
    expect(screen.getByText('Se transcribe la grabación completa.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Quitar recorte' }).hasAttribute('disabled')).toBe(true)
  })

  it('con un tramo válido resume lo transcrito y lo omitido', () => {
    setup({ startMs: 10_000, endMs: 40_000 })
    expect(screen.getByText('00:10–00:40 de 01:00 (00:30 sin transcribir)')).toBeTruthy()
  })

  it('sin duración del servidor deshabilita los controles y avisa', () => {
    setup(null, null)
    expect(screen.getByText(/no se conoce la duración/i)).toBeTruthy()
    for (const slider of screen.getAllByRole('slider')) {
      expect(slider.hasAttribute('disabled')).toBe(true)
    }
    for (const button of screen.getAllByRole('button')) {
      expect(button.hasAttribute('disabled')).toBe(true)
    }
  })

  describe('typed times', () => {
    const typeInto = (name: string, text: string, key: 'Enter' | 'blur' = 'Enter') => {
      const field = screen.getByRole<HTMLInputElement>('textbox', { name })
      fireEvent.change(field, { target: { value: text } })
      if (key === 'Enter') fireEvent.keyDown(field, { key: 'Enter' })
      else fireEvent.blur(field)
      return field
    }

    it('shows the current start and end as mm:ss in two text fields', () => {
      setup({ startMs: 10_000, endMs: 20_000 })
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio (mm:ss)' }).value).toBe('00:10')
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Fin (mm:ss)' }).value).toBe('00:20')
    })

    it('Enter commits a typed start and blur commits a typed end, through the same range rules', () => {
      const { onChange } = setup({ startMs: 10_000, endMs: 20_000 })
      typeInto('Inicio (mm:ss)', '0:15')
      expect(onChange).toHaveBeenLastCalledWith({ startMs: 15_000, endMs: 20_000 })
      typeInto('Fin (mm:ss)', '00:45', 'blur')
      expect(onChange).toHaveBeenLastCalledWith({ startMs: 10_000, endMs: 45_000 })
    })

    it('typing 00:00 or the full length is accepted', () => {
      const { onChange } = setup({ startMs: 10_000, endMs: 20_000 })
      typeInto('Inicio (mm:ss)', '00:00')
      expect(onChange).toHaveBeenLastCalledWith({ startMs: 0, endMs: 20_000 })
      typeInto('Fin (mm:ss)', '01:00')
      expect(onChange).toHaveBeenLastCalledWith({ startMs: 10_000, endMs: 60_000 })
    })

    it('does not commit while typing, only on Enter or blur', () => {
      const { onChange } = setup({ startMs: 10_000, endMs: 20_000 })
      fireEvent.change(screen.getByRole('textbox', { name: 'Inicio (mm:ss)' }), { target: { value: '0:1' } })
      expect(onChange).not.toHaveBeenCalled()
    })

    it('a malformed time shows a format message, keeps the text and changes nothing', () => {
      const { onChange } = setup({ startMs: 10_000, endMs: 20_000 })
      const field = typeInto('Inicio (mm:ss)', '1:99')
      expect(onChange).not.toHaveBeenCalled()
      expect(field.value).toBe('1:99')
      expect(field.getAttribute('aria-invalid')).toBe('true')
      expect(screen.getByText('Escribe el tiempo como mm:ss, por ejemplo 01:30.')).toBeTruthy()
    })

    it('a time past the end is passed on, so the range error can show instead of a silent cut', () => {
      const { onChange } = setup({ startMs: 10_000, endMs: 20_000 })
      typeInto('Fin (mm:ss)', '02:00')
      expect(onChange).toHaveBeenLastCalledWith({ startMs: 10_000, endMs: 120_000 })
    })

    it('Escape restores the displayed time', () => {
      setup({ startMs: 10_000, endMs: 20_000 })
      const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio (mm:ss)' })
      fireEvent.change(field, { target: { value: '0:15' } })
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(field.value).toBe('00:10')
    })

    it('a slider move replaces a half-typed text so both inputs agree', () => {
      const { rerender } = (() => {
        const onChange = vi.fn()
        const r = render(<TrimControls durationMs={60_000} value={{ startMs: 10_000, endMs: 20_000 }} currentMs={0} onChange={onChange} onSeek={vi.fn()} />)
        return { rerender: r.rerender }
      })()
      const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio (mm:ss)' })
      fireEvent.change(field, { target: { value: '9:9' } })
      fireEvent.change(screen.getByRole('slider', { name: 'Inicio' }), { target: { value: '12000' } })
      rerender(<TrimControls durationMs={60_000} value={{ startMs: 12_000, endMs: 20_000 }} currentMs={0} onChange={vi.fn()} onSeek={vi.fn()} />)
      expect(field.value).toBe('00:12')
    })

    it('has the English labels and message', () => {
      setLang('en')
      setup({ startMs: 10_000, endMs: 20_000 })
      typeInto('Start (mm:ss)', 'x')
      expect(screen.getByText('Type the time as mm:ss, for example 01:30.')).toBeTruthy()
    })

    it('is disabled without a known duration', () => {
      setup(null, null)
      expect(screen.getByRole('textbox', { name: 'Inicio (mm:ss)' }).hasAttribute('disabled')).toBe(true)
      expect(screen.getByRole('textbox', { name: 'Fin (mm:ss)' }).hasAttribute('disabled')).toBe(true)
    })
  })
})
