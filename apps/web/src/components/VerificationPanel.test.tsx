import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { VerificationPanel } from './VerificationPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const POLICIES = {
  policies: [
    { id: 'default', version: 1, name: 'Default', builtin: true },
    { id: 'clase', version: 2, name: 'Clases', builtin: false },
  ],
}

const REPORT = {
  transcript_id: 't1',
  policy: { id: 'clase', version: 2, sha256: 'x'.repeat(64) },
  result: 'fail',
  counts: { info: 0, warn: 1, fail: 1 },
  checks: { run: ['gap_without_text', 'repeated_segments'], skipped: ['llm_review'] },
  truncated: false,
  findings: [
    {
      rule_id: 'loops', check: 'repeated_segments', severity: 'fail', code: 'repeated_segments',
      path: '/segments/4', segment_ids: ['s4', 's5', 's6', 's7'], start_ms: 61_000, end_ms: 65_000,
      measured: 4, limit: 3,
    },
    {
      rule_id: 'gap', check: 'gap_without_text', severity: 'warn', code: 'gap_without_text',
      path: '/segments/1', segment_ids: ['s1', 's2'], start_ms: 2_000, end_ms: 45_000,
      measured: 43_000, limit: 30_000,
    },
  ],
}

function respond(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) })
}

describe('VerificationPanel', () => {
  it('verifica con la política elegida y lleva cada hallazgo a su punto del audio', async () => {
    const fetchMock = vi.fn((url: string) =>
      respond(url === '/api/verification/policies' ? POLICIES : REPORT),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onSelect = vi.fn()
    render(<VerificationPanel transcriptId="t1" onSelect={onSelect} />)

    fireEvent.change(await screen.findByLabelText('Reglas'), { target: { value: 'clase' } })
    expect(screen.getByRole('option', { name: 'Clases' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Verificar' }))

    expect(await screen.findByText('No pasa')).toBeTruthy()
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/transcripts/t1/verification?policy=clase',
      expect.anything(),
    )
    expect(screen.getByText('1 errores · 1 avisos · 0 notas')).toBeTruthy()
    expect(screen.getByText('La misma línea 4 veces seguidas (máximo 3)')).toBeTruthy()
    expect(screen.getByText('43 s sin texto (máximo 30 s)')).toBeTruthy()
    expect(screen.getByText('Sin ejecutar (necesitan un modelo): Revisión con un modelo')).toBeTruthy()

    fireEvent.click(screen.getByText('La misma línea 4 veces seguidas (máximo 3)'))
    expect(onSelect).toHaveBeenCalledWith('s4', 61_000)
    expect(screen.getByRole('button', { name: 'Verificar de nuevo' })).toBeTruthy()
  })

  it('dice que no hay nada que revisar cuando pasa', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        respond(
          url === '/api/verification/policies'
            ? POLICIES
            : { ...REPORT, result: 'pass', counts: { info: 0, warn: 0, fail: 0 }, findings: [], checks: { run: [], skipped: [] } },
        ),
      ),
    )
    render(<VerificationPanel transcriptId="t1" onSelect={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Verificar' }))
    expect(await screen.findByText('Sin problemas')).toBeTruthy()
    expect(screen.getByText('Ninguna regla encontró algo que revisar.')).toBeTruthy()
  })

  it('avisa si no se pudo verificar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url === '/api/verification/policies'
          ? respond(POLICIES)
          : respond({ detail: { code: 'transcript_not_found', message: 'x' } }, false),
      ),
    )
    render(<VerificationPanel transcriptId="t1" onSelect={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Verificar' }))
    expect(await screen.findByText('No se pudo verificar')).toBeTruthy()
  })
})
