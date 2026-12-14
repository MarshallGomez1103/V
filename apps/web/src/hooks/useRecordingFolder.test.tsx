import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useRecordingFolder } from './useRecordingFolder'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const FOLDER = { id: 'folder-1', name: 'Analítica', upload_project_id: 'p-folder', parent_id: null }

function recording(mediaId: string, folderId: string | null) {
  return {
    media_asset_id: mediaId, project_id: 'p-1', project_name: 'Clase', filename: mediaId + '.wav',
    media_type: 'audio', duration_ms: 1000, created_at: '2026-12-01T10:00:00Z', folder_id: folderId, latest_job: null,
  }
}

function stub(body: unknown, ok = true) {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>().mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { 'Content-Type': 'application/json' } })),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('useRecordingFolder', () => {
  it('gives the folder that holds the recording', async () => {
    const fetchMock = stub({ folders: [FOLDER], recordings: [recording('m-1', 'folder-1')] })
    const { result } = renderHook(() => useRecordingFolder('m-1'))

    await waitFor(() => {
      expect(result.current).toEqual(FOLDER)
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/library/organized', expect.anything())
  })

  it('gives null for a loose recording', async () => {
    const fetchMock = stub({ folders: [FOLDER], recordings: [recording('m-1', null)] })
    const { result } = renderHook(() => useRecordingFolder('m-1'))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    expect(result.current).toBeNull()
  })

  it('gives null when the library cannot be read', async () => {
    const fetchMock = stub({ code: 'boom' }, false)
    const { result } = renderHook(() => useRecordingFolder('m-1'))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    expect(result.current).toBeNull()
  })

  it('asks nothing without a recording and forgets the folder when the recording changes', async () => {
    const fetchMock = stub({ folders: [FOLDER], recordings: [recording('m-1', 'folder-1'), recording('m-2', null)] })
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useRecordingFolder(id), {
      initialProps: { id: null as string | null },
    })
    expect(fetchMock).not.toHaveBeenCalled()

    rerender({ id: 'm-1' })
    await waitFor(() => {
      expect(result.current).toEqual(FOLDER)
    })
    rerender({ id: 'm-2' })
    expect(result.current).toBeNull()
  })
})
