"""Unit tests for the Silero VAD chunk planner adapter."""

from __future__ import annotations

import wave
from collections.abc import Sequence
from contextlib import AbstractContextManager, nullcontext
from io import BytesIO
from typing import BinaryIO

import pytest

from voz.application.ports.chunk_planner import (
    FIXED_CHUNK_PLAN_VERSION,
    VAD_CHUNK_PLAN_VERSION,
)
from voz.application.ports.inference_audio import (
    InferenceAudioError,
    InferenceAudioFailureCode,
)
from voz.application.ports.transcription import TranscriptionClip
from voz.infrastructure.asr.silero_vad_chunk_planner import SileroVadChunkPlanner


def _pcm16_wav(duration_ms: int, sample_rate: int = 16_000) -> bytes:
    frames = duration_ms * sample_rate // 1_000
    buffer = BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(sample_rate)
        writer.writeframes(bytes(frames * 2))
    return buffer.getvalue()


class _MemoryAudioSource:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload
        self.opened_clips: list[TranscriptionClip | None] = []

    def open(
        self,
        clip: TranscriptionClip | None = None,
    ) -> AbstractContextManager[BinaryIO]:
        self.opened_clips.append(clip)
        return nullcontext(BytesIO(self.payload))


def test_short_audio_short_circuits_without_opening_audio_or_vad() -> None:
    source = _MemoryAudioSource(b"unused")
    called = False

    def fake_vad(samples: object, sampling_rate: int) -> Sequence[dict[str, int]]:
        del samples, sampling_rate
        nonlocal called
        called = True
        return ()

    planner = SileroVadChunkPlanner(
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        vad_fn=fake_vad,
    )
    plan = planner.plan(source, duration_ms=60_000)

    assert plan.version == VAD_CHUNK_PLAN_VERSION
    assert len(plan.chunks) == 1
    assert (plan.chunks[0].owned_start_ms, plan.chunks[0].owned_end_ms) == (0, 60_000)
    assert source.opened_clips == []
    assert not called


def test_fake_vad_cuts_on_silence_and_shifts_clip_offsets() -> None:
    source = _MemoryAudioSource(_pcm16_wav(120_000))
    clip = TranscriptionClip(10_000, 130_000)

    def fake_vad(samples: object, sampling_rate: int) -> Sequence[dict[str, int]]:
        del samples
        assert sampling_rate == 16_000
        # Speech in clip-local coordinates: [0s, 50s] and [60s, 118s]
        # Silence [50s, 60s] -> global [60s, 70s], midpoint 65s.
        return [
            {"start": 0, "end": 50 * 16_000},
            {"start": 60 * 16_000, "end": 118 * 16_000},
        ]

    planner = SileroVadChunkPlanner(
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        vad_fn=fake_vad,
    )
    plan = planner.plan(source, duration_ms=200_000, clip=clip)

    assert plan.version == VAD_CHUNK_PLAN_VERSION
    assert source.opened_clips == [clip]
    assert [(c.owned_start_ms, c.owned_end_ms) for c in plan.chunks] == [
        (10_000, 65_000),
        (65_000, 130_000),
    ]


def test_non_wav_audio_falls_back_to_fixed_plan() -> None:
    source = _MemoryAudioSource(b"not a wav")
    planner = SileroVadChunkPlanner(
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        vad_fn=lambda samples, sampling_rate: (),
    )
    plan = planner.plan(
        source,
        duration_ms=120_000,
        chunk_duration_ms=60_000,
        overlap_ms=5_000,
    )
    assert plan.version == FIXED_CHUNK_PLAN_VERSION
    assert len(plan.chunks) == 2


def test_vad_runtime_error_falls_back_to_fixed_plan() -> None:
    source = _MemoryAudioSource(_pcm16_wav(120_000))

    def exploding_vad(samples: object, sampling_rate: int) -> Sequence[dict[str, int]]:
        del samples, sampling_rate
        raise RuntimeError("boom")

    planner = SileroVadChunkPlanner(
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        vad_fn=exploding_vad,
    )
    plan = planner.plan(
        source,
        duration_ms=120_000,
        chunk_duration_ms=60_000,
        overlap_ms=5_000,
    )
    assert plan.version == FIXED_CHUNK_PLAN_VERSION
    assert len(plan.chunks) == 2


def test_inference_audio_error_propagates_without_fallback() -> None:
    class _FailingSource:
        def open(
            self,
            clip: TranscriptionClip | None = None,
        ) -> AbstractContextManager[BinaryIO]:
            del clip
            raise InferenceAudioError(
                InferenceAudioFailureCode.NOT_FOUND, "missing audio"
            )

    planner = SileroVadChunkPlanner(min_chunk_ms=30_000, max_chunk_ms=90_000)
    with pytest.raises(InferenceAudioError):
        planner.plan(_FailingSource(), duration_ms=120_000)


def test_stereo_wav_falls_back_to_fixed_plan() -> None:
    buffer = BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(2)
        writer.setsampwidth(2)
        writer.setframerate(16_000)
        writer.writeframes(bytes(16_000 * 4))
    source = _MemoryAudioSource(buffer.getvalue())
    planner = SileroVadChunkPlanner(
        min_chunk_ms=30_000,
        max_chunk_ms=90_000,
        vad_fn=lambda samples, sampling_rate: (),
    )
    plan = planner.plan(
        source,
        duration_ms=120_000,
        chunk_duration_ms=60_000,
        overlap_ms=5_000,
    )
    assert plan.version == FIXED_CHUNK_PLAN_VERSION
    assert len(plan.chunks) == 2
