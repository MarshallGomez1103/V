"""Silero VAD chunk planner backed by faster-whisper's bundled ONNX VAD."""

from __future__ import annotations

import importlib
import logging
import wave
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import BinaryIO, cast

from voz.application.chunked_transcription import plan_chunks_from_speech_spans
from voz.application.ports.chunk_planner import (
    VAD_CHUNK_PLAN_VERSION,
    ChunkPlan,
    FixedChunkPlanner,
)
from voz.application.ports.inference_audio import (
    InferenceAudioError,
    InferenceAudioSource,
)
from voz.application.ports.transcription import TranscriptionClip

_logger = logging.getLogger(__name__)
_SAMPLE_RATE = 16_000

VadFn = Callable[[object, int], Sequence[dict[str, int]]]


def _decode_pcm16_wav(audio: BinaryIO) -> object:
    numpy = importlib.import_module("numpy")
    with wave.open(audio, "rb") as reader:
        if (
            reader.getcomptype() != "NONE"
            or reader.getnchannels() != 1
            or reader.getsampwidth() != 2
            or reader.getframerate() != _SAMPLE_RATE
        ):
            raise ValueError("VAD chunk planning expects 16 kHz mono PCM16 WAV")
        frames = reader.readframes(reader.getnframes())
    if len(frames) % 2 != 0:
        raise ValueError("WAV frame buffer is misaligned")
    pcm = numpy.frombuffer(frames, dtype="<i2")
    samples = pcm.astype(numpy.float32)
    samples /= 32768.0
    return cast(object, samples)


def _default_vad_fn(samples: object, sampling_rate: int) -> Sequence[dict[str, int]]:
    vad_module = importlib.import_module("faster_whisper.vad")
    raw_fn = vad_module.get_speech_timestamps
    return cast(
        Sequence[dict[str, int]],
        raw_fn(samples, sampling_rate=sampling_rate),
    )


@dataclass(frozen=True, slots=True)
class SileroVadChunkPlanner:
    """Plan 30-90 s silence-aligned chunks, falling back to fixed v1 on failure."""

    min_chunk_ms: int = 30_000
    max_chunk_ms: int = 90_000
    overlap_ms: int = 0
    vad_fn: VadFn | None = None

    def plan(
        self,
        audio_source: InferenceAudioSource,
        *,
        duration_ms: int,
        clip: TranscriptionClip | None = None,
        chunk_duration_ms: int = 30 * 60 * 1_000,
        overlap_ms: int = 5_000,
    ) -> ChunkPlan:
        start_ms, end_ms = (
            (0, duration_ms) if clip is None else (clip.start_ms, clip.end_ms)
        )
        if end_ms - start_ms <= self.max_chunk_ms:
            return ChunkPlan(
                version=VAD_CHUNK_PLAN_VERSION,
                chunks=plan_chunks_from_speech_spans(
                    duration_ms,
                    (),
                    clip=clip,
                    min_chunk_ms=self.min_chunk_ms,
                    max_chunk_ms=self.max_chunk_ms,
                    overlap_ms=self.overlap_ms,
                ),
            )
        try:
            with audio_source.open(clip) as audio:
                samples = _decode_pcm16_wav(audio)
            vad = _default_vad_fn if self.vad_fn is None else self.vad_fn
            raw_spans = vad(samples, _SAMPLE_RATE)
            speech_spans_ms = tuple(
                (
                    start_ms + int(item["start"] * 1_000 // _SAMPLE_RATE),
                    start_ms + int(item["end"] * 1_000 // _SAMPLE_RATE),
                )
                for item in raw_spans
            )
            return ChunkPlan(
                version=VAD_CHUNK_PLAN_VERSION,
                chunks=plan_chunks_from_speech_spans(
                    duration_ms,
                    speech_spans_ms,
                    clip=clip,
                    min_chunk_ms=self.min_chunk_ms,
                    max_chunk_ms=self.max_chunk_ms,
                    overlap_ms=self.overlap_ms,
                ),
            )
        except InferenceAudioError:
            raise
        except Exception as error:  # fall back cleanly to fixed v1 chunks
            _logger.warning(
                "Silero VAD chunk planning failed; falling back to fixed v1 plan: %s",
                error,
            )
            return FixedChunkPlanner().plan(
                audio_source,
                duration_ms=duration_ms,
                clip=clip,
                chunk_duration_ms=chunk_duration_ms,
                overlap_ms=overlap_ms,
            )


__all__ = ["SileroVadChunkPlanner", "VadFn"]
