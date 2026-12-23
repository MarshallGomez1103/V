import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import * as mediaApi from '../api/media'
import type { OrganizedRecording } from '../api/organizedLibrary'
import type { ImportResult } from './NewProjectCard'
import { pickMenuItem } from '../test/menu'
import { OrganizedLibrary } from './OrganizedLibrary'

const folders = [{ id: 'f1', name: 'Clases', upload_project_id: 'p-upload' }]
const recordings: OrganizedRecording[] = [
  { media_asset_id: 'm1', project_id: 'p1', project_name: 'Uno', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, created_at: '2026-11-01', folder_id: null, latest_job: null },
  { media_asset_id: 'm2', project_id: 'p2', project_name: 'Dos', filename: 'dos.wav', media_type: 'audio', duration_ms: 2000, created_at: '2026-11-01', folder_id: null, latest_job: null },
]
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('mueve varios audios sueltos a una carpeta y permite verlos dentro', async () => {
  let current = recordings
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      const body = JSON.parse(init?.body as string) as { media_asset_ids: string[]; folder_id: string | null }
      current = current.map((item) => body.media_asset_ids.includes(item.media_asset_id) ? { ...item, folder_id: body.folder_id } : item)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: current }))
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('uno.wav')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar uno.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'f1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  await waitFor(() => expect(screen.queryByText('uno.wav')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Abrir carpeta Clases' }))
  expect(screen.getByText('uno.wav')).toBeDefined()
  expect(screen.getByText('dos.wav')).toBeDefined()
  const call = fetchMock.mock.calls.find(([url]) => url.endsWith('/folder-assignment'))
  expect(JSON.parse(call?.[1]?.body as string)).toEqual({ media_asset_ids: ['m1', 'm2'], folder_id: 'f1' })
  expect(within(screen.getByRole('navigation', { name: 'Ruta de navegación' })).getByText('Clases')).toBeDefined()
})

it('al eliminar una carpeta devuelve sus audios a la raíz', async () => {
  let currentFolders = folders
  let current: OrganizedRecording[] = [{ ...recordings[0]!, folder_id: 'f1' }]
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders/f1' && init?.method === 'DELETE') {
      currentFolders = []
      current = current.map((item) => ({ ...item, folder_id: null }))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders: currentFolders, recordings: current }))
  })
  vi.stubGlobal('fetch', fetchMock)
  const onReloadProjects = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onReloadProjects={onReloadProjects} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir carpeta Clases' }))
  expect(screen.getByText('uno.wav')).toBeDefined()
  await pickMenuItem('Más acciones de la carpeta', 'Eliminar carpeta')
  const dialog = await screen.findByRole('dialog', { name: 'Eliminar carpeta «Clases»' })
  expect(within(dialog).getByText(/No se borrarán los archivos ni las transcripciones/)).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar carpeta' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Abrir carpeta Clases' })).toBeNull())
  expect(screen.getByText('uno.wav')).toBeDefined()
  // The physical upload project may survive (it held audios): the project list must refresh at once.
  expect(onReloadProjects).toHaveBeenCalledTimes(1)
  expect(fetchMock.mock.calls.filter(([url]) => url.includes('/projects/'))).toHaveLength(0)
})

it('muestra un error si la carpeta ya existe y conserva el formulario', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST'
      ? new Response(JSON.stringify({ detail: { code: 'folder_name_conflict' } }), { status: 409 })
      : json({ folders, recordings }),
  )))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('uno.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Clases' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  expect(await within(dialog).findByText('Ya existe una carpeta con ese nombre.')).toBeDefined()
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Nombre' }).value).toBe('Clases')
})

it('crea un proyecto, lo abre e importa dos audios dentro', async () => {
  let availableFolders: typeof folders = []
  const assignments: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders' && init?.method === 'POST') {
      availableFolders = folders
      return Promise.resolve(json(folders[0]))
    }
    if (url.endsWith('/folder-assignment')) {
      assignments.push(JSON.parse(init?.body as string))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders: availableFolders, recordings: [] }))
  }))
  const upload = vi.spyOn(mediaApi, 'uploadMedia').mockImplementation((_projectId, file) => Promise.resolve({ media_asset_id: 'm-' + file.name, project_id: 'p-upload', filename: file.name, media_type: 'audio', duration_ms: 1000, sha256: 'a' }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('No hay audios sueltos.')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Clases' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  const zone = await screen.findByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { files: [new File(['a'], 'uno.wav'), new File(['b'], 'dos.wav')] } })
  await waitFor(() => expect(assignments).toHaveLength(2))
  expect(upload.mock.calls.map(([projectId]) => projectId)).toEqual(['p-upload', 'p-upload'])
  expect(assignments).toEqual([{ media_asset_ids: ['m-uno.wav'], folder_id: 'f1' }, { media_asset_ids: ['m-dos.wav'], folder_id: 'f1' }])
})

it('avisa si un audio importado no pudo organizarse y queda en la raíz', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response('{}', { status: 500 }) : json({ folders, recordings: [] }),
  )))
  vi.spyOn(mediaApi, 'uploadMedia').mockResolvedValue({ media_asset_id: 'm1', project_id: 'p-upload', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: 'a' })
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir carpeta Clases' }))
  const zone = screen.getByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  expect(await screen.findByText(/No se pudo confirmar que uno.wav quedó en la carpeta/)).toBeDefined()
})

it('devuelve al abrir una transcripción el identificador de la carpeta visible', async () => {
  const onOpenJob = vi.fn()
  const inside: OrganizedRecording = { ...recordings[0]!, folder_id: 'f1', latest_job: { id: 'j1', state: 'COMPLETED' } }
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings: [inside] }))))
  render(<OrganizedLibrary onOpenJob={onOpenJob} onOpenProject={vi.fn()} initialFolderId="f1" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir transcripción de uno.wav' }))
  expect(onOpenJob).toHaveBeenCalledWith('j1', 'f1')
})

it('transcribes every recording of a project, or the ticked ones, through that project and only those recordings', async () => {
  const other: OrganizedRecording = { ...recordings[1]!, folder_id: 'f1' }
  const own: OrganizedRecording = { ...recordings[0]!, folder_id: 'f1', project_id: 'p-upload' }
  const fetchMock = vi.fn((url: string) => Promise.resolve(url.endsWith('/transcription-queue') ? json({ queue: null }) : url === '/api/transcription-options' ? json({ options: [] }) : json({ folders, recordings: [own, other] })))
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  expect(await screen.findByRole('heading', { name: 'Clases', level: 1 })).toBeDefined()
  expect(screen.getByText('2 audios · 0 transcritos')).toBeDefined()
  // No queue panel is offered until the user asks for it; no "open the queue elsewhere" detour either.
  expect(screen.queryByRole('button', { name: 'Empezar' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Abrir cola de / })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Transcribir todos' }))
  expect(await screen.findByText('Transcribir los audios de «Clases»')).toBeDefined()
  // The queue belongs to the project, even for recordings imported elsewhere.
  expect(fetchMock.mock.calls.some(([url]) => url === '/api/projects/p-upload/transcription-queue')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.queryByText('Transcribir los audios de «Clases»')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  fireEvent.click(screen.getByRole('button', { name: 'Transcribir 1 audio' }))
  expect(await screen.findByText('Transcribir 1 audio seleccionado')).toBeDefined()
})

it('offers Transcribir todos only while something is left to transcribe', async () => {
  const done: OrganizedRecording = { ...recordings[0]!, folder_id: 'f1', latest_job: { id: 'j1', state: 'COMPLETED' } }
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/transcription-queue') ? json({ queue: null }) : json({ folders, recordings: [done] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  expect(await screen.findByRole<HTMLButtonElement>('button', { name: 'Transcribir todos' })).toHaveProperty('disabled', true)
  expect(screen.getByText('Todos los audios de esta carpeta ya tienen transcripción.')).toBeDefined()
})

it('impide enviar dos veces una creación mientras espera respuesta', async () => {
  let finish: (response: Response) => void = () => undefined
  const fetchMock = vi.fn((url: string, init?: RequestInit) => init?.method === 'POST'
    ? new Promise<Response>((resolve) => { finish = resolve })
    : Promise.resolve(json({ folders: [], recordings: [] })))
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('No hay audios sueltos.')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Clases' } })
  const create = within(dialog).getByRole('button', { name: 'Crear carpeta' })
  fireEvent.click(create)
  fireEvent.click(create)
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  finish(json(folders[0]))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nueva carpeta' })).toBeNull())
})

it('avisa del avance y protege el cierre de pestaña durante la importación', async () => {
  let finish: (asset: mediaApi.MediaAssetSummary) => void = () => undefined
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response(null, { status: 204 }) : json({ folders, recordings: [] }),
  )))
  const onUploadingChange = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onUploadingChange={onUploadingChange} initialFolderId="f1" />)
  const zone = await screen.findByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  await waitFor(() => expect(onUploadingChange).toHaveBeenLastCalledWith(true))
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  finish({ media_asset_id: 'm1', project_id: 'p-upload', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: 'a' })
  await waitFor(() => expect(onUploadingChange).toHaveBeenLastCalledWith(false))
})

