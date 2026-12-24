"""Unit tests for targeted re-decoding of flagged loop/hallucination spans."""

from __future__ import annotations

from collections.abc import Sequence
from contextlib import AbstractContextManager, nullcontext
from io import BytesIO
from typing import BinaryIO

import pytest

from voz.application.ports.transcription import (
    TranscriptionCancellationToken,
    TranscriptionClip,
    TranscriptionError,
    TranscriptionFailureCode,
    TranscriptionOptions,
    TranscriptionResult,
    TranscriptionSegment,
)
from voz.application.quality_flags import REPETITION, SILENCE_HALLUCINATION
from voz.application.redecode_flagged import (
    build_redecode_profile,
    find_flagged_spans,
    redecode_flagged_spans,
)
from voz.domain.entities.model_descriptor import ModelCapability, ModelDescriptor
from voz.domain.entities.quality_profile import QualityProfile, VadSettings

WHISPER_MODEL = ModelDescriptor(
    provider_id="faster-whisper",
    model_id="turbo",
    display_name="Turbo",
    capabilities=frozenset({ModelCapability.TRANSCRIPTION, ModelCapability.CPU}),
)
PARAKEET_MODEL = ModelDescriptor(
    provider_id="sherpa-onnx-asr",
    model_id="parakeet-tdt-0.6b-v3-int8",
    display_name="Parakeet",
    capabilities=frozenset({ModelCapability.TRANSCRIPTION, ModelCapability.CPU}),
)


class _DummyAudioSource:
    def __init__(self) -> None:
        self.clips: list[TranscriptionClip | None] = []

    def open(
        self, clip: TranscriptionClip | None = None
    ) -> AbstractContextManager[BinaryIO]:
        self.clips.append(clip)
        return nullcontext(BytesIO(b"audio"))


class _ScriptedProvider:
    def __init__(
        self,
        responses: Sequence[TranscriptionResult | Exception],
        provider_id: str = "faster-whisper",
    ) -> None:
        self.provider_id = provider_id
        self._responses = list(responses)
        self.calls: list[TranscriptionOptions] = []

    def transcribe(
        self,
        *,
        audio: BinaryIO,
        options: TranscriptionOptions,
        cancellation: TranscriptionCancellationToken | None = None,
    ) -> TranscriptionResult:
        del audio, cancellation
        self.calls.append(options)
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def _looped_segments() -> tuple[TranscriptionSegment, ...]:
    return (
        TranscriptionSegment(0, 2_000, "Hola a todos."),
        TranscriptionSegment(5_000, 6_000, "Gracias."),
        TranscriptionSegment(6_000, 7_000, "Gracias."),
        TranscriptionSegment(7_000, 8_000, "Gracias."),
        TranscriptionSegment(12_000, 14_000, "Seguimos."),
    )


def test_find_flagged_spans_merges_close_runs_and_clamps_bounds() -> None:
    segs = (
        TranscriptionSegment(0, 1_000, "uno"),
        TranscriptionSegment(1_500, 2_500, "Gracias."),
        TranscriptionSegment(4_000, 5_000, "Gracias."),
        TranscriptionSegment(5_500, 7_000, "Ok."),
        TranscriptionSegment(10_000, 11_000, "Gracias."),
    )
    flags = [
        frozenset[str](),
        frozenset({REPETITION}),
        frozenset({SILENCE_HALLUCINATION}),
        frozenset[str](),
        frozenset({REPETITION}),
    ]
    spans = find_flagged_spans(segs, flags, pad_ms=1_000, duration_ms=11_500)
    assert len(spans) == 2
    assert spans[0].start_index == 1
    assert spans[0].end_index == 3
    assert (spans[0].start_ms, spans[0].end_ms) == (500, 6_000)
    assert spans[0].original_text == "Gracias. Gracias."
    assert (spans[1].start_ms, spans[1].end_ms) == (9_000, 11_500)


def test_build_redecode_profile_disables_conditioning_and_alternates_temp() -> None:
    default = build_redecode_profile(None)
    assert default.condition_on_previous_text is False
    assert isinstance(default.vad, VadSettings)
    assert default.temperature[0] == 0.2

    warm_base = QualityProfile(
        name="custom",
        version=1,
        beam_size=3,
        temperature=(0.2, 0.4),
        condition_on_previous_text=True,
        no_speech_threshold=0.5,
        vad=None,
    )
    alt = build_redecode_profile(warm_base)
    assert alt.condition_on_previous_text is False
    assert alt.vad is not None
    assert alt.beam_size == 3
    assert alt.temperature == (0.0, 0.2, 0.4)


