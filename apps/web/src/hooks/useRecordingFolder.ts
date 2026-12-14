import { useEffect, useState } from 'react'

import { fetchOrganizedLibrary, type LibraryFolder } from '../api/organizedLibrary'

/**
 * The library folder that holds a recording. Null while it is being looked up, for a loose recording and when the
 * library cannot be read: the screens then simply show no folder.
 */
export function useRecordingFolder(mediaId: string | null | undefined): LibraryFolder | null {
  const [found, setFound] = useState<{ mediaId: string; folder: LibraryFolder | null } | null>(null)
  useEffect(() => {
    if (!mediaId) return
    const controller = new AbortController()
    void fetchOrganizedLibrary(controller.signal)
      .then((snapshot) => {
        const item = snapshot.recordings.find((candidate) => candidate.media_asset_id === mediaId)
        if (!item || controller.signal.aborted) return
        setFound({ mediaId, folder: snapshot.folders.find((candidate) => candidate.id === item.folder_id) ?? null })
      })
      .catch(() => undefined)
    return () => { controller.abort() }
  }, [mediaId])
  return found !== null && found.mediaId === mediaId ? found.folder : null
}
