import { useId, useMemo, useState, type ReactNode } from 'react'
import { Button, Modal, TextInput } from '@carbon/react'

import type { LibraryFolder, OrganizedRecording } from '../api/organizedLibrary'
import { useI18n } from '../i18n/i18n'
import { suggestGroups, type SuggestedGroup } from './suggestGroups'
import './OrganizedLibrary.scss'

const SHOWN_NAMES = 5
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export interface SuggestGroupsProps {
  /** Loose recordings only: the proposals are computed from their file names. */
  recordings: OrganizedRecording[]
  folders: LibraryFolder[]
  busy: boolean
  /** Error banner from the owner, shown inside the dialog so the proposals stay on screen. */
  notice?: ReactNode
  /** Creates the folder and moves exactly these ids; resolves true when it worked. */
  onAccept: (name: string, ids: string[]) => Promise<boolean>
  onClose: () => void
}

/** Lazy dialog: deterministic folder proposals. Nothing is created or moved until a group is accepted. */
export function SuggestGroups({ recordings, folders, busy, notice, onAccept, onClose }: SuggestGroupsProps) {
  const { t, tn } = useI18n()
  const idBase = useId()
  const [dismissed, setDismissed] = useState<string[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [created, setCreated] = useState<{ name: string; n: number }[]>([])
  const byId = useMemo(() => new Map(recordings.map((item) => [item.media_asset_id, item.filename])), [recordings])
  const groups = useMemo(() => suggestGroups(recordings.map((item) => ({ id: item.media_asset_id, filename: item.filename }))), [recordings])
    .filter((group) => !dismissed.includes(group.key))

  const nameOf = (group: SuggestedGroup) => names[group.key] ?? (group.kind === 'date' ? t('organized.suggest.date_name', { date: group.value }) : group.value)
  const accept = async (group: SuggestedGroup) => {
    const name = nameOf(group).trim()
    if (await onAccept(name, group.ids)) setCreated((current) => [...current, { name, n: group.ids.length }])
  }

  return (
    <Modal open passiveModal size="md" hasScrollingContent closeButtonLabel={t('common.close')} modalHeading={t('organized.suggest.open')}
      onRequestClose={() => { if (!busy) onClose() }}>
      <p>{t('organized.suggest.note')}</p>
      {created.map((item, index) => <p role="status" key={index}>{tn('organized.suggest.created', item.n, { name: item.name })}</p>)}
      {groups.length === 0 ? <p role="status">{t('organized.suggest.none')}</p> : null}
      {groups.map((group, index) => {
        const name = nameOf(group)
        const clean = name.trim()
        const conflict = folders.some((folder) => fold(folder.name.trim()) === fold(clean))
        const invalid = clean.length < 1 || clean.length > 200
        const filenames = group.ids.map((id) => byId.get(id) ?? '')
        return (
          <div className="voz-organized__suggestion" role="group" key={group.key} aria-label={`${t(group.kind === 'date' ? 'organized.suggest.kind.date' : 'organized.suggest.kind.prefix')}: ${group.value}`}>
            <TextInput id={idBase + '-' + index} labelText={t('organized.suggest.name')} value={name} maxLength={200}
              invalid={conflict} invalidText={t('organized.error.folder_name_conflict')}
              onChange={(event) => { setNames((current) => ({ ...current, [group.key]: event.target.value })) }} />
            <ul className="voz-organized__suggestion-files">
              {filenames.slice(0, SHOWN_NAMES).map((filename, index) => <li key={index}>{filename}</li>)}
              {filenames.length > SHOWN_NAMES ? <li>{t('organized.suggest.more', { n: filenames.length - SHOWN_NAMES })}</li> : null}
            </ul>
            <div className="voz-organized__toolbar">
              <Button disabled={busy || invalid || conflict} onClick={() => { void accept(group) }}>{tn('organized.suggest.accept', group.ids.length, { name: clean })}</Button>
              <Button kind="ghost" disabled={busy} aria-label={t('organized.suggest.dismiss_label', { name: clean })} onClick={() => { setDismissed((current) => [...current, group.key]) }}>{t('organized.suggest.dismiss')}</Button>
            </div>
          </div>
        )
      })}
      {notice}
    </Modal>
  )
}
