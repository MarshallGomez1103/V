"""``GET/POST /api/update``: status view, header guard and no host paths."""
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from voz.bootstrap import create_app
from voz.infrastructure.paths import VozPaths
from voz.infrastructure.self_update import UpdateStatus

HEADER = {"X-VOZ-Action": "update"}


class FakeUpdate:
    def __init__(self, status: UpdateStatus) -> None:
        self.status = status
        self.applied = 0

    def check(self) -> UpdateStatus:
        return self.status

    def apply(self) -> UpdateStatus:
        self.applied += 1
        return UpdateStatus("updated", behind=self.status.behind)


def _client(tmp_path: Path, updater: FakeUpdate) -> TestClient:
    for name in ("data", "state"):
        (tmp_path / name).mkdir()
    paths = VozPaths(
        tmp_path / "config", tmp_path / "data", tmp_path / "cache", tmp_path / "state"
    )
    return TestClient(create_app(paths=paths, self_update=updater))


def test_check_reports_how_many_changes_wait_on_main(tmp_path: Path) -> None:
    updater = FakeUpdate(UpdateStatus("available", behind=3))
    with _client(tmp_path, updater) as client:
        response = client.get("/api/update")

    assert response.status_code == 200
    assert response.json() == {"state": "available", "behind": 3, "reason": None}
    assert updater.applied == 0


def test_update_needs_the_action_header(tmp_path: Path) -> None:
    updater = FakeUpdate(UpdateStatus("available", behind=1))
    with _client(tmp_path, updater) as client:
        missing = client.post("/api/update")
        wrong = client.post("/api/update", headers={"X-VOZ-Action": "shutdown"})
        applied = client.post("/api/update", headers=HEADER)

    for response in (missing, wrong):
        assert response.status_code == 403
        assert response.json()["detail"]["code"] == "update_forbidden"
    assert applied.json() == {"state": "updated", "behind": 1, "reason": None}
    assert updater.applied == 1


def test_a_blocked_update_names_the_reason_and_no_path(tmp_path: Path) -> None:
    updater = FakeUpdate(UpdateStatus("blocked", behind=2, reason="local_changes"))
    with _client(tmp_path, updater) as client:
        body = client.get("/api/update").text

    assert "local_changes" in body
    assert str(tmp_path) not in body
