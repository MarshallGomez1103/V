"""Exercise library folders through the configured ASGI application."""

from __future__ import annotations

import asyncio
from pathlib import Path

import httpx

from voz.bootstrap import create_app
from voz.infrastructure.paths import VozPaths
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.migrate import upgrade_to_head


def test_library_folders_http_wiring_and_delete_protection(tmp_path: Path) -> None:
    paths = VozPaths(
        *(tmp_path / name for name in ("config", "data", "cache", "state"))
    )
    for path in (paths.config, paths.data, paths.cache, paths.state):
        path.mkdir()
    engine = create_sqlite_engine(paths.data / "test.db")
    upgrade_to_head(engine)
    app = create_app(paths=paths, engine=engine)

    async def run() -> None:
        # Some sandboxed environments do not wake the loop after worker threads
        # finish. The pulse bounds that wait without changing application code.
        async def pulse() -> None:
            while True:
                await asyncio.sleep(0.01)

        wakeup = asyncio.create_task(pulse())
        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
            ) as client:
                rejected = await client.post(
                    "/api/library/folders",
                    json={"name": "Cross origin"},
                    headers={"Origin": "https://example.invalid"},
                )
                assert rejected.status_code == 403
                created = await client.post(
                    "/api/library/folders", json={"name": "Analítica"}
                )
                assert created.status_code == 201
                folder = created.json()
                snapshot = await client.get("/api/library/organized")
                assert snapshot.status_code == 200
                assert snapshot.json()["folders"] == [folder]
                blocked = await client.delete(
                    f"/api/projects/{folder['upload_project_id']}",
                    headers={"X-VOZ-Action": "delete-project"},
                )
                assert blocked.status_code == 409
                assert (
                    blocked.json()["detail"]["code"]
                    == "project_has_organized_recordings"
                )
                deleted = await client.delete(f"/api/library/folders/{folder['id']}")
                assert deleted.status_code == 200
                assert deleted.json() == {"upload_project_deleted": True}
                assert (await client.get("/api/library/organized")).json()[
                    "folders"
                ] == []
        finally:
            wakeup.cancel()

    try:
        asyncio.run(asyncio.wait_for(run(), timeout=10))
    finally:
        engine.dispose()
