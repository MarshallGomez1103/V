"""The live child's frame loop, without a process or a model."""

from __future__ import annotations

import io
import math
import struct
from array import array
from typing import Any

import pytest

from voz.infrastructure.asr.live_worker import MAX_FRAME_BYTES, serve

RATE = 16_000


class Result:
    text = ""


class Stream:
    def __init__(self) -> None:
        self.result = Result()

    def accept_waveform(self, sample_rate: int, waveform: object) -> None:
        samples = len(waveform)  # type: ignore[arg-type]
        self.result.text = f" {samples * 1000 // sample_rate} ms "


class Recognizer:
    def __init__(self) -> None:
        self.decoded = 0

    def create_stream(self) -> Any:
        return Stream()

    def decode_stream(self, stream: Any) -> None:
        self.decoded += 1


def frame(pcm: bytes) -> bytes:
    return struct.pack("<I", len(pcm)) + pcm


def tone(ms: int) -> bytes:
    count = RATE * ms // 1000
    return array(
        "h", (int(9000 * math.sin(2 * math.pi * 220 * i / RATE)) for i in range(count))
    ).tobytes()


def run(data: bytes) -> list[dict[str, object]]:
    events: list[dict[str, object]] = []
    serve(io.BytesIO(data), Recognizer(), events.append)
    return events


def test_every_frame_is_acknowledged_and_the_end_flushes_the_utterance() -> None:
    events = run(frame(tone(1_000)) + frame(tone(500)) + frame(b""))

    kinds = [e["type"] for e in events]
    assert kinds[0] == "ready"
    assert kinds.count("ack") == 2
    assert kinds[-2:] == ["final", "end"]
    assert events[-2]["text"] == "1500 ms"  # stripped, whole utterance
    assert events[-1]["position_ms"] == 1_500


def test_a_closed_input_ends_like_a_zero_frame() -> None:
    events = run(frame(tone(400)))

    assert [e["type"] for e in events][-2:] == ["final", "end"]


def test_an_oversized_frame_is_refused() -> None:
    with pytest.raises(ValueError):
        run(struct.pack("<I", MAX_FRAME_BYTES + 2))
