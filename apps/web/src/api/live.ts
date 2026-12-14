/** `/api/live`: transcripción del micrófono mientras se habla (ADR-0017). */
import { readErrorCode } from './errors'

export interface LiveModel {
  id: string
  name: string
  family: string
}

export interface LiveLine {
  start_ms: number
  end_ms: number
  text: string
}

export interface LiveUpdate {
  finals: LiveLine[]
  partial: LiveLine | null
  position_ms: number
}

export class LiveError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'LiveError'
    this.code = code
  }
}

function isLine(value: unknown): value is LiveLine {
  return (
    typeof value === 'object' &&
    value !== null &&
    'start_ms' in value &&
    typeof value.start_ms === 'number' &&
    'end_ms' in value &&
    typeof value.end_ms === 'number' &&
    'text' in value &&
    typeof value.text === 'string'
  )
}

function readUpdate(value: unknown): LiveUpdate {
  if (
    typeof value === 'object' &&
    value !== null &&
    'finals' in value &&
    Array.isArray(value.finals) &&
    value.finals.every(isLine) &&
    'partial' in value &&
    (value.partial === null || isLine(value.partial)) &&
    'position_ms' in value &&
    typeof value.position_ms === 'number'
  ) {
    return { finals: value.finals, partial: value.partial, position_ms: value.position_ms }
  }
  throw new LiveError('invalid_response')
}

async function send(path: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      headers: { Accept: 'application/json', ...init.headers },
    })
  } catch {
    throw new LiveError('network_error')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new LiveError(readErrorCode(body) ?? 'http_' + String(response.status))
  }
  return body
}

/** Modelos de voz instalados que pueden transcribir en vivo. */
export async function listLiveModels(): Promise<LiveModel[]> {
  const body = await send('/api/live/models', {})
  if (typeof body === 'object' && body !== null && 'models' in body && Array.isArray(body.models)) {
    return body.models.filter(
      (item: unknown): item is LiveModel =>
        typeof item === 'object' &&
        item !== null &&
        'id' in item &&
        typeof item.id === 'string' &&
        'name' in item &&
        typeof item.name === 'string' &&
        'family' in item &&
        typeof item.family === 'string',
    )
  }
  throw new LiveError('invalid_response')
}

export async function startLive(modelId: string): Promise<string> {
  const body = await send('/api/live/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model_id: modelId }),
  })
  if (typeof body === 'object' && body !== null && 'session_id' in body && typeof body.session_id === 'string') {
    return body.session_id
  }
  throw new LiveError('invalid_response')
}

/** Envía PCM16 mono a 16 kHz (máximo 2 s) y devuelve las líneas nuevas. */
export async function pushLive(sessionId: string, pcm: Int16Array): Promise<LiveUpdate> {
  const body = await send(`/api/live/sessions/${encodeURIComponent(sessionId)}/audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength).slice(),
  })
  return readUpdate(body)
}

/** Cierra la sesión: el servidor decodifica la última frase. */
export async function stopLive(sessionId: string): Promise<LiveUpdate> {
  return readUpdate(
    await send(`/api/live/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  )
}