it('actualiza la biblioteca al volver a mostrarla sin desmontarla', async () => {
  let current: OrganizedRecording[] = []
  const fetchMock = vi.fn(() => Promise.resolve(json({ folders, recordings: current })))
  vi.stubGlobal('fetch', fetchMock)
  const { rerender } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active />)
  await screen.findByText('No hay audios sueltos.')
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active={false} />)
  current = recordings
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active />)
  expect(await screen.findByText('uno.wav')).toBeDefined()
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

it('espera al final de una importación antes de actualizar al volver', async () => {
  let finish: (asset: mediaApi.MediaAssetSummary) => void = () => undefined
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  const fetchMock = vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response(null, { status: 204 }) : json({ folders, recordings: [] }),
  ))
  vi.stubGlobal('fetch', fetchMock)
  const { rerender } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" active />)
  const zone = await screen.findByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" active={false} />)
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" active />)
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/library/organized')).toHaveLength(1)
  finish({ media_asset_id: 'm1', project_id: 'p-upload', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: 'a' })
  await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === '/api/library/organized')).toHaveLength(2))
})

it('descarta una consulta que termina después de ocultar la biblioteca', async () => {
  let finish: (response: Response) => void = () => undefined
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve })))
  const { rerender } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active />)
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active={false} />)
  finish(json({ folders, recordings }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(screen.queryByText('uno.wav')).toBeNull()
})

it('muestra el estado de cada transcripción junto al audio', async () => {
  const transcribed: OrganizedRecording = { ...recordings[0]!, latest_job: { id: 'j1', state: 'COMPLETED' } }
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings: [transcribed] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  expect(await screen.findByText('Transcripción completada')).toBeDefined()
})

it('submits the folder name with Enter exactly once', async () => {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'POST' ? json(folders[0]) : json({ folders: [], recordings: [] }),
  ))
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByRole('status')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  const input = within(dialog).getByRole('textbox', { name: 'Nombre' })
  fireEvent.change(input, { target: { value: 'Clases' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nueva carpeta' })).toBeNull())
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

it('keeps the other files when one import fails and reports it', async () => {
  const assignments: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      assignments.push(JSON.parse(init?.body as string))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: [] }))
  }))
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation((_projectId, file) => file.name === 'uno.wav'
    ? Promise.reject(new mediaApi.UploadError('unsupported_media', 'x'))
    : Promise.resolve({ media_asset_id: 'm-' + file.name, project_id: 'p-upload', filename: file.name, media_type: 'audio', duration_ms: 1000, sha256: 'a' }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  const zone = await screen.findByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { files: [new File(['a'], 'uno.wav'), new File(['b'], 'dos.wav')] } })
  expect(await screen.findByText('No se pudo importar uno.wav.')).toBeDefined()
  await waitFor(() => expect(screen.getByText('dos.wav importado')).toBeDefined())
  expect(assignments).toEqual([{ media_asset_ids: ['m-dos.wav'], folder_id: 'f1' }])
})

it('asks to check both the folder and the root when the assignment is not confirmed', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response('{}', { status: 500 }) : json({ folders, recordings: [] }),
  )))
  vi.spyOn(mediaApi, 'uploadMedia').mockResolvedValue({ media_asset_id: 'm1', project_id: 'p-upload', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: 'a' })
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  fireEvent.drop(await screen.findByRole('button', { name: /suelta aquí tus audios/i }), { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  const alert = await screen.findByText(/No se pudo confirmar que uno.wav quedó en la carpeta/)
  expect(alert.textContent).toMatch(/Revisa la carpeta y los audios sueltos/)
})

it('explains an unknown folder instead of showing it as empty and returns to the root', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  const onNavigateFolder = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} folderId="gone" onNavigateFolder={onNavigateFolder} />)
  expect(await screen.findByText('La carpeta ya no existe. Actualiza la lista.')).toBeDefined()
  expect(screen.queryByText('Esta carpeta está vacía.')).toBeNull()
  expect(screen.queryByRole('button', { name: /suelta aquí tus audios/i })).toBeNull()
  const crumbs = screen.getByRole('navigation', { name: 'Ruta de navegación' })
  expect(within(crumbs).queryByText('Proyecto')).toBeNull()
  fireEvent.click(within(crumbs).getByRole('link', { name: 'Inicio' }))
  expect(onNavigateFolder).toHaveBeenCalledWith(null)
})

it('opens a newly created folder only after the list already includes it', async () => {
  const events: string[] = []
  let created = false
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { created = true; return Promise.resolve(json(folders[0])) }
    events.push(created ? 'list-after-create' : 'list')
    return Promise.resolve(json({ folders: created ? folders : [], recordings: [] }))
  }))
  const onNavigateFolder = vi.fn((id: string | null) => { events.push('open:' + String(id)) })
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} folderId={null} onNavigateFolder={onNavigateFolder} />)
  await screen.findByRole('status')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Clases' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  await waitFor(() => expect(onNavigateFolder).toHaveBeenCalledWith('f1'))
  expect(events.indexOf('list-after-create')).toBeGreaterThan(-1)
  expect(events.indexOf('list-after-create')).toBeLessThan(events.indexOf('open:f1'))
})

it('guides a first-time user with no folders and no recordings to create a project', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders: [], recordings: [] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  expect(await screen.findByText(/Crea una carpeta para empezar a importar audios/)).toBeDefined()
})

it('announces how many recordings were moved and where', async () => {
  let current = recordings
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      const body = JSON.parse(init?.body as string) as { media_asset_ids: string[]; folder_id: string | null }
      current = current.map((item) => body.media_asset_ids.includes(item.media_asset_id) ? { ...item, folder_id: body.folder_id } : item)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: current }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar uno.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'f1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  expect(await screen.findByText('2 audios movidos a Clases')).toBeDefined()
})

it('moves only the recordings that are still visible', async () => {
  let current: OrganizedRecording[] = recordings
  const assignments: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      assignments.push(JSON.parse(init?.body as string))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: current }))
  }))
  const { rerender } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar uno.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  current = [recordings[1]!]
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active={false} />)
  rerender(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} active />)
  await waitFor(() => expect(screen.queryByText('uno.wav')).toBeNull())
  expect(screen.getByText('1 audio seleccionado')).toBeDefined()
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'f1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  await waitFor(() => expect(assignments).toEqual([{ media_asset_ids: ['m2'], folder_id: 'f1' }]))
})

it('clears finished import rows when the user changes folder', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response(null, { status: 204 }) : json({ folders, recordings: [] }),
  )))
  vi.spyOn(mediaApi, 'uploadMedia').mockResolvedValue({ media_asset_id: 'm1', project_id: 'p-upload', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: 'a' })
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  fireEvent.drop(await screen.findByRole('button', { name: /suelta aquí tus audios/i }), { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  expect(await screen.findByText('uno.wav importado')).toBeDefined()
  const crumbs = screen.getByRole('navigation', { name: 'Ruta de navegación' })
  fireEvent.click(within(crumbs).getByRole('link', { name: 'Inicio' }))
  expect(screen.queryByText('uno.wav importado')).toBeNull()
})

const mediaAsset = (name: string) => ({ media_asset_id: 'm-' + name, project_id: 'p-upload', filename: name, media_type: 'audio', duration_ms: 1000, sha256: 'a' })

it('labels the root crumb with the same text as the other screens', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  await screen.findByRole('heading', { name: 'Clases', level: 1 })
  const crumbs = screen.getByRole('navigation', { name: 'Ruta de navegación' })
  expect(within(crumbs).getByText('Inicio')).toBeDefined()
  expect(within(crumbs).queryByText('Mis carpetas')).toBeNull()
})

