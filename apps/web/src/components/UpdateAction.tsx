import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { HeaderGlobalAction, Modal } from '@carbon/react'
import { Upgrade } from '@carbon/icons-react'

import { applyUpdate, getUpdateStatus, type UpdateStatus } from '../api/appUpdate'
import { shutdownServer } from '../api/shutdown'
import { useI18n } from '../i18n/i18n'
import type { MessageKey } from '../i18n/messages'
import { Notice } from './Notice'

/** Cada cuánto se vuelve a mirar `main` con V abierto (6 h). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

const REASONS: Record<string, MessageKey> = {
  local_changes: 'update.reason.local_changes',
  local_commits: 'update.reason.local_commits',
  not_on_main: 'update.reason.not_on_main',
  merge_failed: 'update.reason.merge_failed',
  fetch_failed: 'update.reason.fetch_failed',
}

interface UpdateActionProps {
  jobActive: boolean
  uploadActive?: boolean
  /** V se cerró para abrir la versión nueva. */
  onClosed: () => void
}

/** Botón «Actualizar V» del header: solo aparece cuando `main` tiene cambios nuevos. */
export function UpdateAction({ jobActive, uploadActive = false, onClosed }: UpdateActionProps) {
  const { t, tn } = useI18n()
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MessageKey | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const look = () => {
      void getUpdateStatus(controller.signal).then((next) => {
        if (!controller.signal.aborted && next !== null) {
          setStatus((current) => (current?.state === 'updated' ? current : next))
        }
      })
    }
    look()
    const timer = window.setInterval(look, UPDATE_CHECK_INTERVAL_MS)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [])

  if (status === null || (status.state !== 'available' && status.state !== 'updated')) {
    return null
  }
  const updated = status.state === 'updated'

  const close = () => {
    if (!busy) {
      setOpen(false)
      setProblem(null)
    }
  }

  const update = () => {
    if (busy || uploadActive) return
    setBusy(true)
    setProblem(null)
    applyUpdate()
      .then((next) => {
        // Un bloqueo deja el diálogo abierto con el motivo; «al día» lo cierra.
        if (next.state === 'updated' || next.state === 'up_to_date') {
          setStatus(next)
        } else {
          setProblem(REASONS[next.reason ?? ''] ?? 'update.failed')
        }
      })
      .catch(() => {
        setProblem('update.failed')
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const restart = () => {
    if (busy || uploadActive) return
    setBusy(true)
    shutdownServer()
      .then(onClosed)
      .catch(() => {
        setProblem('update.closeFailed')
        setBusy(false)
      })
  }

  return (
    <>
      <HeaderGlobalAction
        aria-label={updated ? t('update.ready') : t('update.button')}
        tooltipAlignment="end"
        onClick={() => {
          setOpen(true)
        }}
      >
        <Upgrade size={20} />
      </HeaderGlobalAction>
      {open
        ? createPortal(
            <Modal
              open
              size="sm"
              modalHeading={updated ? t('update.doneTitle') : t('update.title')}
              closeButtonLabel={t('common.close')}
              primaryButtonText={
                updated
                  ? busy
                    ? t('shutdown.closing')
                    : t('update.restart')
                  : busy
                    ? t('update.updating')
                    : t('update.confirm')
              }
              secondaryButtonText={t('update.later')}
              primaryButtonDisabled={busy || uploadActive}
              onRequestClose={close}
              onRequestSubmit={updated ? restart : update}
            >
              <p>
                {updated
                  ? t('update.doneBody')
                  : tn('update.body', status.behind)}
              </p>
              {uploadActive ? (
                <Notice kind="warning" role="alert" title={t('update.activeUpload')} />
              ) : null}
              {jobActive ? (
                <Notice
                  kind="warning"
                  role="alert"
                  title={updated ? t('shutdown.activeJob') : t('update.activeJob')}
                />
              ) : null}
              {problem !== null ? <Notice kind="error" role="alert" title={t(problem)} /> : null}
            </Modal>,
            document.body,
          )
        : null}
    </>
  )
}
