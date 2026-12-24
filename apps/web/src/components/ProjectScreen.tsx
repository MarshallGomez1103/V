import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { Breadcrumb, BreadcrumbItem, Button, Column, FileUploaderDropContainer, Grid, ProgressBar } from '@carbon/react'

import { isAbortError } from '../api/errors'
import { describeUploadError, uploadMedia, UploadError } from '../api/media'
import { describeProjectError, listProjects, ProjectError } from '../api/projects'
import { fetchRecordings, type Recording } from '../api/recordings'
import { useI18n } from '../i18n/i18n'
import { importedFromRecording } from '../lib/recordingImport'
import type { TrimRange } from '../lib/trimRange'
import { Busy } from './Busy'
import type { ImportResult } from './NewProjectCard'
import { Notice } from './Notice'
import { ProjectQueue } from './ProjectQueue'
import './OrganizedLibrary.scss'
import { RecordingTable } from './RecordingTable'
import { needsTranscription, type RecordingRow } from './recordingRow'
import './ProjectScreen.scss'

export interface ProjectScreenProps {
  projectId: string
  folderId?: string | null
  /** Name of the folder the project was opened from; the breadcrumb falls back to a generic label. */
  folderName?: string | null
  /** Cambia cuando se instala o quita un modelo: refresca las opciones de motor de la cola. */
  modelsVersion?: number
  onOpenJob: (jobId: string) => void
  /** Opens the screen that transcribes one of this project's recordings (engine, range, speakers; no import). */
  onTranscribe?: (imported: ImportResult) => void
  /** Range chosen per recording id; shown on its row. */
  trims?: Record<string, TrimRange>
  /** True while files are waiting or uploading, so the shell can refuse to close the server. */
  onUploadingChange?: (active: boolean) => void
}

interface Upload {
  id: number
  name: string
  status: 'waiting' | 'uploading' | 'done' | 'error'
  fraction: number
  message?: string
}

type Recordings =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; items: Recording[] }

/**
 * @deprecated Unmounted: `#/p/<id>` adopts the project into a folder and redirects to `#/f/<folderId>`.
 *
 * Pantalla de un proyecto anterior a la biblioteca: la misma forma que un proyecto de la biblioteca
 * (título y «Transcribir todos», tabla de audios, cola, subida al final).
 */