it('keeps the root crumb usable during an import and still assigns the file to its folder', async () => {
  let finish: (asset: mediaApi.MediaAssetSummary) => void = () => undefined
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  const assignments: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      assignments.push(JSON.parse(init?.body as string))
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: [] }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  fireEvent.drop(await screen.findByRole('button', { name: /suelta aquí tus audios/i }), { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  const crumbs = screen.getByRole('navigation', { name: 'Ruta de navegación' })
  fireEvent.click(within(crumbs).getByRole('link', { name: 'Inicio' }))
  expect(await screen.findByRole('button', { name: 'Abrir carpeta Clases' })).toBeDefined()
  expect(screen.queryByRole('button', { name: /suelta aquí tus audios/i })).toBeNull()
  finish(mediaAsset('uno.wav'))
  await waitFor(() => expect(assignments).toEqual([{ media_asset_ids: ['m-uno.wav'], folder_id: 'f1' }]))
})

it('shows each project as one card with its name and count, above the loose recordings', async () => {
  const inside: OrganizedRecording = { ...recordings[0]!, media_asset_id: 'm3', filename: 'tres.wav', folder_id: 'f1' }
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings: [inside, ...recordings] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  const card = await screen.findByRole('button', { name: 'Abrir carpeta Clases' })
  expect(card.textContent).toContain('Clases')
  expect(card.textContent).toContain('1 audio')
  const projects = screen.getByRole('heading', { name: 'Mis carpetas' })
  const loose = screen.getByRole('heading', { name: 'Audios sueltos' })
  expect(projects.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(card.compareDocumentPosition(loose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(loose.compareDocumentPosition(screen.getByText('uno.wav')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('selects and clears every visible recording with one checkbox', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  const all = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Seleccionar todos' })
  fireEvent.click(all)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Seleccionar uno.wav' }).checked).toBe(true)
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Seleccionar dos.wav' }).checked).toBe(true)
  expect(screen.getByText('2 audios seleccionados')).toBeDefined()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  expect(all.indeterminate).toBe(true)
  fireEvent.click(all)
  expect(screen.getByText('2 audios seleccionados')).toBeDefined()
  fireEvent.click(all)
  expect(screen.queryByText(/audios? seleccionados?/)).toBeNull()
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Seleccionar uno.wav' }).checked).toBe(false)
})

it('moves focus to the move confirmation after the moved rows disappear', async () => {
  let current = recordings
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      const body = JSON.parse(init?.body as string) as { media_asset_ids: string[]; folder_id: string | null }
      current = current.map((item) => body.media_asset_ids.includes(item.media_asset_id) ? { ...item, folder_id: body.folder_id } : item)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders, recordings: current }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar todos' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'f1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  const confirmation = await screen.findByText('2 audios movidos a Clases')
  await waitFor(() => expect(document.activeElement).toBe(confirmation))
})

// Folder with one recording in it, two loose recordings and one in another folder.
const twoFolders = [folders[0]!, { id: 'f2', name: 'Entrevistas', upload_project_id: 'p-upload-2' }]
const mixed: OrganizedRecording[] = [
  { ...recordings[0]!, media_asset_id: 'in1', filename: 'dentro.wav', folder_id: 'f1' },
  { ...recordings[0]!, media_asset_id: 'l1', filename: 'suelto-uno.wav', folder_id: null },
  { ...recordings[1]!, media_asset_id: 'l2', filename: 'suelto-dos.wav', folder_id: null },
  { ...recordings[1]!, media_asset_id: 'o1', filename: 'otra-carpeta.wav', folder_id: 'f2' },
]
function stubMixed(assignments: { media_asset_ids: string[]; folder_id: string | null }[] = [], assignStatus = 204) {
  let current = mixed
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/folder-assignment')) {
      const body = JSON.parse(init?.body as string) as { media_asset_ids: string[]; folder_id: string | null }
      assignments.push(body)
      if (assignStatus !== 204) return Promise.resolve(new Response(JSON.stringify({ detail: { code: 'media_not_found' } }), { status: assignStatus }))
      current = current.map((item) => body.media_asset_ids.includes(item.media_asset_id) ? { ...item, folder_id: body.folder_id } : item)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders: twoFolders, recordings: current }))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const mockUpload = () => vi.spyOn(mediaApi, 'uploadMedia').mockImplementation((_projectId, file) => Promise.resolve({ media_asset_id: 'u-' + file.name, project_id: 'p-upload', filename: file.name, media_type: 'audio', duration_ms: 1000, sha256: 'a' }))
async function openClasses() {
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir carpeta Clases' }))
  await screen.findByText('dentro.wav')
}

it('uploads files dropped anywhere on the folder area, not only on the drop zone', async () => {
  stubMixed()
  const upload = mockUpload()
  await openClasses()
  const area = screen.getByRole('heading', { name: 'Clases', level: 1 })
  fireEvent.drop(area, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav'), new File(['b'], 'b.wav')] } })
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
  expect(upload.mock.calls.map(([projectId, file]) => [projectId, file.name])).toEqual([['p-upload', 'a.wav'], ['p-upload', 'b.wav']])
})

it('uploads once per file when the drop lands on the inner drop zone', async () => {
  stubMixed()
  const upload = mockUpload()
  await openClasses()
  const zone = screen.getByRole('button', { name: /suelta aquí tus audios/i })
  fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  await screen.findByText('a.wav importado')
  expect(upload).toHaveBeenCalledTimes(1)
})

it('allows a file drag over the folder area so the browser does not open the file', async () => {
  stubMixed()
  await openClasses()
  const area = screen.getByRole('heading', { name: 'Clases', level: 1 })
  expect(fireEvent.dragOver(area, { dataTransfer: { types: ['Files'] } })).toBe(false)
  expect(screen.getByText('Suelta los audios para subirlos a «Clases»')).toBeDefined()
  fireEvent.dragLeave(area, { dataTransfer: { types: ['Files'] } })
  expect(screen.queryByText('Suelta los audios para subirlos a «Clases»')).toBeNull()
})

it('ignores drags that do not carry files', async () => {
  stubMixed()
  const upload = mockUpload()
  await openClasses()
  const area = screen.getByRole('heading', { name: 'Clases', level: 1 })
  expect(fireEvent.dragOver(area, { dataTransfer: { types: ['text/plain'] } })).toBe(true)
  fireEvent.drop(area, { dataTransfer: { types: ['text/plain'], files: [] } })
  expect(upload).not.toHaveBeenCalled()
  expect(screen.queryByText('Suelta los audios para subirlos a «Clases»')).toBeNull()
})

it('does not import files dropped on the root view where there is no folder', async () => {
  stubMixed()
  const upload = mockUpload()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('suelto-uno.wav')
  fireEvent.drop(screen.getByRole('heading', { name: 'Mis carpetas' }), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  expect(upload).not.toHaveBeenCalled()
})

it('ignores a second drop while an import is running', async () => {
  stubMixed()
  let finish: (value: Awaited<ReturnType<typeof mediaApi.uploadMedia>>) => void = () => undefined
  const upload = vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  await openClasses()
  const area = screen.getByRole('heading', { name: 'Clases', level: 1 })
  fireEvent.drop(area, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  expect(fireEvent.dragOver(area, { dataTransfer: { types: ['Files'] } })).toBe(false)
  fireEvent.drop(area, { dataTransfer: { types: ['Files'], files: [new File(['b'], 'b.wav')] } })
  expect(upload).toHaveBeenCalledTimes(1)
  finish({ media_asset_id: 'u1', project_id: 'p-upload', filename: 'a.wav', media_type: 'audio', duration_ms: 1, sha256: 'a' })
  await screen.findByText('a.wav importado')
})

it('adds existing recordings to the folder by id without copying anything', async () => {
  const assignments: { media_asset_ids: string[]; folder_id: string | null }[] = []
  stubMixed(assignments)
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  expect(within(dialog).queryByText('dentro.wav')).toBeNull()
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar suelto-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar otra-carpeta.wav' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 2 audios' }))
  const confirmation = await screen.findByText('2 audios agregados a Clases')
  expect(assignments).toEqual([{ media_asset_ids: ['l1', 'o1'], folder_id: 'f1' }])
  expect(screen.queryByRole('dialog', { name: 'Agregar audios que ya tienen en V' })).toBeNull()
  expect(await screen.findByText('suelto-uno.wav')).toBeDefined()
  expect(screen.getByText('otra-carpeta.wav')).toBeDefined()
  await waitFor(() => expect(document.activeElement).toBe(confirmation))
})

it('cancelling the add dialog assigns nothing', async () => {
  const assignments: { media_asset_ids: string[]; folder_id: string | null }[] = []
  stubMixed(assignments)
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar suelto-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Agregar audios que ya tienen en V' })).toBeNull())
  expect(assignments).toEqual([])
  expect(screen.queryByText('suelto-uno.wav')).toBeNull()
})

it('keeps the add dialog and its selection open when the assignment fails', async () => {
  stubMixed([], 404)
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar suelto-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 1 audio' }))
  expect(await within(dialog).findByText('Un audio ya no existe. Actualiza la lista.')).toBeDefined()
  expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: 'Seleccionar suelto-uno.wav' }).checked).toBe(true)
})

it('sends a single assignment when the add button is clicked twice', async () => {
  const assignments: { media_asset_ids: string[]; folder_id: string | null }[] = []
  stubMixed(assignments)
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar suelto-uno.wav' }))
  const confirm = within(dialog).getByRole('button', { name: 'Agregar 1 audio' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  await screen.findByText('1 audio agregado a Clases')
  expect(assignments).toHaveLength(1)
})

it('offers the add button only inside a folder and not while an import runs', async () => {
  stubMixed()
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise(() => undefined))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('suelto-uno.wav')
  expect(screen.queryByRole('button', { name: 'Más acciones de la carpeta' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Abrir carpeta Clases' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Más acciones de la carpeta' }))
  const add = () => screen.getAllByRole<HTMLButtonElement>('menuitem', { hidden: true }).find((node) => node.textContent === 'Agregar audios que ya tienen en V')!
  await waitFor(() => expect(add().disabled).toBe(false))
  fireEvent.drop(screen.getByRole('heading', { name: 'Clases', level: 1 }), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  await waitFor(() => expect(add().disabled).toBe(true))
})

it('does not import files dropped on an open dialog but still blocks the browser from opening them', async () => {
  stubMixed()
  const upload = mockUpload()
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Eliminar carpeta')
  const dialog = await screen.findByRole('dialog', { name: 'Eliminar carpeta «Clases»' })
  expect(fireEvent.dragOver(dialog, { dataTransfer: { types: ['Files'] } })).toBe(false)
  expect(screen.queryByText('Suelta los audios para subirlos a «Clases»')).toBeNull()
  fireEvent.drop(dialog, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  expect(upload).not.toHaveBeenCalled()
})

it('does not import files dropped on the add dialog', async () => {
  stubMixed()
  const upload = mockUpload()
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  fireEvent.drop(dialog, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')] } })
  expect(upload).not.toHaveBeenCalled()
})

it('closes the add dialog when the controlled folder changes (browser Back/Forward)', async () => {
  stubMixed()
  const props = { onOpenJob: vi.fn(), onOpenProject: vi.fn() }
  const { rerender } = render(<OrganizedLibrary {...props} folderId="f1" />)
  await screen.findByText('dentro.wav')
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  rerender(<OrganizedLibrary {...props} folderId={null} />)
  await screen.findByText('suelto-uno.wav')
  expect(screen.queryByRole('dialog', { name: 'Agregar audios que ya tienen en V' })).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId="f2" />)
  await screen.findByText('otra-carpeta.wav')
  expect(screen.queryByRole('dialog', { name: 'Agregar audios que ya tienen en V' })).toBeNull()
})

// Drag and drop of recordings onto folder cards, and folder suggestions.
const RECORDINGS_TYPE = 'application/x-voz-recordings'
function fakeTransfer() {
  const data: Record<string, string> = {}
  return {
    data,
    get types() { return Object.keys(data) },
    effectAllowed: '',
    dropEffect: '',
    setData: (type: string, value: string) => { data[type] = value },
    getData: (type: string) => data[type] ?? '',
    files: [] as File[],
  }
}
function stubOrganized(initial: OrganizedRecording[], initialFolders = folders, failAssignment = false) {
  let current = initial
  let currentFolders = initialFolders
  const calls: { url: string; method: string; body: unknown }[] = []
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body: unknown = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ url, method, body })
    if (url.endsWith('/folder-assignment')) {
      if (failAssignment) return Promise.resolve(new Response('{}', { status: 500 }))
      const { media_asset_ids, folder_id } = body as { media_asset_ids: string[]; folder_id: string | null }
      current = current.map((item) => media_asset_ids.includes(item.media_asset_id) ? { ...item, folder_id } : item)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    if (url === '/api/library/folders' && method === 'POST') {
      const created = { id: 'f-new', name: (body as { name: string }).name, upload_project_id: 'p-new' }
      currentFolders = [...currentFolders, created]
      return Promise.resolve(json(created))
    }
    if (url === '/api/library/folders/adopt') {
      const adopted = { id: 'f-old', name: 'Entrevista vieja', upload_project_id: (body as { project_id: string }).project_id }
      currentFolders = [...currentFolders, adopted]
      current = current.map((item) => item.project_id === adopted.upload_project_id && item.folder_id === null ? { ...item, folder_id: 'f-old' } : item)
      return Promise.resolve(json(adopted))
    }
    if (url.endsWith('/merge') && method === 'POST') {
      const source = url.split('/')[4]
      const { target_folder_id } = body as { target_folder_id: string }
      current = current.map((item) => item.folder_id === source ? { ...item, folder_id: target_folder_id } : item)
      currentFolders = currentFolders.filter((item) => item.id !== source)
      return Promise.resolve(json({ upload_project_deleted: false }))
    }
    if (url === '/api/library/folders/f-new' && method === 'DELETE') {
      currentFolders = currentFolders.filter((item) => item.id !== 'f-new')
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return Promise.resolve(json({ folders: currentFolders, recordings: current }))
  })
  vi.stubGlobal('fetch', fetchMock)
  const writes = () => calls.filter((call) => call.method !== 'GET')
  return { calls, writes }
}
const sorted = [
  { ...recordings[0]!, media_asset_id: 'm1', filename: 'Clase 1.wav' },
  { ...recordings[1]!, media_asset_id: 'm2', filename: 'Clase 2.wav' },
  { ...recordings[0]!, media_asset_id: 'm3', filename: 'Sola.wav' },
]
const rowOf = (name: string) => screen.getByText(name).closest<HTMLElement>('tr')!

it('drags every ticked recording onto a folder card and moves exactly those ids', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Clase 1.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Clase 2.wav' }))
  expect(rowOf('Clase 1.wav').getAttribute('draggable')).toBe('true')
  const transfer = fakeTransfer()
  fireEvent.dragStart(rowOf('Clase 2.wav'), { dataTransfer: transfer })
  expect(transfer.types).toContain(RECORDINGS_TYPE)
  const card = screen.getByRole('button', { name: 'Abrir carpeta Clases' })
  expect(fireEvent.dragOver(card, { dataTransfer: transfer })).toBe(false)
  expect(card.closest('.voz-card')!.className).toContain('voz-card--target')
  fireEvent.drop(card, { dataTransfer: transfer })
  await screen.findByText('2 audios movidos a Clases')
  expect(writes()).toEqual([{ url: '/api/library/folder-assignment', method: 'PUT', body: { media_asset_ids: ['m1', 'm2'], folder_id: 'f1' } }])
  expect(screen.queryByText('Clase 1.wav')).toBeNull()
  expect(screen.getByText('Sola.wav')).toBeDefined()
  expect(card.closest('.voz-card')!.className).not.toContain('voz-card--target')
})

it('drags only the grabbed recording when it is not part of the selection', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Clase 1.wav' }))
  const transfer = fakeTransfer()
  fireEvent.dragStart(rowOf('Sola.wav'), { dataTransfer: transfer })
  fireEvent.drop(screen.getByRole('button', { name: 'Abrir carpeta Clases' }), { dataTransfer: transfer })
  await screen.findByText('1 audio movido a Clases')
  expect(writes()).toEqual([{ url: '/api/library/folder-assignment', method: 'PUT', body: { media_asset_ids: ['m3'], folder_id: 'f1' } }])
})

