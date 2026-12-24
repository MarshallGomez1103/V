import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Breadcrumb, BreadcrumbItem, Column, Content, Grid, Theme } from '@carbon/react'

import type { JobView } from './api/jobs'
import { adoptProject } from './api/organizedLibrary'
import { Busy } from './components/Busy'
import { AppHeader } from './components/AppHeader'
import { ClosedScreen } from './components/ClosedScreen'
import { HealthStatus } from './components/HealthStatus'
import { OrganizedLibrary } from './components/OrganizedLibrary'
import type { ImportResult } from './components/NewProjectCard'
import { ServerBanner } from './components/ServerBanner'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { useLibrary } from './hooks/useLibrary'
import { useRecordingFolder } from './hooks/useRecordingFolder'
import { useRoute } from './hooks/useRoute'
import { useServerStatus } from './hooks/useServerStatus'
import { useI18n } from './i18n/i18n'
import type { MessageKey } from './i18n/messages'
import { HOME, routeToHash, type Route } from './lib/navigation'
import { isEditableTarget } from './lib/shortcuts'
import type { TrimRange } from './lib/trimRange'
import { useAppearance } from './theme/appearance'
import './App.scss'

// Vistas secundarias: chunks aparte para mantener pequeño el bundle inicial.
const Workspace = lazy(() =>
  import('./components/Workspace').then((m) => ({ default: m.Workspace })),
)
const NewTranscription = lazy(() =>
  import('./components/NewTranscription').then((m) => ({ default: m.NewTranscription })),
)
const LiveWorkspace = lazy(() =>
  import('./components/LiveWorkspace').then((m) => ({ default: m.LiveWorkspace })),
)
const SpeakWorkspace = lazy(() =>
  import('./components/SpeakWorkspace').then((m) => ({ default: m.SpeakWorkspace })),
)
const ModelManager = lazy(() =>
  import('./components/ModelManager').then((m) => ({ default: m.ModelManager })),
)
const ProvidersSettings = lazy(() =>
  import('./components/ProvidersSettings').then((m) => ({ default: m.ProvidersSettings })),
)
const TrashScreen = lazy(() =>
  import('./components/TrashScreen').then((m) => ({ default: m.TrashScreen })),
)

type PageName = 'home' | 'nueva' | 'vivo' | 'speak' | 'modelos' | 'proveedores' | 'papelera'

const PAGE_KEYS: Record<PageName, { title: MessageKey; description: MessageKey }> = {
  home: { title: 'page.inicio.title', description: 'page.inicio.description' },
  nueva: { title: 'page.transcribir.title', description: 'page.transcribir.description' },
  vivo: { title: 'page.vivo.title', description: 'page.vivo.description' },
  speak: { title: 'page.speak.title', description: 'page.speak.description' },
  modelos: { title: 'page.modelos.title', description: 'page.modelos.description' },
  proveedores: {
    title: 'page.proveedores.title',
    description: 'page.proveedores.description',
  },
  papelera: { title: 'page.papelera.title', description: 'page.papelera.description' },
}

function routeTitleKey(route: Route): MessageKey {
  switch (route.name) {
    case 'home':
    case 'carpeta':
      return 'page.inicio.title'
    case 'nueva':
      return 'page.transcribir.title'
    case 'trabajo':
      return 'page.trabajo.title'
    case 'proyecto':
      return 'page.proyecto.title'
    case 'vivo':
      return 'page.vivo.title'
    case 'speak':
      return 'page.speak.title'
    case 'modelos':
      return 'page.modelos.title'
    case 'proveedores':
      return 'page.proveedores.title'
    case 'papelera':
      return 'page.papelera.title'
  }
}

