"""Targeted re-decoding of flagged loop/hallucination spans.

Never drops or silently rewrites transcript text: only spans flagged with
``REPETITION`` or ``SILENCE_HALLUCINATION`` are retried, a replacement is
accepted strictly when it improves quality with zero loops, and every replaced
segment keeps the original literal text in ``originals``.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace

from voz.application.chunked_transcription import (
    AudioChunk,
    globalize_chunk_result,
    owned_chunk_segments,
)
from voz.application.loop_detection import count_repeated_segments
from voz.application.ports.inference_audio import InferenceAudioSource
from voz.application.ports.transcription import (
    TranscriptionCancellationToken,
    TranscriptionClip,
    TranscriptionError,
    TranscriptionFailureCode,
    TranscriptionOptions,
    TranscriptionProvider,
    TranscriptionSegment,
)
from voz.application.quality_flags import (
    REPETITION,
    SILENCE_HALLUCINATION,
    sequence_quality_flags,
)
from voz.domain.entities.model_descriptor import ModelDescriptor
from voz.domain.entities.quality_profile import QualityProfile, VadSettings

_LOG = logging.getLogger(__name__)
_TRIGGER_FLAGS = frozenset({REPETITION, SILENCE_HALLUCINATION})


@dataclass(frozen=True, slots=True)
class FlaggedSpan:
    """Contiguous flagged segment range with padded process and owned core bounds."""

    start_index: int
    end_index: int
    start_ms: int
    end_ms: int
    owned_start_ms: int
    owned_end_ms: int
    original_text: str


@dataclass(frozen=True, slots=True)
class RedecodeOutcome:
    """Updated segments plus the literal original text for each replaced index."""

    segments: tuple[TranscriptionSegment, ...]
    originals: Mapping[int, str]
    replaced_spans: int


def find_flagged_spans(
    segments: Sequence[TranscriptionSegment],
    flags: Sequence[Sequence[str] | frozenset[str] | set[str]],
    *,
    pad_ms: int = 1_000,
    duration_ms: int | None = None,
) -> tuple[FlaggedSpan, ...]:
    """Find contiguous flagged runs and merge adjacent runs within ``2 * pad_ms``."""
    if not segments:
        return ()

    runs: list[tuple[int, int]] = []
    index = 0
    count = len(segments)
    while index < count:
        if any(flag in _TRIGGER_FLAGS for flag in flags[index]):
            end = index + 1
            while end < count and any(flag in _TRIGGER_FLAGS for flag in flags[end]):
                end += 1
            runs.append((index, end))
            index = end
        else:
            index += 1

    if not runs:
        return ()

    merged: list[tuple[int, int]] = [runs[0]]
    for run_start, run_end in runs[1:]:
        prev_start, prev_end = merged[-1]
        gap_ms = segments[run_start].start_ms - segments[prev_end - 1].end_ms
        if gap_ms <= 2 * pad_ms:
            merged[-1] = (prev_start, run_end)
        else:
            merged.append((run_start, run_end))

    spans: list[FlaggedSpan] = []
    for run_start, run_end in merged:
        raw_start = segments[run_start].start_ms
        raw_end = max(seg.end_ms for seg in segments[run_start:run_end])
        start_ms = max(0, raw_start - pad_ms)
        end_ms = raw_end + pad_ms
        if duration_ms is not None:
            end_ms = min(duration_ms, end_ms)
        owned_start_ms = max(start_ms, raw_start)
        owned_end_ms = min(end_ms, raw_end)
        if start_ms >= end_ms or owned_start_ms >= owned_end_ms:
            continue
        original_text = " ".join(
            seg.text.strip() for seg in segments[run_start:run_end] if seg.text.strip()
        )
        spans.append(
            FlaggedSpan(
                run_start,
                run_end,
                start_ms,
                end_ms,
                owned_start_ms,
                owned_end_ms,
                original_text,
            )
        )
    return tuple(spans)


def build_redecode_profile(base: QualityProfile | None) -> QualityProfile:
    """Build a conditioning-off, VAD-on retry profile with alternate temperature."""
    if base is None:
        return QualityProfile(
            name="redecode",
            version=1,
            beam_size=5,
            temperature=(0.2, 0.4, 0.6),
            condition_on_previous_text=False,
            no_speech_threshold=0.6,
            vad=VadSettings(),
        )
    alt_temp = (0.2, 0.4, 0.6) if base.temperature[0] == 0.0 else (0.0, 0.2, 0.4)
    return QualityProfile(
        name="redecode",
        version=1,
        beam_size=base.beam_size,
        temperature=alt_temp,
        condition_on_previous_text=False,
        no_speech_threshold=base.no_speech_threshold,
        vad=base.vad if base.vad is not None else VadSettings(),
    )


def _flagged_count(flags: Sequence[tuple[str, ...]]) -> int:
    return sum(1 for item in flags if any(flag in _TRIGGER_FLAGS for flag in item))


def _attempt(
    provider: TranscriptionProvider,
    audio_source: InferenceAudioSource,
    options: TranscriptionOptions,
    span: FlaggedSpan,
    *,
    duration_ms: int | None,
    cancellation: TranscriptionCancellationToken | None,
) -> tuple[TranscriptionSegment, ...] | None:
    try:
        with audio_source.open(TranscriptionClip(span.start_ms, span.end_ms)) as audio:
            local_result = provider.transcribe(
                audio=audio,
                options=replace(options, clip=None, on_position=None),
                cancellation=cancellation,
            )
    except TranscriptionError as error:
        if error.code is TranscriptionFailureCode.CANCELLED:
            raise
        _LOG.warning(
            "Flagged span re-decode attempt failed (%s) for %d-%d ms",
            error.code.value,
            span.start_ms,
            span.end_ms,
        )
        return None
    chunk = AudioChunk(
        0,
        span.start_ms,
        span.end_ms,
        span.owned_start_ms,
        span.owned_end_ms,
    )
    global_result = globalize_chunk_result(chunk, local_result)
    candidate = owned_chunk_segments(chunk, global_result.segments)
    if not any(seg.text.strip() for seg in candidate):
        return None
    if count_repeated_segments(candidate) > 0:
        return None
    cand_flags = sequence_quality_flags(candidate, audio_duration_ms=duration_ms)
    if _flagged_count(cand_flags) > 0:
        return None
    return candidate


def redecode_flagged_spans(
    segments: Sequence[TranscriptionSegment],
    *,
    audio_source: InferenceAudioSource,
    provider: TranscriptionProvider,
    options: TranscriptionOptions,
    duration_ms: int | None,
    fallback_provider: TranscriptionProvider | None = None,
    fallback_model: ModelDescriptor | None = None,
    pad_ms: int = 1_000,
    max_spans: int = 12,
    cancellation: TranscriptionCancellationToken | None = None,
) -> RedecodeOutcome:
    """Re-decode flagged loop/hallucination spans, keeping originals separately."""
    original_segments = tuple(segments)
    if not original_segments:
        return RedecodeOutcome((), {}, 0)

    batch_flags = sequence_quality_flags(
        original_segments, audio_duration_ms=duration_ms
    )
    spans = find_flagged_spans(
        original_segments,
        batch_flags,
        pad_ms=pad_ms,
        duration_ms=duration_ms,
    )[:max_spans]
    if not spans:
        return RedecodeOutcome(original_segments, {}, 0)

    primary_options = replace(
        options, quality_profile=build_redecode_profile(options.quality_profile)
    )
    skip_primary = options.model.provider_id == "sherpa-onnx-asr"
    fallback_options = (
        None
        if fallback_model is None
        else TranscriptionOptions(
            model=fallback_model,
            language=(
                None
                if fallback_model.provider_id == "sherpa-onnx-asr"
                else options.language
            ),
            word_timestamps=options.word_timestamps,
        )
    )

    output: list[TranscriptionSegment] = []
    originals: dict[int, str] = {}
    replaced = 0
    cursor = 0

    for span in spans:
        output.extend(original_segments[cursor : span.start_index])

        candidate: tuple[TranscriptionSegment, ...] | None = None
        if not skip_primary:
            candidate = _attempt(
                provider,
                audio_source,
                primary_options,
                span,
                duration_ms=duration_ms,
                cancellation=cancellation,
            )
        if (
            candidate is None
            and fallback_provider is not None
            and fallback_options is not None
        ):
            candidate = _attempt(
                fallback_provider,
                audio_source,
                fallback_options,
                span,
                duration_ms=duration_ms,
                cancellation=cancellation,
            )

        if candidate is not None:
            for item in candidate:
                if span.original_text:
                    originals[len(output)] = span.original_text
                output.append(item)
            replaced += 1
        else:
            output.extend(original_segments[span.start_index : span.end_index])
        cursor = span.end_index

    output.extend(original_segments[cursor:])
    return RedecodeOutcome(tuple(output), originals, replaced)


__all__ = [
    "FlaggedSpan",
    "RedecodeOutcome",
    "build_redecode_profile",
    "find_flagged_spans",
    "redecode_flagged_spans",
]
