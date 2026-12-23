import { type ReactNode, useEffect, useState } from 'react'
import { Button, Modal } from '@carbon/react'
import { Checkmark, ChevronDown, ChevronUp, Copy, Launch } from '@carbon/icons-react'

import { getHealth } from '../api/health'
import { translateCode, useI18n } from '../i18n/i18n'
import { buildIssueDraft, detectOsLabel } from '../lib/githubIssue'
import { Notice } from './Notice'
import './ErrorDetails.scss'

export interface ErrorDetailsProps {
  /** Stable backend error code (never a host path or stack trace). */
  code: string | null
  /** Plain translated error summary. */
  message: string
  /** Whether technical details start expanded. */
  defaultOpen?: boolean
  /** Optional extra action slot. */
  extraActions?: ReactNode
}

/** Accessible error block: plain alert, fix hint, expandable code, copy, and GitHub report preview. */
export function ErrorDetails({
  code,
  message,
  defaultOpen = false,
  extraActions,
}: ErrorDetailsProps) {
  const { t } = useI18n()
  const errorKey = `${code ?? ''}\u0000${message}`
  const [open, setOpen] = useState(defaultOpen)
  const [copyResult, setCopyResult] = useState<{
    key: string
    state: 'copied' | 'failed'
  } | null>(null)
  const copyState = copyResult?.key === errorKey ? copyResult.state : 'idle'
  const [reportOpen, setReportOpen] = useState(false)
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    if (!reportOpen || version !== null) {
      return
    }
    const controller = new AbortController()
    getHealth(controller.signal)
      .then((health) => {
        setVersion(health.version ?? 'unknown')
      })
      .catch(() => {
        setVersion('unknown')
      })
    return () => {
      controller.abort()
    }
  }, [reportOpen, version])

  const displayCode = code === null || code.trim() === '' ? t('err.details.unknown') : code
  const hint =
    code === null || code.trim() === ''
      ? t('job.fix.generic')
      : translateCode('job.fix.', code, 'job.fix.generic')
  const issueDraft = buildIssueDraft({
    code,
    version,
    os: detectOsLabel(),
  })

  const copyDetails = () => {
    const payload = [
      `${t('err.details.code')}: ${displayCode}`,
      message,
      `${t('err.details.action')}: ${hint}`,
    ].join('\n')
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    if (!clipboard?.writeText) {
      setCopyResult({ key: errorKey, state: 'failed' })
      return
    }
    void clipboard
      .writeText(payload)
      .then(() => {
        setCopyResult({ key: errorKey, state: 'copied' })
      })
      .catch(() => {
        setCopyResult({ key: errorKey, state: 'failed' })
      })
  }

  return (
    <div className="voz-error-details">
      <Notice kind="error" title={message} />
      <div className="voz-error-details__panel">
        <p className="voz-error-details__hint">
          <strong>{t('err.details.action')}:</strong> {hint}
        </p>
        {open ? (
          <dl className="voz-error-details__meta">
            <dt>{t('err.details.code')}</dt>
            <dd>
              <code>{displayCode}</code>
            </dd>
          </dl>
        ) : null}
        <div className="voz-error-details__actions">
          <Button
            kind="ghost"
            size="sm"
            renderIcon={open ? ChevronUp : ChevronDown}
            aria-expanded={open}
            onClick={() => {
              setOpen((current) => !current)
            }}
          >
            {t(open ? 'err.details.hide' : 'err.details.show')}
          </Button>
          <Button
            kind="tertiary"
            size="sm"
            renderIcon={copyState === 'copied' ? Checkmark : Copy}
            onClick={copyDetails}
          >
            {t('err.details.copy')}
          </Button>
          <Button
            kind="ghost"
            size="sm"
            renderIcon={Launch}
            onClick={() => {
              setReportOpen(true)
            }}
          >
            {t('err.details.report')}
          </Button>
          {extraActions}
          {copyState === 'idle' ? null : (
            <p className="voz-error-details__status" role="status">
              {t(copyState === 'copied' ? 'err.details.copied' : 'err.details.copyFailed')}
            </p>
          )}
        </div>
      </div>
      {reportOpen ? (
        <Modal
          open
          size="sm"
          closeButtonLabel={t('common.close')}
          modalHeading={t('err.details.reportTitle')}
          primaryButtonText={t('err.details.reportConfirm')}
          secondaryButtonText={t('common.cancel')}
          onRequestClose={() => {
            setReportOpen(false)
          }}
          onSecondarySubmit={() => {
            setReportOpen(false)
          }}
          onRequestSubmit={() => {
            window.open(issueDraft.url, '_blank', 'noopener,noreferrer')
            setReportOpen(false)
          }}
        >
          <p className="voz-field-note">{t('err.details.reportNote')}</p>
          <p className="voz-error-details__hint">
            <strong>{t('err.details.reportFieldTitle')}:</strong> {issueDraft.title}
          </p>
          <pre
            className="voz-error-details__preview"
            aria-label={t('err.details.reportFieldBody')}
          >
            {issueDraft.body}
          </pre>
        </Modal>
      ) : null}
    </div>
  )
}
