export const GITHUB_ISSUES_URL = 'https://github.com/MarshallGomez1103/V/issues/new'

const SAFE_ERROR_CODE = /^[A-Za-z0-9_.-]{1,64}$/
const SAFE_VERSION = /^[0-9A-Za-z._+-]{1,32}$/

export interface IssueDraftInput {
  code: string | null
  version?: string | null
  os?: string | null
}

export interface IssueDraft {
  title: string
  body: string
  url: string
}

/** Strict allowlist so arbitrary free text or paths never enter a GitHub URL. */
export function sanitizeErrorCode(code: string | null): string {
  const trimmed = (code ?? '').trim()
  return SAFE_ERROR_CODE.test(trimmed) ? trimmed : 'unknown'
}

export function sanitizeVersion(version: string | null | undefined): string {
  const trimmed = (version ?? '').trim()
  return SAFE_VERSION.test(trimmed) ? trimmed : 'unknown'
}

/** Coarse OS family only (never the full user-agent string). */
export function detectOsLabel(userAgent?: string): string {
  const ua =
    userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent)
  const lower = ua.toLowerCase()
  if (lower.includes('win')) return 'Windows'
  if (lower.includes('android')) return 'Android'
  if (lower.includes('iphone') || lower.includes('ipad')) return 'iOS'
  if (lower.includes('mac')) return 'macOS'
  if (lower.includes('linux')) return 'Linux'
  return 'Unknown'
}

/** Build a redacted GitHub issue draft containing only version, OS, and code. */
export function buildIssueDraft(input: IssueDraftInput): IssueDraft {
  const safeCode = sanitizeErrorCode(input.code)
  const safeVersion = sanitizeVersion(input.version)
  const safeOs = input.os && ['Windows', 'macOS', 'Linux', 'Android', 'iOS'].includes(input.os)
    ? input.os
    : 'Unknown'
  const title = `Error: ${safeCode}`
  const body = [
    `Error code: ${safeCode}`,
    `V version: ${safeVersion}`,
    `OS: ${safeOs}`,
    '',
    'Steps to reproduce:',
    '- ',
  ].join('\n')
  const params = new URLSearchParams({ title, body })
  return {
    title,
    body,
    url: `${GITHUB_ISSUES_URL}?${params.toString()}`,
  }
}
