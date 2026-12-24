"""Acceptance tests for synthetic loop and 'gracias' fixtures."""

from __future__ import annotations

import hashlib
import wave
from pathlib import Path

import pytest
from acceptance import (
    GRACIAS_REQUIRED_WORDS,
    GRACIAS_SCRIPT,
    GRACIAS_SHA256,
    GRACIAS_WAV,
    assert_gracias_acceptance,
    write_synthetic_loop_wav,
)

from voz.application.loop_detection import count_repeated_segments
from voz.application.ports.transcription import TranscriptionSegment
from voz.application.quality_flags import (
    REPETITION,
    SILENCE_HALLUCINATION,
    sequence_quality_flags,
)


def test_long_synthetic_loop_audio_and_detector_flag_every_looped_segment(
    tmp_path: Path,
) -> None:
    wav_path = write_synthetic_loop_wav(
        tmp_path / "synthetic-loop.wav", duration_seconds=60
    )
    with wave.open(str(wav_path), "rb") as handle:
        assert handle.getnchannels() == 1
        assert handle.getsampwidth() == 2
        assert handle.getframerate() == 16_000
        assert handle.getnframes() == 60 * 16_000

    # Deterministic transcript reproducing the multi-segment "Gracias." loop.
    segments = [
        TranscriptionSegment(0, 2_000, "Comenzamos la sesión."),
        *(
            TranscriptionSegment(
                (i + 1) * 2_000,
                (i + 2) * 2_000,
                "Gracias.",
                no_speech_prob=0.05,
                avg_logprob=-0.2,
            )
            for i in range(6)
        ),
        TranscriptionSegment(14_000, 16_000, "Seguimos con el tema."),
    ]
    flags = sequence_quality_flags(segments, audio_duration_ms=60_000)

    assert flags[0] == ()
    for index in range(1, 7):
        assert REPETITION in flags[index]
        assert SILENCE_HALLUCINATION in flags[index]
        assert segments[index].text == "Gracias."
    assert flags[7] == ()
    assert count_repeated_segments(segments) == 6


def test_gracias_fixture_is_valid_16khz_mono_pcm16_with_matching_sha256() -> None:
    assert GRACIAS_WAV.is_file()
    digest = hashlib.sha256(GRACIAS_WAV.read_bytes()).hexdigest()
    assert digest == GRACIAS_SHA256
    with wave.open(str(GRACIAS_WAV), "rb") as handle:
        assert handle.getnchannels() == 1
        assert handle.getsampwidth() == 2
        assert handle.getframerate() == 16_000
        duration_s = handle.getnframes() / handle.getframerate()
    assert 5.0 <= duration_s <= 20.0


def test_gracias_acceptance_helper_passes_expected_script_and_rejects_loops() -> None:
    good = (TranscriptionSegment(0, 9_500, GRACIAS_SCRIPT),)
    assert_gracias_acceptance(good, required_words=GRACIAS_REQUIRED_WORDS)

    looped = (
        TranscriptionSegment(0, 3_000, "Buenos días audio gracias correctamente."),
        TranscriptionSegment(3_000, 6_000, "Gracias."),
        TranscriptionSegment(6_000, 9_000, "Gracias."),
        TranscriptionSegment(9_000, 12_000, "Gracias."),
    )
    with pytest.raises(AssertionError, match="expected 'gracias' once"):
        assert_gracias_acceptance(looped)

    missing_word = (TranscriptionSegment(0, 5_000, "Hola gracias adiós."),)
    with pytest.raises(AssertionError, match="missing expected words"):
        assert_gracias_acceptance(missing_word)
