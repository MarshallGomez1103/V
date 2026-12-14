"""Split live microphone audio into utterances to decode (ADR-0017).

Input is 16 kHz mono PCM16, little-endian, in chunks of any size. A small
energy detector with an adaptive noise floor marks speech; an utterance starts
with a short lead-in, grows a partial line every ``PARTIAL_INTERVAL_MS`` of new
audio, and becomes final after ``END_SILENCE_MS`` of silence or at
``MAX_UTTERANCE_MS``, which bounds every decode.
"""

from __future__ import annotations

import math
import sys
from array import array
from collections import deque
from dataclasses import dataclass

SAMPLE_RATE = 16_000
FRAME_MS = 20
FRAME_BYTES = SAMPLE_RATE * FRAME_MS // 1000 * 2
LEAD_IN_MS = 300
END_SILENCE_MS = 600
TAIL_MS = 200
PARTIAL_INTERVAL_MS = 700
MAX_UTTERANCE_MS = 20_000
MIN_SPEECH_RMS = 300.0
SPEECH_OVER_FLOOR = 3.0


@dataclass(frozen=True, slots=True)
class Utterance:
    """Audio to decode: a partial line that will grow, or a final segment."""

    final: bool
    start_ms: int
    end_ms: int
    pcm: bytes


def _rms(frame: bytes) -> float:
    samples = array("h")
    samples.frombytes(frame)
    if sys.byteorder != "little":
        samples.byteswap()
    return math.sqrt(sum(sample * sample for sample in samples) / len(samples))


class LiveSegmenter:
    """Decide when the current utterance should be decoded, and how much of it."""

    def __init__(self) -> None:
        self._pending = b""
        self._position_ms = 0
        self._floor = MIN_SPEECH_RMS / SPEECH_OVER_FLOOR
        self._lead_in: deque[bytes] = deque(maxlen=LEAD_IN_MS // FRAME_MS)
        self._frames: list[bytes] = []
        self._active = False
        self._heard = False
        self._start_ms = 0
        self._silence_ms = 0
        self._since_partial_ms = 0

    @property
    def position_ms(self) -> int:
        """Audio received so far, in whole frames."""
        return self._position_ms

    def push(self, pcm: bytes) -> list[Utterance]:
        decisions: list[Utterance] = []
        data = self._pending + pcm
        whole = len(data) - len(data) % FRAME_BYTES
        self._pending = data[whole:]
        for offset in range(0, whole, FRAME_BYTES):
            decision = self._frame(data[offset : offset + FRAME_BYTES])
            if decision is not None:
                decisions.append(decision)
        if (
            self._active
            and self._frames
            and self._since_partial_ms >= PARTIAL_INTERVAL_MS
        ):
            self._since_partial_ms = 0
            decisions.append(self._utterance(final=False, keep=len(self._frames)))
        return decisions

    def flush(self) -> Utterance | None:
        """End the current utterance (the person stopped), if there is one."""
        if not self._active or not self._frames:
            return None
        trailing = max(0, self._silence_ms - TAIL_MS) // FRAME_MS
        return self._finish(len(self._frames) - trailing)

    def _frame(self, frame: bytes) -> Utterance | None:
        level = _rms(frame)
        speech = level >= max(MIN_SPEECH_RMS, self._floor * SPEECH_OVER_FLOOR)
        self._position_ms += FRAME_MS
        if not self._active:
            if not speech:
                self._floor = 0.95 * self._floor + 0.05 * level
                self._lead_in.append(frame)
                return None
            self._frames = [*self._lead_in, frame]
            self._active = True
            self._heard = True
            self._lead_in.clear()
            self._start_ms = self._position_ms - FRAME_MS * len(self._frames)
            self._silence_ms = 0
            self._since_partial_ms = FRAME_MS * len(self._frames)
            return None
        self._frames.append(frame)
        self._since_partial_ms += FRAME_MS
        if speech:
            self._silence_ms = 0
            self._heard = True
        else:
            self._silence_ms += FRAME_MS
            self._floor = 0.95 * self._floor + 0.05 * level
        if self._silence_ms >= END_SILENCE_MS:
            trailing = (self._silence_ms - TAIL_MS) // FRAME_MS
            return self._finish(len(self._frames) - trailing)
        if len(self._frames) * FRAME_MS >= MAX_UTTERANCE_MS:
            final = self._utterance(final=True, keep=len(self._frames))
            # Speech carries on: the next utterance starts where this one was cut.
            self._frames = []
            self._heard = False
            self._start_ms = final.end_ms
            self._since_partial_ms = 0
            return final
        return None

    def _finish(self, keep: int) -> Utterance | None:
        # After a cut at the cap, only silence may follow: nothing to decode.
        final = self._utterance(final=True, keep=keep) if self._heard else None
        self._lead_in.extend(self._frames[keep:])
        self._frames = []
        self._active = False
        self._heard = False
        self._silence_ms = 0
        self._since_partial_ms = 0
        return final

    def _utterance(self, *, final: bool, keep: int) -> Utterance:
        return Utterance(
            final=final,
            start_ms=self._start_ms,
            end_ms=self._start_ms + keep * FRAME_MS,
            pcm=b"".join(self._frames[:keep]),
        )


__all__ = [
    "END_SILENCE_MS",
    "FRAME_MS",
    "MAX_UTTERANCE_MS",
    "SAMPLE_RATE",
    "LiveSegmenter",
    "Utterance",
]