def test_clean_transcript_makes_zero_provider_calls() -> None:
    source = _DummyAudioSource()
    provider = _ScriptedProvider(())
    segs = (TranscriptionSegment(0, 2_000, "Buenos días."),)

    outcome = redecode_flagged_spans(
        segs,
        audio_source=source,
        provider=provider,
        options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
        duration_ms=2_000,
    )
    assert outcome.segments == segs
    assert outcome.originals == {}
    assert outcome.replaced_spans == 0
    assert source.clips == []
    assert provider.calls == []


def test_primary_redecode_replaces_loop_and_records_original() -> None:
    source = _DummyAudioSource()
    provider = _ScriptedProvider(
        (
            TranscriptionResult(
                (TranscriptionSegment(1_000, 4_000, "Continuamos."),), "es"
            ),
        )
    )
    segs = _looped_segments()

    outcome = redecode_flagged_spans(
        segs,
        audio_source=source,
        provider=provider,
        options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
        duration_ms=15_000,
    )
    assert outcome.replaced_spans == 1
    assert source.clips == [TranscriptionClip(4_000, 9_000)]
    assert [s.text for s in outcome.segments] == [
        "Hola a todos.",
        "Continuamos.",
        "Seguimos.",
    ]
    assert outcome.segments[1].start_ms == 5_000
    assert outcome.segments[1].end_ms == 8_000
    assert outcome.originals == {1: "Gracias. Gracias. Gracias."}
    assert provider.calls[0].quality_profile is not None
    assert provider.calls[0].quality_profile.condition_on_previous_text is False


def test_redecode_excludes_segments_decoded_inside_padding() -> None:
    segs = _looped_segments()
    provider = _ScriptedProvider(
        (
            TranscriptionResult(
                (
                    TranscriptionSegment(0, 900, "eco previo"),
                    TranscriptionSegment(1_000, 4_000, "Continuamos."),
                    TranscriptionSegment(4_100, 5_000, "eco posterior"),
                ),
                "es",
            ),
        )
    )
    outcome = redecode_flagged_spans(
        segs,
        audio_source=_DummyAudioSource(),
        provider=provider,
        options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
        duration_ms=15_000,
    )
    assert outcome.replaced_spans == 1
    assert [s.text for s in outcome.segments] == [
        "Hola a todos.",
        "Continuamos.",
        "Seguimos.",
    ]
    assert outcome.segments[1].start_ms == 5_000
    assert outcome.segments[1].end_ms == 8_000


def test_fallback_provider_used_when_primary_fails_or_does_not_improve() -> None:
    segs = _looped_segments()
    source = _DummyAudioSource()
    primary = _ScriptedProvider(
        (TranscriptionError(TranscriptionFailureCode.PROVIDER_FAILED, "transient"),)
    )
    fallback = _ScriptedProvider(
        (
            TranscriptionResult(
                (TranscriptionSegment(1_000, 4_000, "Seguimos con la clase."),),
                None,
            ),
        ),
        provider_id="sherpa-onnx-asr",
    )

    outcome = redecode_flagged_spans(
        segs,
        audio_source=source,
        provider=primary,
        options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
        duration_ms=15_000,
        fallback_provider=fallback,
        fallback_model=PARAKEET_MODEL,
    )
    assert outcome.replaced_spans == 1
    assert outcome.segments[1].text == "Seguimos con la clase."
    assert outcome.originals == {1: "Gracias. Gracias. Gracias."}
    assert fallback.calls[0].language is None  # nemo_transducer requires Auto


def test_unimproved_span_keeps_original_and_cancel_propagates() -> None:
    segs = _looped_segments()
    same_loop = TranscriptionResult(
        (
            TranscriptionSegment(1_000, 2_000, "Gracias."),
            TranscriptionSegment(2_000, 3_000, "Gracias."),
            TranscriptionSegment(3_000, 4_000, "Gracias."),
        ),
        "es",
    )
    outcome = redecode_flagged_spans(
        segs,
        audio_source=_DummyAudioSource(),
        provider=_ScriptedProvider((same_loop,)),
        options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
        duration_ms=15_000,
    )
    assert outcome.replaced_spans == 0
    assert outcome.segments == segs
    assert outcome.originals == {}

    with pytest.raises(TranscriptionError) as exc_info:
        redecode_flagged_spans(
            segs,
            audio_source=_DummyAudioSource(),
            provider=_ScriptedProvider(
                (TranscriptionError(TranscriptionFailureCode.CANCELLED, "stop"),)
            ),
            options=TranscriptionOptions(model=WHISPER_MODEL, language="es"),
            duration_ms=15_000,
        )
    assert exc_info.value.code is TranscriptionFailureCode.CANCELLED
