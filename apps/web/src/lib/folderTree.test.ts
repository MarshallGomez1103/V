import { describe, expect, it } from 'vitest'

import type { LibraryFolder } from '../api/organizedLibrary'
import { canHoldSubfolder, childrenOf, moveTargets, pathName, subtreeHeight, subtreeOf } from './folderTree'

const folder = (id: string, parent: string | null, name = id): LibraryFolder => ({ id, name, upload_project_id: 'p-' + id, parent_id: parent })

const tree = [
  folder('course', null, 'Course'),
  folder('cut', 'course', 'Cut 1'),
  folder('class', 'cut', 'Class 3'),
  folder('other', null, 'Other'),
  folder('orphan', 'gone', 'Orphan'),
]

describe('folderTree', () => {
  it('lists children and treats a missing parent as the top level', () => {
    expect(childrenOf(tree, null).map((item) => item.id)).toEqual(['course', 'other', 'orphan'])
    expect(childrenOf(tree, 'course').map((item) => item.id)).toEqual(['cut'])
  })

  it('names a folder with its parents', () => {
    expect(pathName(tree, 'class')).toBe('Course / Cut 1 / Class 3')
    expect(pathName(tree, 'other')).toBe('Other')
  })

  it('knows the subtree and its height', () => {
    expect([...subtreeOf(tree, 'course')].sort()).toEqual(['class', 'course', 'cut'])
    expect(subtreeHeight(tree, 'course')).toBe(3)
    expect(subtreeHeight(tree, 'class')).toBe(1)
  })

  it('never offers moving a folder inside itself, where it already is, or too deep', () => {
    expect(moveTargets(tree, 'course').map((item) => item.id)).toEqual(['other', 'orphan'])
    expect(moveTargets(tree, 'cut').map((item) => item.id)).toEqual(['other', 'orphan'])
    const deep = [folder('a', null), folder('b', 'a'), folder('c', 'b'), folder('d', 'c'), folder('e', 'd'), folder('x', null), folder('y', 'x')]
    expect(moveTargets(deep, 'x').map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(canHoldSubfolder(deep, 'd')).toBe(true)
    expect(canHoldSubfolder(deep, 'e')).toBe(false)
  })
})
