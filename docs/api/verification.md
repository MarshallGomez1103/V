# Transcript verification

V can check a finished transcript against a *policy*: a short JSON file of
rules. Every check is deterministic and runs on this computer; nothing calls a
language model and nothing changes the transcript. The design is
[ADR-0014](../adr/0014-mcp-and-transcript-verification.md). Common HTTP rules
and error envelopes are in [README.md](README.md).

## Policies

A policy is stored as `<config>/policies/<id>.json` with owner-only
permissions. The built-in policy `default` always exists and cannot be
changed or deleted. A file that is not a valid policy is skipped and logged.

```json
{
  "schema": "v.transcript-policy/1",
  "id": "class",
  "version": 1,
  "name": "Class recordings",
  "description": "",
  "rules": [
    {"id": "loops", "check": "repeated_segments", "severity": "fail",
     "params": {"max_consecutive": 3}}
  ]
}
```

- `id`: 1–64 characters: lower-case letters, digits, `.`, `-` and `_`,
  starting with a letter or digit. It must equal the `{policy_id}` in the URL.
  Rule ids follow the same pattern and are unique within a policy.
- `version`: integer from 1. `name` and `description` are optional text of at
  most 200 characters. A policy is at most 64 KiB and has 1–50 rules.
- A rule has `id`, `check`, `severity` and optional `params`; a missing
  parameter takes its default.
- `severity`: `info`, `warn` or `fail`. Unknown keys are refused.

| `check` | Parameters (default) | Finds |
| --- | --- | --- |
| `gap_without_text` | `max_gap_ms` (30000), `include_edges` (true) | Time longer than the limit with no text, between segments or at the start and end of the recording. `no_text` when the transcript is empty. |
| `low_confidence_share` | `max_share` (0.2), `min_words` (50) | The share of words in segments flagged `low_confidence` is above the limit. |
| `flagged_segments` | `flags` (all quality flags), `max_count` (0) | More segments than allowed carry one of the listed quality flags. |
| `repeated_segments` | `max_consecutive` (3), `min_chars` (3) | The same text repeated in more consecutive segments than allowed. |
| `speaker_turn_flip` | `min_turn_ms` (1000), `max_overlap_ms` (200) | Speaker turns shorter than the limit (`speaker_turn_short`) or speakers overlapping more than the limit (`speaker_overlap`). |
| `speaker_count` | `min` (1), `max` (8) | The number of speakers is outside the range. |
| `language_mismatch` | none | The transcript's language differs from the language requested for its newest completed job. |

## `GET /api/verification/policies`

Returns `200` with `policies`: `id`, `version`, `name` and `builtin`, the
built-in policy first.

## `GET /api/verification/policies/{policy_id}`

Returns `200` with the policy document plus `builtin`. `404
policy_not_found`.

## `PUT /api/verification/policies/{policy_id}`

The body is the policy document. Returns `200` with the saved policy plus
`builtin: false`. An existing file is replaced.

| Status | Code | Meaning |
| --- | --- | --- |
| 409 | `policy_builtin_readonly` | The id is `default`. |
| 422 | `policy_invalid` | `errors` lists every problem as `{"path", "code"}`, with `path` a JSON Pointer (`/rules/2/params/max_gap_ms`). |

Error codes in `errors`: `json_invalid`, `text_invalid`, `too_large`,
`unknown_key`, `schema_unknown`, `id_invalid`, `id_mismatch`, `id_duplicate`,
`check_unknown`, `severity_invalid`, `type_invalid`, `out_of_range`,
`flag_invalid`, `rules_invalid`, `too_many_rules`.

## `DELETE /api/verification/policies/{policy_id}`

Requires the header `X-VOZ-Action: delete-policy`; without it the answer is
`403 policy_delete_forbidden`. Returns `204`. `404 policy_not_found`, `409
policy_builtin_readonly`.

## `GET /api/transcripts/{transcript_id}/verification`

Query: `policy` (default `default`). Returns `200`:

```json
{
  "transcript_id": "…",
  "policy": {"id": "default", "version": 1, "sha256": "…"},
  "result": "warn",
  "counts": {"info": 0, "warn": 2, "fail": 0},
  "checks": {"run": ["gap_without_text", "repeated_segments"], "skipped": []},
  "truncated": false,
  "findings": [
    {"rule_id": "loops", "check": "repeated_segments", "severity": "warn",
     "code": "repeated_segments", "path": "/segments/41",
     "segment_ids": ["…"], "start_ms": 123000, "end_ms": 131500,
     "measured": 5, "limit": 3}
  ]
}
```

`result` is `fail` when any `fail` finding exists, `warn` when any `warn`
finding exists, and `pass` otherwise; `info` findings never change it.
`sha256` is computed over the policy's canonical JSON, so a report names the
exact rules it used. At most 500 findings are returned; `truncated` is then
`true` and `counts` still count all of them. `path` points into the segment
list in time order.

| Status | Code | Meaning |
| --- | --- | --- |
| 404 | `transcript_not_found` | The transcript does not exist. |
| 404 | `policy_not_found` | The policy does not exist. |
