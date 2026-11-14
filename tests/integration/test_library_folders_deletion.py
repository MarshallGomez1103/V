"""Protect placed recordings before a project can erase files."""

from collections.abc import Sequence
from pathlib import Path
from unittest.mock import Mock
from uuid import UUID

import pytest

from voz.application.admission import AdmissionGate
from voz.application.library_folders import LibraryFolders
from voz.application.projects import DeleteProject, ProjectHasOrganizedRecordings
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.library_folders import SqliteLibraryFolders
from voz.infrastructure.persistence.migrate import upgrade_to_head
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
    SqliteTranscriptionJobRepository,
)


def test_project_delete_is_refused_before_files_are_touched(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    projects = SqliteProjectRepository(engine)
    project = Project("Original")
    projects.add(project)
    assets = SqliteMediaAssetRepository(engine)
    asset = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    assets.add(asset)
    gate = AdmissionGate()
    store = SqliteLibraryFolders(engine)
    folders = LibraryFolders(store, gate)
    folder = folders.create("Research")
    folders.assign(folder.id, [asset.id])
    files = Mock()
    delete = DeleteProject(
        projects,
        SqliteTranscriptionJobRepository(engine),
        files,
        projects,
        gate,
        organized=store,
    )
    with pytest.raises(ProjectHasOrganizedRecordings):
        delete.execute(project.id)
    files.delete_project_files.assert_not_called()
    assert assets.get(asset.id) == asset
    folders.assign(None, [asset.id])
    delete.execute(project.id)
    files.delete_project_files.assert_called_once_with(project.id)
    assert projects.get(project.id) is None
    engine.dispose()


def test_assignment_and_project_deletion_share_the_gate(tmp_path: Path) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    projects = SqliteProjectRepository(engine)
    project = Project("Original")
    projects.add(project)
    assets = SqliteMediaAssetRepository(engine)
    asset = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    assets.add(asset)
    gate = AdmissionGate()
    store = SqliteLibraryFolders(engine)
    service = LibraryFolders(store, gate)
    folder = service.create("Research")
    entered, resume = Event(), Event()
    original_assign = store.assign

    def slow_assign(folder_id: UUID | None, media_ids: Sequence[UUID]) -> None:
        entered.set()
        assert resume.wait(3)
        original_assign(folder_id, media_ids)

    store.assign = slow_assign
    files = Mock()
    delete = DeleteProject(
        projects,
        SqliteTranscriptionJobRepository(engine),
        files,
        projects,
        gate,
        organized=store,
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        assigning = pool.submit(service.assign, folder.id, [asset.id])
        assert entered.wait(3)
        deleting = pool.submit(delete.execute, project.id)
        resume.set()
        assigning.result(timeout=3)
        with pytest.raises(ProjectHasOrganizedRecordings):
            deleting.result(timeout=3)
    files.delete_project_files.assert_not_called()
    assert assets.get(asset.id) == asset
    engine.dispose()


def test_empty_folder_owner_project_is_protected_then_removed_with_the_folder(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    projects = SqliteProjectRepository(engine)
    gate = AdmissionGate()
    store = SqliteLibraryFolders(engine)
    service = LibraryFolders(store, gate)
    folder = service.create("Empty")
    files = Mock()
    delete = DeleteProject(
        projects,
        SqliteTranscriptionJobRepository(engine),
        files,
        projects,
        gate,
        organized=store,
    )
    with pytest.raises(ProjectHasOrganizedRecordings):
        delete.execute(folder.upload_project_id)
    files.delete_project_files.assert_not_called()
    assert projects.get(folder.upload_project_id) is not None
    assert service.delete(folder.id) is True
    assert projects.get(folder.upload_project_id) is None
    files.delete_project_files.assert_not_called()
    engine.dispose()


def test_delete_project_cannot_be_built_without_the_organized_guard() -> None:
    with pytest.raises(TypeError, match="organized"):
        DeleteProject(Mock(), Mock(), Mock(), Mock())  # type: ignore[call-arg]