it('ignores drags that are not recordings and drops of stale ids', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  const card = screen.getByRole('button', { name: 'Abrir carpeta Clases' })
  expect(fireEvent.dragOver(card, { dataTransfer: { types: ['Files'] } })).toBe(true)
  expect(fireEvent.dragOver(card, { dataTransfer: { types: ['text/plain'] } })).toBe(true)
  fireEvent.drop(card, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.wav')], getData: () => '' } })
  const stale = { types: [RECORDINGS_TYPE], getData: () => JSON.stringify(['gone', 7]) }
  fireEvent.drop(card, { dataTransfer: stale })
  fireEvent.drop(card, { dataTransfer: { types: [RECORDINGS_TYPE], getData: () => 'not json' } })
  await Promise.resolve()
  expect(writes()).toEqual([])
})

it('offers dragging only where there is a folder to drop on', async () => {
  stubOrganized(sorted, [])
  const { unmount } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  expect(rowOf('Clase 1.wav').getAttribute('draggable')).toBeNull()
  unmount()
  stubOrganized([{ ...sorted[0]!, folder_id: 'f1' }])
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  await screen.findByText('Clase 1.wav')
  expect(rowOf('Clase 1.wav').getAttribute('draggable')).toBeNull()
})

it('keeps the keyboard path: tick and move still work with the drag hint visible', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  expect(screen.getByText(/Arrastra uno o varios audios sobre una carpeta/)).toBeDefined()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Sola.wav' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'f1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  await screen.findByText('1 audio movido a Clases')
  expect(writes()).toHaveLength(1)
})

