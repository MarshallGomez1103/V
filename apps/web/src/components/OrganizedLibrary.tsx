import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react'
import { Breadcrumb, BreadcrumbItem, Button, FileUploaderDropContainer, Modal, OverflowMenu, OverflowMenuItem, ProgressBar, Select, SelectItem, TextInput } from '@carbon/react'
import { Add, Download, TrashCan } from '@carbon/icons-react'

import { adoptProject, assignLibraryFolder, deleteLibraryFolder, fetchOrganizedLibrary, mergeLibraryFolders, moveLibraryFolder, OrganizedLibraryError, saveLibraryFolder, type LibraryFolder, type OrganizedSnapshot } from '../api/organizedLibrary'
import { describeUploadError, uploadMedia, UploadError } from '../api/media'
import type { LibraryItem } from '../api/library'
import { MAX_BUNDLE_TRANSCRIPTS } from '../api/exportDocument'
import { ProjectError } from '../api/projects'
import { restoreRecordings, trashRecordings, TrashError } from '../api/recordingTrash'
import type { LibraryState } from '../hooks/useLibrary'
import { translateCode, useI18n } from '../i18n/i18n'
import { canHoldSubfolder, childrenOf, moveTargets, pathName, pathOf } from '../lib/folderTree'
import { importedFromRecording } from '../lib/recordingImport'
import type { TrimRange } from '../lib/trimRange'
import { Busy } from './Busy'
import { CollectionCard } from './CollectionCard'
import type { ImportResult } from './NewProjectCard'
import { Notice } from './Notice'
import { Panel } from './Panel'
import { ProjectCards } from './ProjectCards'
import { RecordingTable } from './RecordingTable'
import { needsTranscription, type RecordingRow, type RowAction } from './recordingRow'
import './OrganizedLibrary.scss'

const AddExistingDialog = lazy(() => import('./AddExistingDialog').then((m) => ({ default: m.AddExistingDialog })))
const SuggestGroups = lazy(() => import('./SuggestGroups').then((m) => ({ default: m.SuggestGroups })))
const ExportModal = lazy(() => import('./ExportDialog').then((m) => ({ default: m.ExportModal })))
const ProjectQueue = lazy(() => import('./ProjectQueue').then((m) => ({ default: m.ProjectQueue })))

// Custom drag payload: the ids of the recordings being moved (JSON string array).
const RECORDINGS_TYPE = 'application/x-voz-recordings'
// Select value that opens the "new project" dialog instead of naming a destination.
const NEW_PROJECT = 'new'
// Select values for older projects (not folders yet) start with this prefix, then the project id.
const OLDER = 'p:'
// Select value of the folder move dialog for the top level.
const TOP = 'top'
// Errors of the project API (deleting a loose recording) are kept with this prefix: they have their own messages.
const PROJECT_ERROR = 'project:'
const TRASH_ERROR = 'trash:'

interface Props {
  active?: boolean
  onOpenJob: (jobId: string, folderId: string | null) => void
  onOpenProject: (projectId: string, folderId: string | null, folderName: string | null) => void
  initialFolderId?: string | null
  folderId?: string | null
  onNavigateFolder?: (folderId: string | null) => void
  onUploadingChange?: (active: boolean) => void
  /** Every project of the library; the ones that are not folders are drawn as cards too. */
  projects?: LibraryState
  onReloadProjects?: () => void
  /** Opens the screen that transcribes one recording already in the library (engine, range, speakers; no import). */
  onTranscribe?: (imported: ImportResult) => void
  /** Opens the screen to import and transcribe one new recording. */
  onNewTranscription?: () => void
  /** Range chosen per recording id; shown on its row. */
  trims?: Record<string, TrimRange>
  /** Changes when a model is installed or removed: refreshes the engines of the project queue. */
  modelsVersion?: number
}

// A merge source is a library project (folderId) or an older project that becomes one first (projectId).
type Dialog =
  | { kind: 'create'; moveIds?: string[]; parentId?: string }
  | { kind: 'moveFolder'; folder: LibraryFolder }
  | { kind: 'rename'; folder: LibraryFolder }
  | { kind: 'delete'; folder: LibraryFolder }
  | { kind: 'merge'; from: { folderId: string | null; projectId: string; name: string } }

type UploadRow = { folderId: string; name: string; status: 'uploading' | 'done' | 'failed' | 'unconfirmed'; fraction: number; detail?: string }

