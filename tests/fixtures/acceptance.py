"""Shared synthetic acceptance fixtures and assertions (no real voices)."""

from __future__ import annotations

import math
import struct
import wave
from collections.abc import Sequence
from pathlib import Path

from voz.application.loop_detection import count_repeated_segments
from voz.application.ports.transcription import TranscriptionSegment
from voz.application.quality_flags import normalize_phrase

GRACIAS_WAV = Path(__file__).resolve().parent / "media" / "synthetic-gracias.wav"
GRACIAS_SHA256 = "cb6280201ee6cb5494b77ab624fe46ce09030837b5ebbff386ffd6a7d7a04299"
GRACIAS_SCRIPT = (
    "Buenos días. Hoy probamos la transcripción local con este audio de prueba. "
    "Gracias por escuchar. Todo funciona correctamente."
)
GRACIAS_REQUIRED_WORDS = ("buenos", "dias", "audio", "gracias", "correctamente")


def write_synthetic_loop_wav(
    path: Path,
    *,
    duration_seconds: int = 120,
    sample_rate: int = 16_000,
) -> Path:
    """Write a deterministic low-amplitude PCM16 WAV with periodic tone bursts."""
    # Alternating 1 s 220 Hz burst and 1 s silence mimics a repetitive span without
    # committing a multi-megabyte audio file or any human voice to Git.
    cycle_frames = sample_rate * 2
    burst = b"".join(
        struct.pack(
            "<h", int(4_000 * math.sin(2.0 * math.pi * 220.0 * i / sample_rate))
        )
        for i in range(sample_rate)
    )
    silence = bytes(sample_rate * 2)
    cycle = burst + silence
    total_frames = duration_seconds * sample_rate

    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        remaining = total_frames
        while remaining > 0:
            take_frames = min(remaining, cycle_frames)
            handle.writeframes(cycle[: take_frames * 2])
            remaining -= take_frames
    return path


def assert_gracias_acceptance(
    segments: Sequence[TranscriptionSegment],
    *,
    required_words: Sequence[str] = GRACIAS_REQUIRED_WORDS,
) -> None:
    """Assert one 'gracias', no repeated loops, and all expected key words."""
    normalized = " ".join(
        normalize_phrase(segment.text) for segment in segments if segment.text.strip()
    )
    tokens = normalized.split()
    gracias_count = tokens.count("gracias")
    assert gracias_count == 1, (
        f"expected 'gracias' once, got {gracias_count}: {normalized!r}"
    )
    repeated = count_repeated_segments(segments)
    assert repeated == 0, f"expected no repeated segments, got {repeated}"
    missing = [word for word in required_words if word not in tokens]
    assert not missing, f"missing expected words {missing} in {normalized!r}"
