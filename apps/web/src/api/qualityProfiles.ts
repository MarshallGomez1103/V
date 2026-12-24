/**
 * Cliente de `GET /api/quality-profiles` (S13.02/S13.03/S13.11).
 * Ver docs/quality-profiles.md. La recomendación viene solo de mediciones
 * reales; sin medición el backend lo dice y no recomienda nada.
 */
import { translate } from '../i18n/i18n'
import { readErrorCode } from './errors'

export interface VadParameters {
  threshold: number
  min_speech_duration_ms: number
  min_silence_duration_ms: number
  speech_pad_ms: number
}

export interface QualityProfileParameters {
  name: string
  version: number
  beam_size: number
  temperature: number[]
  condition_on_previous_text: boolean
  no_speech_threshold: number
  /** `null`: VAD apagado. */
  vad: VadParameters | null
}

export interface QualityProfile {
  name: string
  label: string
  label_code?: string
  description: string
  description_code?: string
  parameters: QualityProfileParameters
}

export interface ProfileRecommendation {
  language: string | null
  /** Mejor perfil medido, o `null` si no hay medición. */
  profile: string | null
  measured: boolean
  evidence: string
  evidence_code?: string
  evidence_params?: Record<string, string>
  synthetic: boolean
  unmeasured_profiles: string[]
}

export interface QualityProfilesPayload {
  default: string
  profiles: QualityProfile[]
  recommendation: ProfileRecommendation
}

export class QualityProfilesError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'QualityProfilesError'
    this.code = code
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isOptionalStringRecord(value: unknown): boolean {
  if (value === undefined) {
    return true
  }
  return (
    isRecord(value) &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  )
}

function isProfile(value: unknown): value is QualityProfile {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.label === 'string' &&
    isOptionalString(value.label_code) &&
    typeof value.description === 'string' &&
    isOptionalString(value.description_code) &&
    isRecord(value.parameters)
  )
}

function isRecommendation(value: unknown): value is ProfileRecommendation {
  return (
    isRecord(value) &&
    (value.profile === null || typeof value.profile === 'string') &&
    typeof value.measured === 'boolean' &&
    typeof value.evidence === 'string' &&
    isOptionalString(value.evidence_code) &&
    isOptionalStringRecord(value.evidence_params) &&
    typeof value.synthetic === 'boolean' &&
    Array.isArray(value.unmeasured_profiles)
  )
}

function isPayload(value: unknown): value is QualityProfilesPayload {
  return (
    isRecord(value) &&
    typeof value.default === 'string' &&
    Array.isArray(value.profiles) &&
    value.profiles.every(isProfile) &&
    isRecommendation(value.recommendation)
  )
}

export async function getQualityProfiles(
  language?: string | null,
  signal?: AbortSignal,
): Promise<QualityProfilesPayload> {
  const query = language ? '?language=' + encodeURIComponent(language) : ''
  const response = await fetch('/api/quality-profiles' + query, {
    headers: { Accept: 'application/json' },
    ...(signal ? { signal } : {}),
  })
  let body: unknown
  try {
    body = (await response.json()) as unknown
  } catch {
    body = undefined
  }
  if (!response.ok) {
    throw new QualityProfilesError(
      readErrorCode(body) ?? 'http_' + String(response.status),
      translate('err.profiles.load'),
    )
  }
  if (!isPayload(body)) {
    throw new QualityProfilesError('invalid_response', translate('err.profiles.invalid'))
  }
  return body
}
