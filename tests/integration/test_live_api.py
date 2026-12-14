"""``/api/live`` against real sessions and a fake child running the frame loop."""
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import math
import sys
from array import array
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from voz.infrastructure.asr.live_session import (
    MAX_CHUNK_BYTES,
    LiveModel,
    LiveSessions,
)
from voz.interfaces.api.live import create_live_router

FAKE = Path(__file__).parents[1] / "fixtures/asr/fake_live_worker.py"
RATE = 16_000
AUDIO = {"Content-Type": "application/octet-stream"}


def tone(ms: int) -> bytes:
    count = RATE * ms // 1000
    return array(
        "h", (int(9000 * math.sin(2 * math.pi * 220 * i / RATE)) for i in range(count))
    ).tobytes()


def silence(ms: int) -> bytes:
    return bytes(RATE * ms // 1000 * 2)


class _Models:
    def __init__(self, tmp_path: Path) -> None:
        self.model = LiveModel(
            "parakeet", "Parakeet", "nemo_transducer", {"encoder": tmp_path / "e"}
        )

    def live_models(self) -> tuple[LiveModel, ...]:
        return (self.model,)


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    sessions = LiveSessions(
        _Models(tmp_path),
        temp_root=tmp_path / "work",
        worker_argv=(sys.executable, str(FAKE)),
    )
    app = FastAPI()
    app.include_router(create_live_router(sessions))
    try:
        yield TestClient(app)
    finally:
        sessions.close()


def start(client: TestClient) -> str:
    response = client.post("/api/live/sessions", json={"model_id": "parakeet"})
    assert response.status_code == 201
    return response.json()["session_id"]


def test_lists_models_without_host_paths(client: TestClient, tmp_path: Path) -> None:
    response = client.get("/api/live/models")
    assert response.json() == {
        "models": [{"id": "parakeet", "name": "Parakeet", "family": "nemo_transducer"}]
    }
    assert str(tmp_path) not in response.text


def test_speech_then_pause_gives_a_final_line(client: TestClient) -> None:
    session = start(client)
    first = client.post(
        f"/api/live/sessions/{session}/audio", content=tone(1500), headers=AUDIO
    ).json()
    assert first["finals"] == []
    assert first["partial"]["text"]
    second = client.post(
        f"/api/live/sessions/{session}/audio", content=silence(1000), headers=AUDIO
    ).json()
    [final] = second["finals"]
    assert final["end_ms"] > final["start_ms"] >= 0
    assert second["partial"] is None
    assert second["position_ms"] == 2500
    end = client.delete(f"/api/live/sessions/{session}")
    assert end.status_code == 200
    assert end.json()["position_ms"] == 2500


def test_one_session_at_a_time_and_unknown_ids(client: TestClient) -> None:
    session = start(client)
    busy = client.post("/api/live/sessions", json={"model_id": "parakeet"})
    assert (busy.status_code, busy.json()["detail"]["code"]) == (
        409,
        "live_session_active",
    )
    missing = client.delete("/api/live/sessions/other")
    assert missing.json()["detail"]["code"] == "live_session_not_found"
    assert client.delete(f"/api/live/sessions/{session}").status_code == 200
    unknown = client.post("/api/live/sessions", json={"model_id": "nope"})
    assert (unknown.status_code, unknown.json()["detail"]["code"]) == (
        404,
        "live_model_not_installed",
    )


@pytest.mark.parametrize(
    ("body", "headers"),
    [
        (tone(100), {"Content-Type": "text/plain"}),
        (tone(100), {}),
        (bytes(MAX_CHUNK_BYTES + 2), AUDIO),
        (b"\x00", AUDIO),
        (b"", AUDIO),
    ],
    ids=["text", "no-type", "too-long", "odd", "empty"],
)
def test_rejects_bad_audio(
    client: TestClient, body: bytes, headers: dict[str, str]
) -> None:
    session = start(client)
    response = client.post(
        f"/api/live/sessions/{session}/audio", content=body, headers=headers
    )
    assert (response.status_code, response.json()["detail"]["code"]) == (
        422,
        "live_invalid_audio",
    )
    assert client.delete(f"/api/live/sessions/{session}").status_code == 200
