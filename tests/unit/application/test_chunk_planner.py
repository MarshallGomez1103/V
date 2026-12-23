"""Unit tests for pure VAD speech-span chunk planning and chunk plan types."""

from __future__ import annotations

from contextlib import AbstractContextManager
from typing import BinaryIO

import pytest

from voz.application.chunked_transcription import (
    AudioChunk,
    plan_chunks_from_speech_spans,
)
from voz.application.ports.chunk_planner import (
    FIXED_CHUNK_PLAN_VERSION,
    ChunkPlan,
    FixedChunkPlanner,
)
from voz.application.ports.transcription import TranscriptionClip


class _UnusedAudioSource:
    def open(
        self,
        clip: TranscriptionClip | None = None,
    ) -> AbstractContextManager[BinaryIO]:
        del clip
        raise AssertionError("FixedChunkPlanner must not open audio")


def test_short_audio_returns_single_chunk() -> None:
    chunks = plan_chunks_from_speech_spans(
        duration_ms=45_000,
        speech_spans_ms=[(1_000, 40_000)],
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
    )
    assert chunks == (AudioChunk(0, 0, 45_000, 0, 45_000),)


def test_cuts_at_latest_silence_midpoint_in_window() -> None:
    # Two silence gaps inside [30s, 90s]: [35s, 39s] and [70s, 78s] (mid 74s).
    chunks = plan_chunks_from_speech_spans(
        duration_ms=130_000,
        speech_spans_ms=[
            (0, 35_000),
            (39_000, 70_000),
            (78_000, 128_000),
        ],
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
    )
    assert chunks == (
        AudioChunk(0, 0, 74_000, 0, 74_000),
        AudioChunk(1, 74_000, 130_000, 74_000, 130_000),
    )


def test_hard_cuts_at_max_chunk_when_speech_is_continuous() -> None:
    chunks = plan_chunks_from_speech_spans(
        duration_ms=200_000,
        speech_spans_ms=[(0, 200_000)],
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
    )
    assert [(c.owned_start_ms, c.owned_end_ms) for c in chunks] == [
        (0, 90_000),
        (90_000, 180_000),
        (180_000, 200_000),
    ]


def test_preserves_clip_offsets_and_merges_overlapping_spans() -> None:
    clip = TranscriptionClip(10_000, 130_000)
    # Unsorted / overlapping speech spans leave silence [50s, 60s] (mid 55s).
    chunks = plan_chunks_from_speech_spans(
        duration_ms=200_000,
        speech_spans_ms=[
            (30_000, 50_000),
            (0, 35_000),
            (60_000, 140_000),
        ],
        clip=clip,
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        overlap_ms=2_000,
    )
    assert chunks == (
        AudioChunk(0, 10_000, 57_000, 10_000, 55_000),
        AudioChunk(1, 53_000, 130_000, 55_000, 130_000),
    )


@pytest.mark.parametrize(
    ("duration_ms", "min_ms", "max_ms", "overlap_ms", "clip"),
    [
        (0, 30_000, 90_000, 0, None),
        (100_000, 0, 90_000, 0, None),
        (100_000, 60_000, 30_000, 0, None),
        (100_000, 30_000, 90_000, 30_000, None),
        (100_000, 30_000, 90_000, -1, None),
        (100_000, 30_000, 90_000, 0, TranscriptionClip(50_000, 120_000)),
    ],
)
def test_invalid_arguments_raise_value_error(
    duration_ms: int,
    min_ms: int,
    max_ms: int,
    overlap_ms: int,
    clip: TranscriptionClip | None,
) -> None:
    with pytest.raises(ValueError):
        plan_chunks_from_speech_spans(
            duration_ms,
            (),
            clip=clip,
            min_chunk_ms=min_ms,
            max_chunk_ms=max_ms,
            overlap_ms=overlap_ms,
        )


def test_chunk_plan_validation_and_fixed_chunk_planner() -> None:
    chunk = AudioChunk(0, 0, 10_000, 0, 10_000)
    with pytest.raises(ValueError):
        ChunkPlan(version=0, chunks=(chunk,))
    with pytest.raises(ValueError):
        ChunkPlan(version=1, chunks=())

    plan = FixedChunkPlanner().plan(
        _UnusedAudioSource(),
        duration_ms=25_000,
        chunk_duration_ms=10_000,
        overlap_ms=1_000,
    )
    assert plan.version == FIXED_CHUNK_PLAN_VERSION
    assert len(plan.chunks) == 3
    assert plan.chunks[0].owned_start_ms == 0
    assert plan.chunks[-1].owned_end_ms == 25_000
