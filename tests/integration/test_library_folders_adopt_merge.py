"""Adopting an older project as a folder and merging one folder into another."""

from hashlib import sha256
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

import pytest
from sqlalchemy import Engine

from voz.application.library_folders import (
    FolderNameConflict,
    FolderNotFound,
    LibraryFolders,
    ProjectNotFound,
    SameFolder,
)
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.library_folders import SqliteLibraryFolders
from voz.infrastructure.persistence.migrate import upgrade_to_head
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
)


def _setup(tmp_path: Path) -> tuple[Engine, LibraryFolders]:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    return engine, LibraryFolders(SqliteLibraryFolders(engine))


def _placement(service: LibraryFolders) -> dict[str, str | None]:
    rows = cast("list[dict[str, Any]]", service.snapshot()["recordings"])
    return {row["filename"]: row["folder_id"] for row in rows}


def _old_project(
    engine: Engine, name: str, *files: str
) -> tuple[Project, list[MediaAsset]]:
    project = Project(name)
    SqliteProjectRepository(engine).add(project)
    assets = [
        MediaAsset(project.id, sha256(f"{name}/{file}".encode()).hexdigest(), file, 12)
        for file in files
    ]
    for asset in assets:
        SqliteMediaAssetRepository(engine).add(asset)
    return project, assets


def test_adopting_an_older_project_makes_it_a_folder_that_holds_its_audios(
    tmp_path: Path,
) -> None:
    engine, service = _setup(tmp_path)
    other = service.create("Elsewhere")
    project, (first, second) = _old_project(engine, "Entrevistas", "uno.wav", "dos.wav")
    service.assign(other.id, [second.id])
    folder = service.adopt(project.id)
    assert folder.name == "Entrevistas"
    assert folder.upload_project_id == project.id
    # Its loose audios come in; the one already organized elsewhere stays where it is.
    assert _placement(service) == {"uno.wav": str(folder.id), "dos.wav": str(other.id)}
    # Adopting twice returns the same folder and creates nothing new.
    assert service.adopt(project.id) == folder
    assert len(cast("list[Any]", service.snapshot()["folders"])) == 2
    # Deleting the folder never touches the audios or the project that owns them.
    assert service.delete(folder.id) is False
    assert SqliteProjectRepository(engine).get(project.id) is not None
    assert _placement(service)["uno.wav"] is None
    assert first.id is not None
    engine.dispose()


def test_adopting_reports_a_missing_project_and_a_name_clash(tmp_path: Path) -> None:
    engine, service = _setup(tmp_path)
    with pytest.raises(ProjectNotFound):
        service.adopt(uuid4())
    service.create("entrevistas")
    project, _ = _old_project(engine, "Entrevistas", "uno.wav")
    with pytest.raises(FolderNameConflict):
        service.adopt(project.id)
    assert _placement(service) == {"uno.wav": None}
    engine.dispose()


def test_merging_moves_every_audio_and_removes_the_source_folder(
    tmp_path: Path,
) -> None:
    engine, service = _setup(tmp_path)
    source = service.create("Origen")
    target = service.create("Destino")
    _, (kept,) = _old_project(engine, "Base", "base.wav")
    moved = MediaAsset(source.upload_project_id, "e" * 64, "movido.wav", 12)
    SqliteMediaAssetRepository(engine).add(moved)
    service.assign(source.id, [moved.id])
    service.assign(target.id, [kept.id])
    # The source owns an audio, so its project stays; only the folder goes away.
    assert service.merge(source.id, target.id) is False
    assert _placement(service) == {
        "movido.wav": str(target.id),
        "base.wav": str(target.id),
    }
    folders = cast("list[dict[str, Any]]", service.snapshot()["folders"])
    assert [item["id"] for item in folders] == [str(target.id)]
    assert SqliteProjectRepository(engine).get(source.upload_project_id) is not None
    engine.dispose()


def test_merging_an_empty_folder_drops_its_project_and_bad_merges_change_nothing(
    tmp_path: Path,
) -> None:
    engine, service = _setup(tmp_path)
    empty = service.create("Vacío")
    target = service.create("Destino")
    with pytest.raises(SameFolder):
        service.merge(target.id, target.id)
    with pytest.raises(FolderNotFound):
        service.merge(empty.id, uuid4())
    with pytest.raises(FolderNotFound):
        service.merge(uuid4(), target.id)
    assert len(cast("list[Any]", service.snapshot()["folders"])) == 2
    assert service.merge(empty.id, target.id) is True
    assert SqliteProjectRepository(engine).get(empty.upload_project_id) is None
    engine.dispose()