export function ProjectScreen({ projectId, folderId, folderName, modelsVersion = 0, onOpenJob, onUploadingChange, onTranscribe, trims = {} }: ProjectScreenProps) {
  const { t, tn } = useI18n()
  const [project, setProject] = useState<{ id: string; name: string } | null>(null)
  const [recordings, setRecordings] = useState<Recordings>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [dragging, setDragging] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  // Audios the next queue will transcribe; null while its start panel is closed.
  const [queueScope, setQueueScope] = useState<{ ids: string[]; title: string } | null>(null)

  const queue = useRef<{ id: number; file: File }[]>([])
  const running = useRef(false)
  const lastId = useRef(0)
  const unmounted = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    unmounted.current = controller
    return () => {
      controller.abort()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void listProjects(controller.signal)
      .then((projects) => {
        const match = projects.find((candidate) => candidate.id === projectId)
        setProject(match ? { id: match.id, name: match.name } : null)
      })
      .catch(() => { /* The recordings remain usable if the name cannot be loaded. */ })
    return () => { controller.abort() }
  }, [projectId])

  useEffect(() => {
    const controller = new AbortController()
    void fetchRecordings(projectId, controller.signal)
      .then((items) => {
        setRecordings({ phase: 'ready', items })
        // Las subidas terminadas ya están en la tabla.
        setUploads((list) => list.filter((upload) => upload.status !== 'done'))
      })
      .catch((error: unknown) => {
        if (!isAbortError(error)) {
          setRecordings({
            phase: 'error',
            message: error instanceof ProjectError ? error.message : describeProjectError('generic'),
          })
        }
      })
    return () => {
      controller.abort()
    }
  }, [projectId, attempt])

  const reload = useCallback(() => {
    setRecordings((current) => (current.phase === 'error' ? { phase: 'loading' } : current))
    setAttempt((current) => current + 1)
  }, [])

  const patch = useCallback((id: number, change: Partial<Upload>) => {
    setUploads((list) => list.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)))
  }, [])

  // Un solo archivo a la vez; un error se anota en su fila y la cola sigue.
  const drain = useCallback(async () => {
    const signal = unmounted.current?.signal
    if (running.current || !signal) {
      return
    }
    running.current = true
    try {
      for (let next = queue.current.shift(); next; next = queue.current.shift()) {
        patch(next.id, { status: 'uploading' })
        try {
          await uploadMedia(projectId, next.file, {
            signal,
            onProgress: (fraction) => {
              patch(next.id, { fraction })
            },
          })
          patch(next.id, { status: 'done', fraction: 1 })
        } catch (error: unknown) {
          if (signal.aborted) {
            return
          }
          patch(next.id, {
            status: 'error',
            message:
              error instanceof UploadError ? describeUploadError(error.code) : describeUploadError('generic'),
          })
        }
      }
    } finally {
      running.current = false
    }
    reload()
  }, [patch, projectId, reload])

  const addFiles = (files: File[]) => {
    if (files.length === 0) {
      return
    }
    const added = files.map((file) => ({ id: ++lastId.current, file }))
    queue.current.push(...added)
    const rows = added.map(({ id, file }): Upload => ({ id, name: file.name, status: 'waiting', fraction: 0 }))
    // Con la cola parada, los avisos de la tanda anterior se descartan.
    setUploads((list) => (running.current ? [...list, ...rows] : rows))
    void drain()
  }

  const uploadingNow = uploads.some((upload) => upload.status === 'waiting' || upload.status === 'uploading')
  useEffect(() => {
    onUploadingChange?.(uploadingNow)
    return () => { onUploadingChange?.(false) }
  }, [uploadingNow, onUploadingChange])

  const projectName = project?.id === projectId ? project.name : null
  const items = recordings.phase === 'ready' ? recordings.items : []
  const title = projectName ?? t('project.title')
  const rows: RecordingRow[] = items.map((item) => ({ ...item, project_id: projectId, project_name: title }))
  const chosen = selected.filter((value) => items.some((item) => item.media_asset_id === value))
  const pending = rows.filter(needsTranscription)
  const done = rows.filter((row) => row.latest_job?.state === 'COMPLETED').length

  // Native drag and drop over the whole page; Carbon's inner zone stops its own drop events, so nothing is queued twice.
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (!Array.from(event.dataTransfer.types).includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDragging(true)
    },
    onDragLeaveCapture: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    },
    onDropCapture: () => { setDragging(false) },
    onDrop: (event: DragEvent) => {
      if (event.dataTransfer.files.length === 0) return
      event.preventDefault()
      addFiles(Array.from(event.dataTransfer.files))
    },
  }

  return (
    <Grid narrow className="voz-grid">
      <Column sm={4} md={8} lg={16} {...dropProps} {...(dragging ? { className: 'voz-project__area--drag' } : {})}>
        {dragging ? <p className="voz-project__drop-hint" aria-hidden="true">{t('project.drop.hint')}</p> : null}
        <div className="voz-project">
          <Breadcrumb aria-label={t('nav.crumbs')} noTrailingSlash>
            <BreadcrumbItem href="#/">{t('work.crumb.home')}</BreadcrumbItem>
            {folderId ? <BreadcrumbItem href={'#/f/' + encodeURIComponent(folderId)}>{folderName ?? t('project.returnFolder')}</BreadcrumbItem> : null}
            <BreadcrumbItem isCurrentPage>{title}</BreadcrumbItem>
          </Breadcrumb>
          <header className="voz-project__header">
            <div className="voz-project__header-text">
              <h1 tabIndex={-1} className="voz-page__title">{title}</h1>
              <p className="voz-page__description">
                {recordings.phase === 'ready'
                  ? tn('project.count', items.length) + (items.length > 0 ? ' · ' + tn('organized.folder.done', done) : '')
                  : t('project.description')}
              </p>
            </div>
            {items.length > 0 ? (
              <Button
                size="md"
                kind="primary"
                disabled={pending.length === 0}
                onClick={() => { setQueueScope({ ids: items.map((item) => item.media_asset_id), title: t('organized.transcribe.title.all', { name: title }) }) }}
              >
                {t('organized.transcribe.all')}
              </Button>
            ) : null}
          </header>

          {recordings.phase === 'loading' ? <Busy description={t('lib.loading')} /> : null}
          {recordings.phase === 'error' ? (
            <Notice
              kind="error"
              title={t('project.error.title')}
              subtitle={recordings.message}
              action={{ label: t('common.retry'), onClick: reload }}
            />
          ) : null}
          {recordings.phase === 'ready' && items.length === 0 ? (
            <p className="voz-field-note" role="status">
              {t('project.empty')}
            </p>
          ) : null}
          {items.length > 0 && pending.length === 0 ? <p className="voz-field-note">{t('organized.transcribe.none')}</p> : null}
          {items.some((item) => trims[item.media_asset_id] !== undefined) ? <p className="voz-field-note">{t('trim.queueNote')}</p> : null}

          {items.length > 0 ? (
            <ProjectQueue
              projectId={projectId}
              modelsVersion={modelsVersion}
              onOpenJob={onOpenJob}
              onChanged={reload}
              mediaAssetIds={queueScope?.ids ?? []}
              startOpen={queueScope !== null}
              startTitle={queueScope?.title ?? ''}
              onCloseStart={() => { setQueueScope(null); setSelected([]) }}
            />
          ) : null}

          {chosen.length > 0 ? (
            <div className="voz-organized__selection" role="group" aria-label={t('organized.selection')}>
              <span role="status" className="voz-organized__selection-count">{tn('organized.selected', chosen.length)}</span>
              <Button size="md" kind="primary" onClick={() => { setQueueScope({ ids: chosen, title: tn('organized.transcribe.title.selected', chosen.length) }) }}>
                {tn('organized.transcribe.selected', chosen.length)}
              </Button>
              <Button size="md" kind="ghost" onClick={() => { setSelected([]) }}>{t('organized.clear')}</Button>
            </div>
          ) : null}
          {rows.length > 0 ? (
            <RecordingTable
              label={t('project.recordings.table')}
              rows={rows}
              selected={chosen}
              onSelectionChange={setSelected}
              trims={trims}
              onOpenJob={onOpenJob}
              {...(onTranscribe ? { onTranscribe: (row: RecordingRow) => { onTranscribe(importedFromRecording(row, { id: projectId, name: title })) } } : {})}
            />
          ) : null}

          <section className="voz-project__upload" aria-labelledby="project-upload-title">
            <h2 id="project-upload-title" className="voz-organized__heading">{t('project.upload.title')}</h2>
            <div className="voz-dropzone">
              <FileUploaderDropContainer
                labelText={t('project.drop')}
                multiple
                onAddFiles={(_event, { addedFiles }) => {
                  addFiles(addedFiles)
                }}
              />
              <p className="voz-field-note">{t('import.formats')}</p>
            </div>

            {uploads.length > 0 ? (
              <ul className="voz-project__uploads">
                {uploads.map((upload) => (
                  <li key={upload.id}>
                    {upload.status === 'error' ? (
                      <Notice
                        kind="error"
                        title={t('project.upload.failed', { name: upload.name })}
                        {...(upload.message ? { subtitle: upload.message } : {})}
                      />
                    ) : (
                      <ProgressBar
                        label={upload.name}
                        value={Math.round(upload.fraction * 100)}
                        max={100}
                        status={upload.status === 'done' ? 'finished' : 'active'}
                        helperText={
                          upload.status === 'waiting'
                            ? t('project.upload.waiting')
                            : upload.status === 'done'
                              ? t('job.stage.state.done')
                              : t('project.upload.progress', { pct: Math.round(upload.fraction * 100) })
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      </Column>
    </Grid>
  )
}
