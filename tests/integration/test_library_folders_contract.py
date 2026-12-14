"""Contract of the library folder API through the configured ASGI application."""

from __future__ import annotations

import asyncio
import io
import shutil
import wave
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from voz.bootstrap import create_app
from voz.infrastructure.media_storage import FileSystemMediaStorage
from voz.infrastructure.paths import VozPaths
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.migrate import upgrade_to_head

DELETE = {"X-VOZ-Action": "delete-project"}
ASSIGNMENT = "/api/library/folder-assignment"


def _tone(seconds: float) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(b"\x01\x02" * int(16000 * seconds))
    return buffer.getvalue()


def _run(
    tmp_path: Path, scenario: Callable[[httpx.AsyncClient, VozPaths], Awaitable[None]]
) -> None:
    paths = VozPaths(
        *(tmp_path / name for name in ("config", "data", "cache", "state"))
    )
    for path in (paths.config, paths.data, paths.cache, paths.state):
        path.mkdir()
    engine = create_sqlite_engine(paths.data / "test.db")
    upgrade_to_head(engine)
    app = create_app(paths=paths, engine=engine)

    async def main() -> None:
        # Some sandboxed environments do not wake the loop after worker threads
        # finish; the pulse bounds that wait without changing application code.
        async def pulse() -> None:
            while True:
                await asyncio.sleep(0.01)

        wakeup = asyncio.create_task(pulse())
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
            ) as client:
                await scenario(client, paths)
        finally:
            wakeup.cancel()

    try:
        asyncio.run(asyncio.wait_for(main(), timeout=30))
    finally:
        engine.dispose()


