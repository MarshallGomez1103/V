import { readErrorCode } from './errors'

/** A recording in the trash (docs/api/recording-trash.md). */
export interface TrashedRecording {
  media_asset_id: string
  project_id: string
  filename: string
  duration_ms: number | null
  trashed_at: string
  folder_id: string | null
  /** Name of that folder, or null at the top level. */
  folder_name: string | null
}

export class TrashError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'TrashError'
  }
}

function isTrashed(value: unknown): value is TrashedRecording {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.media_asset_id === 'string' &&
    typeof row.project_id === 'string' &&
    typeof row.filename === 'string' &&
    (row.duration_ms === null || typeof row.duration_ms === 'number') &&
    typeof row.trashed_at === 'string' &&
    (row.folder_id === null || typeof row.folder_id === 'string') &&
    (row.folder_name === null || typeof row.folder_name === 'string')
  )
}

async function send(path: string, ids: readonly string[], headers: Record<string, string> = {}): Promise<void> {
  const response = await fetch('/api/library/trash' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ media_asset_ids: ids }),
  })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    throw new TrashError(readErrorCode(body) ?? 'generic')
  }
}

export async function fetchTrash(signal?: AbortSignal): Promise<TrashedRecording[]> {
  const response = await fetch('/api/library/trash', { headers: { Accept: 'application/json' }, ...(signal ? { signal } : {}) })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    throw new TrashError(readErrorCode(body) ?? 'generic')
  }
  const body: unknown = await response.json()
  const rows = typeof body === 'object' && body !== null ? (body as { recordings?: unknown }).recordings : null
  if (!Array.isArray(rows) || !rows.every(isTrashed)) throw new TrashError('generic')
  return rows
}

/** Hides recordings from the library; their files and transcripts stay. */
export function trashRecordings(ids: readonly string[]): Promise<void> {
  return send('', ids)
}

/** Puts recordings back where they were. */
export function restoreRecordings(ids: readonly string[]): Promise<void> {
  return send('/restore', ids)
}

/** Erases recordings for good: their stored copy, transcripts and speakers. */
export function eraseRecordings(ids: readonly string[]): Promise<void> {
  return send('/erase', ids, { 'X-VOZ-Action': 'erase-recordings' })
}
