"""Utterance segmentation for live transcription, on synthetic PCM."""

from __future__ import annotations

import math
from array import array

from voz.application.live_segmenter import (
    FRAME_MS,
    MAX_UTTERANCE_MS,
    LiveSegmenter,
    Utterance,
)

RATE = 16_000


def _tone(ms: int, amplitude: float = 0.3) -> bytes:
    count = RATE * ms // 1000
    samples = array(
        "h",
        (
            int(amplitude * 32767 * math.sin(2 * math.pi * 220 * i / RATE))
            for i in range(count)
        ),
    )
    return samples.tobytes()


def _silence(ms: int, amplitude: int = 30) -> bytes:
    count = RATE * ms // 1000
    return array(
        "h", ((amplitude if i % 2 else -amplitude) for i in range(count))
    ).tobytes()


def _feed(segmenter: LiveSegmenter, pcm: bytes) -> list[Utterance]:
    decisions: list[Utterance] = []
    step = RATE * 2 * 100 // 1000  # 100 ms per push, like a browser chunk
    for offset in range(0, len(pcm), step):
        decisions.extend(segmenter.push(pcm[offset : offset + step]))
    return decisions


def test_silence_alone_is_never_decoded() -> None:
    segmenter = LiveSegmenter()

    assert _feed(segmenter, _silence(3_000)) == []
    assert segmenter.flush() is None


def test_speech_then_a_pause_gives_partials_and_one_final_with_its_timing() -> None:
    segmenter = LiveSegmenter()

    decisions = _feed(segmenter, _silence(1_000) + _tone(2_000) + _silence(1_000))

    partials = [d for d in decisions if not d.final]
    finals = [d for d in decisions if d.final]
    assert partials, "speech longer than the partial interval shows a partial line"
    assert len(finals) == 1
    final = finals[0]
    assert 700 <= final.start_ms <= 1_000  # a little lead-in before the speech
    assert 2_900 <= final.end_ms <= 3_700
    assert len(final.pcm) == (final.end_ms - final.start_ms) * RATE // 1000 * 2
    assert all(p.start_ms == final.start_ms for p in partials)


def test_a_long_monologue_is_cut_at_the_cap_and_carries_on() -> None:
    segmenter = LiveSegmenter()

    finals = [d for d in _feed(segmenter, _tone(MAX_UTTERANCE_MS + 5_000)) if d.final]
    last = segmenter.flush()

    assert len(finals) == 1
    assert finals[0].end_ms - finals[0].start_ms == MAX_UTTERANCE_MS
    assert last is not None and last.final
    assert last.start_ms == finals[0].end_ms


def test_flush_ends_the_current_utterance() -> None:
    segmenter = LiveSegmenter()
    _feed(segmenter, _tone(800))

    last = segmenter.flush()

    assert last is not None and last.final
    assert segmenter.flush() is None


def test_odd_sized_chunks_keep_samples_whole() -> None:
    segmenter = LiveSegmenter()
    pcm = _tone(1_000) + _silence(1_000)

    decisions = [
        d for chunk in (pcm[:3], pcm[3:1001], pcm[1001:]) for d in segmenter.push(chunk)
    ]

    finals = [d for d in decisions if d.final]
    assert len(finals) == 1
    assert len(finals[0].pcm) % 2 == 0
    assert FRAME_MS > 0


def test_silence_after_a_cut_at_the_cap_is_not_decoded() -> None:
    segmenter = LiveSegmenter()

    decisions = _feed(segmenter, _tone(MAX_UTTERANCE_MS) + _silence(2_000))

    assert [d.final for d in decisions if d.final] == [True]
    assert segmenter.flush() is None
