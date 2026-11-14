import { describe, expect, it } from 'vitest'

import { importedFromRecording } from './recordingImport'

describe('importedFromRecording', () => {
  it('rebuilds the import result of a recording that is already in the library', () => {
    expect(
      importedFromRecording(
        { media_asset_id: 'm1', filename: 'a.wav', media_type: 'audio/wav', duration_ms: 90_000, created_at: '2026-11-01T10:00:00Z' },
        { id: 'p1', name: 'Clase' },
      ),
    ).toEqual({
      project: { id: 'p1', name: 'Clase', created_at: '2026-11-01T10:00:00Z' },
      media: { media_asset_id: 'm1', project_id: 'p1', filename: 'a.wav', media_type: 'audio/wav', duration_ms: 90_000, sha256: '' },
    })
  })

  it('keeps an unknown duration and type unknown', () => {
    const result = importedFromRecording(
      { media_asset_id: 'm1', filename: 'a.wav', media_type: null, duration_ms: null, created_at: '' },
      { id: 'p1', name: 'Clase' },
    )
    expect(result.media.duration_ms).toBeNull()
    expect(result.media.media_type).toBeNull()
  })
})
