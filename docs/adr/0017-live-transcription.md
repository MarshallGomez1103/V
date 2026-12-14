# ADR-0017: Live transcription from the microphone

- Status: Accepted
- Date: 2026-12-14
- Owners: V maintainers
- Scope: Section 17 of the roadmap (S17.01–S17.05)
- Related: [ADR-0010](0010-voice-engines-and-tts.md), [ADR-0011](0011-edge-lab.md)

## Context

V transcribes recordings that already exist. People also want to see the text
while they speak: a lecture, a meeting, a dictation. The requirement is the same
as for batch work: local first, no cloud call unless the person chose a cloud
provider, and nothing that blocks the server.

The person's choice of engine is NVIDIA Parakeet. V already runs Parakeet TDT
0.6B v3 through sherpa-onnx (`nemo_transducer`, imported from the Model Manager).
That model is not a streaming model, but it decodes a few seconds of audio in a
fraction of that time on a CPU and covers 25 European languages, Spanish and
English included. Truly streaming engines either lack Spanish (Kyutai STT:
English and French) or need a new dependency (SimulStreaming: PyTorch).

## Decision

**Engine.** Live transcription uses the installed sherpa-onnx ASR models
(`nemo_transducer`, recommended: Parakeet TDT 0.6B v3; `whisper` also works) with
*utterance re-decoding*: the audio of the current utterance is decoded again
every time enough new audio arrives, which yields a partial line that grows; when
the speaker pauses, the utterance is decoded one last time and becomes a final
segment. No new dependency and no new model format.

**Segmentation.** A small energy detector with an adaptive noise floor decides
what is speech. An utterance ends after 600 ms of silence or at 20 s (a hard cap
that bounds every decode). Partials are decoded at most every 700 ms of new
speech. Leading silence is dropped so it is never decoded.

**Process.** One long-lived private child per live session runs the recognizer,
like the batch sherpa-onnx child: the model never loads in the server process,
and a crash or a hang only ends that session. Audio goes to the child as framed
PCM on stdin; results come back as JSON lines. Only one live session runs at a
time; a session with no audio for 60 s is closed.

**Transport.** Plain HTTP, no WebSocket dependency:

- `GET /api/live/models` lists installed models that can run live.
- `POST /api/live/sessions` `{model_id}` starts a session (409 when one is running).
- `POST /api/live/sessions/{id}/audio` takes `application/octet-stream`
  16 kHz mono PCM16, at most 2 s per request, and answers with the new final
  segments and the current partial line.
- `DELETE /api/live/sessions/{id}` flushes the last utterance and ends it.

The non-simple content type forces a CORS preflight that V never allows, so a
page on another origin cannot feed audio. All routes sit behind the server token.

**Browser.** The page captures the microphone with an `AudioWorklet`, converts
to 16 kHz PCM16 and posts about every 500 ms. Microphones need a secure context:
`localhost` works; another computer on the LAN needs HTTPS.

## Consequences

- Latency is the pause detection plus one decode: about 0.6–1.5 s for a final
  line on a recent CPU, with partials in between. It is measured in the UI.
- Each partial decodes the whole current utterance again, so CPU use grows with
  utterance length; the 20 s cap keeps it bounded.
- Words split at a forced 20 s cut may be misrecognized. Natural pauses avoid it.
- No speaker separation or word timestamps live; the text can be saved and
  transcribed again in batch for that.
