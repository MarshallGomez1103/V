"""Private child that transcribes live audio with an installed sherpa-onnx model.

stdin carries frames: a 4-byte little-endian length, then that many bytes of
16 kHz mono PCM16. A zero length ends the session. stdout carries JSON lines:
``ready`` once the model is loaded, ``partial``/``final`` lines as utterances are
decoded, an ``ack`` after every frame, and ``end`` after the last one (ADR-0017).
"""

from __future__ import annotations

import json
import os
import struct
import sys
from array import array
from collections.abc import Callable
from pathlib import Path
from typing import BinaryIO

from voz.application.live_segmenter import SAMPLE_RATE, LiveSegmenter, Utterance
from voz.infrastructure.asr.sherpa_onnx_worker import Recognizer, load_recognizer

MAX_FRAME_BYTES = SAMPLE_RATE * 2 * 2
"""Two seconds of audio: the API never sends more in one request."""
MAX_LINE_BYTES = 65_536

Emit = Callable[[dict[str, object]], None]


def decode(recognizer: Recognizer, pcm: bytes) -> str:
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    stream = recognizer.create_stream()
    stream.accept_waveform(SAMPLE_RATE, array("f", (s / 32768.0 for s in samples)))
    recognizer.decode_stream(stream)
    text = getattr(stream.result, "text", None)
    if not isinstance(text, str):
        raise ValueError("Invalid native result")
    return text.strip()


def _emit_utterance(recognizer: Recognizer, utterance: Utterance, emit: Emit) -> None:
    text = decode(recognizer, utterance.pcm)
    if utterance.final and not text:
        return
    emit(
        {
            "type": "final" if utterance.final else "partial",
            "start_ms": utterance.start_ms,
            "end_ms": utterance.end_ms,
            "text": text,
        }
    )


def _read_exact(source: BinaryIO, size: int) -> bytes:
    data = b""
    while len(data) < size:
        block = source.read(size - len(data))
        if not block:
            raise EOFError
        data += block
    return data


def serve(source: BinaryIO, recognizer: Recognizer, emit: Emit) -> None:
    """Run one session until a zero-length frame or the end of ``source``."""
    segmenter = LiveSegmenter()
    emit({"type": "ready"})
    while True:
        try:
            (size,) = struct.unpack("<I", _read_exact(source, 4))
            if size > MAX_FRAME_BYTES:
                raise ValueError("Frame too large")
            pcm = _read_exact(source, size) if size else b""
        except EOFError:
            size, pcm = 0, b""
        if size == 0:
            last = segmenter.flush()
            if last is not None:
                _emit_utterance(recognizer, last, emit)
            emit({"type": "end", "position_ms": segmenter.position_ms})
            return
        decisions = segmenter.push(pcm)
        finals = [d for d in decisions if d.final]
        partials = [d for d in decisions if not d.final]
        for utterance in finals:
            _emit_utterance(recognizer, utterance, emit)
        # Only the newest partial matters; older ones are already out of date.
        if partials and partials[-1].start_ms >= max(
            (f.end_ms for f in finals), default=0
        ):
            _emit_utterance(recognizer, partials[-1], emit)
        emit({"type": "ack", "position_ms": segmenter.position_ms})


def main() -> int:
    result_fd = os.dup(sys.stdout.fileno())
    try:
        with open(os.devnull, "wb") as sink:
            os.dup2(sink.fileno(), sys.stdout.fileno())
            os.dup2(sink.fileno(), sys.stderr.fileno())
            request_path = Path(sys.argv[1])
            if request_path.stat().st_size > MAX_LINE_BYTES:
                return 1
            request = json.loads(request_path.read_text(encoding="utf-8"))
            files = {key: Path(value) for key, value in request["files"].items()}
            recognizer = load_recognizer(request["family"], files, request["language"])

            def emit(event: dict[str, object]) -> None:
                line = json.dumps(event, ensure_ascii=False).encode("utf-8") + b"\n"
                if len(line) > MAX_LINE_BYTES:
                    raise ValueError("Result too large")
                os.write(result_fd, line)

            serve(sys.stdin.buffer, recognizer, emit)
        return 0
    except Exception:
        return 1
    finally:
        os.close(result_fd)


if __name__ == "__main__":
    os._exit(main())
