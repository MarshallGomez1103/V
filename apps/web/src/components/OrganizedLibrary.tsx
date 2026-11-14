import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react'
import { Breadcrumb, BreadcrumbItem, Button, Checkbox, FileUploaderDropContainer, Modal, ProgressBar, Select, SelectItem, Tag, TextInput } from '@carbon/react'
import { Add, Cut, Draggable, Folder } from '@carbon/icons-react'

import { adoptProject, assignLibraryFolder, deleteLibraryFolder, fetchOrganizedLibrary, mergeLibraryFolders, OrganizedLibraryError, saveLibraryFolder, type LibraryFolder, type OrganizedSnapshot } from '../api/organizedLibrary'
import { describeUploadError, uploadMedia, UploadError } from '../api/media'
import { PROCESSABLE_STATES, type JobState } from '../api/jobs'
import type { LibraryState } from '../hooks/useLibrary'
import { translateCode, useI18n } from '../i18n/i18n'
import { importedFromRecording } from '../lib/recordingImport'
import { formatTrimTime, type TrimRange } from '../lib/trimRange'
import { Busy } from './Busy'
import type { ImportResult } from './NewProjectCard'
import { Notice } from './Notice'
import { Panel } from './Panel'
import { ProjectCards } from './ProjectCards'
import './OrganizedLibrary.scss'

const AddExistingDialog = lazy(() => import('./AddExistingDialog').then((m) => ({ default: m.AddExistingDialog })))
const SuggestGroups = lazy(() => import('./SuggestGroups').then((m) => ({ default: m.SuggestGroups })))

// Custom drag payload: the ids of the recordings being moved (JSON string array).
const RECORDINGS_TYPE = 'application/x-voz-recordings'
// Select value that opens the "new project" dialog instead of naming a destination.
const NEW_PROJECT = 'new'
// Select values for older projects (not folders yet) start with this prefix, then the project id.
const OLDER = 'p:'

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
  /** Opens the trim screen for a recording that is already in the library (no import). */
  onTrim?: (imported: ImportResult) => void
  /** Range chosen per recording id; shown on its row. */
  trims?: Record<string, TrimRange>
}
function stateTag(state: JobState): 'green' | 'red' | 'blue' | 'gray' {
  if (state === 'COMPLETED') return 'green'
  if (state === 'FAILED') return 'red'
  return PROCESSABLE_STATES.has(state) ? 'blue' : 'gray'
}

// A merge source is a library project (folderId) or an older project that becomes one first (projectId).
type Dialog = { kind: 'create'; moveIds?: string[] } | { kind: 'rename'; folder: LibraryFolder } | { kind: 'delete'; folder: LibraryFolder } | { kind: 'merge'; from: { folderId: string | null; projectId: string; name: string } }

