/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// React components that accept a `title` prop for a heading/label rather than a native HTML tooltip.
const ALLOWED_TITLE_PROPS = new Set([
  'AccordionItem',
  'ActionableNotification',
  'CollectionCard',
  'DismissibleTag',
  'MediaPanel',
  'Modal',
  'ModelGroupSection',
  'Notice',
  'Panel',
  'QueueStart',
  'Section',
])

const COMPONENTS_DIR = resolve(__dirname)

describe('accessible hints guard', () => {
  it('avoids native HTML title attributes in component TSX files', () => {
    const files = readdirSync(COMPONENTS_DIR).filter(
      (name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'),
    )
    expect(files.length).toBeGreaterThan(20)

    const offenders: string[] = []
    const tagPattern = /<([A-Za-z0-9_.]+)\b((?:=>|[^<>])*?)\btitle=/gs

    for (const file of files) {
      const source = readFileSync(resolve(COMPONENTS_DIR, file), 'utf8')
      for (const match of source.matchAll(tagPattern)) {
        const tag = match[1] ?? ''
        if (!ALLOWED_TITLE_PROPS.has(tag)) {
          const line = source.slice(0, match.index ?? 0).split('\n').length
          offenders.push(`${file}:${String(line)} <${tag} title=...>`)
        }
      }
    }

    expect(offenders).toEqual([])
  })
})
