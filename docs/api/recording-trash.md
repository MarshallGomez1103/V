# Recording trash

The trash takes recordings out of the library without losing anything. A
recording in the trash keeps its stored files, transcripts, speakers and folder
assignment; it is only left out of `GET /api/library/organized` and the
project list. Restoring it puts it back where it was. Erasing it from the trash
deletes it for good. Common HTTP rules and error envelopes are in
[README.md](README.md).

Every write takes `{"media_asset_ids": ["uuid", ...]}` with 1 to 1000
recording IDs; repeated IDs count once. Each count in a reply is the number of
recordings in the request. Errors carry the affected `media_asset_ids` next to
`code` and `message`.

## `GET /api/library/trash`

Returns `200` with `recordings`, newest first. Each item has `media_asset_id`,
`project_id`, `filename`, `duration_ms`, `trashed_at`, `folder_id` and
`folder_name`. `folder_id` and `folder_name` are `null` when the recording goes
back to the library root.

## `POST /api/library/trash`

Moves recordings to the trash and returns `200` with `{"trashed": n}`. A
recording already in the trash stays there with its first date.

## `POST /api/library/trash/restore`

Puts recordings back in the library and returns `200` with `{"restored": n}`.
A recording that is not in the trash is left as it is.

## `POST /api/library/trash/erase`

Deletes recordings in the trash for good: the stored copy and its derivatives,
transcripts, speakers and jobs. The request needs the header
`X-VOZ-Action: erase-recordings`. Returns `200` with `{"erased": n}`. The
original file on the user's computer is never touched.

| Status | Code | Meaning |
| --- | --- | --- |
| 403 | `recording_erase_forbidden` | The `X-VOZ-Action` header is missing (erase only). |
| 404 | `media_not_found` | A recording does not exist. |
| 409 | `recording_busy` | A recording has a transcription that has not finished. |
| 409 | `recording_not_in_trash` | Erase only: a recording is not in the trash. |
| 422 | `trash_selection_invalid` | The list is empty, too long or not valid. |
| 500 | `recording_erase_failed` | A file could not be deleted; the recording stays in the trash. |
