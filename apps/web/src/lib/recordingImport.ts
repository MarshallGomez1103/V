import type { ImportResult } from '../components/NewProjectCard'

/**
 * The import result of a recording already in the library, so its trim screen opens without importing it again.
 * The library does not list the file fingerprint; an empty one is hidden by the media panel.
 */
export function importedFromRecording(
  recording: { media_asset_id: string; filename: string; media_type: string | null; duration_ms: number | null; created_at: string },
  project: { id: string; name: string },
): ImportResult {
  return {
    project: { id: project.id, name: project.name, created_at: recording.created_at },
    media: {
      media_asset_id: recording.media_asset_id,
      project_id: project.id,
      filename: recording.filename,
      media_type: recording.media_type,
      duration_ms: recording.duration_ms,
      sha256: '',
    },
  }
}