export function OrganizedLibrary({ active = true, onOpenJob, onOpenProject, initialFolderId = null, folderId: controlledFolderId, onNavigateFolder, onUploadingChange, projects, onReloadProjects, onTranscribe, onNewTranscription, trims = {}, modelsVersion = 0 }: Props) {
  const { t, tn } = useI18n()
  const id = useId()
  const [snapshot, setSnapshot] = useState<OrganizedSnapshot | null>(null)
  const [localFolderId, setLocalFolderId] = useState<string | null>(initialFolderId)
  const folderId = controlledFolderId === undefined ? localFolderId : controlledFolderId
  const [selected, setSelected] = useState<string[]>([])
  const [destination, setDestination] = useState('')
  const [mergeTarget, setMergeTarget] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [moved, setMoved] = useState<string | null>(null)
  const movedRef = useRef<HTMLParagraphElement>(null)
  const [uploading, setUploading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  // Recordings the next queue of this project will transcribe; null while its start panel is closed.
  const [queueScope, setQueueScope] = useState<{ ids: string[]; title: string } | null>(null)
  const [exportIds, setExportIds] = useState<string[] | null>(null)
  // Recordings the last «move to the trash» took out of the list; «Deshacer» puts them back.
  const [trashed, setTrashed] = useState<{ ids: string[]; message: string } | null>(null)
  const [dropFolder, setDropFolder] = useState<string | null>(null)
  const [addingFolder, setAddingFolder] = useState(initialFolderId)
  const [dragging, setDragging] = useState(false)
  const uploadRunning = useRef(false)
  const [uploadRows, setUploadRows] = useState<UploadRow[]>([])
  const [seenActive, setSeenActive] = useState(active)
  const folderIdRef = useRef(folderId)
  // The folder can also change from the browser history (not through changeFolder), and the screen stays mounted while hidden: no dialog follows either.
  if (addingFolder !== folderId) { setAddingFolder(folderId); setAdding(false); setSuggesting(false); setDialog(null); setQueueScope(null) }
  if (seenActive !== active) { setSeenActive(active); if (!active) { setAdding(false); setSuggesting(false); setDialog(null) } }

  // Reloads can overlap; only the answer to the newest request may change the view.
  const newest = useRef(0)
  const reload = useCallback(async (signal?: AbortSignal) => {
    const ticket = ++newest.current
    try {
      const result = await fetchOrganizedLibrary(signal)
      if (ticket !== newest.current || signal?.aborted) return
      setSnapshot(result)
      setError(null)
    } catch (caught) {
      if (ticket === newest.current && !signal?.aborted) setError(caught instanceof OrganizedLibraryError ? caught.code : 'generic')
    }
  }, [])
  useEffect(() => {
    if (!active || uploadRunning.current) return
    const controller = new AbortController()
    void reload(controller.signal)
    return () => { controller.abort() }
  }, [active, reload])

  // The running import keeps its own folder (captured in importFiles), so the view can change meanwhile.
  const changeFolder = (next: string | null) => {
    setLocalFolderId(next)
    setAdding(false)
    setSuggesting(false)
    setQueueScope(null)
    onNavigateFolder?.(next)
    setSelected([])
    setDestination('')
    setMoved(null)
    setError(null)
  }
  const openDialog = (next: Dialog) => {
    setName(next.kind === 'rename' ? next.folder.name : '')
    setMergeTarget('')
    setError(null)
    setDialog(next)
  }
  const perform = async (action: () => Promise<void>, done: () => void) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      done()
      await reload()
    } catch (caught) {
      setError(caught instanceof OrganizedLibraryError ? caught.code : caught instanceof ProjectError ? PROJECT_ERROR + caught.code : caught instanceof TrashError ? TRASH_ERROR + caught.code : 'generic')
    } finally { busyRef.current = false; setBusy(false) }
  }
  const importFiles = async (files: File[], folder: LibraryFolder) => {
    if (uploadRunning.current || files.length === 0) return
    uploadRunning.current = true
    setUploading(true)
    setUploadRows([])
    for (const file of files) {
      setUploadRows((rows) => [...rows, { folderId: folder.id, name: file.name, status: 'uploading', fraction: 0 }])
      const patch = (change: Partial<UploadRow>) => {
        setUploadRows((rows) => rows.map((row, index) => index === rows.length - 1 ? { ...row, ...change } : row))
      }
      try {
        const media = await uploadMedia(folder.upload_project_id, file, { onProgress: (fraction) => { patch({ fraction }) } })
        try {
          await assignLibraryFolder([media.media_asset_id], folder.id)
          patch({ status: 'done', fraction: 1 })
        } catch {
          patch({ status: 'unconfirmed' })
        }
      } catch (caught) {
        patch({ status: 'failed', detail: caught instanceof UploadError ? describeUploadError(caught.code) : describeUploadError('generic') })
      }
    }
    uploadRunning.current = false
    setUploading(false)
    // Rows are only visible in their own folder; if the user already left it they are not kept for later.
    if (folderIdRef.current !== folder.id) setUploadRows([])
    await reload()
  }
  useEffect(() => {
    if (!uploading) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', beforeUnload)
    return () => { window.removeEventListener('beforeunload', beforeUnload) }
  }, [uploading])
  useEffect(() => { onUploadingChange?.(uploading) }, [uploading, onUploadingChange])
  // Finished import rows belong to the folder they were dropped in; they are dropped when the view changes.
  useEffect(() => { folderIdRef.current = folderId; if (!uploadRunning.current) setUploadRows([]) }, [folderId])
  // The moved rows disappear, so the keyboard focus moves to the confirmation instead of falling to the page.
  useEffect(() => { if (moved) movedRef.current?.focus() }, [moved])

  const activeFolder = snapshot?.folders.find((item) => item.id === folderId)
  const visible = snapshot?.recordings.filter((item) => item.folder_id === folderId) ?? []
  // Only recordings still on screen are moved or queued: a stale selection must not make the whole batch fail.
  const chosen = selected.filter((value) => visible.some((item) => item.media_asset_id === value))
  const recordingsOf = (projectId: string) => snapshot?.recordings.filter((recording) => recording.project_id === projectId) ?? []
  const folderProjects = new Set(snapshot?.folders.map((folder) => folder.upload_project_id) ?? [])
  // Folder projects own a physical project. Any other project is its own card only while it groups several loose
  // recordings (or none, so it can still be removed). A project made for a single recording ("Transcribir un audio")
  // is that recording: it shows once, in the loose list, not also as a card.
  const otherProjects = snapshot !== null && projects?.phase === 'ready' ? projects.items.filter((item) => {
    if (folderProjects.has(item.project_id)) return false
    const own = recordingsOf(item.project_id)
    return own.length === 0 || own.filter((recording) => recording.folder_id === null).length >= 2
  }) : []
  // Everything audios or projects can go into: library projects, then the older projects Home draws as cards.
  const destinations = (exceptFolder: string | null, exceptProject: string | null) => [
    ...(snapshot?.folders ?? []).filter((item) => item.id !== exceptFolder).map((item) => ({ value: item.id, name: pathName(snapshot?.folders ?? [], item.id) })),
    ...otherProjects.filter((item) => item.project_id !== exceptProject).map((item) => ({ value: OLDER + item.project_id, name: item.name })),
  ]
  // An older project becomes a library project (same project, nothing copied) the moment it is used as a destination.
  const folderOf = async (value: string) => value.startsWith(OLDER) ? (await adoptProject(value.slice(OLDER.length))).id : value
  const projectsFailed = projects?.phase === 'error' ? projects.message : undefined
  const missingFolder = snapshot !== null && folderId !== null && activeFolder === undefined
  // One alert at a time: while a dialog is on screen the error shows inside it (without Retry, which would not repeat its action).
  const dialogOpen = dialog !== null || (adding && snapshot !== null && activeFolder !== undefined) || (suggesting && snapshot !== null && folderId === null)
  const retryAll = () => { void reload(); onReloadProjects?.() }
  const describeError = (code: string) => code.startsWith(PROJECT_ERROR)
    ? translateCode('err.project.', code.slice(PROJECT_ERROR.length), 'organized.error.generic')
    : code.startsWith(TRASH_ERROR)
      ? translateCode('trash.error.', code.slice(TRASH_ERROR.length), 'organized.error.generic')
      : translateCode('organized.error.', code, 'organized.error.generic')
  const errorNotice = (retry: boolean) => error
    ? <Notice kind="error" title={t('organized.error')} subtitle={describeError(error)} {...(retry ? { action: { label: t('common.retry'), onClick: retryAll } } : {})} />
    : retry && projectsFailed !== undefined
      ? <Notice kind="error" title={t('lib.error.title')} subtitle={projectsFailed ?? t('recent.error.generic')} action={{ label: t('common.retry'), onClick: retryAll }} />
      : null
  const invalidName = name.trim().length < 1 || name.trim().length > 200

  // Folder suggestions: the folder and its move are one action; if the move fails the empty folder is removed again.
  const acceptSuggestion = async (folderName: string, ids: string[]) => {
    let ok = false
    await perform(async () => {
      const created = await saveLibraryFolder(folderName)
      try {
        await assignLibraryFolder(ids, created.id)
      } catch (caught) {
        await deleteLibraryFolder(created.id).catch(() => undefined)
        throw caught
      }
    }, () => { ok = true })
    return ok
  }

  const submit = (current: Dialog) => {
    if (current.kind === 'merge') {
      if (mergeTarget === '') return
      const { from } = current
      const targetName = destinations(from.folderId, from.projectId).find((item) => item.value === mergeTarget)?.name ?? ''
      void perform(async () => {
        const source = from.folderId ?? (await adoptProject(from.projectId)).id
        await mergeLibraryFolders(source, await folderOf(mergeTarget))
      }, () => { changeFolder(null); setDialog(null); setMoved(t('organized.merged', { from: from.name, to: targetName })); onReloadProjects?.() })
    } else if (current.kind === 'moveFolder') {
      if (mergeTarget === '') return
      const target = mergeTarget === TOP ? null : mergeTarget
      const to = target === null ? t('organized.folder.move.top') : pathName(snapshot?.folders ?? [], target)
      const { folder } = current
      void perform(async () => { await moveLibraryFolder(folder.id, target) }, () => { setDialog(null); setMoved(t('organized.folder.moved', { name: folder.name, to })) })
    } else if (current.kind === 'delete') {
      // Deleting the open folder goes up one level; deleting a subfolder card keeps the current view.
      const { folder } = current
      const leaving = folder.id === folderId
      void perform(() => deleteLibraryFolder(folder.id), () => { setDialog(null); if (leaving) changeFolder(folder.parent_id); onReloadProjects?.() })
    } else if (!invalidName && current.kind === 'create' && current.moveIds) {
      // "Nuevo proyecto…" from the Move menu: create the project and move the ticked audios in one action.
      const { moveIds } = current
      const projectName = name.trim()
      void acceptSuggestion(projectName, moveIds).then((ok) => { if (ok) { setDialog(null); setSelected([]); setMoved(tn('organized.moved', moveIds.length, { name: projectName })) } })
    } else if (!invalidName) {
      void perform(async () => {
        const folder = await saveLibraryFolder(name.trim(), current.kind === 'rename' ? current.folder.id : undefined, current.kind === 'create' ? current.parentId ?? null : undefined)
        // The list must already know the new folder before it is opened.
        if (current.kind === 'create') { await reload(); changeFolder(folder.id) }
      }, () => { setDialog(null) })
    }
  }

  // Existing recordings are assigned by id (never copied); the dialog stays open if the assignment fails.
  const addExisting = (ids: string[], target: LibraryFolder) => {
    void perform(() => assignLibraryFolder(ids, target.id), () => { setAdding(false); setMoved(tn('organized.added', ids.length, { name: target.name })) })
  }
  // The trash keeps files, transcripts and folder: nothing is lost until it is emptied, so no confirmation here.
  const moveToTrash = (ids: string[]) => {
    void perform(() => trashRecordings(ids), () => {
      setSelected((current) => current.filter((value) => !ids.includes(value)))
      setDestination('')
      const message = tn('trash.moved', ids.length)
      setTrashed({ ids, message })
      setMoved(message)
      onReloadProjects?.()
    })
  }
  const undoTrash = () => {
    if (trashed === null) return
    const { ids } = trashed
    void perform(() => restoreRecordings(ids), () => {
      setTrashed(null)
      setMoved(tn('trash.restored', ids.length))
      onReloadProjects?.()
    })
  }
  const moveChosen = () => {
    const target = destination === 'root' ? null : destination
    const label = target === null ? t('organized.root') : (destinations(null, null).find((item) => item.value === target)?.name ?? '')
    const ids = chosen
    void perform(async () => { await assignLibraryFolder(ids, target === null ? null : await folderOf(target)) }, () => { setSelected([]); setDestination(''); setMoved(tn('organized.moved', ids.length, { name: label })) })
  }
  // Recordings dragged onto a folder card (native HTML5 drag and drop). Dragging a ticked row carries every ticked row.
  const canDrag = snapshot !== null && folderId === null && snapshot.folders.length > 0
  const carriesRecordings = (event: DragEvent) => Array.from(event.dataTransfer.types).includes(RECORDINGS_TYPE)
  const startDrag = (event: DragEvent, mediaAssetId: string) => {
    event.dataTransfer.setData(RECORDINGS_TYPE, JSON.stringify(chosen.includes(mediaAssetId) ? chosen : [mediaAssetId]))
    event.dataTransfer.effectAllowed = 'move'
  }
  const dropRecordings = (event: DragEvent, target: LibraryFolder) => {
    setDropFolder(null)
    if (!carriesRecordings(event)) return
    event.preventDefault()
    let payload: unknown = []
    try { payload = JSON.parse(event.dataTransfer.getData(RECORDINGS_TYPE)) } catch { /* not a payload of ours */ }
    // Same rule as the Move button: only recordings still on screen are moved.
    const ids = Array.isArray(payload) ? payload.filter((value): value is string => typeof value === 'string' && visible.some((item) => item.media_asset_id === value)) : []
    if (ids.length === 0) return
    void perform(() => assignLibraryFolder(ids, target.id), () => { setSelected((current) => current.filter((value) => !ids.includes(value))); setMoved(tn('organized.moved', ids.length, { name: target.name })) })
  }
  // Native drag and drop over the whole folder area. Carbon's inner zone stops its own drop events, so a file is never imported twice.
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')
  const dropBlocked = uploading || adding || dialog !== null
  const dropProps = activeFolder ? {
    onDragOver: (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = dropBlocked ? 'none' : 'copy'
      setDragging(!dropBlocked)
    },
    onDragLeaveCapture: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    },
    onDropCapture: () => { setDragging(false) },
    onDrop: (event: DragEvent) => {
      if (event.dataTransfer.files.length === 0) return
      event.preventDefault()
      if (!dropBlocked) void importFiles(Array.from(event.dataTransfer.files), activeFolder)
    },
  } : {}

  // The same menu on every folder card, at the top level and inside a folder.
  const folderActions = (folder: LibraryFolder): RowAction[] => [
    { id: 'rename', label: t('lib.rename'), onClick: () => { openDialog({ kind: 'rename', folder }) } },
    { id: 'move', label: t('organized.folder.move'), onClick: () => { openDialog({ kind: 'moveFolder', folder }) } },
    { id: 'merge', label: t('organized.merge'), onClick: () => { openDialog({ kind: 'merge', from: { folderId: folder.id, projectId: folder.upload_project_id, name: folder.name } }) } },
    { id: 'delete', label: t('lib.delete'), danger: true, onClick: () => { openDialog({ kind: 'delete', folder }) } },
  ]
  const subfolders = snapshot && folderId !== null ? childrenOf(snapshot.folders, folderId) : []
  const hasSubfolders = (folder: LibraryFolder) => snapshot !== null && childrenOf(snapshot.folders, folder.id).length > 0

  const transcribeOne = onTranscribe
    ? (row: RecordingRow) => { onTranscribe(importedFromRecording(row, { id: row.project_id, name: row.project_name })) }
    : undefined
  // Any recording can go to the trash; deleting for good happens only from the trash.
  const rowActions = (row: RecordingRow): RowAction[] => [
    { id: 'trash', label: t('trash.move.row'), danger: true, onClick: () => { moveToTrash([row.media_asset_id]) } },
  ]
  const doneCount = (rows: readonly RecordingRow[]) => rows.filter((item) => item.latest_job?.state === 'COMPLETED').length
  const pending = visible.filter(needsTranscription)

  // Only finished transcripts can be exported; the others in the selection are left out.
  const exportable = visible
    .filter((item) => chosen.includes(item.media_asset_id) && item.latest_job?.state === 'COMPLETED')
    .map((item) => item.latest_job?.transcript_id)
    .filter((value): value is string => typeof value === 'string')
    .slice(0, MAX_BUNDLE_TRANSCRIPTS)

  const selectionBar = chosen.length > 0 ? (
    <div className="voz-organized__selection" role="group" aria-label={t('organized.selection')}>
      <span role="status" className="voz-organized__selection-count">{tn('organized.selected', chosen.length)}</span>
      {activeFolder ? (
        <Button size="md" kind="primary" disabled={uploading} onClick={() => { setQueueScope({ ids: chosen, title: tn('organized.transcribe.title.selected', chosen.length) }) }}>
          {tn('organized.transcribe.selected', chosen.length)}
        </Button>
      ) : null}
      <Select id={id + '-destination'} labelText={t('organized.move.to')} size="md" value={destination} onChange={(event) => { if (event.target.value === NEW_PROJECT) openDialog({ kind: 'create', moveIds: chosen }); else setDestination(event.target.value) }}>
        <SelectItem value="" text={t('organized.destination')} />
        <SelectItem value={NEW_PROJECT} text={t('organized.destination.new')} />
        {folderId !== null ? <SelectItem value="root" text={t('organized.root')} /> : null}
        {destinations(folderId, null).map((item) => <SelectItem key={item.value} value={item.value} text={item.name} />)}
      </Select>
      <Button size="md" kind="secondary" disabled={!destination || busy} onClick={moveChosen}>{t('organized.move')}</Button>
      {exportable.length > 0 ? (
        <Button size="md" kind="tertiary" renderIcon={Download} onClick={() => { setExportIds(exportable) }}>
          {tn('organized.export.selected', exportable.length)}
        </Button>
      ) : null}
      <Button size="md" kind="danger--tertiary" renderIcon={TrashCan} disabled={busy || uploading} onClick={() => { moveToTrash(chosen) }}>
        {tn('trash.move', chosen.length)}
      </Button>
      <Button size="md" kind="ghost" onClick={() => { setSelected([]); setDestination('') }}>{t('organized.clear')}</Button>
    </div>
  ) : null

  const table = (label: string) => visible.length > 0 ? (
    <RecordingTable
      label={label}
      rows={visible}
      selected={chosen}
      onSelectionChange={setSelected}
      trims={trims}
      onOpenJob={(jobId) => { onOpenJob(jobId, folderId) }}
      {...(transcribeOne ? { onTranscribe: transcribeOne } : {})}
      extraActions={rowActions}
      {...(canDrag ? { onRowDragStart: startDrag, onRowDragEnd: () => { setDropFolder(null) } } : {})}
    />
  ) : null

  const status = (
    <>
      {dialogOpen ? null : errorNotice(true)}
      {moved ? (
        <div className="voz-organized__status-row">
          <p role="status" tabIndex={-1} ref={movedRef} className="voz-organized__status">{moved}</p>
          {trashed !== null && trashed.message === moved ? <Button size="sm" kind="ghost" disabled={busy} onClick={undoTrash}>{t('trash.undo')}</Button> : null}
        </div>
      ) : null}
    </>
  )

  return (
    <div {...dropProps} className={dragging ? 'voz-organized__area voz-organized__area--drag' : 'voz-organized__area'}>
      {dragging && activeFolder ? <p className="voz-organized__drop-hint" aria-hidden="true">{t('organized.drop.hint', { name: activeFolder.name })}</p> : null}
      {!snapshot && folderId !== null ? <h1 tabIndex={-1} className="voz-page__title">{t('page.inicio.title')}</h1> : null}
      {!snapshot && !error ? <Busy description={t('lib.loading')} /> : null}
      {!snapshot && error ? errorNotice(true) : null}

      {snapshot && folderId === null ? (
        <div className="voz-organized">
          {status}
          <Panel titleId={id + '-projects'} title={t('organized.title')} description={t('organized.description')}
            actions={
              <>
                <Button size="md" kind="ghost" renderIcon={TrashCan} href="#/papelera">{t('trash.open')}</Button>
                <Button size="md" kind="secondary" disabled={uploading} renderIcon={Add} onClick={() => { openDialog({ kind: 'create' }) }}>{t('organized.new')}</Button>
              </>
            }>
            {snapshot.folders.length > 0 || otherProjects.length > 0 ? (
              <div className="voz-organized__folders">
                {childrenOf(snapshot.folders, null).map((folder) => {
                  const own = snapshot.recordings.filter((item) => item.folder_id === folder.id)
                  return (
                    <CollectionCard key={folder.id} name={folder.name} count={own.length} done={doneCount(own)}
                      openLabel={t('organized.folder.open', { name: folder.name })}
                      onOpen={() => { changeFolder(folder.id) }}
                      target={dropFolder === folder.id}
                      actions={folderActions(folder)}
                      onDragOver={(event) => { if (carriesRecordings(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropFolder(folder.id) } }}
                      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropFolder((current) => current === folder.id ? null : current) }}
                      onDrop={(event) => { dropRecordings(event, folder) }} />
                  )
                })}
                {/* Hidden screens keep their state; unmounting the cards closes their rename/delete dialogs with the view. */}
                {active ? <ProjectCards items={otherProjects} count={(item: LibraryItem) => recordingsOf(item.project_id).length}
                  done={(item: LibraryItem) => doneCount(recordingsOf(item.project_id))}
                  onOpen={(item) => { onOpenProject(item.project_id, null, null) }} onReload={retryAll}
                  onMerge={(item) => { openDialog({ kind: 'merge', from: { folderId: null, projectId: item.project_id, name: item.name } }) }} /> : null}
              </div>
            ) : (
              <p className="voz-field-note">{t('organized.empty.start')}</p>
            )}
          </Panel>

          <Panel titleId={id + '-loose'} title={t('organized.loose.title')} description={t('organized.loose.description')}
            actions={
              <>
                {visible.length >= 2 ? <Button size="md" kind="ghost" disabled={uploading} onClick={() => { setError(null); setSuggesting(true) }}>{t('organized.suggest.open')}</Button> : null}
                {onNewTranscription ? <Button size="md" kind="primary" onClick={onNewTranscription}>{t('organized.transcribe.one')}</Button> : null}
              </>
            }>
            {visible.length === 0 ? <p role="status" className="voz-field-note">{t('organized.empty.root')}</p> : null}
            {canDrag && visible.length > 0 ? <p className="voz-organized__drag-hint">{t('organized.drag.hint')}</p> : null}
            {selectionBar}
            {table(t('organized.loose.table'))}
          </Panel>
        </div>
      ) : null}

      {snapshot && folderId !== null ? (
        <div className="voz-organized">
          <Breadcrumb aria-label={t('nav.crumbs')} noTrailingSlash>
            <BreadcrumbItem href="#/" onClick={(event) => { event.preventDefault(); changeFolder(null) }}>{t('work.crumb.home')}</BreadcrumbItem>
            {activeFolder ? pathOf(snapshot.folders, activeFolder.id).map((item) => item.id === activeFolder.id
              ? <BreadcrumbItem key={item.id} isCurrentPage>{item.name}</BreadcrumbItem>
              : <BreadcrumbItem key={item.id} href={'#/f/' + encodeURIComponent(item.id)} onClick={(event) => { event.preventDefault(); changeFolder(item.id) }}>{item.name}</BreadcrumbItem>) : null}
          </Breadcrumb>
          {missingFolder ? (
            <>
              <h1 tabIndex={-1} className="voz-page__title">{t('page.inicio.title')}</h1>
              <Notice kind="warning" title={translateCode('organized.error.', 'folder_not_found', 'organized.error.generic')} action={{ label: t('work.crumb.home'), onClick: () => { changeFolder(null) } }} />
            </>
          ) : null}
          {activeFolder ? (
            <>
              <header className="voz-organized__header">
                <div className="voz-organized__header-text">
                  <h1 tabIndex={-1} className="voz-page__title">{activeFolder.name}</h1>
                  <p className="voz-page__description">
                    {tn('organized.folder.count', visible.length) + (visible.length > 0 ? ' · ' + tn('organized.folder.done', doneCount(visible)) : '')}
                  </p>
                </div>
                <div className="voz-organized__header-actions">
                  {visible.length > 0 ? (
                    <Button size="md" kind="primary" disabled={uploading || pending.length === 0}
                      onClick={() => { setQueueScope({ ids: visible.map((item) => item.media_asset_id), title: t('organized.transcribe.title.all', { name: activeFolder.name }) }) }}>
                      {t('organized.transcribe.all')}
                    </Button>
                  ) : null}
                  <OverflowMenu size="md" flipped aria-label={t('organized.more')} iconDescription={t('organized.more')}>
                    <OverflowMenuItem itemText={t('organized.add.open')} disabled={uploading} onClick={() => { setError(null); setAdding(true) }} />
                    <OverflowMenuItem itemText={t('organized.rename')} disabled={uploading} onClick={() => { openDialog({ kind: 'rename', folder: activeFolder }) }} />
                    <OverflowMenuItem itemText={t('organized.folder.move')} disabled={uploading} onClick={() => { openDialog({ kind: 'moveFolder', folder: activeFolder }) }} />
                    <OverflowMenuItem itemText={t('organized.merge')} disabled={uploading} onClick={() => { openDialog({ kind: 'merge', from: { folderId: activeFolder.id, projectId: activeFolder.upload_project_id, name: activeFolder.name } }) }} />
                    <OverflowMenuItem itemText={t('organized.delete')} disabled={uploading} isDelete hasDivider onClick={() => { openDialog({ kind: 'delete', folder: activeFolder }) }} />
                  </OverflowMenu>
                </div>
              </header>
              {status}
              <section className="voz-organized__subfolders" aria-labelledby={id + '-subfolders'}>
                <div className="voz-organized__subfolders-head">
                  <h2 id={id + '-subfolders'} className="voz-organized__heading">{t('organized.subfolders.title')}</h2>
                  {canHoldSubfolder(snapshot.folders, activeFolder.id)
                    ? <Button size="sm" kind="ghost" renderIcon={Add} disabled={uploading} onClick={() => { openDialog({ kind: 'create', parentId: activeFolder.id }) }}>{t('organized.subfolder.new')}</Button>
                    : <p className="voz-field-note">{t('organized.subfolder.full')}</p>}
                </div>
                {subfolders.length > 0 ? (
                  <div className="voz-organized__folders">
                    {subfolders.map((folder) => {
                      const own = snapshot.recordings.filter((item) => item.folder_id === folder.id)
                      return (
                        <CollectionCard key={folder.id} name={folder.name} count={own.length} done={doneCount(own)}
                          openLabel={t('organized.folder.open', { name: folder.name })}
                          onOpen={() => { changeFolder(folder.id) }} actions={folderActions(folder)} />
                      )
                    })}
                  </div>
                ) : null}
              </section>
              {visible.length > 0 && pending.length === 0 ? <p className="voz-field-note">{t('organized.transcribe.none')}</p> : null}
              {visible.some((item) => trims[item.media_asset_id] !== undefined) ? <p className="voz-field-note">{t('trim.queueNote')}</p> : null}
              {queueScope !== null || visible.some((item) => item.latest_job !== null) ? (
                <Suspense fallback={<Busy description={t('common.loading')} />}>
                  <ProjectQueue key={activeFolder.id} projectId={activeFolder.upload_project_id} modelsVersion={modelsVersion}
                    mediaAssetIds={queueScope?.ids ?? []} startOpen={queueScope !== null} startTitle={queueScope?.title ?? ''}
                    onCloseStart={() => { setQueueScope(null); setSelected([]) }}
                    onOpenJob={(jobId) => { onOpenJob(jobId, folderId) }} onChanged={() => { void reload() }} />
                </Suspense>
              ) : null}
              {visible.length === 0 ? <p role="status" className="voz-field-note">{t('organized.empty.folder')}</p> : null}
              {selectionBar}
              {table(t('organized.recordings.table', { name: activeFolder.name }))}
              <section className="voz-organized__upload-area" aria-labelledby={id + '-upload'}>
                <h2 id={id + '-upload'} className="voz-organized__heading">{t('organized.upload.title')}</h2>
                <div className="voz-dropzone">
                  <FileUploaderDropContainer labelText={t('project.drop')} multiple disabled={uploading} onAddFiles={(_event, { addedFiles }) => { void importFiles(addedFiles, activeFolder) }} />
                  <p className="voz-field-note">{t('import.formats')}</p>
                </div>
                {uploadRows.map((row, index) => row.folderId !== folderId ? null : (
                  <div key={index} className="voz-organized__upload">
                    {row.status === 'failed' ? <Notice kind="error" title={t('organized.upload.failed', { name: row.name })} {...(row.detail ? { subtitle: row.detail } : {})} /> : null}
                    {row.status === 'unconfirmed' ? <Notice kind="error" title={t('organized.upload.unconfirmed', { name: row.name })} /> : null}
                    {row.status === 'uploading' || row.status === 'done' ? <ProgressBar label={row.name} value={Math.round(row.fraction * 100)} max={100} status={row.status === 'done' ? 'finished' : 'active'} helperText={row.status === 'done' ? t('organized.upload.done', { name: row.name }) : t('project.upload.progress', { pct: Math.round(row.fraction * 100) })} /> : null}
                  </div>
                ))}
              </section>
            </>
          ) : null}
        </div>
      ) : null}

      {dialog ? (
        <Modal open size="sm" danger={dialog.kind === 'delete'} closeButtonLabel={t('common.close')}
          modalHeading={dialog.kind === 'delete' ? t('organized.delete.title', { name: dialog.folder.name }) : dialog.kind === 'merge' ? t('organized.merge.title', { name: dialog.from.name }) : dialog.kind === 'moveFolder' ? t('organized.folder.move.title', { name: dialog.folder.name }) : t(dialog.kind === 'create' ? (dialog.parentId ? 'organized.subfolder.new' : 'organized.new') : 'organized.rename')}
          primaryButtonText={t(dialog.kind === 'delete' ? 'organized.delete.confirm' : dialog.kind === 'merge' ? 'organized.merge.confirm' : dialog.kind === 'moveFolder' ? 'organized.folder.move.confirm' : dialog.kind === 'create' ? 'organized.create' : 'lib.rename.save')}
          secondaryButtonText={t('common.cancel')} primaryButtonDisabled={busy || (dialog.kind === 'merge' || dialog.kind === 'moveFolder' ? mergeTarget === '' : dialog.kind === 'delete' ? hasSubfolders(dialog.folder) : invalidName)}
          onRequestClose={() => { if (!busyRef.current) { setDialog(null); setError(null) } }}
          onRequestSubmit={() => { submit(dialog) }}>
          {dialog.kind === 'merge' ? <>
            <p>{t('organized.merge.body', { name: dialog.from.name })}</p>
            <Select id={id + '-merge'} labelText={t('organized.merge.target')} value={mergeTarget} onChange={(event) => { setMergeTarget(event.target.value) }}>
              <SelectItem value="" text={t('organized.destination')} />
              {destinations(dialog.from.folderId, dialog.from.projectId).map((item) => <SelectItem key={item.value} value={item.value} text={item.name} />)}
            </Select>
          </> : dialog.kind === 'moveFolder' ? <>
            <p>{t('organized.folder.move.body')}</p>
            {dialog.folder.parent_id === null && moveTargets(snapshot?.folders ?? [], dialog.folder.id).length === 0
              ? <p className="voz-field-note">{t('organized.folder.move.none')}</p>
              : <Select id={id + '-move-folder'} labelText={t('organized.folder.move.target')} value={mergeTarget} onChange={(event) => { setMergeTarget(event.target.value) }}>
                <SelectItem value="" text={t('organized.destination')} />
                {dialog.folder.parent_id !== null ? <SelectItem value={TOP} text={t('organized.folder.move.top')} /> : null}
                {moveTargets(snapshot?.folders ?? [], dialog.folder.id).map((item) => <SelectItem key={item.id} value={item.id} text={pathName(snapshot?.folders ?? [], item.id)} />)}
              </Select>}
          </> : dialog.kind === 'delete' ? <p>{t(hasSubfolders(dialog.folder) ? 'organized.delete.blocked' : 'organized.delete.body')}</p>
              : <TextInput id={id + '-name'} labelText={t('lib.rename.label')} value={name} maxLength={200} data-modal-primary-focus onChange={(event) => { setName(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (!invalidName) submit(dialog) } }} />}
          {errorNotice(false)}
        </Modal>
      ) : null}
      {adding && snapshot && activeFolder ? (
        <Suspense fallback={<Busy description={t('common.loading')} />}>
          <AddExistingDialog folder={activeFolder} folders={snapshot.folders} recordings={snapshot.recordings} busy={busy}
            notice={errorNotice(false)} onConfirm={(ids) => { addExisting(ids, activeFolder) }}
            onClose={() => { if (!busyRef.current) { setAdding(false); setError(null) } }} />
        </Suspense>
      ) : null}
      {suggesting && snapshot && folderId === null ? (
        <Suspense fallback={<Busy description={t('common.loading')} />}>
          <SuggestGroups recordings={visible} folders={snapshot.folders} busy={busy} notice={errorNotice(false)}
            onAccept={acceptSuggestion} onClose={() => { if (!busyRef.current) { setSuggesting(false); setError(null) } }} />
        </Suspense>
      ) : null}
      {exportIds !== null ? (
        <Suspense fallback={<Busy description={t('common.loading')} />}>
          <ExportModal
            transcriptIds={exportIds}
            folderName={activeFolder?.name ?? null}
            onClose={() => { setExportIds(null) }}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
