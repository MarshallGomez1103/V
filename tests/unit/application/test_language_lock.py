"""Unit tests for auto-detected language locking helpers."""

from __future__ import annotations

from voz.application.language_lock import (
    LANGUAGE_LOCK_WINDOW_MS,
    can_lock_language,
    select_locked_language,
)
from voz.application.ports.transcription import TranscriptionOptions
from voz.domain.entities.model_descriptor import ModelCapability, ModelDescriptor

DETECT_MODEL = ModelDescriptor(
    provider_id="faster-whisper",
    model_id="turbo",
    display_name="Turbo",
    capabilities=frozenset(
        {ModelCapability.TRANSCRIPTION, ModelCapability.LANGUAGE_DETECTION}
    ),
)
NO_DETECT_MODEL = ModelDescriptor(
    provider_id="sherpa-onnx-asr",
    model_id="parakeet-tdt-0.6b-v3-int8",
    display_name="Parakeet",
    capabilities=frozenset({ModelCapability.TRANSCRIPTION}),
)


def test_can_lock_language_requires_auto_and_capability() -> None:
    assert can_lock_language(TranscriptionOptions(model=DETECT_MODEL, language=None))
    assert not can_lock_language(
        TranscriptionOptions(model=DETECT_MODEL, language="es")
    )
    assert not can_lock_language(
        TranscriptionOptions(model=NO_DETECT_MODEL, language=None)
    )


def test_select_locked_language_waits_for_speech_or_window() -> None:
    assert (
        select_locked_language(
            None,
            chunk_end_ms=60_000,
            start_ms=0,
            detected_language="en",
            has_speech=False,
        )
        is None
    )
    assert (
        select_locked_language(
            None,
            chunk_end_ms=90_000,
            start_ms=0,
            detected_language="es",
            has_speech=True,
        )
        == "es"
    )
    assert (
        select_locked_language(
            "es",
            chunk_end_ms=120_000,
            start_ms=0,
            detected_language="en",
            has_speech=True,
        )
        == "es"
    )
    assert (
        select_locked_language(
            None,
            chunk_end_ms=LANGUAGE_LOCK_WINDOW_MS,
            start_ms=0,
            detected_language="fr",
            has_speech=False,
        )
        == "fr"
    )
    assert (
        select_locked_language(
            None,
            chunk_end_ms=LANGUAGE_LOCK_WINDOW_MS,
            start_ms=0,
            detected_language=None,
            has_speech=False,
        )
        is None
    )


def test_select_locked_language_window_minus_one_and_clipped_start() -> None:
    assert (
        select_locked_language(
            None,
            chunk_end_ms=LANGUAGE_LOCK_WINDOW_MS - 1,
            start_ms=0,
            detected_language="fr",
            has_speech=False,
        )
        is None
    )
    clip_start = 120_000
    assert (
        select_locked_language(
            None,
            chunk_end_ms=clip_start + LANGUAGE_LOCK_WINDOW_MS - 1,
            start_ms=clip_start,
            detected_language="de",
            has_speech=False,
        )
        is None
    )
    assert (
        select_locked_language(
            None,
            chunk_end_ms=clip_start + LANGUAGE_LOCK_WINDOW_MS,
            start_ms=clip_start,
            detected_language="de",
            has_speech=False,
        )
        == "de"
    )
