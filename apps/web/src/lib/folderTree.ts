import type { LibraryFolder } from '../api/organizedLibrary'

/** Same limit as the server: a top-level folder is level 1. */
export const MAX_FOLDER_DEPTH = 5

type Tree = readonly LibraryFolder[]

const byId = (folders: Tree) => new Map(folders.map((folder) => [folder.id, folder]))

/** Direct subfolders of `parentId` (null: the top level), in the server's order. */
export function childrenOf(folders: Tree, parentId: string | null): LibraryFolder[] {
  const known = byId(folders)
  // A parent that no longer exists counts as the top level, like on the server.
  return folders.filter((folder) => (folder.parent_id !== null && known.has(folder.parent_id) ? folder.parent_id : null) === parentId)
}

/** The folder and its parents, from the top level down. */
export function pathOf(folders: Tree, folderId: string): LibraryFolder[] {
  const known = byId(folders)
  const path: LibraryFolder[] = []
  let current = known.get(folderId)
  while (current && !path.includes(current)) {
    path.unshift(current)
    current = current.parent_id === null ? undefined : known.get(current.parent_id)
  }
  return path
}

/** "Course / Cut 1 / Class 3": the folder's name with its parents, to tell apart folders with the same name. */
export function pathName(folders: Tree, folderId: string): string {
  return pathOf(folders, folderId).map((folder) => folder.name).join(' / ')
}

/** Ids of the folder and every folder inside it. */
export function subtreeOf(folders: Tree, folderId: string): Set<string> {
  const ids = new Set([folderId])
  let grew = true
  while (grew) {
    grew = false
    for (const folder of folders) {
      if (folder.parent_id !== null && ids.has(folder.parent_id) && !ids.has(folder.id)) { ids.add(folder.id); grew = true }
    }
  }
  return ids
}

/** Levels in the folder's subtree, the folder included. */
export function subtreeHeight(folders: Tree, folderId: string): number {
  let height = 0
  let level = [folderId]
  const seen = new Set<string>()
  while (level.length > 0) {
    height += 1
    level.forEach((id) => seen.add(id))
    level = folders.filter((folder) => folder.parent_id !== null && level.includes(folder.parent_id) && !seen.has(folder.id)).map((folder) => folder.id)
  }
  return height
}

/** Folders a new subfolder can go into: those not already at the deepest level. */
export function canHoldSubfolder(folders: Tree, folderId: string): boolean {
  return pathOf(folders, folderId).length < MAX_FOLDER_DEPTH
}

/** Folders that `folderId` can move into: never itself or inside itself, and never deeper than the limit. */
export function moveTargets(folders: Tree, folderId: string): LibraryFolder[] {
  const inside = subtreeOf(folders, folderId)
  const height = subtreeHeight(folders, folderId)
  const current = folders.find((folder) => folder.id === folderId)?.parent_id ?? null
  return folders.filter((folder) => !inside.has(folder.id) && folder.id !== current && pathOf(folders, folder.id).length + height <= MAX_FOLDER_DEPTH)
}
