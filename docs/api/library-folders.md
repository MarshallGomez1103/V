# Library projects (API name: folders)

A project in the library organizes individual recordings without changing which
physical project owns their files and without moving files. The interface calls
this object a *project*; the routes, fields and error codes below keep the
technical name *folder* and are stable. The physical project that receives the
files imported into a library project is its *upload project*. Unassigned
recordings appear at the library root. A folder can contain subfolders, up to
five levels deep counting the top level. Common HTTP rules and error envelopes are
in [README.md](README.md).

## `GET /api/library/organized`

Returns `200` with `folders` and `recordings` arrays. A folder has `id`, `name`,
`upload_project_id` and `parent_id`, which is `null` for a top-level folder.
Folders are listed flat, ordered by name without case; the client builds the
tree. Each recording has `media_asset_id`, `project_id`,
`project_name`, `filename`, `media_type`, `duration_ms`, `created_at`,
`folder_id` and `latest_job`. The nullable `folder_id` is `null` at the root.
The nullable `latest_job` contains `id`, `state`, `transcript_id`, `model_id`
and `created_at` when present. `media_type` and `duration_ms` can also be null.
The latest job is selected per recording, by creation time and ID.

## `POST /api/library/folders`

Body: `{"name": "Research", "parent_id": "uuid"}`; `parent_id` is optional and
`null` or absent creates a top-level folder. Returns `201` and the folder object.
The name is trimmed, must contain 1–200 characters and no control characters,
and must be unique among the folders of the same parent after Unicode NFC
normalization and case folding: two subfolders called "Cut 1" can live in
different parents. Creating the folder and its upload project is one database
transaction.

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `folder_not_found` | The parent folder does not exist. |
| 409 | `folder_name_conflict` | The parent already has a folder with this name. |
| 422 | `folder_name_invalid` | The name is invalid. |
| 422 | `folder_too_deep` | The new folder would be deeper than five levels. |

Upload to `upload_project_id` using the existing media import API, then assign
the resulting recording to the folder. These are separate operations: if the
upload succeeds but the assignment is not saved, the recording remains at the root.

## `PATCH /api/library/folders/{folder_id}`

Body: `{"name": "Research"}`, `{"parent_id": "uuid"}` or both. Returns `200`
and the updated folder object. A present `"parent_id": null` moves the folder to
the top level; an absent `parent_id` leaves it where it is. The folder moves with
its subfolders and recordings. Names follow the creation rules in the
destination. Renaming or moving the folder does not rename its upload project
or its files.

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `folder_not_found` | The folder or the new parent does not exist. |
| 409 | `folder_name_conflict` | The destination already has a folder with this name. |
| 422 | `folder_name_invalid` | The name is invalid. |
| 422 | `folder_update_empty` | Neither `name` nor `parent_id` was sent. |
| 422 | `folder_cycle` | The new parent is the folder itself or one of its subfolders. |
| 422 | `folder_too_deep` | The folder's deepest subfolder would be deeper than five levels. |

## `DELETE /api/library/folders/{folder_id}`

Returns `200` with `{"upload_project_deleted": true | false}`, `404
folder_not_found`, or `409 folder_has_subfolders` when the folder still has
subfolders: move or delete them first, nothing is removed. The folder's recordings return to the root; files,
transcripts and recordings are never deleted. The deletion removes the
assignments, the project and, in the same transaction, its upload project when
that upload project has no recordings and no glossary
(`"upload_project_deleted": true`). If it still holds recordings or a glossary it
is kept as an ordinary physical project and appears in the project list
(`"upload_project_deleted": false`).

## `POST /api/library/folders/adopt`

Body: `{"project_id": "uuid"}`. Returns `200` and the folder object. Makes an
existing physical project a library project: the folder takes the project's name
and its upload project is that same project, so nothing is copied or moved. The
new folder is a top-level folder. The
project's recordings that are not organized yet are placed in the new folder;
recordings already placed in another folder stay there. Calling it again for the
same project returns the same folder.

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `project_not_found` | The project does not exist. |
| 409 | `folder_name_conflict` | A project already has this name. |

## `POST /api/library/folders/{folder_id}/merge`

Body: `{"target_folder_id": "uuid"}`. Returns `200` with
`{"upload_project_deleted": true | false}`. Every recording of the folder moves to
the target and the source folder is removed, in one transaction; files and
transcripts are never deleted. The source's upload project is dropped only when
it has no recordings and no glossary, as in a deletion.

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `folder_not_found` | The source or the target does not exist. |
| 409 | `folder_has_subfolders` | The source still has subfolders. |
| 422 | `folder_same` | The source and the target are the same folder. |

## `PUT /api/library/folder-assignment`

Body: `{"media_asset_ids": ["uuid"], "folder_id": "uuid"}`. Returns `204` with
no body. A `null` folder ID removes assignments and returns the recordings to
the root. The array accepts 1–1000 UUIDs; repeated IDs are deduplicated. Every
recording and the destination folder are checked before any assignments are
changed. `404 media_not_found` or `404 folder_not_found` leaves the batch
unchanged. Malformed IDs and invalid array sizes return FastAPI's `422`
validation response.

A physical project cannot be deleted while it is the upload project of a library
project or contains recordings assigned to one: `DELETE /api/projects/{project_id}` returns
`409 project_has_organized_recordings` before deleting its files. Remove the
relevant assignments and, when applicable, the library project before deleting
the physical project. Project deletion remains a destructive action as described in
[library.md](library.md).
