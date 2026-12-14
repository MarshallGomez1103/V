# Live transcription

Transcribe the microphone while the person speaks ([ADR-0017](../adr/0017-live-transcription.md)).
Local only: an installed sherpa-onnx speech model (recommended: Parakeet TDT
0.6B v3, `nemo_transducer`; `whisper` also works) runs in a private child
process. One session at a time; a session that receives no audio for 60 s is
closed. Errors use `{"detail": {"code", "message"}}`; host paths are never
returned. Common rules: [README.md](README.md).

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/live/models` | — | `{"models": [{"id","name","family"}]}`: imported sherpa-onnx speech models |
| `POST /api/live/sessions` | `{"model_id"}` | 201 `{"session_id"}`; 404 `live_model_not_installed`; 409 `live_session_active`; 503 `live_failed` / `live_timeout` |
| `POST /api/live/sessions/{session_id}/audio` | `application/octet-stream`, 16 kHz mono PCM16 little-endian, 2 to 64000 bytes (at most 2 s) | `LiveUpdate`; 404 `live_session_not_found`; 422 `live_invalid_audio`; 503 `live_failed` / `live_timeout` |
| `DELETE /api/live/sessions/{session_id}` | — | `LiveUpdate` with the last utterance; 404 `live_session_not_found` |

`LiveUpdate`:

```json
{
  "finals": [{"start_ms": 0, "end_ms": 2140, "text": "Buenos días a todos."}],
  "partial": {"start_ms": 2900, "end_ms": 3600, "text": "Hoy vamos"},
  "position_ms": 3600
}
```

Times count from the start of the session. `finals` holds only the lines that
ended since the previous answer (the person paused for 600 ms, or the line
reached 20 s); `partial` is the line still being spoken, decoded again on every
answer, or `null`. `position_ms` is how much audio the session has received.

The audio content type forces a CORS preflight, which V never grants, so a page
on another origin cannot feed audio. Browsers only give a page the microphone in
a secure context: `http://localhost` works; another computer on the LAN needs
HTTPS. A failed or stalled child (`live_failed`, `live_timeout`) ends the
session.
