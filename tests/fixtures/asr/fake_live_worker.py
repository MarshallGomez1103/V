"""Live child fixture: the real frame loop with a recognizer that counts audio.

The recognizer answers "<n> ms" for the audio it was given, so tests can check
what was decoded without any model. An optional first argument picks a
failure: "crash" exits after loading, "hang" never answers.
"""

import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "src"))

from voz.infrastructure.asr.live_worker import serve


class Result:
    text = ""


class Stream:
    def __init__(self) -> None:
        self.result = Result()

    def accept_waveform(self, sample_rate: int, waveform: object) -> None:
        self.result.text = f"{len(waveform) * 1000 // sample_rate} ms"  # type: ignore[arg-type]


class Recognizer:
    def create_stream(self) -> Any:
        return Stream()

    def decode_stream(self, stream: Any) -> None:
        return None


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 2 else "normal"
    if mode == "hang":
        time.sleep(60)
    out = sys.stdout.buffer

    def emit(event: dict[str, object]) -> None:
        import json

        out.write(json.dumps(event).encode() + b"\n")
        out.flush()

    if mode == "crash":
        emit({"type": "ready"})
        return 1
    serve(sys.stdin.buffer, Recognizer(), emit)
    return 0


if __name__ == "__main__":
    sys.exit(main())
