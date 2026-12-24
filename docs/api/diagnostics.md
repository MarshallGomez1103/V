# Diagnostics bundle

Local read-only endpoint (`127.0.0.1`); it loads no models, makes no network
calls, and never alters the database.

`GET /api/diagnostics/bundle`

## 200 response

Returns a redacted ZIP archive (`Content-Type: application/zip`,
`Content-Disposition: attachment; filename="voz-diagnostics.zip"`,
`X-Content-Type-Options: nosniff`) containing the same files produced by
`voz doctor --bundle`:

- `doctor.json`: local prerequisite checks with home and XDG paths redacted.
- `versions.json`: Python, platform, and key package versions.
- `database.json`: Alembic schema revision, project count, job counts by state,
  and stable error codes of failed jobs.
- `README.txt`: summary of what is included and excluded.

It never includes the SQLite database, audio/video files, transcripts, project
or file names, models, or environment variable values (optional API keys are
reported only as `set` or `unset`).
