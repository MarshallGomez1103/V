import { type ReactNode, useState } from 'react'
import { Button } from '@carbon/react'
import { Checkmark, ChevronDown, ChevronUp, Copy } from '@carbon/icons-react'

import { translateCode, useI18n } from '../i18n/i18n'
import { Notice } from './Notice'
import './ErrorDetails.scss'

export interface ErrorDetailsProps {
  /** Stable backend error code (never a host path or stack trace). */
  code: string | null
  /** Plain translated error summary. */
  message: string
  /** Whether technical details start expanded. */
  defaultOpen?: boolean
  /** Optional extra action slot (e.g., report issue action). */
  extraActions?: ReactNode
}

/** Accessible error block: plain alert, actionable fix, expandable code, and safe copy. */
export function ErrorDetails({
  code,
  message,
  defaultOpen = false,
  extraActions,
}: ErrorDetailsProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(defaultOpen)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  const displayCode = code === null || code.trim() === '' ? t('err.details.unknown') : code
  const hint =
    code === null || code.trim() === ''
      ? t('job.fix.generic')
      : translateCode('job.fix.', code, 'job.fix.generic')

  const copyDetails = () => {
    const payload = [
      `${t('err.details.code')}: ${displayCode}`,
      message,
      `${t('err.details.action')}: ${hint}`,
    ].join('\n')
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    if (!clipboard?.writeText) {
      setCopyState('failed')
      return
    }
    void clipboard
      .writeText(payload)
      .then(() => {
        setCopyState('copied')
      })
      .catch(() => {
        setCopyState('failed')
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
          {extraActions}
          {copyState === 'idle' ? null : (
            <p className="voz-error-details__status" role="status">
              {t(copyState === 'copied' ? 'err.details.copied' : 'err.details.copyFailed')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
