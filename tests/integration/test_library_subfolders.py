"""Subfolders: names per parent, moves, depth, cycles and safe deletion."""

from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import pytest

from voz.application.library_folders import (
    MAX_FOLDER_DEPTH,
    FolderCycle,
    FolderHasSubfolders,
    FolderNameConflict,
    FolderNotFound,
    FolderTooDeep,
    LibraryFolders,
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


@pytest.fixture
def service(tmp_path: Path) -> LibraryFolders:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    return LibraryFolders(SqliteLibraryFolders(engine))


def _parents(service: LibraryFolders) -> dict[str, str | None]:
    folders = cast("list[dict[str, Any]]", service.snapshot()["folders"])
    return {row["name"]: row["parent_id"] for row in folders}


def test_names_are_unique_per_parent_not_across_the_tree(
    service: LibraryFolders,
) -> None:
    course = service.create("Course")
    other = service.create("Other")
    cut = service.create("Cut 1", course.id)
    assert cut.parent_id == course.id
    with pytest.raises(FolderNameConflict):
        service.create("cut 1", course.id)
    service.create("Cut 1", other.id)
    service.create("Cut 1")
    with pytest.raises(FolderNameConflict):
        service.create("course")
    assert _parents(service)["Course"] is None


def test_create_under_missing_parent_is_refused(service: LibraryFolders) -> None:
    with pytest.raises(FolderNotFound):
        service.create("Lost", uuid4())
    assert _parents(service) == {}


def test_depth_is_limited_on_create_and_move(service: LibraryFolders) -> None:
    chain: list[UUID] = []
    parent: UUID | None = None
    for level in range(MAX_FOLDER_DEPTH):
        folder = service.create(f"Level {level + 1}", parent)
        chain.append(folder.id)
        parent = folder.id
    with pytest.raises(FolderTooDeep):
        service.create("Too deep", chain[-1])
    branch = service.create("Branch")
    service.create("Leaf", branch.id)
    with pytest.raises(FolderTooDeep):
        service.update(branch.id, parent=chain[-2])
    service.update(branch.id, parent=chain[-3])
    assert _parents(service)["Branch"] == str(chain[-3])


def test_a_folder_cannot_move_inside_itself(service: LibraryFolders) -> None:
    top = service.create("Top")
    middle = service.create("Middle", top.id)
    low = service.create("Low", middle.id)
    with pytest.raises(FolderCycle):
        service.update(top.id, parent=low.id)
    with pytest.raises(FolderCycle):
        service.update(top.id, parent=top.id)
    assert _parents(service)["Top"] is None


def test_move_and_rename_check_the_destination_names(service: LibraryFolders) -> None:
    first = service.create("First")
    second = service.create("Second")
    a = service.create("Notes", first.id)
    service.create("Notes", second.id)
    with pytest.raises(FolderNameConflict):
        service.update(a.id, parent=second.id)
    moved = service.update(a.id, name="Old notes", parent=second.id)
    assert (moved.name, moved.parent_id) == ("Old notes", second.id)
    top = service.update(moved.id, parent=None)
    assert top.parent_id is None
    assert service.rename(top.id, "OLD NOTES").name == "OLD NOTES"
    with pytest.raises(FolderNotFound):
        service.update(a.id, parent=uuid4())


def test_folders_with_subfolders_are_not_deleted_or_merged(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    project = Project("Upload")
    SqliteProjectRepository(engine).add(project)
    audio = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    SqliteMediaAssetRepository(engine).add(audio)
    course = service.create("Course")
    cut = service.create("Cut", course.id)
    other = service.create("Other")
    service.assign(cut.id, [audio.id])
    with pytest.raises(FolderHasSubfolders):
        service.delete(course.id)
    with pytest.raises(FolderHasSubfolders):
        service.merge(course.id, other.id)
    assert set(_parents(service)) == {"Course", "Cut", "Other"}
    service.delete(cut.id)
    recordings = cast("list[dict[str, Any]]", service.snapshot()["recordings"])
    assert recordings[0]["folder_id"] is None
    service.delete(course.id)
    assert set(_parents(service)) == {"Other"}
    engine.dispose()