it('opens the suggestions lazily; dismissing every group changes nothing on the server', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Sugerir carpetas' }))
  const dialog = await screen.findByRole('dialog', { name: 'Sugerir carpetas' })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Nombre de la carpeta' }).value).toBe('Clase')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Descartar sugerencia «Clase»' }))
  expect(within(dialog).getByText('No hay sugerencias de carpetas para los audios sueltos.')).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sugerir carpetas' })).toBeNull())
  expect(writes()).toEqual([])
  expect(screen.getByText('Clase 1.wav')).toBeDefined()
  expect(screen.getByText('Sola.wav')).toBeDefined()
})

it('accepting a suggestion creates the folder and moves exactly the ids of that group', async () => {
  const { writes } = stubOrganized(sorted)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Sugerir carpetas' }))
  const dialog = await screen.findByRole('dialog', { name: 'Sugerir carpetas' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre de la carpeta' }), { target: { value: 'Algebra' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear «Algebra» y mover 2 audios' }))
  expect(await within(dialog).findByText('«Algebra» creado con 2 audios')).toBeDefined()
  expect(writes()).toEqual([
    { url: '/api/library/folders', method: 'POST', body: { name: 'Algebra' } },
    { url: '/api/library/folder-assignment', method: 'PUT', body: { media_asset_ids: ['m1', 'm2'], folder_id: 'f-new' } },
  ])
  expect(within(dialog).getByText('No hay sugerencias de carpetas para los audios sueltos.')).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sugerir carpetas' })).toBeNull())
  expect(screen.getByRole('button', { name: 'Abrir carpeta Algebra' })).toBeDefined()
  expect(screen.getByText('Sola.wav')).toBeDefined()
})

it('removes the folder it just created when the move fails, and keeps the proposal', async () => {
  const { writes } = stubOrganized(sorted, folders, true)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Sugerir carpetas' }))
  const dialog = await screen.findByRole('dialog', { name: 'Sugerir carpetas' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear «Clase» y mover 2 audios' }))
  expect(await within(dialog).findByText('No se pudo completar la acción')).toBeDefined()
  expect(writes().map((call) => call.method + ' ' + call.url)).toEqual(['POST /api/library/folders', 'PUT /api/library/folder-assignment', 'DELETE /api/library/folders/f-new'])
  expect(within(dialog).getByRole('button', { name: 'Crear «Clase» y mover 2 audios' })).toBeDefined()
})

it('shows the suggest button only with two or more loose recordings at the root', async () => {
  stubOrganized([sorted[0]!])
  const { unmount } = render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('Clase 1.wav')
  expect(screen.queryByRole('button', { name: 'Sugerir carpetas' })).toBeNull()
  unmount()
  stubOrganized(sorted.map((item) => ({ ...item, folder_id: 'f1' })))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  await screen.findByText('Clase 1.wav')
  expect(screen.queryByRole('button', { name: 'Sugerir carpetas' })).toBeNull()
})

// Carbon's text counter is also a live region; only notifications count as alerts here.
const notices = () => screen.getAllByRole('alert').filter((node) => node.classList.contains('cds--inline-notification') || node.classList.contains('cds--actionable-notification'))
// Review fixes: one alert, dialogs bound to the view, ordered reloads, import rows bound to their folder.
it('shows a single alert and no Retry when a rename fails while its dialog is open', async () => {
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => Promise.resolve(
    init?.method === 'PATCH'
      ? new Response(JSON.stringify({ detail: { code: 'folder_name_conflict' } }), { status: 409 })
      : json({ folders: twoFolders, recordings: mixed }),
  )))
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Renombrar carpeta')
  const dialog = await screen.findByRole('dialog', { name: 'Renombrar carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Entrevistas' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }))
  await within(dialog).findByText('Ya existe una carpeta con ese nombre.')
  expect(notices()).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
})

it('shows a single alert and no Retry when the add dialog fails', async () => {
  stubMixed([], 404)
  await openClasses()
  await pickMenuItem('Más acciones de la carpeta', 'Agregar audios que ya tienen en V')
  const dialog = await screen.findByRole('dialog', { name: 'Agregar audios que ya tienen en V' })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Seleccionar suelto-uno.wav' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar 1 audio' }))
  await within(dialog).findByText('Un audio ya no existe. Actualiza la lista.')
  expect(notices()).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
})

it('closes the create, rename and delete dialogs on browser navigation and when the view is hidden', async () => {
  stubMixed()
  const props = { onOpenJob: vi.fn(), onOpenProject: vi.fn() }
  const { rerender } = render(<OrganizedLibrary {...props} folderId="f1" />)
  await screen.findByText('dentro.wav')
  await pickMenuItem('Más acciones de la carpeta', 'Renombrar carpeta')
  await screen.findByRole('dialog', { name: 'Renombrar carpeta' })
  rerender(<OrganizedLibrary {...props} folderId={null} />)
  await screen.findByText('suelto-uno.wav')
  expect(screen.queryByRole('dialog')).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId="f1" />)
  await screen.findByText('dentro.wav')
  expect(screen.queryByRole('dialog')).toBeNull()
  await pickMenuItem('Más acciones de la carpeta', 'Eliminar carpeta')
  await screen.findByRole('dialog')
  rerender(<OrganizedLibrary {...props} folderId="f2" />)
  await screen.findByText('otra-carpeta.wav')
  expect(screen.queryByRole('dialog')).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId={null} />)
  await screen.findByText('suelto-uno.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  rerender(<OrganizedLibrary {...props} folderId={null} active={false} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId={null} active />)
  await screen.findByText('suelto-uno.wav')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('ignores a reload that answers after a newer one, so an old snapshot never wins', async () => {
  let resolveSlow: () => void = () => undefined
  let gets = 0
  const created = { id: 'f-new', name: 'Nueva', upload_project_id: 'p-new' }
  let createdOnServer = false
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders' && init?.method === 'POST') { createdOnServer = true; return Promise.resolve(json(created)) }
    gets += 1
    if (gets === 2) return new Promise<Response>((resolve) => { resolveSlow = () => { resolve(json({ folders, recordings: [] })) } })
    return Promise.resolve(json({ folders: createdOnServer ? [...folders, created] : folders, recordings: [] }))
  }))
  const props = { onOpenJob: vi.fn(), onOpenProject: vi.fn() }
  const { rerender } = render(<OrganizedLibrary {...props} />)
  await screen.findByRole('button', { name: 'Abrir carpeta Clases' })
  rerender(<OrganizedLibrary {...props} active={false} />)
  rerender(<OrganizedLibrary {...props} active />)
  await waitFor(() => expect(gets).toBe(2))
  fireEvent.click(screen.getByRole('button', { name: 'Nueva carpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Nueva' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Ruta de navegación' })).getByText('Nueva')).toBeDefined())
  resolveSlow()
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  expect(within(screen.getByRole('navigation', { name: 'Ruta de navegación' })).getByText('Nueva')).toBeDefined()
  expect(screen.queryByText('La carpeta ya no existe. Actualiza la lista.')).toBeNull()
})

it('shows import progress only in the folder it belongs to and drops it once the import ends elsewhere', async () => {
  let finish: (asset: mediaApi.MediaAssetSummary) => void = () => undefined
  vi.spyOn(mediaApi, 'uploadMedia').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    url.endsWith('/folder-assignment') ? new Response(null, { status: 204 }) : json({ folders: twoFolders, recordings: [] }),
  )))
  const props = { onOpenJob: vi.fn(), onOpenProject: vi.fn() }
  const { rerender } = render(<OrganizedLibrary {...props} folderId="f1" />)
  fireEvent.drop(await screen.findByRole('button', { name: /suelta aquí tus audios/i }), { dataTransfer: { files: [new File(['a'], 'uno.wav')] } })
  await screen.findByText('Subiendo 0 %')
  rerender(<OrganizedLibrary {...props} folderId={null} />)
  expect(screen.queryByText('Subiendo 0 %')).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId="f2" />)
  expect(screen.queryByText('Subiendo 0 %')).toBeNull()
  rerender(<OrganizedLibrary {...props} folderId="f1" />)
  expect(screen.getByText('Subiendo 0 %')).toBeDefined()
  rerender(<OrganizedLibrary {...props} folderId={null} />)
  finish(mediaAsset('uno.wav'))
  await waitFor(() => expect(screen.queryByRole('button', { name: /suelta aquí tus audios/i })).toBeNull())
  await new Promise((resolve) => { setTimeout(resolve, 20) })
  rerender(<OrganizedLibrary {...props} folderId="f1" />)
  expect(screen.queryByText('uno.wav importado')).toBeNull()
})

