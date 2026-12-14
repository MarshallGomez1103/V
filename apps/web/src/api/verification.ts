/** `/api/verification` y el informe de una transcripción (ADR-0014): solo lee, nunca cambia el texto. */
import { readErrorCode } from './errors'

export type Severity = 'info' | 'warn' | 'fail'
export type VerificationResult = 'pass' | 'warn' | 'fail'
export type Measure = number | string | null

export interface PolicySummary {
  id: string
  version: number
  name: string
  builtin: boolean
}

export interface Finding {
  rule_id: string
  check: string
  severity: Severity
  code: string
  segment_ids: string[]
  start_ms: number | null
  end_ms: number | null
  measured: Measure
  limit: Measure
}

export interface VerificationReport {
  policy: { id: string; version: number }
  result: VerificationResult
  counts: Record<Severity, number>
  skipped: string[]
  truncated: boolean
  findings: Finding[]
}

export class VerificationError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'VerificationError'
    this.code = code
  }
}

const SEVERITIES: readonly string[] = ['info', 'warn', 'fail']
const RESULTS: readonly string[] = ['pass', 'warn', 'fail']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value
    : null
}

function measure(value: unknown): Measure | undefined {
  return value === null || typeof value === 'number' || typeof value === 'string'
    ? value
    : undefined
}

function time(value: unknown): number | null | undefined {
  return value === null || typeof value === 'number' ? value : undefined
}

function readFinding(value: unknown): Finding | null {
  if (!isRecord(value)) return null
  const { rule_id, check, severity, code } = value
  const segmentIds = strings(value.segment_ids)
  const start = time(value.start_ms)
  const end = time(value.end_ms)
  const measured = measure(value.measured)
  const limit = measure(value.limit)
  if (
    typeof rule_id !== 'string' ||
    typeof check !== 'string' ||
    typeof code !== 'string' ||
    typeof severity !== 'string' ||
    !SEVERITIES.includes(severity) ||
    segmentIds === null ||
    start === undefined ||
    end === undefined ||
    measured === undefined ||
    limit === undefined
  ) {
    return null
  }
  return {
    rule_id,
    check,
    severity: severity as Severity,
    code,
    segment_ids: segmentIds,
    start_ms: start,
    end_ms: end,
    measured,
    limit,
  }
}

export function readReport(value: unknown): VerificationReport | null {
  if (!isRecord(value) || !isRecord(value.policy) || !isRecord(value.counts)) return null
  const { result } = value
  if (typeof result !== 'string' || !RESULTS.includes(result)) return null
  const policyId = value.policy.id
  const version = value.policy.version
  if (typeof policyId !== 'string' || typeof version !== 'number') return null
  const counts = { info: 0, warn: 0, fail: 0 }
  for (const severity of ['info', 'warn', 'fail'] as const) {
    const count = value.counts[severity]
    if (typeof count !== 'number') return null
    counts[severity] = count
  }
  const checks = isRecord(value.checks) ? value.checks : null
  const skipped = checks ? strings(checks.skipped) : null
  if (skipped === null || !Array.isArray(value.findings)) return null
  const findings: Finding[] = []
  for (const item of value.findings) {
    const finding = readFinding(item)
    if (finding === null) return null
    findings.push(finding)
  }
  return {
    policy: { id: policyId, version },
    result: result as VerificationResult,
    counts,
    skipped,
    truncated: value.truncated === true,
    findings,
  }
}

function readPolicies(value: unknown): PolicySummary[] | null {
  if (!isRecord(value) || !Array.isArray(value.policies)) return null
  const policies: PolicySummary[] = []
  for (const item of value.policies) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.version !== 'number' ||
      typeof item.name !== 'string'
    ) {
      return null
    }
    policies.push({ id: item.id, version: item.version, name: item.name, builtin: item.builtin === true })
  }
  return policies
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new VerificationError('network_error')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new VerificationError(readErrorCode(body) ?? 'verification_failed')
  }
  return body
}

export async function listPolicies(signal?: AbortSignal): Promise<PolicySummary[]> {
  const policies = readPolicies(await getJson('/api/verification/policies', signal))
  if (policies === null) throw new VerificationError('invalid_response')
  return policies
}

export async function verifyTranscript(
  transcriptId: string,
  policyId: string,
  signal?: AbortSignal,
): Promise<VerificationReport> {
  const url =
    `/api/transcripts/${encodeURIComponent(transcriptId)}/verification` +
    `?policy=${encodeURIComponent(policyId)}`
  const report = readReport(await getJson(url, signal))
  if (report === null) throw new VerificationError('invalid_response')
  return report
}
