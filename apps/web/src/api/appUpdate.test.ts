import { afterEach, describe, expect, it, vi } from 'vitest'

import { applyUpdate, getUpdateStatus } from './appUpdate'

afterEach(() => {
  vi.unstubAllGlobals()
})

const resp = (status: number, body: unknown = {}) =>
  Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) })

describe('getUpdateStatus', () => {
  it('lee el estado y cuántos cambios faltan', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => resp(200, { state: 'available', behind: 4, reason: null })))

    await expect(getUpdateStatus()).resolves.toEqual({ state: 'available', behind: 4, reason: null })
  })

  it('devuelve null si el servidor no la ofrece, responde algo raro o no contesta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => resp(404)))
    await expect(getUpdateStatus()).resolves.toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => resp(200, { state: 'otro' })))
    await expect(getUpdateStatus()).resolves.toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.reject(new TypeError('red'))))
    await expect(getUpdateStatus()).resolves.toBeNull()
  })
})

describe('applyUpdate', () => {
  it('envía POST con la cabecera X-VOZ-Action: update', async () => {
    const fetchMock = vi.fn().mockImplementation(() => resp(200, { state: 'updated', behind: 2, reason: null }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(applyUpdate()).resolves.toEqual({ state: 'updated', behind: 2, reason: null })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/update')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ 'X-VOZ-Action': 'update' })
  })

  it('lanza el código del error del backend', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => resp(403, { detail: { code: 'update_forbidden' } })))

    await expect(applyUpdate()).rejects.toMatchObject({ name: 'UpdateError', code: 'update_forbidden' })
  })
})
