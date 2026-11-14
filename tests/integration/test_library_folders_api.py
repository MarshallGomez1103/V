"""Check folder HTTP adapters with real SQLite services."""

from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute

from voz.application.library_folders import LibraryFolders
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.library_folders import SqliteLibraryFolders
from voz.infrastructure.persistence.migrate import upgrade_to_head
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
)
from voz.interfaces.api.library_folders import (
    AdoptRequest,
    FolderAssignmentRequest,
    FolderRequest,
    MergeRequest,
    create_library_folders_router,
)


def _code(error: HTTPException) -> str:
    return cast("dict[str, str]", error.detail)["code"]


def test_routes_translate_folder_operations_and_errors(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    project = Project("Source")
    SqliteProjectRepository(engine).add(project)
    asset = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    SqliteMediaAssetRepository(engine).add(asset)
    router = create_library_folders_router(LibraryFolders(SqliteLibraryFolders(engine)))
    routes: dict[tuple[str, str], Any] = {
        (route.path, sorted(route.methods or ())[0]): route.endpoint
        for route in router.routes
        if isinstance(route, APIRoute)
    }
    create = routes[("/api/library/folders", "POST")]
    assign = routes[("/api/library/folder-assignment", "PUT")]
    remove = routes[("/api/library/folders/{folder_id}", "DELETE")]
    snapshot = routes[("/api/library/organized", "GET")]
    folder = create(FolderRequest(name="Topic"))
    with pytest.raises(HTTPException) as conflict:
        create(FolderRequest(name="topic"))
    assert (conflict.value.status_code, _code(conflict.value)) == (
        409,
        "folder_name_conflict",
    )
    response = assign(
        FolderAssignmentRequest(folder_id=folder["id"], media_asset_ids=[asset.id])
    )
    assert response.status_code == 204
    assert snapshot()["recordings"][0]["folder_id"] == folder["id"]
    with pytest.raises(HTTPException) as missing:
        assign(
            FolderAssignmentRequest(folder_id=folder["id"], media_asset_ids=[uuid4()])
        )
    assert (missing.value.status_code, _code(missing.value)) == (
        404,
        "media_not_found",
    )
    assert remove(folder["id"]) == {"upload_project_deleted": True}
    assert snapshot()["recordings"][0]["folder_id"] is None
    engine.dispose()


def test_routes_adopt_a_project_and_merge_folders(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    old = Project("Older")
    SqliteProjectRepository(engine).add(old)
    asset = MediaAsset(old.id, "a" * 64, "one.wav", 12)
    SqliteMediaAssetRepository(engine).add(asset)
    router = create_library_folders_router(LibraryFolders(SqliteLibraryFolders(engine)))
    routes: dict[tuple[str, str], Any] = {
        (route.path, sorted(route.methods or ())[0]): route.endpoint
        for route in router.routes
        if isinstance(route, APIRoute)
    }
    create = routes[("/api/library/folders", "POST")]
    adopt = routes[("/api/library/folders/adopt", "POST")]
    merge = routes[("/api/library/folders/{folder_id}/merge", "POST")]
    snapshot = routes[("/api/library/organized", "GET")]
    adopted = adopt(AdoptRequest(project_id=old.id))
    assert adopted["upload_project_id"] == str(old.id)
    assert snapshot()["recordings"][0]["folder_id"] == adopted["id"]
    with pytest.raises(HTTPException) as unknown:
        adopt(AdoptRequest(project_id=uuid4()))
    assert (unknown.value.status_code, _code(unknown.value)) == (
        404,
        "project_not_found",
    )
    target = create(FolderRequest(name="Target"))
    with pytest.raises(HTTPException) as same:
        merge(UUID(target["id"]), MergeRequest(target_folder_id=UUID(target["id"])))
    assert (same.value.status_code, _code(same.value)) == (422, "folder_same")
    with pytest.raises(HTTPException) as gone:
        merge(UUID(target["id"]), MergeRequest(target_folder_id=uuid4()))
    assert (gone.value.status_code, _code(gone.value)) == (404, "folder_not_found")
    assert merge(
        UUID(adopted["id"]), MergeRequest(target_folder_id=UUID(target["id"]))
    ) == {"upload_project_deleted": False}
    assert snapshot()["recordings"][0]["folder_id"] == target["id"]
    engine.dispose()
