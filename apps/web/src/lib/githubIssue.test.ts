import { describe, expect, it } from 'vitest'

import {
  buildIssueDraft,
  detectOsLabel,
  GITHUB_ISSUES_URL,
  sanitizeErrorCode,
} from './githubIssue'

describe('githubIssue', () => {
  it('builds a prefilled GitHub URL with only safe code, version, and OS', () => {
    const draft = buildIssueDraft({
      code: 'model_missing',
      version: '0.2.0',
      os: 'Linux',
    })

    expect(draft.title).toBe('Error: model_missing')
    expect(draft.body).toContain('Error code: model_missing')
    expect(draft.body).toContain('V version: 0.2.0')
    expect(draft.body).toContain('OS: Linux')
    expect(draft.url.startsWith(`${GITHUB_ISSUES_URL}?`)).toBe(true)
    const parsed = new URL(draft.url)
    expect(parsed.searchParams.get('title')).toBe(draft.title)
    expect(parsed.searchParams.get('body')).toBe(draft.body)
  })

  it('strips paths, spaces, or transcript-like strings from error codes and versions', () => {
    expect(sanitizeErrorCode('/tmp/secret/file.wav')).toBe('unknown')
    expect(sanitizeErrorCode('secret transcript text')).toBe('unknown')
    const draft = buildIssueDraft({
      code: '/tmp/private/audio.wav',
      version: '0.2.0; rm -rf /',
      os: 'CustomHost/1.2',
    })
    expect(draft.body).toContain('Error code: unknown')
    expect(draft.body).toContain('V version: unknown')
    expect(draft.body).toContain('OS: Unknown')
    expect(draft.url).not.toContain('private')
    expect(draft.url).not.toContain('audio.wav')
  })

  it('maps user agents to coarse OS families only', () => {
    expect(detectOsLabel('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Linux')
    expect(detectOsLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows')
    expect(detectOsLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('macOS')
    expect(detectOsLabel('')).toBe('Unknown')
  })
})
