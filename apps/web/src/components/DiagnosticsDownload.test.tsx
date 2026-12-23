import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setLang } from '../i18n/i18n'
import { DIAGNOSTICS_BUNDLE_URL, DiagnosticsDownload } from './DiagnosticsDownload'

afterEach(() => {
  setLang('es')
  vi.restoreAllMocks()
})

describe('DiagnosticsDownload', () => {
  it('downloads the redacted diagnostic bundle zip', () => {
    const clicked: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.getAttribute('href') ?? '')
    })

    render(<DiagnosticsDownload />)
    expect(screen.getByText(/sin rutas personales/i)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Descargar diagnóstico' }))

    expect(clicked).toEqual([DIAGNOSTICS_BUNDLE_URL])
  })
})
