"""Chunk planning port and versioned chunk plan value object."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, runtime_checkable

from voz.application.chunked_transcription import AudioChunk, plan_audio_chunks
from voz.application.ports.inference_audio import InferenceAudioSource
from voz.application.ports.transcription import TranscriptionClip

FIXED_CHUNK_PLAN_VERSION = 1
VAD_CHUNK_PLAN_VERSION = 2


@dataclass(frozen=True, slots=True)
class ChunkPlan:
    """Versioned chunk plan persisted alongside checkpoints for safe resume."""

    version: int
    chunks: tuple[AudioChunk, ...]

    def __post_init__(self) -> None:
        if type(self.version) is not int or self.version < 1:
            raise ValueError("chunk plan version must be a positive integer")
        if not self.chunks:
            raise ValueError("chunk plan must contain at least one chunk")


@runtime_checkable
class ChunkPlannerPort(Protocol):
    """Build a versioned chunk plan for one normalized audio source."""

    def plan(
        self,
        audio_source: InferenceAudioSource,
        *,
        duration_ms: int,
        clip: TranscriptionClip | None = None,
        chunk_duration_ms: int = 30 * 60 * 1_000,
        overlap_ms: int = 5_000,
    ) -> ChunkPlan: ...


class FixedChunkPlanner:
    """Deterministic v1 planner using fixed duration windows and overlap."""

    def plan(
        self,
        audio_source: InferenceAudioSource,
        *,
        duration_ms: int,
        clip: TranscriptionClip | None = None,
        chunk_duration_ms: int = 30 * 60 * 1_000,
        overlap_ms: int = 5_000,
    ) -> ChunkPlan:
        del audio_source
        return ChunkPlan(
            version=FIXED_CHUNK_PLAN_VERSION,
            chunks=plan_audio_chunks(
                duration_ms,
                clip=clip,
                chunk_duration_ms=chunk_duration_ms,
                overlap_ms=overlap_ms,
            ),
        )


__all__ = [
    "FIXED_CHUNK_PLAN_VERSION",
    "VAD_CHUNK_PLAN_VERSION",
    "ChunkPlan",
    "ChunkPlannerPort",
    "FixedChunkPlanner",
]
