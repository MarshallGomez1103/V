"""Host one live transcription child at a time (ADR-0017).

The child (``live_worker``) loads an installed sherpa-onnx ASR model once and
answers every audio frame with an ``ack``; partial and final lines come before
it. A reader thread turns the child's stdout into events, so a slow or broken
child never blocks the server beyond the request deadlines below.
"""

from __future__ import annotations

import contextlib
import json
import os
import queue
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Protocol, cast

from voz.application.live_segmenter import MAX_UTTERANCE_MS
from voz.infrastructure.audio.media_args import NO_WINDOW
from voz.infrastructure.child_env import child_environment
from voz.infrastructure.process_tree import kill_tree, stop_group

MAX_CHUNK_BYTES = 16_000 * 2 * 2
"""Two seconds of 16 kHz mono PCM16 per request."""
MAX_LINE_BYTES = 65_536
READY_TIMEOUT_S = 180.0
CHUNK_TIMEOUT_S = 30.0
IDLE_TIMEOUT_S = 60.0


class LiveError(Exception):
    """A live session problem with a stable code for the API."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True, slots=True)
class LiveModel:
    model_id: str
    display_name: str
    family: str
    files: Mapping[str, Path] = field(repr=False)


class LiveModelSource(Protocol):
    def live_models(self) -> Sequence[LiveModel]: ...


@dataclass(frozen=True, slots=True)
class LiveLine:
    start_ms: int
    end_ms: int
    text: str


@dataclass(frozen=True, slots=True)
class LiveUpdate:
    finals: tuple[LiveLine, ...]
    partial: LiveLine | None
    position_ms: int


def _line(event: Mapping[str, object]) -> LiveLine:
    start, end, text = event.get("start_ms"), event.get("end_ms"), event.get("text")
    if (
        type(start) is not int
        or type(end) is not int
        or not isinstance(text, str)
        or start < 0
        or end <= start
        or end - start > MAX_UTTERANCE_MS
    ):
        raise LiveError("live_failed")
    return LiveLine(start, end, text)


class _Session:
    def __init__(self, argv: Sequence[str], model: LiveModel, temp_root: Path) -> None:
        self.id = uuid.uuid4().hex
        self.last_used = time.monotonic()
        self.events: queue.Queue[dict[str, object] | None] = queue.Queue()
        temp_root.mkdir(parents=True, exist_ok=True)
        self._work = tempfile.TemporaryDirectory(prefix="voz-live-", dir=temp_root)
        request = Path(self._work.name) / "request.json"
        with request.open("x", encoding="utf-8") as output:
            os.chmod(request, 0o600)
            json.dump(
                {
                    "family": model.family,
                    "files": {key: str(path) for key, path in model.files.items()},
                    "language": None,
                },
                output,
            )
        self.process = subprocess.Popen(
            [*argv, str(request)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=self._work.name,
            start_new_session=os.name != "nt",
            creationflags=NO_WINDOW,
            env=child_environment({"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}),
        )
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        stdout = cast(IO[bytes], self.process.stdout)
        try:
            while line := stdout.readline(MAX_LINE_BYTES + 1):
                if len(line) > MAX_LINE_BYTES or not line.endswith(b"\n"):
                    break
                event: object = json.loads(line)
                if not isinstance(event, dict):
                    break
                self.events.put(cast(dict[str, object], event))
        except (OSError, ValueError):
            pass
        self.events.put(None)

    def next_event(self, deadline: float) -> dict[str, object]:
        try:
            event = self.events.get(timeout=max(0.0, deadline - time.monotonic()))
        except queue.Empty:
            raise LiveError("live_timeout") from None
        if event is None:
            raise LiveError("live_failed")
        return event

    def send(self, pcm: bytes) -> None:
        stdin = cast(IO[bytes], self.process.stdin)
        try:
            stdin.write(struct.pack("<I", len(pcm)) + pcm)
            stdin.flush()
        except (OSError, ValueError):
            raise LiveError("live_failed") from None

    def collect(self, deadline: float, until: str) -> LiveUpdate:
        finals: list[LiveLine] = []
        partial: LiveLine | None = None
        while True:
            event = self.next_event(deadline)
            kind = event.get("type")
            if kind == "final":
                finals.append(_line(event))
                partial = None
            elif kind == "partial":
                partial = _line(event)
            elif kind == until:
                position = event.get("position_ms")
                if type(position) is not int or position < 0:
                    raise LiveError("live_failed")
                return LiveUpdate(tuple(finals), partial, position)
            else:
                raise LiveError("live_failed")

    def close(self) -> None:
        with contextlib.suppress(OSError, ValueError):
            cast(IO[bytes], self.process.stdin).close()
        if os.name != "nt":
            stop_group(self.process, 0)
        else:
            kill_tree(self.process)
        with contextlib.suppress(subprocess.TimeoutExpired):
            self.process.wait(timeout=2)
        with contextlib.suppress(OSError):
            self._work.cleanup()


class LiveSessions:
    """At most one live session; it closes itself after ``idle_timeout_s``."""

    def __init__(
        self,
        models: LiveModelSource,
        *,
        temp_root: Path,
        worker_argv: Sequence[str] | None = None,
        ready_timeout_s: float = READY_TIMEOUT_S,
        chunk_timeout_s: float = CHUNK_TIMEOUT_S,
        idle_timeout_s: float = IDLE_TIMEOUT_S,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._models = models
        self._temp_root = temp_root
        self._argv = tuple(
            worker_argv or (sys.executable, "-m", "voz.infrastructure.asr.live_worker")
        )
        self._ready_timeout = ready_timeout_s
        self._chunk_timeout = chunk_timeout_s
        self._idle_timeout = idle_timeout_s
        self._clock = clock
        self._lock = threading.Lock()
        self._session: _Session | None = None

    def models(self) -> Sequence[LiveModel]:
        return tuple(self._models.live_models())

    def start(self, model_id: str) -> str:
        model = next(
            (m for m in self._models.live_models() if m.model_id == model_id), None
        )
        if model is None:
            raise LiveError("live_model_not_installed")
        with self._lock:
            self._close_if_idle()
            if self._session is not None:
                raise LiveError("live_session_active")
            try:
                session = _Session(self._argv, model, self._temp_root)
            except OSError:
                raise LiveError("live_failed") from None
            try:
                if (
                    session.next_event(time.monotonic() + self._ready_timeout).get(
                        "type"
                    )
                    != "ready"
                ):
                    raise LiveError("live_failed")
            except LiveError:
                session.close()
                raise
            session.last_used = self._clock()
            self._session = session
        threading.Thread(target=self._watch, args=(session,), daemon=True).start()
        return session.id

    def push(self, session_id: str, pcm: bytes) -> LiveUpdate:
        if not pcm or len(pcm) > MAX_CHUNK_BYTES or len(pcm) % 2:
            raise LiveError("live_invalid_audio")
        with self._lock:
            session = self._current(session_id)
            try:
                session.send(pcm)
                update = session.collect(time.monotonic() + self._chunk_timeout, "ack")
            except LiveError:
                self._drop()
                raise
            session.last_used = self._clock()
            return update

    def stop(self, session_id: str) -> LiveUpdate:
        with self._lock:
            session = self._current(session_id)
            try:
                session.send(b"")
                return session.collect(time.monotonic() + self._chunk_timeout, "end")
            finally:
                self._drop()

    def close(self) -> None:
        with self._lock:
            self._drop()

    def _watch(self, session: _Session) -> None:
        """Free the model of a session nobody feeds (a closed tab, a lost network)."""
        while True:
            time.sleep(min(5.0, self._idle_timeout))
            with self._lock:
                if self._session is not session:
                    return
                self._close_if_idle()

    def _current(self, session_id: str) -> _Session:
        self._close_if_idle()
        if self._session is None or self._session.id != session_id:
            raise LiveError("live_session_not_found")
        return self._session

    def _close_if_idle(self) -> None:
        if (
            self._session is not None
            and self._clock() - self._session.last_used > self._idle_timeout
        ):
            self._drop()

    def _drop(self) -> None:
        if self._session is not None:
            session, self._session = self._session, None
            session.close()


__all__ = [
    "MAX_CHUNK_BYTES",
    "LiveError",
    "LiveLine",
    "LiveModel",
    "LiveModelSource",
    "LiveSessions",
    "LiveUpdate",
]
