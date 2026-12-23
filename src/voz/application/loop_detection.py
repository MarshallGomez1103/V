"""Pure cross-segment loop detection over ordered ASR segments.

Inspects neighbouring segments together to catch repetition loops that single-
segment heuristics miss (for example, ``"Gracias."`` repeated across many
one-word segments over real speech). Never alters segment text.
"""

from __future__ import annotations

import zlib
from collections.abc import Sequence
from typing import Final

from voz.application.ports.transcription import TranscriptionSegment
from voz.application.quality_flags import (
    COMPRESSION_RATIO_LIMIT,
    REPETITION,
    SILENCE_HALLUCINATION,
    is_hallucination_phrase,
    normalize_phrase,
)

CONSECUTIVE_REPEAT_MIN: Final = 3
KNOWN_PHRASE_REPEAT_MIN: Final = 2
COMPRESSION_WINDOW_SIZE: Final = 5
COMPRESSION_MIN_BYTES: Final = 64


def _compression_ratio(text: str) -> float:
    raw = text.encode("utf-8")
    if len(raw) < COMPRESSION_MIN_BYTES:
        return 0.0
    compressed = zlib.compress(raw)
    return len(raw) / len(compressed)


def detect_cross_segment_loops(
    segments: Sequence[TranscriptionSegment],
    *,
    repeat_min: int = CONSECUTIVE_REPEAT_MIN,
    known_phrase_min: int = KNOWN_PHRASE_REPEAT_MIN,
    window_size: int = COMPRESSION_WINDOW_SIZE,
    compression_limit: float = COMPRESSION_RATIO_LIMIT,
) -> tuple[frozenset[str], ...]:
    """Return cross-segment loop flags aligned with ``segments``.

    Rules:
    1. A non-empty normalized phrase repeated in ``>= repeat_min`` consecutive
       segments flags every segment in the run as ``REPETITION``.
    2. A known hallucination phrase repeated in ``>= known_phrase_min``
       consecutive segments flags every segment in the run as
       ``SILENCE_HALLUCINATION`` even when ``no_speech_prob`` is low or missing.
    3. A sliding window of ``window_size`` neighbouring segments whose combined
       zlib compression ratio exceeds ``compression_limit`` (and meets
       ``COMPRESSION_MIN_BYTES``) flags those segments as ``REPETITION``.
    """
    count = len(segments)
    if count == 0:
        return ()

    normalized = [normalize_phrase(segment.text) for segment in segments]
    found: list[set[str]] = [set() for _ in range(count)]

    # Rules 1 & 2: consecutive runs of identical non-empty normalized text.
    run_start = 0
    while run_start < count:
        phrase = normalized[run_start]
        run_end = run_start + 1
        while run_end < count and normalized[run_end] == phrase:
            run_end += 1
        if phrase:
            run_len = run_end - run_start
            if run_len >= repeat_min:
                for index in range(run_start, run_end):
                    found[index].add(REPETITION)
            if run_len >= known_phrase_min and is_hallucination_phrase(phrase):
                for index in range(run_start, run_end):
                    found[index].add(SILENCE_HALLUCINATION)
        run_start = run_end

    # Rule 3: sliding-window compression ratio over neighbouring segments.
    effective_window = min(window_size, count)
    if effective_window >= 4:
        for start in range(count - effective_window + 1):
            end = start + effective_window
            joined = " ".join(part for part in normalized[start:end] if part)
            if _compression_ratio(joined) > compression_limit:
                for index in range(start, end):
                    if normalized[index]:
                        found[index].add(REPETITION)

    return tuple(frozenset(flags) for flags in found)


def count_repeated_segments(segments: Sequence[TranscriptionSegment]) -> int:
    """Count segments flagged as ``REPETITION`` by cross-segment loop detection."""
    return sum(
        1 for flags in detect_cross_segment_loops(segments) if REPETITION in flags
    )


__all__ = [
    "COMPRESSION_MIN_BYTES",
    "COMPRESSION_WINDOW_SIZE",
    "CONSECUTIVE_REPEAT_MIN",
    "KNOWN_PHRASE_REPEAT_MIN",
    "count_repeated_segments",
    "detect_cross_segment_loops",
]
