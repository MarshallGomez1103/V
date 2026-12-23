"""Pure helper for locking auto-detected language across long-form chunks."""

from __future__ import annotations

from typing import Final

from voz.application.ports.transcription import TranscriptionOptions
from voz.domain.entities.model_descriptor import ModelCapability

LANGUAGE_LOCK_WINDOW_MS: Final = 180_000


def can_lock_language(options: TranscriptionOptions) -> bool:
    """True when auto-detect is active and the model supports language detection."""
    return (
        options.language is None
        and ModelCapability.LANGUAGE_DETECTION in options.model.capabilities
    )


def select_locked_language(
    current_locked: str | None,
    *,
    chunk_end_ms: int,
    start_ms: int,
    detected_language: str | None,
    has_speech: bool,
    window_ms: int = LANGUAGE_LOCK_WINDOW_MS,
) -> str | None:
    """Lock the first reliable language detected from speech or past ``window_ms``."""
    if current_locked is not None:
        return current_locked
    if detected_language is None:
        return None
    if has_speech or chunk_end_ms - start_ms >= window_ms:
        return detected_language
    return None


__all__ = [
    "LANGUAGE_LOCK_WINDOW_MS",
    "can_lock_language",
    "select_locked_language",
]
