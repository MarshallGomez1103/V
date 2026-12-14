"""Live sessions against a fake child that runs the real frame loop."""

from __future__ import annotations

import math
import sys
from array import array
from pathlib import Path
from typing import Any

import pytest

from voz.infrastructure.asr.live_session import (
    LiveError,
    LiveModel,
    LiveSessions,
)

FAKE = Path(__file__).parents[3] / "fixtures/asr/fake_live_worker.py"
RATE = 16_000


def tone(ms: int) -> bytes:
    count = RATE * ms // 1000
    return array(
        "h", (int(9000 * math.sin(2 * math.pi * 220 * i / RATE)) for i in range(count))
    ).tobytes()


def silence(ms: int) -> bytes:
    return bytes(RATE * ms // 1000 * 2)


class Models:
    def __init__(self, tmp_path: Path) -> None:
        self.model = LiveModel(
            "parakeet", "Parakeet", "nemo_transducer", {"encoder": tmp_path / "e"}
        )

    def live_models(self) -> tuple[LiveModel, ...]:
        return (self.model,)


def sessions(tmp_path: Path, *mode: str, **kwargs: Any) -> LiveSessions:
    return LiveSessions(
        Models(tmp_path),
        temp_root=tmp_path / "work",
        worker_argv=(sys.executable, str(FAKE), *mode),
        **kwargs,
    )


def test_speech_comes_back_as_partials_then_a_final_line(tmp_path: Path) -> None:
    live = sessions(tmp_path)
    session = live.start("parakeet")
    try:
        updates = [live.push(session, tone(500)) for _ in range(3)]
        assert any(u.partial is not None for u in updates)
        ended = live.push(session, silence(1_000))
    finally:
        live.close()

    assert len(ended.finals) == 1
    final = ended.finals[0]
    assert final.text == f"{final.end_ms - final.start_ms} ms"
    assert ended.partial is None
    assert ended.position_ms == 2_500


def test_stop_flushes_the_last_utterance_and_frees_the_slot(tmp_path: Path) -> None:
    live = sessions(tmp_path)
    session = live.start("parakeet")
    live.push(session, tone(800))

    last = live.stop(session)

    assert [line.start_ms for line in last.finals] == [0]
    assert live.start("parakeet") != session  # the slot is free again
    live.close()


def test_only_one_session_runs_and_unknown_ids_or_models_are_refused(
    tmp_path: Path,
) -> None:
    live = sessions(tmp_path)
    session = live.start("parakeet")
    try:
        with pytest.raises(LiveError) as busy:
            live.start("parakeet")
        assert busy.value.code == "live_session_active"
        with pytest.raises(LiveError) as unknown:
            live.push("nope", tone(100))
        assert unknown.value.code == "live_session_not_found"
        with pytest.raises(LiveError) as odd:
            live.push(session, b"\0")
        assert odd.value.code == "live_invalid_audio"
    finally:
        live.close()
    with pytest.raises(LiveError) as missing:
        live.start("other")
    assert missing.value.code == "live_model_not_installed"


def test_an_idle_session_is_closed_and_its_id_stops_working(tmp_path: Path) -> None:
    now = [0.0]
    live = LiveSessions(
        Models(tmp_path),
        temp_root=tmp_path / "work",
        worker_argv=(sys.executable, str(FAKE)),
        idle_timeout_s=60,
        clock=lambda: now[0],
    )
    session = live.start("parakeet")
    now[0] = 61.0

    with pytest.raises(LiveError) as gone:
        live.push(session, tone(100))
    assert gone.value.code == "live_session_not_found"
    live.start("parakeet")
    live.close()


def test_a_child_that_dies_or_hangs_ends_the_session(tmp_path: Path) -> None:
    live = sessions(tmp_path, "crash")
    session = live.start("parakeet")
    with pytest.raises(LiveError) as crashed:
        live.push(session, tone(100))
    assert crashed.value.code == "live_failed"

    with pytest.raises(LiveError) as hung:
        sessions(tmp_path, "hang", ready_timeout_s=0.5).start("parakeet")
    assert hung.value.code == "live_timeout"
    assert not list((tmp_path / "work").iterdir())  # temporary files are gone
