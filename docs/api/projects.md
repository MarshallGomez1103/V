# Projects and glossary — S13.01

Creating and listing projects is documented in [jobs.md](jobs.md) ("Projects");
renaming and deleting are in [library.md](library.md). This page covers the
per-project glossary. Errors have the shape `{"detail": {"code", "message"}}`;
no host paths. Common rules: [README.md](README.md).

## Project glossary

A short list of terms (proper names, acronyms, technical vocabulary) that
**biases** the engine toward those words. It never rewrites the transcribed
text: whatever the engine returns is stored literally.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/projects/{project_id}/glossary` | — | 200 `Glossary`; 404 `project_not_found` |
| `PUT /api/projects/{project_id}/glossary` | `{"terms": [str]}` | 200 `Glossary`, already normalized; 404 `project_not_found`; 422 `glossary_invalid` |

```json
{
  "terms": ["Mitochondria", "V"],
  "max_terms": 50,
  "max_term_length": 50,
  "applies_to": ["faster-whisper", "…"]
}
```

- `PUT` replaces the whole list. Each term is stripped; empty terms and exact
  duplicates are dropped (order is kept); `[]` clears the glossary.
- Limits: at most 50 terms of 50 printable characters (no line breaks or control
  characters). The limits fit within those of the strictest cloud provider. If
  they are not met: 422 `glossary_invalid` and **nothing** is saved (the previous
  glossary is kept).
- `applies_to` lists the engine ids that use the glossary; any other engine (for
  example whisper.cpp) ignores it. The UI says so.
- Persistence: table `project_glossaries` (migration `0007_project_glossary`),
  one row per project, deleted by cascade with the project.
- When a job is created, the current glossary is copied into its selection
  ([jobs.md](jobs.md)), so repeating that job uses the same terms.

## Recordings of a project

Every recording imported into a project (the upload is in [jobs.md](jobs.md)),
in import order, each with the latest transcription job it has.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/projects/{project_id}/recordings` | — | 200 `Recordings`; 404 `project_not_found` |

```json
{
  "recordings": [
    {
      "media_asset_id": "uuid",
      "filename": "class-1.mp3",
      "media_type": "audio/mpeg",
      "duration_ms": 3600000,
      "created_at": "2026-10-01T12:00:00+00:00",
      "latest_job": {
        "id": "uuid",
        "state": "COMPLETED",
        "transcript_id": "uuid",
        "model_id": "large-v3",
        "created_at": "2026-10-01T12:05:00+00:00"
      }
    }
  ]
}
```

- Order: `created_at`, then `media_asset_id`, so it is the same on every call.
- `latest_job` is the job with the greatest `created_at`, ties broken by job id.
  It is `null` while the recording has no job. `transcript_id` is
  `null` until the job has stored its transcript; `model_id` is the model the
  job selected. `media_type` and `duration_ms` can be `null` when the probe did
  not report them (the file extension fills a missing type).
- A project with no recordings answers `{"recordings": []}`.
- No value is a host path: the copy of each original lives in the data
  directory and is never exposed.

## Quality profiles

`GET /api/quality-profiles` (read-only; optional query `language`, for example
`?language=es`) returns
`{"default", "profiles": [{"name","label","label_code","description","description_code","parameters"}],
"recommendation": {"language","profile","measured","evidence","evidence_code","evidence_params","synthetic","unmeasured_profiles"}}`.
`label_code`, `description_code`, `evidence_code`, and `evidence_params` are
additive translation keys and interpolation parameters; legacy text fields are
preserved. `recommendation.profile` is `null` and `measured` is
`false` when there is no measurement for the language (or no language was given):
a recommendation is never invented. See [quality-profiles.md](../quality-profiles.md).
