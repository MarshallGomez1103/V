"""``/api/live``: transcribe the microphone while the person speaks (ADR-0017).

Audio arrives as ``application/octet-stream`` 16 kHz mono PCM16. That content
type forces a CORS preflight, which V never grants, so a page on another origin
cannot feed audio to the model.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from voz.infrastructure.asr.live_session import (
    MAX_CHUNK_BYTES,
    LiveError,
    LiveLine,
    LiveModel,
    LiveUpdate,
)
from voz.interfaces.api.errors import api_error

AUDIO_TYPE = "application/octet-stream"

_ERRORS: dict[str, tuple[int, str]] = {
    "live_model_not_installed": (404, "That model is not installed for live use."),
    "live_session_not_found": (404, "That live session is not running."),
    "live_session_active": (409, "A live session is already running."),
    "live_invalid_audio": (
        422,
        f"Send {AUDIO_TYPE} 16 kHz mono PCM16, at most {MAX_CHUNK_BYTES} bytes.",
    ),
    "live_failed": (503, "The live transcription engine stopped."),
    "live_timeout": (503, "The live transcription engine did not answer in time."),
}


class LiveSessionsPort(Protocol):
    def models(self) -> Sequence[LiveModel]: ...

    def start(self, model_id: str) -> str: ...

    def push(self, session_id: str, pcm: bytes) -> LiveUpdate: ...

    def stop(self, session_id: str) -> LiveUpdate: ...


class StartRequest(BaseModel):
    model_id: str = Field(min_length=1, max_length=200)


def _failure(error: LiveError) -> Exception:
    status, message = _ERRORS.get(error.code, _ERRORS["live_failed"])
    code = error.code if error.code in _ERRORS else "live_failed"
    return api_error(status, code, message)


def _line(line: LiveLine) -> dict[str, object]:
    return {"start_ms": line.start_ms, "end_ms": line.end_ms, "text": line.text}


def _update(update: LiveUpdate) -> dict[str, object]:
    return {
        "finals": [_line(line) for line in update.finals],
        "partial": None if update.partial is None else _line(update.partial),
        "position_ms": update.position_ms,
    }


async def _audio(request: Request) -> bytes:
    content_type = request.headers.get("content-type", "").split(";")[0].strip()
    if content_type.lower() != AUDIO_TYPE:
        raise LiveError("live_invalid_audio")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_CHUNK_BYTES:
            raise LiveError("live_invalid_audio")
    return bytes(body)


def create_live_router(sessions: LiveSessionsPort) -> APIRouter:
    router = APIRouter(prefix="/api/live", tags=["live"])

    def list_models() -> dict[str, object]:
        return {
            "models": [
                {
                    "id": model.model_id,
                    "name": model.display_name,
                    "family": model.family,
                }
                for model in sessions.models()
            ]
        }

    def start_session(body: StartRequest) -> dict[str, object]:
        try:
            return {"session_id": sessions.start(body.model_id)}
        except LiveError as error:
            raise _failure(error) from None

    async def push_audio(session_id: str, request: Request) -> dict[str, object]:
        try:
            pcm = await _audio(request)
            update = await run_in_threadpool(sessions.push, session_id, pcm)
        except LiveError as error:
            raise _failure(error) from None
        return _update(update)

    def stop_session(session_id: str) -> dict[str, object]:
        try:
            return _update(sessions.stop(session_id))
        except LiveError as error:
            raise _failure(error) from None

    router.add_api_route("/models", list_models, methods=["GET"])
    router.add_api_route("/sessions", start_session, methods=["POST"], status_code=201)
    router.add_api_route("/sessions/{session_id}/audio", push_audio, methods=["POST"])
    router.add_api_route("/sessions/{session_id}", stop_session, methods=["DELETE"])
    return router


__all__ = ["AUDIO_TYPE", "LiveSessionsPort", "create_live_router"]
