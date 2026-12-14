import { readErrorCode } from './errors'
import { JOB_STATES, type JobState } from './jobs'

export interface LibraryFolder { id: string; name: string; upload_project_id: string; parent_id: string | null }
export interface OrganizedRecording {
  media_asset_id: string
  project_id: string
  project_name: string
  filename: string
  media_type: string | null
  duration_ms: number | null
  created_at: string
  folder_id: string | null
  latest_job: { id: string; state: JobState; transcript_id?: string | null } | null
}
export interface OrganizedSnapshot { folders: LibraryFolder[]; recordings: OrganizedRecording[] }

export class OrganizedLibraryError extends Error {
  constructor(readonly code: string) { super(code) }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
function folder(value: unknown): value is LibraryFolder {
  return record(value) && typeof value.id === 'string' && typeof value.name === 'string' && typeof value.upload_project_id === 'string' &&
    (value.parent_id === undefined || value.parent_id === null || typeof value.parent_id === 'string')
}
// A folder without a parent field is a top-level folder.
const withParent = (value: LibraryFolder): LibraryFolder => ({ ...value, parent_id: value.parent_id ?? null })
function recording(value: unknown): value is OrganizedRecording {
  if (!record(value)) return false
  const job = value.latest_job
  return typeof value.media_asset_id === 'string' && typeof value.project_id === 'string' &&
    typeof value.project_name === 'string' && typeof value.filename === 'string' &&
    (value.media_type === null || typeof value.media_type === 'string') &&
    (value.duration_ms === null || (typeof value.duration_ms === 'number' && Number.isFinite(value.duration_ms))) &&
    typeof value.created_at === 'string' && (value.folder_id === null || typeof value.folder_id === 'string') &&
    (job === null || (record(job) && typeof job.id === 'string' && typeof job.state === 'string' && (JOB_STATES as readonly string[]).includes(job.state)))
}
async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    throw new OrganizedLibraryError(readErrorCode(body) ?? 'generic')
  }
  return response
}
export async function fetchOrganizedLibrary(signal?: AbortSignal): Promise<OrganizedSnapshot> {
  const response = await request('/api/library/organized', { headers: { Accept: 'application/json' }, ...(signal ? { signal } : {}) })
  const body: unknown = await response.json().catch(() => null)
  if (!record(body) || !Array.isArray(body.folders) || !body.folders.every(folder) || !Array.isArray(body.recordings) || !body.recordings.every(recording)) {
    throw new OrganizedLibraryError('invalid_response')
  }
  return { folders: body.folders.map(withParent), recordings: body.recordings }
}
/** Creates a folder (inside `parentId` when given) or, with `id`, renames one. */
export async function saveLibraryFolder(name: string, id?: string, parentId?: string | null): Promise<LibraryFolder> {
  const payload = !id && parentId ? { name, parent_id: parentId } : { name }
  const response = await request('/api/library/folders' + (id ? '/' + encodeURIComponent(id) : ''), {
    method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
  const body: unknown = await response.json().catch(() => null)
  if (!folder(body)) throw new OrganizedLibraryError('invalid_response')
  return withParent(body)
}
/** Moves a folder, with its subfolders and recordings, into another folder or to the top level (null). */
export async function moveLibraryFolder(id: string, parentId: string | null): Promise<LibraryFolder> {
  const response = await request('/api/library/folders/' + encodeURIComponent(id), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parent_id: parentId }),
  })
  const body: unknown = await response.json().catch(() => null)
  if (!folder(body)) throw new OrganizedLibraryError('invalid_response')
  return withParent(body)
}
export async function deleteLibraryFolder(id: string): Promise<void> {
  await request('/api/library/folders/' + encodeURIComponent(id), { method: 'DELETE' })
}
/** Makes an older project a library project (same project; its loose audios come in). */
export async function adoptProject(projectId: string): Promise<LibraryFolder> {
  const response = await request('/api/library/folders/adopt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: projectId }),
  })
  const body: unknown = await response.json().catch(() => null)
  if (!folder(body)) throw new OrganizedLibraryError('invalid_response')
  return withParent(body)
}
/** Moves every audio of one library project into another and removes the source project. */
export async function mergeLibraryFolders(sourceId: string, targetId: string): Promise<void> {
  await request('/api/library/folders/' + encodeURIComponent(sourceId) + '/merge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target_folder_id: targetId }),
  })
}
export async function assignLibraryFolder(mediaAssetIds: string[], folderId: string | null): Promise<void> {
  await request('/api/library/folder-assignment', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_asset_ids: mediaAssetIds, folder_id: folderId }),
  })
}
