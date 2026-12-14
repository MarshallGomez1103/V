# ADR-0016: Virtual folders in the recording library

- Status: Accepted
- Date: 2026-11-12
- Owners: V maintainers
- Scope: library-wide organization of individual recordings
- Related: [ADR-0012](0012-project-folders.md), [ADR-0015](0015-transcription-range-and-project-queue.md), [library folder API](../api/library-folders.md)

## Context

Recordings can already share a project, but existing recordings may belong to
different projects. Organizing those recordings together must not require moving
immutable originals, changing ownership, or discarding transcripts and jobs.

## Decision

Terminology: the interface calls a library folder a *project*; the API, the
database and this ADR keep the technical name *folder*. The physical project
that owns imported files is the *upload project*.

The library exposes a flat set of virtual folders. Each recording has at most
one folder assignment, independent of the project that owns its files. An
unassigned recording appears at the library root. Assignments can be changed in
batches; they do not move or rename files or change the recording's project.
All requested identifiers are validated before a batch is changed.

Creating a folder also creates its upload project in the same database
transaction. The folder's `upload_project_id` identifies the destination for
new uploads. Uploading and assigning an uploaded recording are separate
operations; if an assignment is not saved after upload, the recording remains at the root
and can be organized later.

Deleting a folder removes its assignments: the recordings return to the root.
It never deletes recordings, files or transcripts. The upload project exists
only to receive the folder's imports, so it is deleted in the same transaction
when it has no recordings and no glossary; otherwise it is kept as an ordinary
project and listed with the others. The API response reports which happened
(`upload_project_deleted`). Deleting a physical project is refused while it owns
a library folder or has recordings assigned to any library folder. The check runs before file
deletion and shares an admission gate with assignment changes.

Migration `0012_library_folders` adds the folder and assignment tables. Existing
recordings have no assignments and remain at the root. The proposed nested
project folders in ADR-0012 are distinct and are not implemented by this
decision. A future migration for them needs a new revision identifier.

## Consequences and alternatives

A folder can group recordings from several physical projects without copying
media. The existing project queue still operates on a physical project, not on
an arbitrary library folder. Moving media between physical projects was rejected
because file locations and dependent jobs and transcripts follow the owning
project. Nested folders within a project remain a separate proposal.

## Current evidence

`src/voz/application/library_folders.py`,
`src/voz/infrastructure/persistence/library_folders.py`,
`src/voz/interfaces/api/library_folders.py`,
`src/voz/application/projects.py`, and
`migrations/versions/0012_library_folders.py` implement the contract.
`tests/integration/test_library_folders_storage.py`,
`tests/integration/test_library_folders_deletion.py`, and
`tests/integration/persistence/test_library_folders_migration_0012.py` cover
storage, deletion protection, and migration behavior.

## Amendment: subfolders (2026-12)

Library folders can be nested. This answers the roadmap item S19.01 for the
folders people actually see in the library; the project folders proposed in
[ADR-0012](0012-project-folders.md) stay unimplemented.

- Migration `0013_library_subfolders` adds a nullable `library_folders.parent_id`.
  Existing folders keep `null` and stay at the top level; no row is rewritten,
  and the start-up backup of [ADR-0002](0002-sqlite-persistence.md) runs first.
- The parent is checked by the use case, not by a foreign key, so the column is
  added without rebuilding the table. A parent that no longer exists is read as
  the top level, so a folder can never disappear from the tree.
- Names are unique among siblings. `name_key` stays globally unique: a
  subfolder's key is its parent's id, the unit separator `U+001F` and the folded
  name. Names refuse control characters, so these keys never collide with a
  top-level key and no index had to change.
- At most five levels, counting the top level. Moving a folder takes its
  subfolders and recordings with it; moving it inside itself is refused.
- A folder with subfolders cannot be deleted or merged (`409
  folder_has_subfolders`). Its subfolders are moved or deleted first, as
  ADR-0012 decided for the same reason: reorganizing a hand-built tree silently
  cannot be undone with one action.
- Every folder, nested or not, keeps its own upload project, so imports and
  project deletion keep working unchanged.

Evidence: `tests/integration/test_library_subfolders.py`,
`tests/integration/test_library_folders_contract.py` and
`tests/integration/persistence/test_library_subfolders_migration_0013.py`.
