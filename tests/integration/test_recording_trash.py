"""Recording trash through its HTTP routes, over SQLite and real files."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from voz.application.library_folders import LibraryFolders
from voz.application.recording_trash import RecordingTrash
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.infrastructure.media_storage import FileSystemMediaStorage
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.library_folders import SqliteLibraryFolders
from voz.infrastructure.persistence.migrate import upgrade_to_head
from voz.infrastructure.persistence.recording_trash import SqliteRecordingTrash
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
)
from voz.interfaces.api.recording_trash import create_recording_trash_router


class _Jobs:
    """Only what the trash asks: is a recording being transcribed right now?"""

    def __init__(self) -> None:
        self.busy: set[UUID] = set()

    def list_by_media_asset(self, media_asset_id: UUID) -> Sequence[object]:
        running = media_asset_id in self.busy
        return [SimpleNamespace(state=SimpleNamespace(is_terminal=not running))]


class World:
    def __init__(
        self,
        client: TestClient,
        folders: LibraryFolders,
        jobs: _Jobs,
        root: Path,
        project: Project,
        first: MediaAsset,
        second: MediaAsset,
    ) -> None:
        # TestClient is an httpx.Client; the cast gives its calls their types.
        self.client = cast(httpx.Client, client)
        self.folders = folders
        self.jobs = jobs
        self.root = root
        self.project = project
        self.first = first
        self.second = second

    def files(self, media: MediaAsset) -> list[str]:
        base = self.root / "projects" / str(self.project.id)
        return sorted(
            path.name
            for kind in ("originals", "derivatives")
            for path in (base / kind).glob(f"{media.id}.*")
        )

    def visible(self) -> list[str]:
        snapshot = self.folders.snapshot()
        recordings = cast("list[dict[str, Any]]", snapshot["recordings"])
        return [str(row["filename"]) for row in recordings]


@pytest.fixture
def world(tmp_path: Path) -> World:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    project = Project("Clases")
    SqliteProjectRepository(engine).add(project)
    media = SqliteMediaAssetRepository(engine)
    first = MediaAsset(project.id, "a" * 64, "uno.wav", 10, duration_ms=1_000)
    second = MediaAsset(project.id, "b" * 64, "dos.wav", 10, duration_ms=2_000)
    media.add(first)
    media.add(second)
    root = tmp_path / "data"
    for kind, suffix in (("originals", "original"), ("derivatives", "inference.wav")):
        directory = root / "projects" / str(project.id) / kind
        directory.mkdir(parents=True)
        for asset in (first, second):
            (directory / f"{asset.id}.{suffix}").write_bytes(b"x")
    jobs = _Jobs()
    app = FastAPI()
    app.include_router(
        create_recording_trash_router(
            RecordingTrash(
                SqliteRecordingTrash(engine),
                cast(Any, jobs),
                FileSystemMediaStorage(root),
            )
        )
    )
    return World(
        TestClient(app),
        LibraryFolders(SqliteLibraryFolders(engine)),
        jobs,
        root,
        project,
        first,
        second,
    )


ERASE = {"X-VOZ-Action": "erase-recordings"}


def _ids(*assets: MediaAsset) -> dict[str, list[str]]:
    return {"media_asset_ids": [str(asset.id) for asset in assets]}


def test_trash_hides_a_recording_and_restore_brings_it_back(world: World) -> None:
    folder = world.folders.create("Sexto semestre")
    world.folders.assign(folder.id, [world.first.id])
    response = world.client.post("/api/library/trash", json=_ids(world.first))
    assert response.json() == {"trashed": 1}
    assert world.visible() == ["dos.wav"]
    listing = world.client.get("/api/library/trash").json()["recordings"]
    assert [
        (row["filename"], row["folder_id"], row["folder_name"]) for row in listing
    ] == [("uno.wav", str(folder.id), folder.name)]
    # Moving to the trash keeps every file.
    assert world.files(world.first) == [
        f"{world.first.id}.inference.wav",
        f"{world.first.id}.original",
    ]
    restored = world.client.post("/api/library/trash/restore", json=_ids(world.first))
    assert restored.json() == {"restored": 1}
    assert sorted(world.visible()) == ["dos.wav", "uno.wav"]
    recordings = cast("list[dict[str, Any]]", world.folders.snapshot()["recordings"])
    by_name = {str(row["filename"]): row for row in recordings}
    assert by_name["uno.wav"]["folder_id"] == str(folder.id)
    assert world.client.get("/api/library/trash").json() == {"recordings": []}


def test_trashing_twice_keeps_one_entry(world: World) -> None:
    world.client.post("/api/library/trash", json=_ids(world.first))
    world.client.post("/api/library/trash", json=_ids(world.first, world.first))
    assert len(world.client.get("/api/library/trash").json()["recordings"]) == 1


def test_erase_removes_only_that_recordings_files_and_rows(world: World) -> None:
    world.client.post("/api/library/trash", json=_ids(world.first))
    response = world.client.post(
        "/api/library/trash/erase", json=_ids(world.first), headers=ERASE
    )
    assert response.json() == {"erased": 1}
    assert world.files(world.first) == []
    assert len(world.files(world.second)) == 2
    assert world.client.get("/api/library/trash").json() == {"recordings": []}
    assert world.visible() == ["dos.wav"]
    again = world.client.post("/api/library/trash/restore", json=_ids(world.first))
    assert again.status_code == 404


def test_erase_refuses_a_recording_outside_the_trash(world: World) -> None:
    response = world.client.post(
        "/api/library/trash/erase", json=_ids(world.second), headers=ERASE
    )
    assert response.status_code == 409
    detail = response.json()["detail"]
    assert detail["code"] == "recording_not_in_trash"
    assert detail["media_asset_ids"] == [str(world.second.id)]
    assert len(world.files(world.second)) == 2


def test_a_recording_being_transcribed_stays_put(world: World) -> None:
    world.jobs.busy.add(world.first.id)
    response = world.client.post("/api/library/trash", json=_ids(world.first))
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "recording_busy"
    assert sorted(world.visible()) == ["dos.wav", "uno.wav"]


@pytest.mark.parametrize(
    ("body", "status", "code"),
    [
        ({"media_asset_ids": []}, 422, "trash_selection_invalid"),
        ({"media_asset_ids": [str(uuid4())]}, 404, "media_not_found"),
    ],
)
def test_errors_have_stable_codes(
    world: World, body: dict[str, object], status: int, code: str
) -> None:
    for path in ("", "/restore", "/erase"):
        response = world.client.post(
            "/api/library/trash" + path, json=body, headers=ERASE
        )
        assert response.status_code == status
        assert response.json()["detail"]["code"] == code


def test_erase_needs_its_action_header(world: World) -> None:
    world.client.post("/api/library/trash", json=_ids(world.first))
    response = world.client.post("/api/library/trash/erase", json=_ids(world.first))
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "recording_erase_forbidden"
    assert len(world.files(world.first)) == 2
