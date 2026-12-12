/** Shared shape and rules of a recording row in the library's tables. */
import { PROCESSABLE_STATES, type JobState } from '../api/jobs'

/** One recording as every list of the library shows it (Home, a project, an older project). */
export interface RecordingRow {
  media_asset_id: string
  filename: string
  media_type: string | null
  duration_ms: number | null
  created_at: string
  project_id: string
  project_name: string
  latest_job: { id: string; state: JobState } | null
}

export function stateTag(state: JobState): 'green' | 'red' | 'blue' | 'gray' {
  if (state === 'COMPLETED') return 'green'
  if (state === 'FAILED') return 'red'
  return PROCESSABLE_STATES.has(state) ? 'blue' : 'gray'
}

/** A recording whose last attempt failed or was cancelled is transcribed again, not opened. */
export function needsTranscription(row: RecordingRow): boolean {
  return row.latest_job === null || row.latest_job.state === 'FAILED' || row.latest_job.state === 'CANCELLED'
}

export interface RowAction {
  id: string
  label: string
  danger?: boolean
  onClick: () => void
}
