# Transcript export

Local endpoint (`127.0.0.1`); it calls no providers and uses no network. Errors
use `{"detail": {"code": "<snake_code>", "message": "<safe text>"}}`. Common
rules: [README.md](README.md).

`GET /api/transcripts/{transcript_id}/export?format=txt&timestamps=false&group_by_speaker=false`

| Parameter | Values | Default |
| --- | --- | --- |
| `format` | `txt`, `markdown`, `srt`, `vtt`, `json` | `txt` |
| `timestamps` | `true`/`false` | `false` |
| `group_by_speaker` | `true`/`false` | `false` |

## 200 response

The body is the UTF-8 document. Headers:

| `format` | `Content-Type` | Extension |
| --- | --- | --- |
| `txt` | `text/plain; charset=utf-8` | `.txt` |
| `markdown` | `text/markdown; charset=utf-8` | `.md` |
| `srt` | `application/x-subrip; charset=utf-8` | `.srt` |
| `vtt` | `text/vtt; charset=utf-8` | `.vtt` |
| `json` | `application/json` | `.json` |

- `Content-Disposition: attachment; filename="<ascii>"`. If the name contains
  non-ASCII characters, `filename*=UTF-8''<percent-encoded>` (RFC 5987) is added
  and `filename` stays as the ASCII equivalent (without diacritics).
- Base name: the imported audio file's name without extension (or, if missing
  or empty, the project name), sanitized by `safe_export_filename`: last
  component only, no separators, `..`, control characters or Windows reserved
  names, at most 100 characters, fallback `transcript`. It never contains host
  paths.
- `X-Content-Type-Options: nosniff`.

## The `json` format

`format=json` is the canonical, lossless interchange document: `{"format":
"voz.transcript", "version": 1, "transcript": …, "speakers": […], "segments":
[…]}` with sorted keys, ordered segments and a trailing newline, so equal inputs
produce byte-identical files. The identifier `voz.transcript` v1 is unchanged by
the rename to V, so existing exports stay valid
([ADR-0009](../adr/0009-rename-to-v.md)).

## Options (`txt` and `markdown` only)

- `timestamps=true`: a `[HH:MM:SS.mmm]` prefix per segment (in bold in Markdown:
  `**[HH:MM:SS.mmm]**`). SRT and VTT already include times.
- `group_by_speaker=true`: consecutive segments by the same speaker are grouped
  under their name (`Name:` in TXT, `## Name` in Markdown). A speaker who talks
  again after another one opens a new group. Segments without a speaker (or with
  a speaker that no longer exists) go under the literal label `Sin speaker`
  (emitted as-is by the exporter, regardless of UI language). Speakers are read
  from the project that owns the transcript.

Example of grouped TXT with times:

```
Ana:
[00:00:00.000] Hola, soy Ana

Sin speaker:
[00:00:03.000] sin dueño
```

## Errors

| Status | `code` | When |
| --- | --- | --- |
| 404 | `transcript_not_found` | The transcript does not exist |
| 422 | `export_format_unknown` | `format` is not one of the five |
| 422 | `export_option_unsupported` | `timestamps`/`group_by_speaker` with `srt`, `vtt` or `json` |

A non-boolean value in the options produces FastAPI's standard 422 validation
response. The format is validated before the database is queried.

## Several transcripts in one zip

`GET /api/transcripts/export.zip?ids=<id>&ids=<id>&format=txt&timestamps=false&group_by_speaker=false&folder=<name>&lang=<lang>`

Takes the same `format`, `timestamps` and `group_by_speaker` options and applies
them to every transcript. Optional `folder` and `lang` name the zip archive
`<folder>-<format>.zip`, or fall back to a localized name
(`transcripciones-<format>.zip` for Spanish/default, `transcripts-<format>.zip`
for English). Non-ASCII names include RFC 5987 `filename*=UTF-8''...`. The body
is a zip archive (`Content-Type: application/zip`) with one entry per transcript,
in the order of `ids`. A repeated id is exported once. Entry names are the same
safe names as a single export; when two would collide, the later ones become
`name (2).txt`, `name (3).txt` and so on, so no entry can leave the archive's
root. A missing transcript fails the whole request.

| Status | `code` | When |
| --- | --- | --- |
| 422 | `export_bundle_empty` | No `ids` |
| 422 | `export_bundle_too_large` | More than 200 distinct `ids` |

Every error of the single export applies too.

## Wiring

`create_export_router(ExportTranscript(transcripts, segments, speakers, projects,
media_assets))` in `voz.interfaces.api.export`; use case in
`voz.application.export.service`.
