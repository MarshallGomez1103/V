import { useId, useState, type ReactNode } from 'react'
import { Checkbox, Modal, Search, Tag } from '@carbon/react'

import type { LibraryFolder, OrganizedRecording } from '../api/organizedLibrary'
import { useI18n } from '../i18n/i18n'
import './OrganizedLibrary.scss'

export interface AddExistingDialogProps {
  folder: LibraryFolder
  folders: LibraryFolder[]
  recordings: OrganizedRecording[]
  busy: boolean
  /** Error banner from the owner, shown inside the dialog so the selection stays on screen. */
  notice?: ReactNode
  onConfirm: (mediaAssetIds: string[]) => void
  onClose: () => void
}

/** Case and accent insensitive form used to compare the search text with names. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Lazy dialog: picks audios that already exist in V; the owner assigns them by id, nothing is copied. */
export function AddExistingDialog({ folder, folders, recordings, busy, notice, onConfirm, onClose }: AddExistingDialogProps) {
  const { t, tn } = useI18n()
  const id = useId()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])

  const where = (item: OrganizedRecording) => item.folder_id === null ? t('organized.root') : (folders.find((candidate) => candidate.id === item.folder_id)?.name ?? '')
  const candidates = recordings.filter((item) => item.folder_id !== folder.id)
  const needle = fold(query.trim())
  const visible = candidates.filter((item) => needle === '' || fold(item.filename).includes(needle) || fold(where(item)).includes(needle))
  // A stale selection must not send ids that are no longer on offer.
  const chosen = candidates.filter((item) => selected.includes(item.media_asset_id)).map((item) => item.media_asset_id)
  const allVisible = visible.length > 0 && visible.every((item) => chosen.includes(item.media_asset_id))
  const someVisible = visible.some((item) => chosen.includes(item.media_asset_id))

  const toggleVisible = () => {
    const ids = visible.map((item) => item.media_asset_id)
    setSelected(allVisible ? selected.filter((value) => !ids.includes(value)) : [...new Set([...selected, ...ids])])
  }

  return (
    <Modal open size="md" hasScrollingContent closeButtonLabel={t('common.close')} modalHeading={t('organized.add.open')}
      primaryButtonText={chosen.length === 0 ? t('organized.add.confirm_none') : tn('organized.add.confirm', chosen.length)}
      secondaryButtonText={t('common.cancel')} primaryButtonDisabled={busy || chosen.length === 0}
      onRequestClose={() => { if (!busy) onClose() }}
      onRequestSubmit={() => { if (!busy && chosen.length > 0) onConfirm(chosen) }}>
      <p>{t('organized.add.note', { name: folder.name })}</p>
      {candidates.length === 0 ? <p role="status">{t('organized.add.empty')}</p> : (
        <>
          <div className="voz-organized__toolbar">
            <Search id={id + '-search'} size="md" labelText={t('organized.add.search')} placeholder={t('organized.add.search')} value={query}
              onChange={(event: { target: { value: string } }) => { setQuery(event.target.value) }} />
            <Checkbox id={id + '-all'} labelText={t('organized.add.select_all')} checked={allVisible} indeterminate={someVisible && !allVisible}
              disabled={visible.length === 0} onChange={toggleVisible} />
            {chosen.length > 0 ? <span role="status">{tn('organized.selected', chosen.length)}</span> : null}
          </div>
          {visible.length === 0 ? <p role="status">{t('organized.add.no_match')}</p> : null}
          {visible.map((item) => (
            <div className="voz-organized__recording" key={item.media_asset_id}>
              <Checkbox id={id + '-' + item.media_asset_id} labelText={t('organized.select', { name: item.filename })} hideLabel
                checked={chosen.includes(item.media_asset_id)}
                onChange={(_event, { checked }) => { setSelected((current) => checked ? [...current, item.media_asset_id] : current.filter((value) => value !== item.media_asset_id)) }} />
              <div className="voz-organized__recording-name">{item.filename}</div>
              <Tag type={item.folder_id === null ? 'gray' : 'blue'}>{where(item)}</Tag>
            </div>
          ))}
        </>
      )}
      {notice}
    </Modal>
  )
}