// Projects that are not folders (older imports) are cards too; there is no separate table.
const legacy = (project_id: string, name: string) => ({
  project_id, name, created_at: '2026-10-01T10:00:00Z', media: null, latest_job: null, speaker_count: null, segment_count: null,
})
const readyProjects = (...items: ReturnType<typeof legacy>[]) => ({ phase: 'ready' as const, items })

it('shows projects that are not folders as cards beside the folder projects and opens them', async () => {
  const onOpenProject = vi.fn()
  const olderRecordings = [{ ...recordings[0]!, project_id: 'p-old' }, { ...recordings[1]!, project_id: 'p-old', latest_job: { id: 'j2', state: 'COMPLETED' as const } }]
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings: olderRecordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={onOpenProject} projects={readyProjects(legacy('p-old', 'Entrevista vieja'), legacy('p-upload', 'Clases'))} />)
  const card = await screen.findByRole('button', { name: 'Abrir carpeta Entrevista vieja' })
  expect(card.textContent).toContain('2 audios · 1 transcrito')
  // The physical project behind the folder is not a second card.
  expect(screen.getAllByRole('button', { name: 'Abrir carpeta Clases' })).toHaveLength(1)
  fireEvent.click(card)
  expect(onOpenProject).toHaveBeenCalledWith('p-old', null, null)
})

it('shows a recording transcribed on its own once, as a loose row that can go to the trash and come back', async () => {
  const onReloadProjects = vi.fn()
  const calls: { url: string; body: unknown }[] = []
  const all: OrganizedRecording[] = [{ ...recordings[0]!, project_id: 'p-old' }, recordings[1]!]
  let current = all
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as { media_asset_ids: string[] }
      calls.push({ url, body })
      current = url.endsWith('/restore') ? all : current.filter((item) => !body.media_asset_ids.includes(item.media_asset_id))
      return Promise.resolve(json(url.endsWith('/restore') ? { restored: 1 } : { trashed: 1 }))
    }
    return Promise.resolve(json({ folders, recordings: current }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onReloadProjects={onReloadProjects} projects={readyProjects(legacy('p-old', 'uno'), legacy('p2', 'dos'))} />)
  const table = await screen.findByRole('table', { name: 'Audios sueltos' })
  expect(within(table).getByText('uno.wav')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Abrir carpeta uno' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Abrir carpeta dos' })).toBeNull()
  // Moving to the trash asks nothing: nothing is lost until the trash is emptied.
  await pickMenuItem('Más acciones para uno.wav', 'Mover a la papelera')
  await waitFor(() => expect(screen.queryByText('uno.wav')).toBeNull())
  expect(screen.getByText('1 audio movido a la papelera')).toBeDefined()
  expect(calls).toEqual([{ url: '/api/library/trash', body: { media_asset_ids: [recordings[0]!.media_asset_id] } }])
  expect(onReloadProjects).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
  await screen.findByText('uno.wav')
  expect(calls[1]).toEqual({ url: '/api/library/trash/restore', body: { media_asset_ids: [recordings[0]!.media_asset_id] } })
  expect(screen.getByText('1 audio restaurado')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
})

it('moves the ticked recordings to the trash from the selection bar and links to the trash', async () => {
  const posts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(JSON.parse(init.body as string)); return Promise.resolve(json({ trashed: 2 })) }
    return Promise.resolve(json({ folders, recordings: posts.length > 0 ? [] : recordings.map((item) => ({ ...item, folder_id: null })) }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  expect((await screen.findByRole('link', { name: 'Abrir la papelera' })).getAttribute('href')).toBe('#/papelera')
  const table = await screen.findByRole('table', { name: 'Audios sueltos' })
  fireEvent.click(within(table).getByRole('checkbox', { name: /uno\.wav/ }))
  fireEvent.click(within(table).getByRole('checkbox', { name: /dos\.wav/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Mover 2 audios a la papelera' }))
  await screen.findByText('2 audios movidos a la papelera')
  expect(posts).toEqual([{ media_asset_ids: [recordings[0]!.media_asset_id, recordings[1]!.media_asset_id] }])
})

it('says why a recording could not go to the trash', async () => {
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => init?.method === 'POST'
    ? Promise.resolve(new Response(JSON.stringify({ detail: { code: 'recording_busy', message: 'busy' } }), { status: 409 }))
    : Promise.resolve(json({ folders, recordings: [{ ...recordings[0]!, folder_id: null }] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByRole('table', { name: 'Audios sueltos' })
  await pickMenuItem('Más acciones para uno.wav', 'Mover a la papelera')
  expect(await screen.findByText(/Un audio se está transcribiendo/)).toBeDefined()
  expect(screen.getByText('uno.wav')).toBeDefined()
})

it('lists no non-folder project cards until the snapshot says which projects are folders', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} projects={readyProjects(legacy('p-upload', 'Clases'))} />)
  await screen.findByText('Cargando las carpetas…')
  expect(screen.queryByRole('button', { name: 'Abrir carpeta Clases' })).toBeNull()
})

it('renames and deletes a non-folder project from its card and reloads the project list', async () => {
  const onReloadProjects = vi.fn()
  const calls: { url: string; method: string }[] = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' })
    return Promise.resolve(init?.method ? new Response(null, { status: init.method === 'DELETE' ? 204 : 200 }) : json({ folders: [], recordings: [] }))
  }))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onReloadProjects={onReloadProjects} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByRole('button', { name: 'Acciones de Entrevista vieja' })
  await pickMenuItem('Acciones de Entrevista vieja', 'Renombrar')
  const dialog = await screen.findByRole('dialog', { name: 'Renombrar carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Entrevista' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }))
  await waitFor(() => expect(onReloadProjects).toHaveBeenCalledTimes(1))
  await pickMenuItem('Acciones de Entrevista vieja', 'Eliminar')
  const confirm = await screen.findByRole('dialog', { name: 'Eliminar «Entrevista vieja»' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Eliminar para siempre' }))
  await waitFor(() => expect(onReloadProjects).toHaveBeenCalledTimes(2))
  expect(calls.filter((call) => call.method !== 'GET')).toEqual([{ url: '/api/projects/p-old', method: 'PATCH' }, { url: '/api/projects/p-old', method: 'DELETE' }])
  // The recordings of a deleted project must leave the loose list too: the snapshot is fetched again after each change.
  await waitFor(() => expect(calls.filter((call) => call.method === 'GET' && call.url.endsWith('/organized')).length).toBeGreaterThanOrEqual(3))
})

it('closes the rename and delete dialogs of a non-folder project when the view is hidden', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders: [], recordings: [] }))))
  const props = { onOpenJob: vi.fn(), onOpenProject: vi.fn(), projects: readyProjects(legacy('p-old', 'Entrevista vieja')) }
  const { rerender } = render(<OrganizedLibrary {...props} />)
  await screen.findByRole('button', { name: 'Acciones de Entrevista vieja' })
  await pickMenuItem('Acciones de Entrevista vieja', 'Renombrar')
  await screen.findByRole('dialog', { name: 'Renombrar carpeta' })
  rerender(<OrganizedLibrary {...props} active={false} />)
  rerender(<OrganizedLibrary {...props} active />)
  await screen.findByRole('button', { name: 'Acciones de Entrevista vieja' })
  expect(screen.queryByRole('dialog')).toBeNull()
  await pickMenuItem('Acciones de Entrevista vieja', 'Eliminar')
  await screen.findByRole('dialog')
  rerender(<OrganizedLibrary {...props} active={false} />)
  rerender(<OrganizedLibrary {...props} active />)
  await screen.findByRole('button', { name: 'Acciones de Entrevista vieja' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('reports a failed project list in the single alert and retries both lists', async () => {
  const onReloadProjects = vi.fn()
  const fetchMock = vi.fn(() => Promise.resolve(json({ folders, recordings })))
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onReloadProjects={onReloadProjects} projects={{ phase: 'error', message: 'sin red' }} />)
  await screen.findByText('uno.wav')
  expect(screen.getByText('No se pudieron consultar las carpetas')).toBeDefined()
  expect(notices()).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  expect(onReloadProjects).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
})

it('keeps the start hint away while only non-folder projects exist', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders: [], recordings: [] }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByRole('button', { name: 'Abrir carpeta Entrevista vieja' })
  expect(screen.queryByText('Crea una carpeta para empezar a importar audios.')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Mis carpetas' })).toBeDefined()
})

