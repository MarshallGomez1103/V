# Architecture Decision Records (ADR)

Each ADR records a durable decision, its context, consequences, rejected
alternatives and verifiable evidence in the code. An architecture change must
create or update an ADR (rule in [AGENTS.md](../../AGENTS.md)). The diagrams
that illustrate them are in [docs/architecture](../architecture/README.md).

ADRs 0001 to 0008 were written in Spanish and translated to English on
2026-10-11 (V1-08b); number, date, status and decision are unchanged. They use
the former product name VOZ where they describe that moment (see
[ADR-0009](0009-rename-to-v.md)).

| ADR | Title | Status | Roadmap |
| --- | --- | --- | --- |
| [0001](0001-modular-monolith.md) | Local modular monolith with hexagonal architecture | Accepted | S16.12 |
| [0002](0002-sqlite-persistence.md) | SQLite, Alembic migrations and the XDG filesystem layout | Accepted | S16.13 |
| [0003](0003-ffmpeg-ingestion.md) | FFmpeg ingestion over immutable originals | Accepted | S16.14 |
| [0004](0004-local-asr-and-recoverable-chunks.md) | Local ASR with explicit models and recoverable chunks | Accepted | S4 |
| [0005](0005-transcription-providers.md) | Transcription provider port without a plugin framework | Accepted | S16.15 |
| [0006](0006-local-first-privacy.md) | Local-first, loopback by default and no implicit cloud | Accepted | S16.16 |
| [0007](0007-local-diarization-sherpa-onnx.md) | Local diarization with sherpa-onnx (no torch, no token) | Accepted | S6.04, S6.16 |
| [0008](0008-word-timestamps.md) | Native word timestamps from Faster Whisper, without WhisperX | Accepted | S7.01, S7.03, S7.04, S7.08 |
| [0009](0009-rename-to-v.md) | Rename the product to V with compatibility (`v` + `voz` alias, internals unchanged) | Accepted | V1-01 |
| [0010](0010-voice-engines-and-tts.md) | Voice engines and models, and the speech synthesis (TTS) architecture | Accepted | V2-01 |
| [0011](0011-edge-lab.md) | Edge Lab experiment resource boundaries | Accepted | V8-01 |
| [0012](0012-project-folders.md) | Nested folders inside a project | Proposed | not scheduled |
| [0013](0013-model-catalog-filters.md) | Model catalog metadata, filters and the meaning of "best model" | Proposed | not scheduled |
| [0014](0014-mcp-and-transcript-verification.md) | MCP server for coding assistants and policy-based transcript verification | Proposed | not scheduled |
| [0015](0015-transcription-range-and-project-queue.md) | Transcription range and per-project transcription queue | Accepted | S18 |
| [0016](0016-library-folders.md) | Virtual folders in the recording library | Accepted | implemented |
| [0017](0017-live-transcription.md) | Live transcription from the microphone | Accepted | S17 |

## Format

A header with status, date, owners, scope and (if applicable) last review; then
Context, Decision, Positive consequences, Costs and limits, Alternatives
considered, Current evidence (paths of real files and tests) and Verification.
Anything that does not yet exist in the code is marked **planned**. A
**Proposed** ADR records a decision awaiting acceptance by the maintainers;
nothing it describes may be presented as available until it is accepted and
implemented. An amendment (as in ADR-0005 and ADR-0006) is appended without
rewriting the original text.
