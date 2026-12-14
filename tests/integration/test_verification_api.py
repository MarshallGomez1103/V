"""``/api/verification`` and the transcript report, with policies on disk."""
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from voz.application.verification.service import Policies, VerifyTranscript
from voz.domain.entities.transcription_job import TranscriptionJobState
from voz.infrastructure.policy_store import FilePolicyStore
from voz.interfaces.api.verification import create_verification_router

TRANSCRIPT = uuid4()
MEDIA = uuid4()
JOB = uuid4()


def segment(start: int, end: int, text: str, flags: tuple[str, ...] = ()) -> Any:
    return SimpleNamespace(
        id=uuid4(),
        start_ms=start,
        end_ms=end,
        text=text,
        speaker_id=None,
        quality_flags=flags,
    )


class Repos:
    def __init__(self) -> None:
        self.segments = [
            segment(0, 1_000, "hola"),
            *(segment(n, n + 1, "gracias") for n in range(1_000, 1_005)),
            segment(60_000, 61_000, "fin"),
        ]

    def get(self, key: UUID) -> Any:
        if key == TRANSCRIPT:
            return SimpleNamespace(id=TRANSCRIPT, media_asset_id=MEDIA, language="en")
        if key == MEDIA:
            return SimpleNamespace(duration_ms=61_000)
        if key == JOB:
            return SimpleNamespace(language="es")
        return None

    def list_by_transcript(self, _: UUID) -> list[Any]:
        return self.segments

    def list_by_media_asset(self, _: UUID) -> list[Any]:
        return [
            SimpleNamespace(
                id=JOB,
                state=TranscriptionJobState.COMPLETED,
                created_at=datetime.now(UTC),
            )
        ]


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    policies = Policies(FilePolicyStore(tmp_path))
    repos = cast(Any, Repos())
    app = FastAPI()
    app.include_router(
        create_verification_router(
            policies, VerifyTranscript(policies, repos, repos, repos, repos, repos)
        )
    )
    return TestClient(app)


def class_policy(**overrides: object) -> dict[str, object]:
    return {
        "schema": "v.transcript-policy/1",
        "id": "class",
        "version": 1,
        "name": "Class",
        "description": "",
        "rules": [
            {"id": "loops", "check": "repeated_segments", "severity": "fail"},
            {"id": "lang", "check": "language_mismatch", "severity": "info"},
        ],
        **overrides,
    }


def test_the_default_policy_reports_without_any_setup(client: TestClient) -> None:
    listed = client.get("/api/verification/policies").json()
    assert listed == {
        "policies": [
            {"id": "default", "version": 1, "name": "Default", "builtin": True}
        ]
    }
    report = client.get(f"/api/transcripts/{TRANSCRIPT}/verification").json()
    assert report["result"] == "warn"
    assert report["policy"]["id"] == "default"
    assert len(report["policy"]["sha256"]) == 64
    codes = {f["code"] for f in report["findings"]}
    assert codes == {"gap_without_text", "repeated_segments", "language_mismatch"}
    assert report["checks"]["skipped"] == []
    loop = next(f for f in report["findings"] if f["code"] == "repeated_segments")
    assert loop["path"] == "/segments/1"
    assert len(loop["segment_ids"]) == 5


def test_a_saved_policy_is_used_listed_and_deleted(
    client: TestClient, tmp_path: Path
) -> None:
    saved = client.put("/api/verification/policies/class", json=class_policy())
    assert saved.status_code == 200
    assert saved.json()["builtin"] is False
    file = tmp_path / "policies" / "class.json"
    if os.name != "nt":
        assert file.stat().st_mode & 0o777 == 0o600
    assert json.loads(file.read_text())["id"] == "class"

    report = client.get(
        f"/api/transcripts/{TRANSCRIPT}/verification", params={"policy": "class"}
    ).json()
    assert (report["result"], report["counts"]) == (
        "fail",
        {"info": 1, "warn": 0, "fail": 1},
    )
    assert [
        p["id"] for p in client.get("/api/verification/policies").json()["policies"]
    ] == [
        "default",
        "class",
    ]
    assert client.delete("/api/verification/policies/class").status_code == 403
    gone = client.delete(
        "/api/verification/policies/class",
        headers={"X-VOZ-Action": "delete-policy"},
    )
    assert gone.status_code == 204
    assert not file.exists()
    assert client.get("/api/verification/policies/class").json()["detail"]["code"] == (
        "policy_not_found"
    )


def test_invalid_policies_are_rejected_with_paths(client: TestClient) -> None:
    response = client.put(
        "/api/verification/policies/class", json=class_policy(id="other", extra=1)
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "policy_invalid"
    assert {"path": "/id", "code": "id_mismatch"} in detail["errors"]
    assert {"path": "/extra", "code": "unknown_key"} in detail["errors"]
    too_big = client.put("/api/verification/policies/class", content=b" " * 70_000)
    assert too_big.json()["detail"]["errors"] == [{"path": "", "code": "too_large"}]


def test_the_builtin_policy_is_read_only(client: TestClient) -> None:
    body = class_policy(id="default")
    assert (
        client.put("/api/verification/policies/default", json=body).status_code == 409
    )
    assert (
        client.delete(
            "/api/verification/policies/default",
            headers={"X-VOZ-Action": "delete-policy"},
        ).status_code
        == 409
    )
    assert client.get("/api/verification/policies/default").json()["builtin"] is True


def test_unknown_transcript_or_policy_is_a_404(client: TestClient) -> None:
    missing = client.get(f"/api/transcripts/{uuid4()}/verification")
    assert missing.json()["detail"]["code"] == "transcript_not_found"
    unknown = client.get(
        f"/api/transcripts/{TRANSCRIPT}/verification", params={"policy": "nope"}
    )
    assert (unknown.status_code, unknown.json()["detail"]["code"]) == (
        404,
        "policy_not_found",
    )


def test_unreadable_policy_files_are_skipped(tmp_path: Path) -> None:
    store = FilePolicyStore(tmp_path)
    folder = tmp_path / "policies"
    folder.mkdir()
    (folder / "broken.json").write_text("{")
    (folder / "../escape.json").write_text("{}")
    assert store.list() == []
    assert store.get("../escape") is None