it('offers Transcribir on a recording without a transcript and Transcribir de nuevo on a transcribed one, without importing', async () => {
  const withJob: OrganizedRecording = { ...recordings[1]!, latest_job: { id: 'j2', state: 'COMPLETED' } }
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn((url: string) => { urls.push(url); return Promise.resolve(json({ folders, recordings: [recordings[0]!, withJob] })) }))
  const onTranscribe = vi.fn()
  const onOpenJob = vi.fn()
  render(<OrganizedLibrary onOpenJob={onOpenJob} onOpenProject={vi.fn()} onTranscribe={onTranscribe} />)
  await screen.findByText('uno.wav')
  expect(screen.getAllByRole('button', { name: /^Transcribir (uno|dos)\.wav$/ })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Transcribir uno.wav' }))
  expect(onTranscribe).toHaveBeenCalledWith({
    project: { id: 'p1', name: 'Uno', created_at: '2026-11-01' },
    media: { media_asset_id: 'm1', project_id: 'p1', filename: 'uno.wav', media_type: 'audio', duration_ms: 1000, sha256: '' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Abrir transcripción de dos.wav' }))
  expect(onOpenJob).toHaveBeenCalledWith('j2', null)
  await pickMenuItem('Más acciones para dos.wav', 'Transcribir de nuevo')
  expect((onTranscribe.mock.lastCall?.[0] as ImportResult).media.media_asset_id).toBe('m2')
  expect(urls.every((url) => url === '/api/library/organized')).toBe(true)
})

it('offers Transcribir on the recordings inside a project too', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/transcription-queue') ? json({ queue: null }) : json({ folders, recordings: [{ ...recordings[0]!, folder_id: 'f1' }] }))))
  const onTranscribe = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onTranscribe={onTranscribe} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir carpeta Clases' }))
  fireEvent.click(screen.getByRole('button', { name: 'Transcribir uno.wav' }))
  expect(onTranscribe).toHaveBeenCalledOnce()
})

it('shows the chosen range on its row and says the queue does not use it', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/transcription-queue') ? json({ queue: null }) : json({ folders, recordings: recordings.map((item) => ({ ...item, folder_id: 'f1' })) }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onTranscribe={vi.fn()} initialFolderId="f1" trims={{ m2: { startMs: 10_000, endMs: 45_000 } }} />)
  await screen.findByText('uno.wav')
  expect(screen.getAllByText('Tramo 00:10–00:45')).toHaveLength(1)
  expect(within(screen.getByText('dos.wav').closest('td') as HTMLElement).getByText('Tramo 00:10–00:45')).toBeDefined()
  expect(within(screen.getByText('uno.wav').closest('td') as HTMLElement).queryByText(/^Tramo /)).toBeNull()
  expect(screen.getByText(/«Transcribir todos» transcribe los audios completos/)).toBeDefined()
})

it('shows no range note when no row has a range', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onTranscribe={vi.fn()} trims={{}} />)
  await screen.findByText('uno.wav')
  expect(screen.queryByText(/transcribe los audios completos/)).toBeNull()
})

it('offers no Transcribir per row when nothing handles it', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  await screen.findByText('uno.wav')
  expect(screen.queryByRole('button', { name: /^Transcribir (uno|dos)\.wav$/ })).toBeNull()
})

it('opens a recording of unknown duration too, so its screen can explain why it cannot be trimmed', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings: [{ ...recordings[0]!, duration_ms: null }] }))))
  const onTranscribe = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onTranscribe={onTranscribe} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Transcribir uno.wav' }))
  expect((onTranscribe.mock.lastCall?.[0] as ImportResult).media.duration_ms).toBeNull()
})

it('offers "Transcribir un audio" beside the loose recordings when the shell handles it', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  const onNewTranscription = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onNewTranscription={onNewTranscription} />)
  const loose = await screen.findByRole('region', { name: 'Audios sueltos' })
  fireEvent.click(within(loose).getByRole('button', { name: 'Transcribir un audio' }))
  expect(onNewTranscription).toHaveBeenCalledOnce()
})

it('offers "Nueva carpeta…" as a destination, so audios can be moved when no project is a folder yet', async () => {
  const { writes } = stubOrganized(sorted, [])
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByText('Clase 1.wav')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Clase 1.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Clase 2.wav' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'new' } })
  const dialog = await screen.findByRole('dialog', { name: 'Nueva carpeta' })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Entrevistas' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  await screen.findByText('2 audios movidos a Entrevistas')
  expect(writes().map((call) => [call.method, call.url, call.body])).toEqual([
    ['POST', '/api/library/folders', { name: 'Entrevistas' }],
    ['PUT', '/api/library/folder-assignment', { media_asset_ids: ['m1', 'm2'], folder_id: 'f-new' }],
  ])
  expect(screen.queryByText('Clase 1.wav')).toBeNull()
  expect(screen.getByText('Sola.wav')).toBeDefined()
})

// Older projects (not folders yet) are destinations too; picking one turns it into a project first.
const oldRecordings = [
  { ...recordings[0]!, media_asset_id: 'o1', filename: 'Suelto.wav', project_id: 'p-x' },
  { ...recordings[1]!, media_asset_id: 'o2', filename: 'Vieja.wav', project_id: 'p-old' },
  { ...recordings[1]!, media_asset_id: 'o3', filename: 'Vieja 2.wav', project_id: 'p-old' },
]
const calls = (writes: () => { url: string; method: string; body: unknown }[]) => writes().map((call) => [call.method, call.url, call.body])

it('lists every project shown on Home in "Mover a" and adopts an older one before moving', async () => {
  const { writes } = stubOrganized(oldRecordings)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByText('Suelto.wav')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Suelto.wav' }))
  const options = within(screen.getByRole('combobox', { name: 'Mover a' })).getAllByRole('option').map((option) => option.textContent)
  expect(options).toEqual(['Elige un destino', 'Nueva carpeta…', 'Clases', 'Entrevista vieja'])
  fireEvent.change(screen.getByRole('combobox', { name: 'Mover a' }), { target: { value: 'p:p-old' } })
  fireEvent.click(screen.getByRole('button', { name: 'Mover seleccionados' }))
  await screen.findByText('1 audio movido a Entrevista vieja')
  expect(calls(writes)).toEqual([
    ['POST', '/api/library/folders/adopt', { project_id: 'p-old' }],
    ['PUT', '/api/library/folder-assignment', { media_asset_ids: ['o1'], folder_id: 'f-old' }],
  ])
})

it('hides an older project whose audios are all organized, and does not offer it as a destination', async () => {
  const placed = [{ ...oldRecordings[1]!, folder_id: 'f1' }, { ...oldRecordings[2]!, folder_id: 'f1' }, oldRecordings[0]!]
  stubOrganized(placed)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByText('Suelto.wav')
  expect(screen.queryByRole('button', { name: 'Abrir carpeta Entrevista vieja' })).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Suelto.wav' }))
  expect(within(screen.getByRole('combobox', { name: 'Mover a' })).queryByRole('option', { name: 'Entrevista vieja' })).toBeNull()
})

