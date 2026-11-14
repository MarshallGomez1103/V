import { describe, expect, it } from 'vitest'

import { MESSAGES } from './messages'

// A project is the one organizing noun: the product never says "folder" for it.
const PROJECT_KEYS = Object.keys(MESSAGES).filter((key) => key.startsWith('organized.') || key === 'project.returnFolder' || key === 'err.project.project_has_organized_recordings')

describe('project wording', () => {
  it('covers the organized library, the way back from a project and its delete guard', () => {
    expect(PROJECT_KEYS.length).toBeGreaterThan(40)
  })

  it.each(PROJECT_KEYS)('%s never calls a project a folder', (key) => {
    const [es, en] = MESSAGES[key as keyof typeof MESSAGES]
    expect(es).not.toMatch(/carpeta/i)
    expect(en).not.toMatch(/folder/i)
  })

  it('names the panel after projects, not after audios', () => {
    expect(MESSAGES['organized.title'][0]).toBe('Mis proyectos')
    expect(MESSAGES['organized.title'][1]).toBe('My projects')
  })

  it('sends the user back to the project that shows the import progress', () => {
    expect(MESSAGES['organized.upload.active'][0]).toBe('Importación en curso. Vuelve al proyecto para ver el progreso.')
  })
})
