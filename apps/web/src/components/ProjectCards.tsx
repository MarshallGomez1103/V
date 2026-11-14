import { useId, useState } from 'react'
import { IconButton, Modal, TextInput } from '@carbon/react'
import { Edit, Folder, Merge, TrashCan } from '@carbon/icons-react'

import { deleteProject, renameProject, type LibraryItem } from '../api/library'
import { ProjectError } from '../api/projects'
import { translate, useI18n } from '../i18n/i18n'
import { Notice } from './Notice'

const MAX_NAME = 200

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : translate('err.project.generic')
}

interface RenameDialogProps {
  item: LibraryItem
  onClose: () => void
  onDone: () => void
}

function RenameDialog({ item, onClose, onDone }: RenameDialogProps) {
  const { t } = useI18n()
  const id = useId()
  const [name, setName] = useState(item.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()
  const invalid = trimmed.length < 1 || trimmed.length > MAX_NAME

  async function submit() {
    if (invalid || busy) {
      return
    }
    if (trimmed === item.name) {
      onClose()
      return
    }
    setBusy(true)
    setError(null)
    try {
      await renameProject(item.project_id, trimmed)
      onDone()
    } catch (caught) {
      setError(messageOf(caught))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      size="sm"
      closeButtonLabel={t('common.close')}
      modalHeading={t('lib.rename.title')}
      primaryButtonText={t('lib.rename.save')}
      secondaryButtonText={t('common.cancel')}
      primaryButtonDisabled={invalid || busy}
      onRequestClose={onClose}
      onRequestSubmit={() => {
        void submit()
      }}
    >
      <TextInput
        id={id}
        labelText={t('lib.rename.label')}
        helperText={t('lib.rename.help')}
        maxLength={MAX_NAME}
        value={name}
        invalid={name !== '' && invalid}
        invalidText={t('lib.rename.invalid')}
        data-modal-primary-focus
        onChange={(event) => {
          setName(event.target.value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void submit()
          }
        }}
      />
      {error ? <Notice kind="error" title={t('lib.rename.error')} subtitle={error} /> : null}
    </Modal>
  )
}

interface DeleteDialogProps {
  item: LibraryItem
  onClose: () => void
  onDone: () => void
}

function DeleteDialog({ item, onClose, onDone }: DeleteDialogProps) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await deleteProject(item.project_id)
      onDone()
    } catch (caught) {
      // Already gone: the goal is met anyway.
      if (caught instanceof ProjectError && caught.code === 'project_not_found') {
        onDone()
        return
      }
      setError(messageOf(caught))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      danger
      size="sm"
      closeButtonLabel={t('common.close')}
      modalHeading={t('lib.delete.title', { name: item.name })}
      primaryButtonText={t('lib.delete.confirm')}
      secondaryButtonText={t('common.cancel')}
      primaryButtonDisabled={busy}
      onRequestClose={onClose}
      onRequestSubmit={() => {
        void submit()
      }}
    >
      <p>{t('lib.delete.body')}</p>
      {error ? <Notice kind="error" title={t('lib.delete.error')} subtitle={error} /> : null}
    </Modal>
  )
}

interface ProjectCardsProps {
  /** Projects that are not folders (older imports); folder projects are drawn by the organized library. */
  items: LibraryItem[]
  /** Recordings that belong to the project, shown on its card. */
  count: (item: LibraryItem) => number
  onOpen: (item: LibraryItem) => void
  onReload: () => void
  /** Opens the merge dialog for a project (it becomes a library project first). */
  onMerge?: (item: LibraryItem) => void
}

/** One card per project that is not a folder, with the same open action plus rename and delete. */
export function ProjectCards({ items, count, onOpen, onReload, onMerge }: ProjectCardsProps) {
  const { t, tn } = useI18n()
  const [renaming, setRenaming] = useState<LibraryItem | null>(null)
  const [deleting, setDeleting] = useState<LibraryItem | null>(null)
  return (
    <>
      {items.map((item) => (
        <div className="voz-organized__project" key={item.project_id}>
          <button type="button" className="voz-organized__folder" aria-label={t('lib.project.named', { name: item.name })} onClick={() => { onOpen(item) }}>
            <Folder size={32} aria-hidden="true" />
            <span className="voz-organized__folder-name">{item.name}</span>
            <span className="voz-organized__folder-count">{tn('organized.folder.count', count(item))}</span>
          </button>
          <div className="voz-organized__project-actions">
            {onMerge ? <IconButton kind="ghost" size="sm" label={t('organized.merge.named', { name: item.name })} onClick={() => { onMerge(item) }}><Merge /></IconButton> : null}
            <IconButton kind="ghost" size="sm" label={t('lib.rename.named', { name: item.name })} onClick={() => { setRenaming(item) }}><Edit /></IconButton>
            <IconButton kind="ghost" size="sm" label={t('lib.delete.named', { name: item.name })} onClick={() => { setDeleting(item) }}><TrashCan /></IconButton>
          </div>
        </div>
      ))}
      {renaming ? <RenameDialog item={renaming} onClose={() => { setRenaming(null) }} onDone={() => { setRenaming(null); onReload() }} /> : null}
      {deleting ? <DeleteDialog item={deleting} onClose={() => { setDeleting(null) }} onDone={() => { setDeleting(null); onReload() }} /> : null}
    </>
  )
}