/** Header of the transcribe screen for a recording already in the library: the way back and its name. */
function RecordingHeader({ imported }: { imported: ImportResult }) {
  const { t } = useI18n()
  const folder = useRecordingFolder(imported.media.media_asset_id)
  return (
    <header className="voz-page__header">
      <Breadcrumb aria-label={t('nav.crumbs')} noTrailingSlash>
        <BreadcrumbItem href="#/">{t('work.crumb.home')}</BreadcrumbItem>
        {folder === null ? null : (
          <BreadcrumbItem href={'#/f/' + encodeURIComponent(folder.id)}>{folder.name}</BreadcrumbItem>
        )}
        <BreadcrumbItem isCurrentPage>{imported.media.filename}</BreadcrumbItem>
      </Breadcrumb>
      <h1 tabIndex={-1} className="voz-page__title voz-page__title--wrap">{t('page.transcribir.one', { name: imported.media.filename })}</h1>
      <p className="voz-page__description">{t('page.transcribir.one.description')}</p>
    </header>
  )
}

function PageHeader({ page }: { page: PageName }) {
  const { t } = useI18n()
  const keys = PAGE_KEYS[page]
  return (
    <header className="voz-page__header">
      <h1 tabIndex={-1} className="voz-page__title">{t(keys.title)}</h1>
      <p className="voz-page__description">{t(keys.description)}</p>
    </header>
  )
}