export function OrganizedLibrary({ active = true, onOpenJob, onOpenProject, initialFolderId = null, folderId: controlledFolderId, onNavigateFolder, onUploadingChange, projects, onReloadProjects, onTrim, trims = {} }: Props) {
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
  const [dropFolder, setDropFolder] = useState<string | null>(null)
  const [addingFolder, setAddingFolder] = useState(initialFolderId)
  const [dragging, setDragging] = useState(false)
  const uploadRunning = useRef(false)
  const [uploadRows, setUploadRows] = useState<{ folderId: string; name: string; status: 'uploading' | 'done' | 'failed' | 'unconfirmed'; fraction: number; detail?: string }[]>([])
  const [seenActive, setSeenActive] = useState(active)
  const folderIdRef = useRef(folderId)
  // The folder can also change from the browser history (not through changeFolder), and the screen stays mounted while hidden: no dialog follows either.
  if (addingFolder !== folderId) { setAddingFolder(folderId); setAdding(false); setSuggesting(false); setDialog(null) }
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
      setError(caught instanceof OrganizedLibraryError ? caught.code : 'generic')
    } finally { busyRef.current = false; setBusy(false) }
  }
  const importFiles = async (files: File[], folder: LibraryFolder) => {
    if (uploadRunning.current || files.length === 0) return
    uploadRunning.current = true
    setUploading(true)
    setUploadRows([])
    for (const file of files) {
      setUploadRows((rows) => [...rows, { folderId: folder.id, name: file.name, status: 'uploading', fraction: 0 }])
      const patch = (change: Partial<(typeof uploadRows)[number]>) => {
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
  // Only recordings still on screen are moved: a stale selection must not make the whole batch fail.
  const chosen = selected.filter((value) => visible.some((item) => item.media_asset_id === value))
  const allChosen = visible.length > 0 && chosen.length === visible.length
  // Folder projects own a physical project; every other project is listed as its own card.
  // A project whose audios are all organized elsewhere (merged away) has nothing left to show.
  const otherProjects = snapshot !== null && projects?.phase === 'ready' ? projects.items.filter((item) => {
    if (snapshot.folders.some((folder) => folder.upload_project_id === item.project_id)) return false
    const own = snapshot.recordings.filter((recording) => recording.project_id === item.project_id)
    return own.length === 0 || own.some((recording) => recording.folder_id === null)
  }) : []
  // Everything audios or projects can go into: library projects, then the older projects Home draws as cards.
  const destinations = (exceptFolder: string | null, exceptProject: string | null) => [
    ...(snapshot?.folders ?? []).filter((item) => item.id !== exceptFolder).map((item) => ({ value: item.id, name: item.name })),
    ...otherProjects.filter((item) => item.project_id !== exceptProject).map((item) => ({ value: OLDER + item.project_id, name: item.name })),
  ]
  // An older project becomes a library project (same project, nothing copied) the moment it is used as a destination.
  const folderOf = async (value: string) => value.startsWith(OLDER) ? (await adoptProject(value.slice(OLDER.length))).id : value
  const projectsFailed = projects?.phase === 'error' ? projects.message : undefined
  const missingFolder = snapshot !== null && folderId !== null && activeFolder === undefined
  // One alert at a time: while a dialog is on screen the error shows inside it (without Retry, which would not repeat its action).
  const dialogOpen = dialog !== null || (adding && snapshot !== null && activeFolder !== undefined) || (suggesting && snapshot !== null && folderId === null)
  const retryAll = () => { void reload(); onReloadProjects?.() }
  const errorNotice = (retry: boolean) => error
    ? <Notice kind="error" title={t('organized.error')} subtitle={translateCode('organized.error.', error, 'organized.error.generic')} {...(retry ? { action: { label: t('common.retry'), onClick: retryAll } } : {})} />
    : retry && projectsFailed !== undefined
      ? <Notice kind="error" title={t('lib.error.title')} subtitle={projectsFailed ?? t('recent.error.generic')} action={{ label: t('common.retry'), onClick: retryAll }} />
      : null
  const invalidName = name.trim().length < 1 || name.trim().length > 200

  const submit = (current: Dialog) => {
    if (current.kind === 'merge') {
      if (mergeTarget === '') return
      const { from } = current
      const targetName = destinations(from.folderId, from.projectId).find((item) => item.value === mergeTarget)?.name ?? ''
      void perform(async () => {
        const source = from.folderId ?? (await adoptProject(from.projectId)).id
        await mergeLibraryFolders(source, await folderOf(mergeTarget))
      }, () => { changeFolder(null); setDialog(null); setMoved(t('organized.merged', { from: from.name, to: targetName })); onReloadProjects?.() })
    } else if (current.kind === 'delete') {
      void perform(() => deleteLibraryFolder(current.folder.id), () => { setDialog(null); changeFolder(null); onReloadProjects?.() })
    } else if (!invalidName && current.kind === 'create' && current.moveIds) {
      // "Nuevo proyecto…" from the Move menu: create the project and move the ticked audios in one action.
      const { moveIds } = current
      const projectName = name.trim()
      void acceptSuggestion(projectName, moveIds).then((ok) => { if (ok) { setDialog(null); setSelected([]); setMoved(tn('organized.moved', moveIds.length, { name: projectName })) } })
    } else if (!invalidName) {
      void perform(async () => {
        const folder = await saveLibraryFolder(name.trim(), current.kind === 'rename' ? current.folder.id : undefined)
        // The list must already know the new folder before it is opened.
        if (current.kind === 'create') { await reload(); changeFolder(folder.id) }
      }, () => { setDialog(null) })
    }
  }

  // Existing recordings are assigned by id (never copied); the dialog stays open if the assignment fails.
  const addExisting = (ids: string[], target: LibraryFolder) => {
    void perform(() => assignLibraryFolder(ids, target.id), () => { setAdding(false); setMoved(tn('organized.added', ids.length, { name: target.name })) })
  }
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

  return (
    <div {...dropProps} className={dragging ? 'voz-organized__area voz-organized__area--drag' : 'voz-organized__area'}>
    {dragging && activeFolder ? <p className="voz-organized__drop-hint" aria-hidden="true">{t('organized.drop.hint', { name: activeFolder.name })}</p> : null}
    <Panel titleId="organized-title" title={t('organized.title')} description={t('organized.description')}
      actions={<Button disabled={uploading} renderIcon={Add} onClick={() => { openDialog({ kind: 'create' }) }}>{t('organized.new')}</Button>}>
      <Breadcrumb aria-label={t('nav.crumbs')} noTrailingSlash>
        <BreadcrumbItem href="#/" onClick={(event) => { event.preventDefault(); changeFolder(null) }} isCurrentPage={folderId === null}>{t('work.crumb.home')}</BreadcrumbItem>
        {activeFolder ? <BreadcrumbItem isCurrentPage>{activeFolder.name}</BreadcrumbItem> : null}
      </Breadcrumb>
      {dialogOpen ? null : errorNotice(true)}
      {!snapshot && !error ? <Busy description={t('lib.loading')} /> : null}
      {snapshot && folderId === null && (snapshot.folders.length > 0 || otherProjects.length > 0) ? (
        <>
          <h3 className="voz-organized__heading">{t('organized.folders.title')}</h3>
          <div className="voz-organized__folders">
            {snapshot.folders.map((folder) => (
              <button type="button" className={dropFolder === folder.id ? 'voz-organized__folder voz-organized__folder--target' : 'voz-organized__folder'} key={folder.id} aria-label={t('organized.folder.open', { name: folder.name })} onClick={() => { changeFolder(folder.id) }}
                onDragOver={(event) => { if (carriesRecordings(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropFolder(folder.id) } }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropFolder((current) => current === folder.id ? null : current) }}
                onDrop={(event) => { dropRecordings(event, folder) }}>
                <Folder size={32} aria-hidden="true" />
                <span className="voz-organized__folder-name">{folder.name}</span>
                <span className="voz-organized__folder-count">{tn('organized.folder.count', snapshot.recordings.filter((item) => item.folder_id === folder.id).length)}</span>
              </button>
            ))}
            {/* Hidden screens keep their state; unmounting the cards closes their rename/delete dialogs with the view. */}
            {active ? <ProjectCards items={otherProjects} count={(item) => snapshot.recordings.filter((recording) => recording.project_id === item.project_id).length}
              onOpen={(item) => { onOpenProject(item.project_id, null, null) }} onReload={retryAll}
              onMerge={(item) => { openDialog({ kind: 'merge', from: { folderId: null, projectId: item.project_id, name: item.name } }) }} /> : null}
          </div>
        </>
      ) : null}
      {snapshot && activeFolder ? (
        <div className="voz-organized__toolbar">
          <Button disabled={uploading} kind="secondary" onClick={() => { setError(null); setAdding(true) }}>{t('organized.add.open')}</Button>
          <Button disabled={uploading} kind="tertiary" onClick={() => { openDialog({ kind: 'rename', folder: activeFolder }) }}>{t('organized.rename')}</Button>
          <Button disabled={uploading} kind="tertiary" onClick={() => { openDialog({ kind: 'merge', from: { folderId: activeFolder.id, projectId: activeFolder.upload_project_id, name: activeFolder.name } }) }}>{t('organized.merge')}</Button>
          <Button disabled={uploading} kind="danger--tertiary" onClick={() => { openDialog({ kind: 'delete', folder: activeFolder }) }}>{t('organized.delete')}</Button>
        </div>
      ) : null}
      {activeFolder ? (
        <div className="voz-dropzone">
          <FileUploaderDropContainer labelText={t('project.drop')} multiple disabled={uploading} onAddFiles={(_event, { addedFiles }) => { void importFiles(addedFiles, activeFolder) }} />
          <p className="voz-field-note">{t('import.formats')}</p>
        </div>
      ) : null}
      {uploadRows.map((row, index) => row.folderId !== folderId ? null : (
        <div key={index} className="voz-organized__upload">
          {row.status === 'failed' ? <Notice kind="error" title={t('organized.upload.failed', { name: row.name })} {...(row.detail ? { subtitle: row.detail } : {})} /> : null}
          {row.status === 'unconfirmed' ? <Notice kind="error" title={t('organized.upload.unconfirmed', { name: row.name })} /> : null}
          {row.status === 'uploading' || row.status === 'done' ? <ProgressBar label={row.name} value={Math.round(row.fraction * 100)} max={100} status={row.status === 'done' ? 'finished' : 'active'} helperText={row.status === 'done' ? t('organized.upload.done', { name: row.name }) : t('project.upload.progress', { pct: Math.round(row.fraction * 100) })} /> : null}
        </div>
      ))}
      {missingFolder ? <Notice kind="warning" title={translateCode('organized.error.', 'folder_not_found', 'organized.error.generic')} action={{ label: t('work.crumb.home'), onClick: () => { changeFolder(null) } }} /> : null}
      {snapshot && !missingFolder && visible.length === 0 ? <p role="status">{t(folderId === null ? 'organized.empty.root' : 'organized.empty.folder')}</p> : null}
      {snapshot && folderId === null && snapshot.folders.length === 0 && otherProjects.length === 0 && visible.length === 0 ? <p>{t('organized.empty.start')}</p> : null}
      {moved ? <p role="status" tabIndex={-1} ref={movedRef}>{moved}</p> : null}
      {snapshot && folderId === null && visible.length > 0 ? <h3 className="voz-organized__heading">{t('organized.loose.title')}</h3> : null}
      {canDrag && visible.length > 0 ? <p className="voz-organized__drag-hint">{t('organized.drag.hint')}</p> : null}
      {visible.length > 0 ? (
        <div className="voz-organized__toolbar">
          <Checkbox id={id + '-all'} labelText={t('organized.select_all')} checked={allChosen} indeterminate={chosen.length > 0 && !allChosen} onChange={() => { setSelected(allChosen ? [] : visible.map((item) => item.media_asset_id)) }} />
          {folderId === null && visible.length >= 2 ? <Button disabled={uploading} kind="tertiary" onClick={() => { setError(null); setSuggesting(true) }}>{t('organized.suggest.open')}</Button> : null}
          {chosen.length > 0 ? <>
          <span role="status">{tn('organized.selected', chosen.length)}</span>
          <Select id={id + '-destination'} labelText={t('organized.move.to')} value={destination} onChange={(event) => { if (event.target.value === NEW_PROJECT) openDialog({ kind: 'create', moveIds: chosen }); else setDestination(event.target.value) }}>
            <SelectItem value="" text={t('organized.destination')} />
            <SelectItem value={NEW_PROJECT} text={t('organized.destination.new')} />
            {folderId !== null ? <SelectItem value="root" text={t('organized.root')} /> : null}
            {destinations(folderId, null).map((item) => <SelectItem key={item.value} value={item.value} text={item.name} />)}
          </Select>
          <Button disabled={!destination || busy} onClick={() => { const target = destination === 'root' ? null : destination; const label = target === null ? t('organized.root') : (destinations(null, null).find((item) => item.value === target)?.name ?? ''); void perform(async () => { await assignLibraryFolder(chosen, target === null ? null : await folderOf(target)) }, () => { setSelected([]); setDestination(''); setMoved(tn('organized.moved', chosen.length, { name: label })) }) }}>{t('organized.move')}</Button>
          </> : null}
        </div>
      ) : null}
      {visible.some((item) => !item.latest_job) ? <p id={id + '-scope'} className="voz-field-note">{t('organized.project.scope')}</p> : null}
      {onTrim && visible.some((item) => trims[item.media_asset_id] !== undefined) ? <p className="voz-field-note">{t('trim.queueNote')}</p> : null}
      {visible.map((item) => (
        <div className="voz-organized__recording" key={item.media_asset_id} {...(canDrag ? { draggable: true, onDragStart: (event: DragEvent) => { startDrag(event, item.media_asset_id) }, onDragEnd: () => { setDropFolder(null) } } : {})}>
          {canDrag ? <Draggable size={16} aria-hidden="true" /> : null}
          <Checkbox id={id + '-' + item.media_asset_id} labelText={t('organized.select', { name: item.filename })} hideLabel checked={selected.includes(item.media_asset_id)} onChange={(_event, { checked }) => { setSelected((current) => checked ? [...current, item.media_asset_id] : current.filter((value) => value !== item.media_asset_id)) }} />
          <div className="voz-organized__recording-name">{item.filename}{trims[item.media_asset_id] ? <Tag type="outline" size="md">{t('trim.row', { start: formatTrimTime(trims[item.media_asset_id]!.startMs), end: formatTrimTime(trims[item.media_asset_id]!.endMs) })}</Tag> : null}</div>
          {item.latest_job ? <Tag type={stateTag(item.latest_job.state)}>{t(`job.state.${item.latest_job.state}`)}</Tag> : <Tag type="gray">{t('lib.state.none')}</Tag>}
          {item.latest_job ? <Button kind="tertiary" size="sm" aria-label={t('organized.open.job', { name: item.filename })} onClick={() => { if (item.latest_job) onOpenJob(item.latest_job.id, folderId) }}>{t('lib.open.transcript')}</Button> : null}
          {!item.latest_job ? <Button kind="ghost" size="sm" aria-describedby={id + '-scope'} aria-label={t('organized.open.project', { name: item.filename })} onClick={() => { onOpenProject(item.project_id, folderId, activeFolder?.name ?? null) }}>{t('organized.open.queue')}</Button> : null}
          {onTrim ? <Button kind="ghost" size="sm" renderIcon={Cut} aria-label={t('trim.open.named', { name: item.filename })} onClick={() => { onTrim(importedFromRecording(item, { id: item.project_id, name: item.project_name })) }}>{t('trim.open')}</Button> : null}
        </div>
      ))}
      {dialog ? (
        <Modal open size="sm" danger={dialog.kind === 'delete'} closeButtonLabel={t('common.close')}
          modalHeading={dialog.kind === 'delete' ? t('organized.delete.title', { name: dialog.folder.name }) : dialog.kind === 'merge' ? t('organized.merge.title', { name: dialog.from.name }) : t(dialog.kind === 'create' ? 'organized.new' : 'organized.rename')}
          primaryButtonText={t(dialog.kind === 'delete' ? 'organized.delete.confirm' : dialog.kind === 'merge' ? 'organized.merge.confirm' : dialog.kind === 'create' ? 'organized.create' : 'lib.rename.save')}
          secondaryButtonText={t('common.cancel')} primaryButtonDisabled={busy || (dialog.kind === 'merge' ? mergeTarget === '' : dialog.kind !== 'delete' && invalidName)}
          onRequestClose={() => { if (!busyRef.current) { setDialog(null); setError(null) } }}
          onRequestSubmit={() => { submit(dialog) }}>
          {dialog.kind === 'merge' ? <>
            <p>{t('organized.merge.body', { name: dialog.from.name })}</p>
            <Select id={id + '-merge'} labelText={t('organized.merge.target')} value={mergeTarget} onChange={(event) => { setMergeTarget(event.target.value) }}>
              <SelectItem value="" text={t('organized.destination')} />
              {destinations(dialog.from.folderId, dialog.from.projectId).map((item) => <SelectItem key={item.value} value={item.value} text={item.name} />)}
            </Select>
          </> : dialog.kind === 'delete' ? <p>{t('organized.delete.body')}</p> : <TextInput id={id + '-name'} labelText={t('lib.rename.label')} value={name} maxLength={200} data-modal-primary-focus onChange={(event) => { setName(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (!invalidName) submit(dialog) } }} />}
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
    </Panel>
    </div>
  )
}
