"""Virtual folder state over SQLite and already-transcribed recordings."""

from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from sqlalchemy import Engine, insert
from sqlalchemy.exc import IntegrityError

from voz.application.job_runner import transcript_id_for
from voz.application.library_folders import (
    FolderNameConflict,
    FolderNotFound,
    LibraryFolders,
    MediaNotFound,
)
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.domain.entities.transcript import Transcript
from voz.domain.entities.transcription_job import (
    TranscriptionJob,
    TranscriptionJobState,
)
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.library_folders import SqliteLibraryFolders
from voz.infrastructure.persistence.migrate import upgrade_to_head
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
    SqliteTranscriptionJobRepository,
    SqliteTranscriptRepository,
)
from voz.infrastructure.persistence.schema import project_glossaries


def _part(service: LibraryFolders, key: str) -> list[dict[str, Any]]:
    return cast("list[dict[str, Any]]", service.snapshot()[key])


def test_folders_preserve_assets_transcripts_and_atomic_assignment(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    projects = SqliteProjectRepository(engine)
    project = Project("Original")
    projects.add(project)
    assets = SqliteMediaAssetRepository(engine)
    first = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    second = MediaAsset(project.id, "b" * 64, "two.wav", 12)
    assets.add(first)
    assets.add(second)
    now = datetime.now(UTC)
    job = TranscriptionJob(
        id=uuid4(),
        project_id=project.id,
        media_asset_id=first.id,
        state=TranscriptionJobState.COMPLETED,
        progress=1.0,
        created_at=now,
        updated_at=now,
    )
    SqliteTranscriptionJobRepository(engine).add(job)
    transcript = Transcript(project.id, first.id, id=transcript_id_for(job.id))
    SqliteTranscriptRepository(engine).add(transcript)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    folder = service.create(" Research ")
    with pytest.raises(FolderNameConflict):
        service.create("research")
    with pytest.raises(MediaNotFound):
        service.assign(folder.id, [first.id, uuid4()])
    assert all(row["folder_id"] is None for row in _part(service, "recordings"))
    with pytest.raises(FolderNotFound):
        service.assign(uuid4(), [first.id])
    service.assign(folder.id, [first.id, second.id])
    rows = _part(service, "recordings")
    assert len(rows) == 2
    assert all(row["folder_id"] == str(folder.id) for row in rows)
    first_row = next(row for row in rows if row["media_asset_id"] == str(first.id))
    assert first_row["latest_job"]["transcript_id"] == str(transcript.id)
    service.assign(None, [first.id])
    service.delete(folder.id)
    assert all(row["folder_id"] is None for row in _part(service, "recordings"))
    assert assets.get(first.id) == first and assets.get(second.id) == second
    assert SqliteTranscriptRepository(engine).get(transcript.id) == transcript
    assert projects.get(project.id) == project
    engine.dispose()


def test_folder_creation_creates_owned_project_atomically(tmp_path: Path) -> None:
    from sqlalchemy import func, select

    from voz.infrastructure.persistence.schema import projects

    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    folder = service.create("Topic")
    owner = SqliteProjectRepository(engine).get(folder.upload_project_id)
    assert owner is not None and owner.name == "Topic"
    assert _part(service, "folders")[0]["upload_project_id"] == str(owner.id)
    with pytest.raises(FolderNameConflict):
        service.create("topic")
    with engine.connect() as connection:
        assert (
            connection.execute(select(func.count()).select_from(projects)).scalar_one()
            == 1
        )
    assert service.delete(folder.id) is True
    assert SqliteProjectRepository(engine).get(owner.id) is None
    with engine.connect() as connection:
        assert (
            connection.execute(select(func.count()).select_from(projects)).scalar_one()
            == 0
        )
    engine.dispose()


def test_folder_delete_keeps_an_upload_project_that_still_has_media(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    folder = service.create("Imported")
    asset = MediaAsset(folder.upload_project_id, "c" * 64, "kept.wav", 12)
    SqliteMediaAssetRepository(engine).add(asset)
    service.assign(folder.id, [asset.id])
    assert service.delete(folder.id) is False
    owner = SqliteProjectRepository(engine).get(folder.upload_project_id)
    assert owner is not None
    assert SqliteMediaAssetRepository(engine).get(asset.id) == asset
    assert _part(service, "folders") == []
    assert _part(service, "recordings")[0]["folder_id"] is None
    engine.dispose()


def test_folder_delete_keeps_an_upload_project_with_a_glossary(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    folder = service.create("Glossary")
    with engine.begin() as connection:
        connection.execute(
            insert(project_glossaries).values(
                project_id=str(folder.upload_project_id),
                terms_json='["term"]',
                updated_at="2026-01-01T00:00:00+00:00",
            )
        )
    assert service.delete(folder.id) is False
    assert SqliteProjectRepository(engine).get(folder.upload_project_id) is not None
    engine.dispose()


def test_folder_insert_failure_rolls_back_new_project(tmp_path: Path) -> None:
    from sqlalchemy import func, select
    from sqlalchemy.exc import IntegrityError

    from voz.infrastructure.persistence.schema import projects

    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TRIGGER reject_folder BEFORE INSERT ON library_folders "
            "BEGIN SELECT RAISE(ABORT, 'injected'); END"
        )
    service = LibraryFolders(SqliteLibraryFolders(engine))
    with pytest.raises(IntegrityError):
        service.create("Topic")
    with engine.connect() as connection:
        assert (
            connection.execute(select(func.count()).select_from(projects)).scalar_one()
            == 0
        )
    assert _part(service, "folders") == []
    engine.dispose()


def _two_assets(engine: Engine) -> tuple[MediaAsset, MediaAsset]:
    project = Project("Original")
    SqliteProjectRepository(engine).add(project)
    assets = SqliteMediaAssetRepository(engine)
    first = MediaAsset(project.id, "a" * 64, "one.wav", 12)
    second = MediaAsset(project.id, "b" * 64, "two.wav", 12)
    assets.add(first)
    assets.add(second)
    return first, second


def _placement(service: LibraryFolders) -> dict[str, str | None]:
    rows = _part(service, "recordings")
    return {row["media_asset_id"]: row["folder_id"] for row in rows}


def test_bulk_move_between_folders_leaves_nothing_behind(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    first, second = _two_assets(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    source, target = service.create("Source"), service.create("Target")
    service.assign(source.id, [first.id, second.id])
    service.assign(target.id, [second.id, first.id, second.id])
    assert _placement(service) == {
        str(first.id): str(target.id),
        str(second.id): str(target.id),
    }
    engine.dispose()


def test_rejected_bulk_move_keeps_every_previous_placement(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    first, second = _two_assets(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    source, target = service.create("Source"), service.create("Target")
    service.assign(source.id, [first.id, second.id])
    before = _placement(service)
    with pytest.raises(MediaNotFound):
        service.assign(target.id, [first.id, uuid4()])
    with pytest.raises(MediaNotFound):
        service.assign(None, [second.id, uuid4()])
    with pytest.raises(FolderNotFound):
        service.assign(uuid4(), [first.id, second.id])
    assert _placement(service) == before
    engine.dispose()


def test_failure_after_removing_old_placements_rolls_them_back(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    first, second = _two_assets(engine)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    source, target = service.create("Source"), service.create("Target")
    service.assign(source.id, [first.id, second.id])
    before = _placement(service)
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TRIGGER reject_assignment BEFORE INSERT ON "
            "library_folder_assignments BEGIN SELECT RAISE(ABORT, 'injected'); END"
        )
    with pytest.raises(IntegrityError):
        service.assign(target.id, [first.id, second.id])
    assert _placement(service) == before
    engine.dispose()


def test_a_thousand_recordings_move_in_one_batch(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    upgrade_to_head(engine)
    project = Project("Bulk")
    SqliteProjectRepository(engine).add(project)
    assets = SqliteMediaAssetRepository(engine)
    ids: list[UUID] = []
    for index in range(1000):
        asset = MediaAsset(project.id, f"{index:064x}", f"{index}.wav", 12)
        assets.add(asset)
        ids.append(asset.id)
    service = LibraryFolders(SqliteLibraryFolders(engine))
    folder = service.create("Many")
    service.assign(folder.id, ids)
    assert set(_placement(service).values()) == {str(folder.id)}
    service.assign(None, ids)
    assert set(_placement(service).values()) == {None}
    engine.dispose()