export function App() {
  const { t } = useI18n()
  const { resolved, accent } = useAppearance()
  const [closed, setClosed] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const server = useServerStatus(!closed)
  const library = useLibrary()
  const [organizingUpload, setOrganizingUpload] = useState(false)
  const [route, navigate] = useRoute()
  // Grabación del último trabajo creado en esta sesión: el espacio de trabajo la usa de inmediato.
  const [seed, setSeed] = useState<ImportResult | null>(null)
  // `key` reinicia la pantalla «Nueva» (tras crear un trabajo o al ajustar uno ya hecho).
  const [fresh, setFresh] = useState<{ key: number; initial: ImportResult | null }>({
    key: 0,
    initial: null,
  })
  // Último tramo elegido por grabación (en esta sesión): la pantalla de recorte lo recupera y las filas lo muestran.
  const [trims, setTrims] = useState<Record<string, TrimRange>>({})
  const changeTrim = useCallback((mediaAssetId: string, range: TrimRange | null) => {
    setTrims((current) => {
      const next = { ...current }
      if (range === null) {
        delete next[mediaAssetId]
      } else {
        next[mediaAssetId] = range
      }
      return next
    })
  }, [])
  // Voz/Modelos/Proveedores se montan en la primera visita y luego se conservan ocultos
  // (el texto escrito en Voz sobrevive a un paso por Modelos).
  const [visited, setVisited] = useState({
    nueva: false,
    vivo: false,
    speak: false,
    modelos: false,
    proveedores: false,
  })
  if (
    (route.name === 'nueva' && !visited.nueva) ||
    (route.name === 'vivo' && !visited.vivo) ||
    (route.name === 'speak' && !visited.speak) ||
    (route.name === 'modelos' && !visited.modelos) ||
    (route.name === 'proveedores' && !visited.proveedores)
  ) {
    setVisited({
      nueva: visited.nueva || route.name === 'nueva',
      vivo: visited.vivo || route.name === 'vivo',
      speak: visited.speak || route.name === 'speak',
      modelos: visited.modelos || route.name === 'modelos',
      proveedores: visited.proveedores || route.name === 'proveedores',
    })
  }
  const [modelsVersion, setModelsVersion] = useState(0)
  const refreshModels = useCallback(() => {
    setModelsVersion((version) => version + 1)
  }, [])

  // Al volver a Inicio la lista se actualiza (jobs nuevos, estados, borrados).
  const { reload: reloadLibrary } = library
  const homeActive = route.name === 'home' || route.name === 'carpeta'
  useEffect(() => {
    if (homeActive) {
      reloadLibrary()
    }
  }, [homeActive, reloadLibrary])

  const routeHash = routeToHash(route)
  const prevRouteHashRef = useRef(routeHash)

  useEffect(() => {
    document.title = closed ? t('closed.doc') : `${t(routeTitleKey(route))} · ${t('app.name')}`
  }, [closed, route, t])

  // Move focus to the active route's h1 on navigation (never on initial mount).
  useEffect(() => {
    if (closed || routeHash === prevRouteHashRef.current) {
      prevRouteHashRef.current = routeHash
      return
    }
    prevRouteHashRef.current = routeHash
    const focusHeading = (): boolean => {
      const headings = document.querySelectorAll<HTMLHeadingElement>('#main-content h1')
      const active = Array.from(headings).find((node) => node.closest('[hidden]') === null)
      if (!active) {
        return false
      }
      if (!active.hasAttribute('tabindex')) {
        active.setAttribute('tabindex', '-1')
      }
      active.focus()
      return true
    }
    let observer: MutationObserver | null = null
    const frame = window.requestAnimationFrame(() => {
      if (focusHeading()) {
        return
      }
      const container = document.getElementById('main-content')
      if (!container) {
        return
      }
      observer = new MutationObserver(() => {
        if (document.activeElement !== document.body && document.activeElement !== null) {
          observer?.disconnect()
          observer = null
          return
        }
        if (focusHeading()) {
          observer?.disconnect()
          observer = null
        }
      })
      observer.observe(container, { childList: true, subtree: true })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [closed, routeHash])

  useEffect(() => {
    if (closed) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditableTarget(event.target)
      ) {
        return
      }
      if (event.key === '?') {
        event.preventDefault()
        setShortcutsOpen((open) => !open)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [closed])

  // Retired `#/p/<id>` route: adopt the legacy project as a folder and redirect to `#/f/<id>`.
  const retiredProjectId = route.name === 'proyecto' ? route.projectId : null
  useEffect(() => {
    if (retiredProjectId === null) {
      return
    }
    let active = true
    void adoptProject(retiredProjectId)
      .then((folder) => {
        if (active) {
          navigate({ name: 'carpeta', folderId: folder.id }, { replace: true })
        }
      })
      .catch(() => {
        if (active) {
          navigate(HOME, { replace: true })
        }
      })
    return () => {
      active = false
    }
  }, [navigate, retiredProjectId])

  const created = useCallback(
    (job: JobView, imported: ImportResult) => {
      setSeed(imported)
      setFresh((current) => ({ key: current.key + 1, initial: null }))
      navigate({ name: 'trabajo', jobId: job.id })
    },
    [navigate],
  )
  const adjust = useCallback(
    (imported: ImportResult) => {
      setFresh((current) => ({ key: current.key + 1, initial: imported }))
      navigate({ name: 'nueva' })
    },
    [navigate],
  )
  // «Transcribir un audio» from Home: a blank screen, unless one is already being prepared there.
  const startNew = useCallback(() => {
    setFresh((current) => (current.initial === null ? current : { key: current.key + 1, initial: null }))
    navigate({ name: 'nueva' })
  }, [navigate])
  const goTo = useCallback(
    (target: Route) => {
      navigate(target)
    },
    [navigate],
  )

  if (closed) {
    return <ClosedScreen />
  }

  const processing =
    library.phase === 'ready' &&
    library.items.some(
      (item) =>
        item.latest_job !== null &&
        !['COMPLETED', 'FAILED', 'CANCELLED'].includes(item.latest_job.state),
    )

  return (
    <Theme theme={resolved} className="voz-app" {...{ 'data-accent': accent }}>
      <AppHeader
        route={route}
        onNavigate={goTo}
        jobActive={processing}
        uploadActive={organizingUpload}
        onClosed={() => {
          setClosed(true)
        }}
      />

      <Content id="main-content" className="voz-content">
        {server.down ? (
          <div className="voz-banner">
            <ServerBanner onRetry={server.check} />
          </div>
        ) : null}
        {organizingUpload && !homeActive ? <p role="status">{t('organized.upload.active')}</p> : null}

        <div hidden={!homeActive}>
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              {route.name === 'carpeta' ? null : <PageHeader page="home" />}
              {server.down || !homeActive ? null : <HealthStatus />}
            </Column>
            <Column sm={4} md={8} lg={16}>
              <OrganizedLibrary
                active={homeActive}
                folderId={route.name === 'carpeta' ? route.folderId : null}
                onNavigateFolder={(folderId) => { goTo(folderId ? { name: 'carpeta', folderId } : HOME) }}
                onOpenJob={(jobId) => { goTo({ name: 'trabajo', jobId }) }}
                onOpenProject={(projectId) => {
                  goTo({ name: 'proyecto', projectId })
                }}
                onUploadingChange={setOrganizingUpload}
                projects={library}
                onReloadProjects={library.reload}
                onTranscribe={adjust}
                onNewTranscription={startNew}
                trims={trims}
                modelsVersion={modelsVersion}
              />
            </Column>
          </Grid>
        </div>

        <div hidden={route.name !== 'nueva'}>
          {visited.nueva ? (
            <Suspense fallback={<Busy description={t('common.loading')} />}>
              <NewTranscription
                key={fresh.key}
                initialImported={fresh.initial}
                initialTrim={fresh.initial === null ? null : (trims[fresh.initial.media.media_asset_id] ?? null)}
                onTrimChange={changeTrim}
                modelsVersion={modelsVersion}
                onCreated={created}
                recordingHeader={(imported) => <RecordingHeader imported={imported} />}
                header={
                  <>
                    <PageHeader page="nueva" />
                    {server.down || route.name !== 'nueva' ? null : <HealthStatus />}
                  </>
                }
              />
            </Suspense>
          ) : null}
        </div>

        {route.name === 'trabajo' ? (
          <Suspense fallback={<Busy description={t('common.loading')} />}>
            <Workspace
              key={route.jobId}
              jobId={route.jobId}
              seed={seed}
              library={library}
              onAdjust={adjust}
              onGoHome={() => {
                goTo(HOME)
              }}
              onOpenModels={() => {
                goTo({ name: 'modelos' })
              }}
            />
          </Suspense>
        ) : null}

        {route.name === 'proyecto' ? (
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <Busy description={t('common.loading')} />
            </Column>
          </Grid>
        ) : null}

        {route.name === 'papelera' ? (
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <PageHeader page="papelera" />
              <Suspense fallback={<Busy description={t('common.loading')} />}>
                <TrashScreen />
              </Suspense>
            </Column>
          </Grid>
        ) : null}

        <div hidden={route.name !== 'vivo'}>
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <PageHeader page="vivo" />
              {visited.vivo ? (
                <Suspense fallback={<Busy description={t('common.loading')} />}>
                  <LiveWorkspace
                    active={route.name === 'vivo'}
                    modelsVersion={modelsVersion}
                    onOpenModels={() => {
                      goTo({ name: 'modelos' })
                    }}
                  />
                </Suspense>
              ) : null}
            </Column>
          </Grid>
        </div>

        <div hidden={route.name !== 'speak'}>
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <PageHeader page="speak" />
              {visited.speak ? (
                <Suspense fallback={<Busy description={t('common.loading')} />}>
                  <SpeakWorkspace
                    modelsVersion={modelsVersion}
                    onOpenModels={() => {
                      goTo({ name: 'modelos' })
                    }}
                  />
                </Suspense>
              ) : null}
            </Column>
          </Grid>
        </div>

        <div hidden={route.name !== 'modelos'}>
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <PageHeader page="modelos" />
              {visited.modelos ? (
                <Suspense fallback={<Busy description={t('common.loading')} />}>
                  <ModelManager onModelsChanged={refreshModels} />
                </Suspense>
              ) : null}
            </Column>
          </Grid>
        </div>

        <div hidden={route.name !== 'proveedores'}>
          <Grid narrow className="voz-grid">
            <Column sm={4} md={8} lg={16}>
              <PageHeader page="proveedores" />
              {visited.proveedores ? (
                <Suspense fallback={<Busy description={t('common.loading')} />}>
                  <ProvidersSettings onChanged={refreshModels} />
                </Suspense>
              ) : null}
            </Column>
          </Grid>
        </div>
      </Content>
      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => {
          setShortcutsOpen(false)
        }}
      />
    </Theme>
  )
}
