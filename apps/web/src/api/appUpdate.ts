/** `GET`/`POST /api/update`: trae a esta copia de V lo último de `main` (solo avance rápido). */
import { readErrorCode } from './errors'

export type UpdateState = 'unavailable' | 'up_to_date' | 'available' | 'blocked' | 'updated'

export interface UpdateStatus {
  state: UpdateState
  /** Cambios de `main` que esta copia aún no tiene. */
  behind: number
  /** Código estable cuando no se puede actualizar (nunca una ruta del equipo). */
  reason: string | null
}

const STATES: readonly UpdateState[] = ['unavailable', 'up_to_date', 'available', 'blocked', 'updated']

export class UpdateError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'UpdateError'
    this.code = code
  }
}

function readStatus(value: unknown): UpdateStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const state = record.state
  if (typeof state !== 'string' || !STATES.includes(state as UpdateState)) return null
  const behind = typeof record.behind === 'number' && record.behind > 0 ? record.behind : 0
  const reason = typeof record.reason === 'string' ? record.reason : null
  return { state: state as UpdateState, behind, reason }
}

/** Busca cambios nuevos en `main`; `null` si el servidor no ofrece la función o no respondió. */
export async function getUpdateStatus(signal?: AbortSignal): Promise<UpdateStatus | null> {
  try {
    const response = await fetch('/api/update', {
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    })
    if (!response.ok) return null
    return readStatus(await response.json().catch(() => null))
  } catch {
    return null
  }
}

/** Aplica la actualización; la cabecera propia evita que otra página la dispare. */
export async function applyUpdate(): Promise<UpdateStatus> {
  let response: Response
  try {
    response = await fetch('/api/update', {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-VOZ-Action': 'update' },
    })
  } catch {
    throw new UpdateError('network_error')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new UpdateError(readErrorCode(body) ?? 'http_' + String(response.status))
  }
  const status = readStatus(body)
  if (status === null) throw new UpdateError('invalid_response')
  return status
}