def _error(response: httpx.Response, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    detail = response.json()["detail"]
    assert detail["code"] == code
    assert isinstance(detail["message"], str) and detail["message"]


def test_error_codes_and_envelope_for_every_route(tmp_path: Path) -> None:
    async def scenario(client: httpx.AsyncClient, paths: VozPaths) -> None:
        folder = (await client.post("/api/library/folders", json={"name": "A"})).json()
        other = (await client.post("/api/library/folders", json={"name": "B"})).json()
        missing = str(uuid4())

        for bad in ("", "   ", "a\nb", "x" * 201):
            _error(
                await client.post("/api/library/folders", json={"name": bad}),
                422,
                "folder_name_invalid",
            )
            _error(
                await client.patch(
                    f"/api/library/folders/{folder['id']}", json={"name": bad}
                ),
                422,
                "folder_name_invalid",
            )
        _error(
            await client.post("/api/library/folders", json={"name": " a "}),
            409,
            "folder_name_conflict",
        )
        _error(
            await client.patch(
                f"/api/library/folders/{folder['id']}", json={"name": "B"}
            ),
            409,
            "folder_name_conflict",
        )
        _error(
            await client.patch(f"/api/library/folders/{missing}", json={"name": "Z"}),
            404,
            "folder_not_found",
        )
        _error(
            await client.delete(f"/api/library/folders/{missing}"),
            404,
            "folder_not_found",
        )
        renamed = await client.patch(
            f"/api/library/folders/{folder['id']}", json={"name": "a"}
        )
        assert renamed.status_code == 200
        assert renamed.json() == {**folder, "name": "a"}

        _error(
            await client.put(
                ASSIGNMENT,
                json={"folder_id": other["id"], "media_asset_ids": [missing]},
            ),
            404,
            "media_not_found",
        )
        _error(
            await client.put(
                ASSIGNMENT, json={"folder_id": missing, "media_asset_ids": [missing]}
            ),
            404,
            "folder_not_found",
        )
        invalid: list[dict[str, Any]] = [
            {"folder_id": other["id"], "media_asset_ids": []},
            {"folder_id": other["id"], "media_asset_ids": [missing] * 1001},
            {"folder_id": other["id"], "media_asset_ids": ["not-a-uuid"]},
            {"folder_id": "not-a-uuid", "media_asset_ids": [missing]},
            {"media_asset_ids": [missing]},
            {"folder_id": other["id"]},
        ]
        for body in invalid:
            response = await client.put(ASSIGNMENT, json=body)
            assert response.status_code == 422, body
        snapshot = (await client.get("/api/library/organized")).json()
        assert [item["name"] for item in snapshot["folders"]] == ["a", "B"]
        assert snapshot["recordings"] == []

    _run(tmp_path, scenario)


@pytest.mark.skipif(shutil.which("ffprobe") is None, reason="ffprobe is required")
def test_import_organize_and_protect_files_over_http(tmp_path: Path) -> None:
    async def upload(
        client: httpx.AsyncClient, project_id: str, name: str, seconds: float
    ) -> dict[str, Any]:
        response = await client.post(
            f"/api/projects/{project_id}/media",
            content=_tone(seconds),
            headers={"X-Voz-Filename": name},
        )
        assert response.status_code == 201, response.text
        return response.json()

    async def scenario(client: httpx.AsyncClient, paths: VozPaths) -> None:
        storage = FileSystemMediaStorage(paths.data)

        def original(item: dict[str, Any]) -> Path:
            return storage.original_path_for(
                UUID(item["project_id"]), UUID(item["media_asset_id"])
            )

        created = await client.post("/api/projects", json={"name": "Home"})
        assert created.status_code == 201, created.text
        home = created.json()
        first = await upload(client, home["id"], "one.wav", 0.2)
        second = await upload(client, home["id"], "two.wav", 0.3)
        folder = (
            await client.post("/api/library/folders", json={"name": "Topic"})
        ).json()
        third = await upload(client, folder["upload_project_id"], "three.wav", 0.4)
        everything = [first, second, third]
        assert all(original(item).is_file() for item in everything)

        # Several audios from different projects move together, by asset id.
        moved = await client.put(
            ASSIGNMENT,
            json={
                "folder_id": folder["id"],
                "media_asset_ids": [item["media_asset_id"] for item in everything],
            },
        )
        assert moved.status_code == 204
        organized = await client.get("/api/library/organized")
        assert {
            r["media_asset_id"]: r["folder_id"] for r in organized.json()["recordings"]
        } == {item["media_asset_id"]: folder["id"] for item in everything}
        assert str(tmp_path) not in organized.text

        # The source project and the folder's own project are both protected, and
        # nothing on disk is touched by the refused deletes.
        for project_id in (home["id"], folder["upload_project_id"]):
            _error(
                await client.delete(f"/api/projects/{project_id}", headers=DELETE),
                409,
                "project_has_organized_recordings",
            )
        assert all(original(item).is_file() for item in everything)

        # Moving one recording out is not enough while a sibling is still placed.
        released = await client.put(
            ASSIGNMENT,
            json={"folder_id": None, "media_asset_ids": [first["media_asset_id"]]},
        )
        assert released.status_code == 204
        _error(
            await client.delete(f"/api/projects/{home['id']}", headers=DELETE),
            409,
            "project_has_organized_recordings",
        )

        # Deleting the folder returns every recording to the root and keeps files.
        removed = await client.delete(f"/api/library/folders/{folder['id']}")
        assert removed.status_code == 200
        # The upload project still holds an imported recording, so it stays.
        assert removed.json() == {"upload_project_deleted": False}
        assert original(third).is_file()
        after = (await client.get("/api/library/organized")).json()
        assert after["folders"] == []
        assert len(after["recordings"]) == 3
        assert all(r["folder_id"] is None for r in after["recordings"])
        assert all(original(item).is_file() for item in everything)

        # With no placement left the project can be deleted, files included.
        deleted = await client.delete(f"/api/projects/{home['id']}", headers=DELETE)
        assert deleted.status_code == 204
        assert not original(first).exists() and not original(second).exists()
        assert original(third).is_file()

    _run(tmp_path, scenario)


def test_subfolder_routes_report_parents_and_tree_errors(tmp_path: Path) -> None:
    async def scenario(client: httpx.AsyncClient, paths: VozPaths) -> None:
        del paths
        folders = "/api/library/folders"
        course = (await client.post(folders, json={"name": "Course"})).json()
        assert course["parent_id"] is None
        made = await client.post(
            folders, json={"name": "Cut", "parent_id": course["id"]}
        )
        assert made.status_code == 201, made.text
        cut = made.json()
        assert cut["parent_id"] == course["id"]
        _error(
            await client.post(folders, json={"name": "x", "parent_id": str(uuid4())}),
            404,
            "folder_not_found",
        )
        _error(
            await client.patch(
                f"{folders}/{course['id']}", json={"parent_id": cut["id"]}
            ),
            422,
            "folder_cycle",
        )
        _error(
            await client.patch(f"{folders}/{course['id']}", json={}),
            422,
            "folder_update_empty",
        )
        parent = cut["id"]
        for level in range(3):
            response = await client.post(
                folders, json={"name": f"L{level}", "parent_id": parent}
            )
            assert response.status_code == 201, response.text
            parent = response.json()["id"]
        _error(
            await client.post(folders, json={"name": "deep", "parent_id": parent}),
            422,
            "folder_too_deep",
        )
        _error(
            await client.delete(f"{folders}/{course['id']}"),
            409,
            "folder_has_subfolders",
        )
        other = (await client.post(folders, json={"name": "Other"})).json()
        _error(
            await client.post(
                f"{folders}/{course['id']}/merge",
                json={"target_folder_id": other["id"]},
            ),
            409,
            "folder_has_subfolders",
        )
        moved = await client.patch(f"{folders}/{cut['id']}", json={"parent_id": None})
        assert moved.status_code == 200, moved.text
        assert moved.json()["parent_id"] is None
        renamed = await client.patch(f"{folders}/{cut['id']}", json={"name": "Cut 1"})
        assert renamed.json() == {**moved.json(), "name": "Cut 1"}
        snapshot = (await client.get("/api/library/organized")).json()
        parents = {item["name"]: item["parent_id"] for item in snapshot["folders"]}
        assert parents["Cut 1"] is None
        assert parents["L0"] == cut["id"]

    _run(tmp_path, scenario)
