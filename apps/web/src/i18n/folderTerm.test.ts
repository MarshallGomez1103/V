import { describe, expect, it } from 'vitest'

import { MESSAGES } from './messages'

// A folder is the one organizing noun of the library: the screens never call it a project.
const FOLDER_KEYS = Object.keys(MESSAGES).filter(
  (key) =>
    key.startsWith('organized.') ||
    key.startsWith('project.') ||
    key === 'lib.project.named' ||
    key === 'page.inicio.title' ||
    key === 'err.project.project_has_organized_recordings',
)

describe('folder wording', () => {
  it('covers the organized library, the folder screen and its delete guard', () => {
    expect(FOLDER_KEYS.length).toBeGreaterThan(60)
  })

  it.each(FOLDER_KEYS)('%s never calls a folder a project', (key) => {
    const [es, en] = MESSAGES[key as keyof typeof MESSAGES]
    expect(es).not.toMatch(/proyecto/i)
    expect(en).not.toMatch(/project/i)
  })

  // The transcript workspace still names the server-side project a recording belongs to: a loose audio's own
  // project is not a folder, so those two labels wait for a wording of their own.
  const PROJECT_LABELS = new Set(['media.description', 'props.project'])

  it('says folder or audio everywhere else, never project', () => {
    const offenders = Object.entries(MESSAGES)
      .filter(([key, [es, en]]) => !PROJECT_LABELS.has(key) && (/proyecto/i.test(es) || /project/i.test(en)))
      .map(([key]) => key)
    expect(offenders).toEqual([])
  })

  it('names the panel after folders, not after audios', () => {
    expect(MESSAGES['organized.title'][0]).toBe('Mis carpetas')
    expect(MESSAGES['organized.title'][1]).toBe('My folders')
  })

  it('sends the user back to the folder that shows the import progress', () => {
    expect(MESSAGES['organized.upload.active'][0]).toBe('Importación en curso. Vuelve a la carpeta para ver el progreso.')
  })
})
