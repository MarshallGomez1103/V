import { useEffect, useId, useState } from 'react'
import { Button, InlineLoading, Select, SelectItem, Tag, Tooltip } from '@carbon/react'

import {
  listPolicies,
  verifyTranscript,
  type Finding,
  type Measure,
  type PolicySummary,
  type VerificationReport,
} from '../api/verification'
import { localeOf, useI18n, type Lang } from '../i18n/i18n'
import { MESSAGES, type MessageKey } from '../i18n/messages'
import { formatDuration, formatStamp } from '../lib/formatTime'
import { Notice } from './Notice'
import { Panel } from './Panel'
import './VerificationPanel.scss'

interface VerificationPanelProps {
  transcriptId: string
  onSelect: (segmentId: string | null, startMs: number) => void
}

const DEFAULT_POLICY = 'default'
const RESULT_TAG = { pass: 'green', warn: 'warm-gray', fail: 'red' } as const
const MS_CODES = new Set(['gap_without_text', 'no_text', 'speaker_turn_short', 'speaker_overlap'])

function seconds(ms: number, lang: Lang): string {
  if (ms >= 60_000) return formatDuration(ms)
  const value = new Intl.NumberFormat(localeOf(lang), { maximumFractionDigits: 1 }).format(ms / 1000)
  return `${value} s`
}

function show(code: string, value: Measure, lang: Lang): string {
  if (value === null) return '—'
  if (typeof value === 'string') return value
  if (MS_CODES.has(code)) return seconds(value, lang)
  if (code === 'low_confidence_share') {
    return new Intl.NumberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 1 }).format(value)
  }
  return new Intl.NumberFormat(localeOf(lang)).format(value)
}

function messageKey(prefix: string, name: string): MessageKey | null {
  const key = prefix + name
  return Object.hasOwn(MESSAGES, key) ? (key as MessageKey) : null
}

/** S19.06: verifica la transcripción con una política y lleva cada hallazgo a su punto del audio. */
export function VerificationPanel({ transcriptId, onSelect }: VerificationPanelProps) {
  const { t, lang } = useI18n()
  const selectId = useId()
  const [policies, setPolicies] = useState<PolicySummary[] | null>(null)
  const [policyId, setPolicyId] = useState(DEFAULT_POLICY)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState<VerificationReport | null>(null)
  const [error, setError] = useState<'load' | 'run' | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listPolicies(controller.signal).then(
      (list) => {
        setPolicies(list)
      },
      () => {
        if (!controller.signal.aborted) setError('load')
      },
    )
    return () => {
      controller.abort()
    }
  }, [])

  async function run() {
    setRunning(true)
    setError(null)
    try {
      const next = await verifyTranscript(transcriptId, policyId)
      setReport(next)
    } catch {
      setError('run')
    } finally {
      setRunning(false)
    }
  }

  function describe(finding: Finding): string {
    const vars = {
      measured: show(finding.code, finding.measured, lang),
      limit: show(finding.code, finding.limit, lang),
      code: finding.code,
    }
    return t(messageKey('ver.code.', finding.code) ?? 'ver.code.other', vars)
  }

  function checkName(check: string): string {
    const key = messageKey('ver.check.', check)
    return key ? t(key) : check
  }

  const groups = new Map<string, Finding[]>()
  for (const finding of report?.findings ?? []) {
    const list = groups.get(finding.rule_id) ?? []
    list.push(finding)
    groups.set(finding.rule_id, list)
  }

  return (
    <Panel
      titleId="verification-title"
      title={t('ver.title')}
      description={t('ver.description')}
      className="voz-verify"
      actions={
        report ? (
          <span role="status">
            <Tag type={RESULT_TAG[report.result]} size="md">
              {t(`ver.result.${report.result}`)}
            </Tag>
          </span>
        ) : null
      }
    >
      {error === 'load' ? (
        <Notice kind="error" role="alert" title={t('ver.loadFailed')} />
      ) : null}
      <div className="voz-verify__controls">
        <Select
          id={selectId}
          labelText={t('ver.policy')}
          value={policyId}
          disabled={running}
          onChange={(event) => {
            setPolicyId(event.target.value)
          }}
        >
          {(policies ?? [{ id: DEFAULT_POLICY, version: 1, name: '', builtin: true }]).map((policy) => (
            <SelectItem
              key={policy.id}
              value={policy.id}
              text={policy.builtin ? t('ver.policy.default') : policy.name || policy.id}
            />
          ))}
        </Select>
        {running ? (
          <InlineLoading description={t('ver.running')} />
        ) : (
          <Button kind="tertiary" size="md" onClick={() => void run()}>
            {report ? t('ver.rerun') : t('ver.run')}
          </Button>
        )}
      </div>
      {error === 'run' ? <Notice kind="error" role="alert" title={t('ver.failed')} /> : null}
      {report ? (
        <>
          <p className="voz-verify__counts">
            {t('ver.counts', report.counts)}
          </p>
          {report.findings.length === 0 ? <p className="voz-field-note">{t('ver.none')}</p> : null}
          {[...groups].map(([ruleId, findings]) => (
            <section key={ruleId} className="voz-verify__group" aria-label={checkName(findings[0]?.check ?? '')}>
              <h3 className="voz-verify__rule">
                {checkName(findings[0]?.check ?? '')}
                <span className="voz-verify__count">{findings.length}</span>
              </h3>
              <ul className="voz-verify__list">
                {findings.map((finding, index) => {
                  const start = finding.start_ms
                  const body = (
                    <>
                      <span className={`voz-verify__sev voz-verify__sev--${finding.severity}`}>
                        {t(`ver.sev.${finding.severity}`)}
                      </span>
                      {start === null ? null : (
                        <span className="voz-verify__time">
                          {formatStamp(start) +
                            (finding.end_ms === null ? '' : ' → ' + formatStamp(finding.end_ms))}
                        </span>
                      )}
                      <span className="voz-verify__text">{describe(finding)}</span>
                    </>
                  )
                  return (
                    <li key={`${ruleId}-${String(index)}`}>
                      {start === null ? (
                        <div className="voz-verify__item">{body}</div>
                      ) : (
                        <Tooltip description={t('ver.go')} align="top">
                          <button
                            type="button"
                            className="voz-verify__item"
                            onClick={() => {
                              onSelect(finding.segment_ids[0] ?? null, start)
                            }}
                          >
                            {body}
                          </button>
                        </Tooltip>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {report.truncated ? <p className="voz-field-note">{t('ver.truncated')}</p> : null}
          {report.skipped.length > 0 ? (
            <p className="voz-field-note">
              {t('ver.skipped', { checks: report.skipped.map(checkName).join(', ') })}
            </p>
          ) : null}
        </>
      ) : null}
    </Panel>
  )
}
