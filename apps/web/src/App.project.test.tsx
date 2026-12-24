/** Redirect behavior for the retired `#/p/<id>` route: adopts into a folder or falls back to Home. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from './App'

const ITEM = {
  project_id: 'p1',
  name: 'Clase',
  created_at: '2026-10-01T10:00:00Z',
  media: { media_asset_id: 'm1', filename: 'a.wav', duration_ms: 60_000 },
  latest_job: null,
  speaker_count: null,
  segment_count: null,
}

const RECORDING = {
  media_asset_id: 'm1',
  filename: 'a.wav',
  media_type: 'audio',
  duration_ms: 60_000,
  created_at: '2026-10-01T10:00:00Z',
  latest_job: null,
}

function stubApi({ adoptOk = true }: { adoptOk?: boolean } = {}) {
  const adoptCalls: { url: string; body: unknown }[] = []
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders/adopt') {
      adoptCalls.push({
        url,
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null,
      })
      if (!adoptOk) {
        return Promise.resolve({
          ok: false,
          status: 404,
          json: () => Promise.resolve({ detail: { code: 'not_found' } }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ id: 'f-adopted', name: 'Clase', upload_project_id: 'p1' }),
      })
    }
    const body = url.includes('/api/health')
      ? { status: 'ok', service: 'voz' }
      : url === '/api/library/organized'
        ? {
            folders: [{ id: 'f-adopted', name: 'Clase', upload_project_id: 'p1' }],
            recordings: [{ ...RECORDING, project_id: 'p1', project_name: 'Clase', folder_id: 'f-adopted' }],
          }
        : url === '/api/projects'
          ? { projects: [{ id: 'p1', name: 'Clase', created_at: ITEM.created_at }] }
          : url === '/api/library'
            ? { items: [ITEM] }
            : url.endsWith('/transcription-queue')
              ? { queue: null }
              : {}
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })
  })
  vi.stubGlobal('fetch', fetchMock)
  return adoptCalls
}

describe('App · retired #/p/<id> route', () => {
  beforeEach(() => {
    window.location.hash = ''
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('adopts #/p/<id> via /api/library/folders/adopt and redirects to #/f/<folderId>', async () => {
    window.location.hash = '#/p/p1'
    const adoptCalls = stubApi({ adoptOk: true })
    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Clase' })).toBeDefined()
    expect(window.location.hash).toBe('#/f/f-adopted')
    expect(adoptCalls).toEqual([{ url: '/api/library/folders/adopt', body: { project_id: 'p1' } }])
  })

  it('falls back to #/ when adopting #/p/<id> fails', async () => {
    window.location.hash = '#/p/missing'
    stubApi({ adoptOk: false })
    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Carpetas' })).toBeDefined()
    await vi.waitFor(() => {
      expect(window.location.hash).toBe('#/')
    })
  })
})