it('merges a project into another from its own page and goes back to Home', async () => {
  const { writes } = stubOrganized([{ ...oldRecordings[0]!, folder_id: 'f1' }], [...folders, { id: 'f2', name: 'Otros', upload_project_id: 'p-o' }])
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f1" />)
  await screen.findByRole('button', { name: 'Más acciones de la carpeta' })
  await pickMenuItem('Más acciones de la carpeta', 'Combinar con otra carpeta…')
  const dialog = await screen.findByRole('dialog', { name: 'Combinar «Clases» con otra carpeta' })
  expect(within(dialog).getByRole('button', { name: 'Combinar' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(within(dialog).getByRole('combobox', { name: 'Combinar en' }), { target: { value: 'f2' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Combinar' }))
  await screen.findByText('«Clases» combinado en «Otros»')
  expect(calls(writes)).toEqual([['POST', '/api/library/folders/f1/merge', { target_folder_id: 'f2' }]])
  expect(screen.queryByRole('button', { name: 'Abrir carpeta Clases' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Abrir carpeta Otros' })).toBeDefined()
})

it('merges an older project card into a project: it becomes a project and then merges', async () => {
  const { writes } = stubOrganized(oldRecordings)
  const onReloadProjects = vi.fn()
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} onReloadProjects={onReloadProjects} projects={readyProjects(legacy('p-old', 'Entrevista vieja'))} />)
  await screen.findByRole('button', { name: 'Acciones de Entrevista vieja' })
  await pickMenuItem('Acciones de Entrevista vieja', 'Combinar con otra carpeta…')
  const dialog = await screen.findByRole('dialog', { name: 'Combinar «Entrevista vieja» con otra carpeta' })
  fireEvent.change(within(dialog).getByRole('combobox', { name: 'Combinar en' }), { target: { value: 'f1' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Combinar' }))
  await screen.findByText('«Entrevista vieja» combinado en «Clases»')
  expect(calls(writes)).toEqual([
    ['POST', '/api/library/folders/adopt', { project_id: 'p-old' }],
    ['POST', '/api/library/folders/f-old/merge', { target_folder_id: 'f1' }],
  ])
  expect(onReloadProjects).toHaveBeenCalled()
})

it('crea subcarpetas dentro de una carpeta, muestra la ruta y no deja borrar una carpeta con subcarpetas', async () => {
  let currentFolders = [{ id: 'f1', name: 'Curso', upload_project_id: 'p1', parent_id: null as string | null }]
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders' && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as { name: string; parent_id: string | null }
      const made = { id: 'f2', name: body.name, upload_project_id: 'p2', parent_id: body.parent_id }
      currentFolders = [...currentFolders, made]
      return Promise.resolve(new Response(JSON.stringify(made), { status: 201 }))
    }
    return Promise.resolve(json({ folders: currentFolders, recordings: [] }))
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir carpeta Curso' }))
  fireEvent.click(screen.getByRole('button', { name: 'Nueva subcarpeta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Nueva subcarpeta' })
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Corte 1' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Crear carpeta' }))
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Corte 1' })).toBeDefined())
  const post = fetchMock.mock.calls.find(([url, init]) => url === '/api/library/folders' && init?.method === 'POST')
  expect(JSON.parse(post?.[1]?.body as string)).toEqual({ name: 'Corte 1', parent_id: 'f1' })
  const crumbs = within(screen.getByRole('navigation', { name: 'Ruta de navegación' }))
  fireEvent.click(crumbs.getByText('Curso'))
  expect(await screen.findByRole('button', { name: 'Abrir carpeta Corte 1' })).toBeDefined()
  // Home only lists top-level folders.
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Ruta de navegación' })).getByText('Inicio'))
  await screen.findByRole('button', { name: 'Abrir carpeta Curso' })
  expect(screen.queryByRole('button', { name: 'Abrir carpeta Corte 1' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Abrir carpeta Curso' }))
  await pickMenuItem('Más acciones de la carpeta', 'Eliminar carpeta')
  const remove = await screen.findByRole('dialog', { name: 'Eliminar carpeta «Curso»' })
  expect(within(remove).getByText(/tiene subcarpetas/)).toBeDefined()
  expect(within(remove).getByRole<HTMLButtonElement>('button', { name: 'Eliminar carpeta' }).disabled).toBe(true)
})

it('mueve una subcarpeta al nivel principal sin ofrecer moverla dentro de sí misma', async () => {
  let currentFolders = [
    { id: 'f1', name: 'Curso', upload_project_id: 'p1', parent_id: null as string | null },
    { id: 'f2', name: 'Corte', upload_project_id: 'p2', parent_id: 'f1' as string | null },
    { id: 'f3', name: 'Clase', upload_project_id: 'p3', parent_id: 'f2' as string | null },
  ]
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/library/folders/f2' && init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string) as { parent_id: string | null }
      currentFolders = currentFolders.map((item) => item.id === 'f2' ? { ...item, parent_id: body.parent_id } : item)
      return Promise.resolve(json(currentFolders.find((item) => item.id === 'f2')))
    }
    return Promise.resolve(json({ folders: currentFolders, recordings: [] }))
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} initialFolderId="f2" />)
  await screen.findByRole('heading', { level: 1, name: 'Corte' })
  await pickMenuItem('Más acciones de la carpeta', 'Mover carpeta')
  const dialog = await screen.findByRole('dialog', { name: 'Mover «Corte»' })
  const select = within(dialog).getByRole('combobox', { name: 'Mover a' })
  const options = within(select).getAllByRole('option').map((item) => item.textContent)
  expect(options).toContain('Mis carpetas (nivel principal)')
  expect(options).not.toContain('Curso / Corte / Clase')
  expect(options).not.toContain('Curso')
  fireEvent.change(select, { target: { value: 'top' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mover' }))
  await screen.findByText('«Corte» ahora está en Mis carpetas (nivel principal)')
  const patch = fetchMock.mock.calls.find(([url, init]) => url === '/api/library/folders/f2' && init?.method === 'PATCH')
  expect(JSON.parse(patch?.[1]?.body as string)).toEqual({ parent_id: null })
})

it('exports the finished transcripts of the ticked recordings as one zip', async () => {
  const done = (media: string, transcript: string): OrganizedRecording => ({ ...recordings[0]!, media_asset_id: media, filename: media + '.wav', latest_job: { id: 'j-' + media, state: 'COMPLETED', transcript_id: transcript } })
  const pending: OrganizedRecording = { ...recordings[1]! }
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('/export') ? new Response('Hola', { status: 200 }) : json({ folders, recordings: [done('a', 't-a'), done('b', 't-b'), pending] }))))
  const clicked: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.getAttribute('href') ?? '') })
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar a.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar b.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar dos.wav' }))
  // The recording without a transcript is left out of the export.
  fireEvent.click(screen.getByRole('button', { name: 'Exportar 2 transcripciones' }))
  expect(await screen.findByText('Todas salen con el mismo formato y las mismas opciones, cada una en su archivo, dentro de un solo ZIP.')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Descargar ZIP' }))
  expect(clicked).toEqual(['/api/transcripts/export.zip?ids=t-a&ids=t-b&format=txt&lang=es'])
})

it('includes the active folder name when exporting multiple transcripts inside a folder', async () => {
  const inFolder = (media: string, transcript: string): OrganizedRecording => ({
    ...recordings[0]!,
    media_asset_id: media,
    filename: media + '.wav',
    folder_id: 'f1',
    latest_job: { id: 'j-' + media, state: 'COMPLETED', transcript_id: transcript },
  })
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('/export') ? new Response('Hola', { status: 200 }) : json({ folders, recordings: [inFolder('a', 't-a'), inFolder('b', 't-b')] }))))
  const clicked: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.getAttribute('href') ?? '') })
  render(<OrganizedLibrary folderId="f1" onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar a.wav' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar b.wav' }))
  fireEvent.click(screen.getByRole('button', { name: 'Exportar 2 transcripciones' }))
  expect(await screen.findByText('Todas salen con el mismo formato y las mismas opciones, cada una en su archivo, dentro de un solo ZIP.')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Descargar ZIP' }))
  expect(clicked).toEqual(['/api/transcripts/export.zip?ids=t-a&ids=t-b&format=txt&folder=Clases&lang=es'])
})

it('offers no export when none of the ticked recordings has a transcript', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ folders, recordings }))))
  render(<OrganizedLibrary onOpenJob={vi.fn()} onOpenProject={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Seleccionar uno.wav' }))
  expect(screen.queryByRole('button', { name: /^Exportar/ })).toBeNull()
})
