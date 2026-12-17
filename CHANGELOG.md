# Changelog

All notable changes to V are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adopts
[semantic versioning](https://semver.org/spec/v2.0.0.html) with the rules in
[docs/release.md](docs/release.md). While the version is `0.x`, a minor change
may break compatibility.

Entries written before the rename were translated from Spanish and keep the
former product name VOZ where they describe it.

## [Unreleased]

### Fixed

- Multi-transcript ZIP export (`GET /api/transcripts/export.zip`) no longer
  fails with a 422 JSON error (`export.json`): the export router is now
  registered before `/api/transcripts/{transcript_id}` so the static ZIP
  route is never shadowed.
- Local Faster Whisper transcription (`turbo`, `large-v3`, and other Faster
  Whisper models) no longer fails with `transcription_provider_failed` on
  PyAV 19: normalized 16 kHz mono PCM16 WAV audio is now decoded directly to
  `float32` samples instead of going through `faster-whisper`'s
  `av.open(..., metadata_errors="ignore")` path.
- The Update button now compares with the newest `main` on GitHub even when
  the copy was cloned from another branch or with `--single-branch`; before, it
  could miss updates or fail to check.

### Added

- «Usar Parakeet V3» in «Añadir modelo propio» fills the link of NVIDIA
  Parakeet TDT 0.6B v3 (sherpa-onnx int8 export), the speech-to-text model the
  open-source app Handy recommends by default. «Comprobar enlace» still shows the
  size and license, and nothing downloads until the person confirms. The button
  appears only when Sherpa ONNX ASR is installed.
- A trash for recordings: «Mover a la papelera» on any recording, or on the
  ticked ones, takes them out of the library with an undo, and the new
  «Papelera» screen (`#/papelera`) restores them to their folder or deletes
  them for good after a confirmation. Routes under `/api/library/trash`;
  migration `0014_recording_trash` adds the table. Deleting a loose recording
  from its row now goes through the trash instead of deleting it at once.
- Retry from a finished transcription queue: «Reintentar N audios» opens the
  start panel for the recordings that failed or were cancelled, and each such
  row has its own «Reintentar», so another engine can be picked.
- Export several transcripts at once: tick recordings in a folder and choose
  «Exportar», and every finished transcript downloads in one ZIP with the same
  format and options (`GET /api/transcripts/export.zip`).
- Subfolders in the library: a folder can hold folders up to five levels
  deep. `POST /api/library/folders` takes a `parent_id`, `PATCH` moves a folder
  with `parent_id`, and every folder in `GET /api/library/organized` reports its
  `parent_id`. Names only need to be unique inside the same parent. Migration
  `0013_library_subfolders` keeps every existing folder at the top level.
- The library screen shows a folder's subfolders, creates one with "Nueva
  subcarpeta", moves a folder with "Mover carpeta" and shows the whole path in
  the breadcrumb. Home lists only top-level folders, and a folder with
  subfolders asks to move or delete them before it can be deleted.
- A **Verificación** panel beside a finished transcript: pick the rules,
  press Verify and see the result, the counts and each finding grouped by
  rule. Clicking a finding plays that point of the audio and highlights the
  segment.
- Transcript verification: `GET /api/transcripts/{id}/verification` checks a
  transcript against a JSON policy (long gaps without text, doubtful speech,
  repeated lines, impossible speaker turns, speaker count, language) and
  reports each finding with its segments. A built-in `default` policy works
  with no setup; others are saved under `/api/verification/policies`. The
  checks are deterministic and never change the transcript (ADR-0014).
- `v mcp`: an MCP server over stdio so coding assistants such as Claude Code
  can transcribe files from allowed folders with a running V, follow the job,
  read the transcript and verify it. Loopback only, local models only, no
  tool that deletes or changes anything (docs/mcp.md).
- `GET /api/transcripts/{id}` returns a transcript's ids, language and segment
  count.
- Model Manager filters: search by name, id or source, and filter by task,
  language, "runs on" (GPU-accelerated or CPU only), download size, license and
  installed state, with an "N of M models" count and a clear action. Sort by
  name, size or published error rate. Multilingual models that do not list a
  language show as "not verified for this language".
- `GET /api/models` adds `languages`, `device`, `license_id`, `ram_bytes` and
  `published_quality`. The only figures are Whisper tiny, base, small and
  medium on FLEURS Spanish from the Whisper paper, marked as upstream results.
- Live transcription: a new **En vivo** page listens to the microphone and
  shows the text while you speak, with an imported Parakeet (or Whisper)
  sherpa-onnx model. Each pause closes a line; copy or download the text.
  Everything runs on this computer (ADR-0017).
- Update V from the app: when `main` has new changes, an Update button appears
  in the header. It fast-forwards this folder's git checkout and then offers
  to close V so it opens with the new version. Edited files, local commits or
  another branch are reported and never overwritten.
- Projects in the library: group recordings from any import into named
  projects, move them with a button or by dragging, and open a project to see
  its recordings. Moving a recording never copies, moves or deletes its file.
- Import several recordings at once into a project, with progress per file.
- Name-based suggestions: V proposes groups of recordings with similar names
  and creates nothing until you accept one.
- Transcribe on a recording row opens it ready to transcribe, where you can
  choose the part to transcribe without importing the file again. Start and
  end can be typed as mm:ss or h:mm:ss.
- Drop files anywhere on a project screen or an open library project to
  import them.
- `POST /api/projects/{project_id}/transcription-queue` accepts an optional
  `media_asset_ids` list (1 to 1000 ids) to queue only those recordings, in the
  order they were added.
- The Move menu of loose recordings lists every project shown on Home, including
  older ones, and offers a New project option that creates it and moves the
  ticked recordings in one step. An older project becomes a library project
  when it is chosen (same project, nothing copied).
- Merge a project into another: all its recordings move to the chosen project
  and the source stops existing. Files and transcripts are never deleted.
  Routes `POST /api/library/folders/adopt` and
  `POST /api/library/folders/{folder_id}/merge`.

### Changed (home screen)

- The home screen lists library projects as cards, older projects as cards and
  the recordings not placed in any project, instead of a single table.
- Close server is refused while an upload is running.
- Home, a project and an older project now share one layout: a header with the
  project name and how many of its audios are transcribed, a Transcribe all
  button, one table of audios (with Open, Transcribe and a More actions menu per
  row) and the upload area at the end. Ticking audios inside a project
  transcribes exactly those.
- Loose audios get a Transcribe one audio button beside them, and an older
  project that holds a single recording is listed as that loose recording,
  which can be deleted from its row, instead of as a card of one.
- Transcribing a single recording opens a screen titled with its name and a
  breadcrumb back to Home.
- The project screens say "audios" everywhere instead of mixing it with
  "grabaciones".
- The library calls its groups folders ("carpetas") instead of projects, in
  both Spanish and English.
- The single-audio import screen, the glossary and the error messages no
  longer say "project": the import asks for the audio's name and its button
  reads "Importar audio".
- The transcript screen names the folder that holds the audio ("Carpeta
  Analítica") in the player and the properties, and shows none for a loose
  audio, instead of the recording's internal project. Transcribing an audio
  of a folder keeps that folder in the way back.
- A running folder queue shows how long it has been running and an estimate
  of the time left next to its percentage.

### Changed

- Dependencies brought up to their newest releases within the same major
  version, at least a week old: FastAPI 0.165, Starlette 1.10, SQLAlchemy 2.1,
  Uvicorn 0.55, Pydantic 2.14, ONNX Runtime 1.32, NumPy 2.5, Carbon 1.122,
  React 19.3 and Vite 8.3, among others. Vite stays on 8.3 because 8.4 folds
  the lazy screens into the first download and breaks the size budget. FastAPI now pulls in
  `opentelemetry-api` itself; V does not use it. Major upgrades (TypeScript 7,
  Vitest 5, jsdom 31, huggingface-hub 2) are left for their own change.
- Database migration 0012_library_folders adds library projects and their
  assignments; the database is backed up automatically before it runs.
  Existing recordings stay where they were.
- Deleting a library project never deletes recordings. Its import project is
  removed with it only when that import project holds no recordings and no
  glossary; otherwise it stays in the project list.
- A project whose recordings are placed in a library project can no longer be
  deleted until they are removed from it.
- PyAV is locked at 18.1.1: 18.1.0 was withdrawn for a double free when
  decoding audio with custom channel layouts.
- Speak: with no voice chosen yet, V picks a ready model made only for the
  interface language before a multilingual one, so Spanish starts on Piper
  instead of Kokoro, whose own voice list warns that its non-English voices
  may be thin. A voice you chose stays chosen.

## [0.2.0] - 2026-11-11

### Added

- Transcribe only part of a recording: choose a start and an end on the
  waveform (mouse or keyboard), play that stretch, and transcribe it. Segment,
  word and speaker times stay those of the full recording.
- Project view: drop several recordings into one project; each is copied into
  the data directory and the dropped file is never changed. Keyboard use of
  this screen is not covered by an automated test yet.
- "Transcribe project": transcribes a project's recordings one by one as a
  queue with progress and counts. A failed recording does not stop the others,
  already transcribed ones are skipped and reported, and the queue resumes in
  order after V restarts. Local engines only.
- `v --version`, and the version shown in Settings.

### Changed

- Database migration 0011 adds transcription ranges and queues; the database is
  backed up automatically before it runs.

## [0.1.0] - 2026-11-11

First versioned cut of the tree: everything that existed in the repository
up to this date. The version number in this file is not a release; a release
is a tag plus published artifacts and only happens with the maintainer's
explicit authorization (see [docs/release.md](docs/release.md)).

### Added

- Single-instance protection: only one V server can use a data directory at a
  time. A second `v` on another port with the same data prints
  "Another V server is already using this data directory.", exits with code 1
  and does not open the browser; on the same port it reuses the open server
  and exits with code 0. The lock is an operating-system file lock
  (`instance.lock` in the state directory) released automatically when the
  server stops, so no stale lock remains. Tested on Linux; Windows and macOS
  are experimental and not verified on real hardware.
- A contract test (`tests/contract/test_api_docs_match_routes.py`) that fails
  when a route served by the application is missing from `docs/api/` or a page
  names an endpoint that is not served; `docs/api/README.md` gains a "Route
  registration and availability" section.
- Troubleshooting entry for the "Another V server is already using this data
  directory." message, and a CONTRIBUTING rule to document every new route in
  `docs/api/`.
- Architecture decision records 0012 to 0014, all **Proposed** (not
  implemented): project folders, model catalog filters, and an MCP server with
  transcript verification.
- `voz` CLI (Typer): starts the local server on `127.0.0.1:8765` and opens the
  browser unless `--no-browser` is given; `voz doctor` (`--json`, `--redact`)
  checks FFmpeg/ffprobe, port, XDG paths, disk, ASR runtime and GPU without
  loading models.
- Local web application served by the API itself (React + Vite; the compiled
  bundle ships inside the wheel): projects, audio/video upload, engine choice,
  job screen with SSE progress, virtualized segment list, original-audio player
  with synchronized seek, waveform with zoom, search, and segment editing with
  autosave and conflict control.
- Safe ingestion with FFmpeg: immutable original with SHA-256, per-stream
  validation, normalization to mono 16 kHz, cancellation and temporary-file
  cleanup, free-disk-space check.
- Local chunked transcription with SQLite checkpoints, cancellation between
  chunks and resumption of interrupted jobs at startup; optional Faster Whisper
  adapter (`asr-local` extra, which includes the CUDA 12 wheels
  `nvidia-cublas-cu12` and `nvidia-cudnn-cu12` on Linux).
- Optional transcription providers beyond Faster Whisper: whisper.cpp (when a
  `whisper-cli` is available) and opt-in cloud providers (OpenAI and
  ElevenLabs Scribe) that are never enabled implicitly.
- Automatic local speaker diarization with sherpa-onnx (no torch, no token),
  as an optional job stage; see [ADR-0007](docs/adr/0007-local-diarization-sherpa-onnx.md).
- Native word-level timestamps from Faster Whisper
  ([ADR-0008](docs/adr/0008-word-timestamps.md)).
- SQLite persistence (WAL) with Alembic migrations applied at startup (`0001`
  to `0004`), data under the XDG directories.
- HTTP export to TXT, Markdown, SRT, VTT and the canonical `voz.transcript` v1
  JSON (with per-speaker and timestamp variants).
- Packaging: reproducible wheel and sdist with `uv build`
  (`scripts/check-reproducible-build.sh`), `scripts/checksums.sh` for
  `SHA256SUMS`, installation check with `uv tool install`
  (`scripts/check-install.sh`), a CI packaging job and the
  [Linux installation guide](docs/install/linux.md).
- Documentation: ADRs 0001-0006, C4 diagrams, `docs/api/` contracts,
  `CONTRIBUTING`, `CODE_OF_CONDUCT`, `SECURITY`, `NOTICE` and fixture licenses.
- Windows, macOS and Linux with a double click: `Iniciar-Windows.bat`,
  `Iniciar-Mac.command` and `Iniciar-Linux.sh` install `uv` if missing and
  start VOZ; FFmpeg/ffprobe are downloaded once if missing (pinned by commit
  and SHA-256); native paths on Windows and macOS and a portable filesystem
  layer (`safe_fs`). Guide in [docs/install/windows-macos.md](docs/install/windows-macos.md).
- A second double click reuses the VOZ instance that is already open instead of
  launching another server.
- **Close server** button (`POST /api/shutdown`) and desktop shortcut
  (`GET/POST /api/desktop-shortcut`), both protected by an anti-CSRF header.
- Installable as an app from Chrome/Edge (PWA: manifest and own icons), first
  phase of the [Tauri packaging plan](docs/packaging/tauri-plan.md).
- New interface built on the IBM Carbon Design System: UI Shell, White/Gray
  10/90/100 and automatic themes, 8 accent colors, Spanish and English (i18n
  es/en), tooltips on technical terms and IBM Plex bundled locally (the bundle
  loads nothing from the Internet).
- Transcript editor: speaker on the left, speaker timeline with a synchronized
  cursor, properties panel and virtualized list.
- Per-stage progress (Preparing, Transcribing, Speakers, Saving) with elapsed
  time, ETA and live text (`GET /api/jobs/{id}/preview`); the text can be read
  while speakers are still being computed. `POST /api/jobs` accepts `prompt`
  (style instructions). Migration `0008`.
- Home with a transcript library (`GET /api/library`) and a permalink per
  transcript (`#/t/<id>`, `#/nueva`, `#/modelos`, `#/proveedores`): Back and
  reload reopen the same job. Contract in [docs/api/library.md](docs/api/library.md).
- Rename (`PATCH /api/projects/{id}`) and delete projects
  (`DELETE /api/projects/{id}`, which also removes their media files; 409
  `project_busy` while a job is running).
- Recompute speakers without re-transcribing
  (`POST /api/transcripts/{id}/rediarize`), with a measured clustering
  threshold, merging of very small speakers and per-speaker `talk_ms`/`first_ms`;
  speakers panel with talk time, filter and audio sample.
- The review queue jumps to the segment and to the audio.
- Export with preview: dialog with format, "Include timestamps", "Group by
  speaker" and the first lines of the result before downloading.
- Player with volume up to 300 %, speed selector and keyboard shortcuts.
- **Material 3** skin as an alternative design system, selectable in Settings
  next to Carbon (colors derived from the chosen accent, Roboto Flex bundled
  locally); evaluation in [docs/design/material3.md](docs/design/material3.md).
- `--allow-host NAME` option: adds extra hostnames to the accepted `Host`
  allowlist. Binding to a non-loopback address (`--host`) now prints a warning
  that V has no authentication ([ADR-0006](docs/adr/0006-local-first-privacy.md));
  with a wildcard host (`0.0.0.0` or `::`) the guard also accepts the machine's
  own name and IP addresses.
- [ADR-0009](docs/adr/0009-rename-to-v.md): decision record for renaming the
  product to V.
- `NOTICE` rewritten in English and new [docs/licenses/models.md](docs/licenses/models.md),
  a per-model table of model-weight licenses kept separate from the MIT license
  of the code. Verified: faster-whisper, whisper.cpp ggml and pyannote
  segmentation-3.0 (MIT); the WeSpeaker embedding weights are not yet verified.

### Changed

- The web interface shows a visible alert with a retry action when opening a
  transcript, cancelling a job or recomputing speakers fails, and clear
  messages for the media normalization failure codes (`media_normalization_*`)
  and `rediarize_unavailable`, in English and Spanish.
- Process-group termination for local engines, the Edge Lab and custom model
  workers goes through one shared routine.
- The C4 architecture documents (`docs/architecture/`) and ADR-0005
  (transcription providers, with an amendment) match the current composition
  root.
- Launchers: the deprecated `Iniciar-*` wrappers are removed; the macOS, Linux
  and Windows launchers explain a failed `uv` install, the Windows launcher
  exits with an error code and honours `VOZ_NO_PAUSE`, and a Launchers
  workflow runs each real launcher on a runner without `uv`.
- The product is renamed to **V** (formerly VOZ). User-visible names change;
  internal identifiers and on-disk contracts (Python package, XDG paths,
  `voz.sqlite3`, the `voz.transcript` format, `VOZ_*` variables) are kept so no
  user data is put at risk. See [ADR-0009](docs/adr/0009-rename-to-v.md).
- The hatch build ignores `.gitignore` and lists explicitly what it packages:
  broad patterns (`transcript.*`) made the wheel omit
  `voz/domain/entities/transcript.py`, so `voz` failed to start once installed.
- The web UI loads Workspace, Models, Providers and Export lazily; the initial
  chunk drops from 752 kB to 444 kB (below Vite's 500 kB warning). Models and
  Providers mount on first visit and keep their state. The bundled
  `src/voz/static` is regenerated accordingly.
- Broad `except Exception` blocks now log the cause with a traceback where it
  was previously lost (job failure, diarization, project deletion, media
  import, Faster Whisper retry without word timestamps), or document why they
  swallow it. No observable behavior change.
- The test suite isolates `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and
  `XDG_*` to a temporary directory per test (autouse fixture), so pytest never
  reads or writes the user's real data. Tests that set these variables still
  win.

### Fixed

- The transcript segment list could leave blank space or misplace rows when
  filtering by speaker, because virtualized row heights were tracked by index
  instead of by segment.
- A server that fails during startup releases the instance lock and stops what
  it had already started.
- `wait_idle` on the transcription and synthesis job runners no longer reports
  the queue as idle while the worker has taken a job but not yet started it,
  so stopping a runner right after `wait_idle` no longer interrupts that job.
- Windows: cancelling an in-flight OpenAI-compatible request no longer waits
  for the server, and cancelled speech and transcription child processes are
  killed together with their descendants (the virtualenv launcher's child).
- The voice summary in Speak pluralizes models and voices ("1 model", "2 voices"),
  the custom-model link preview labels the detected license, and the Piper,
  Kokoro and speaker-separation catalog names are no longer shown in Spanish
  when the interface is in English.
- The job worker no longer swallows exceptions silently: `JobRunner._loop` logs
  them with the `job_id` and makes one attempt to leave the job in `FAILED`
  with the code `job_runner_crashed`; if that write also fails the job stays
  recoverable and the worker continues with the queue.
- After a long jump in the segment list the active segment is realigned once
  the painted rows have been measured (previously it ended up about 62 rows out
  of view with 2000 segments because the target was computed from estimated
  heights).

### Security

- Updated locked dependencies to close weekly audit findings: `filelock`
  3.32.5 → 4.2.4 (transitive, Python), `undici` 7.30.0 → 7.30.1 and `zod`
  4.5.4 → 4.6.7 (development tooling).
- Cloud transcription options fail closed: the options selector no longer
  treats an unloaded or failed catalog as consent, and `POST /api/jobs` rejects
  a cloud option without an explicit `cloud_consent: true` (422
  `cloud_consent_required`) before creating or enqueueing any job.
- Requests with a foreign `Host` header are rejected with 400 `host_not_allowed`
  (DNS-rebinding protection). An ASGI middleware serves only loopback hosts
  (`127.0.0.1`, `localhost`, `::1`) or the explicit `--host`, on any port,
  covering API, SSE and static files.
- `POST /api/synthesis` accepts `cloud_consent` (strict boolean) and answers 422
  `cloud_consent_required` for a cloud engine without `true`. After a restart,
  unfinished cloud transcription and synthesis jobs are no longer resumed: they
  fail with `cloud_consent_expired`.
- State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) and WebSocket
  handshakes with a foreign `Origin`, or a `Sec-Fetch-Site` other than
  `same-origin` or `none`, are rejected with 403 `origin_not_allowed`. Clients
  without those headers (CLI, `curl`, OpenAI clients) are unaffected; behind a
  TLS-terminating proxy the scheme seen by the server must match the external
  origin.
- OpenAI-compatible endpoints: `http://` is accepted only for loopback hosts and
  other servers need `https://` (`endpoint_invalid`). Changing an endpoint's
  scheme, host or port deletes its stored key unless a new one is sent. Remote
  `http://` endpoints saved earlier are hidden and unusable but remain in the
  file. Cloud provider transports no longer follow redirects.
- Child processes (engines, FFmpeg, probes) run with a minimal environment that
  excludes variables whose names contain `KEY`, `TOKEN`, `SECRET`, `PASSWORD`,
  `CREDENTIAL` or `AUTH`.
- Patched frontend dependencies in the lockfile: `source-map-js` 1.2.2,
  `brace-expansion` and `undici`. `npm audit --omit=dev` reports 0
  vulnerabilities (previously 1 high). One moderate advisory remains in
  `vitest` 4.1.10 (development only); the 4.1.11 fix is left for a separate
  change.

### Removed

- The single-board computer (SBC) validation protocol and the edge/TinyML
  feasibility research; the Edge Lab CPU experiments and generic Linux ARM
  support are unchanged.

### Known limitations

- Transcription with a real Faster Whisper model is **experimental**: the full
  flow is tested with a deterministic test engine; the smoke test with a real
  model is opt-in and not yet part of verification.
- CUDA is experimental until exercised on real hardware.
- Cloud providers (OpenAI, ElevenLabs Scribe) are **experimental**: they are
  tested only against fake transports and have never been run against the real
  services.
- Only Bazzite (Fedora Atomic) has been used as a verified development
  environment; other Linux distributions have not been tested.
- No separate forced word-alignment stage (word timestamps come natively from
  Faster Whisper) and no published AppImage/Flatpak (evaluated as prototypes
  only, see `docs/packaging/appimage-flatpak.md`).
