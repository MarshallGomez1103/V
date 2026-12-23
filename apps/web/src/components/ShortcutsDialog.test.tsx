import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isEditableTarget, SHORTCUTS } from '../lib/shortcuts'
import { ShortcutsDialog } from './ShortcutsDialog'

describe('ShortcutsDialog', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders every shortcut entry when open and closes via close button or Escape', () => {
    const onClose = vi.fn()
    render(<ShortcutsDialog open={true} onClose={onClose} />)

    expect(screen.getByRole('heading', { name: 'Atajos de teclado' })).toBeDefined()
    for (const entry of SHORTCUTS) {
      for (const key of entry.keys) {
        expect(screen.getByText(key)).toBeDefined()
      }
    }

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('isEditableTarget', () => {
  it('returns true for form controls and contentEditable elements', () => {
    for (const tag of ['input', 'textarea', 'select']) {
      expect(isEditableTarget(document.createElement(tag))).toBe(true)
    }
    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    expect(isEditableTarget(editable)).toBe(true)
  })

  it('returns false for non-editable elements and null', () => {
    expect(isEditableTarget(document.createElement('div'))).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})
