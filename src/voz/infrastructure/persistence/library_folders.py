"""SQLite persistence for virtual library folders."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from uuid import UUID

from sqlalchemy import Connection, Engine, RowMapping, delete, insert, select, update
from sqlalchemy.exc import IntegrityError

from voz.application.job_runner import transcript_id_for
from voz.application.library import media_type_or_guess
from voz.application.library_folders import (
    FolderNameConflict,
    FolderNotFound,
    LibraryFolder,
    MediaNotFound,
    ProjectNotFound,
    SameFolder,
)
from voz.domain.entities.project import Project
from voz.infrastructure.persistence.schema import (
    library_folder_assignments,
    library_folders,
    media_assets,
    project_glossaries,
    projects,
    transcription_job_selections,
    transcription_jobs,
    transcripts,
)


class SqliteLibraryFolders:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def snapshot(self) -> dict[str, object]:
        with self._engine.connect() as connection:
            folders = (
                connection.execute(
                    select(library_folders).order_by(library_folders.c.name_key)
                )
                .mappings()
                .all()
            )
            rows = (
                connection.execute(
                    select(
                        media_assets,
                        projects.c.name.label("project_name"),
                        library_folder_assignments.c.folder_id,
                    )
                    .join(projects, projects.c.id == media_assets.c.project_id)
                    .outerjoin(
                        library_folder_assignments,
                        library_folder_assignments.c.media_asset_id
                        == media_assets.c.id,
                    )
                    .order_by(media_assets.c.created_at, media_assets.c.id)
                )
                .mappings()
                .all()
            )
            jobs = (
                connection.execute(
                    select(
                        transcription_jobs, transcription_job_selections.c.model_id
                    ).outerjoin(
                        transcription_job_selections,
                        transcription_job_selections.c.job_id
                        == transcription_jobs.c.id,
                    )
                )
                .mappings()
                .all()
            )
            existing = set(connection.execute(select(transcripts.c.id)).scalars())
        latest: dict[str, RowMapping] = {}
        for job in jobs:
            key = str(job["media_asset_id"])
            if key not in latest or (job["created_at"], job["id"]) > (
                latest[key]["created_at"],
                latest[key]["id"],
            ):
                latest[key] = job
        recordings: list[dict[str, object]] = []
        for row in rows:
            job = latest.get(str(row["id"]))
            job_view: dict[str, object] | None = None
            if job is not None:
                transcript_id = str(transcript_id_for(UUID(str(job["id"]))))
                job_view = {
                    "id": job["id"],
                    "state": job["state"],
                    "transcript_id": transcript_id
                    if transcript_id in existing
                    else None,
                    "model_id": job["model_id"],
                    "created_at": job["created_at"],
                }
            recordings.append(
                {
                    "project_id": row["project_id"],
                    "project_name": row["project_name"],
                    "media_asset_id": row["id"],
                    "filename": row["display_name"],
                    "media_type": media_type_or_guess(
                        row["media_type"], row["display_name"]
                    ),
                    "duration_ms": row["duration_ms"],
                    "created_at": row["created_at"],
                    "folder_id": row["folder_id"],
                    "latest_job": job_view,
                }
            )
        return {
            "folders": [
                {
                    "id": row["id"],
                    "name": row["name"],
                    "upload_project_id": row["upload_project_id"],
                }
                for row in folders
            ],
            "recordings": recordings,
        }

    def create(self, folder: LibraryFolder, key: str, project: Project) -> None:
        try:
            with self._engine.begin() as connection:
                connection.execute(
                    insert(projects).values(
                        id=str(project.id),
                        name=project.name,
                        created_at=project.created_at.isoformat(),
                    )
                )
                connection.execute(
                    insert(library_folders).values(
                        id=str(folder.id),
                        name=folder.name,
                        name_key=key,
                        upload_project_id=str(folder.upload_project_id),
                    )
                )
        except IntegrityError as error:
            if "UNIQUE constraint failed: library_folders.name_key" in str(error.orig):
                raise FolderNameConflict from error
            raise

    def rename(self, folder_id: UUID, name: str, key: str) -> LibraryFolder:
        try:
            with self._engine.begin() as connection:
                result = connection.execute(
                    update(library_folders)
                    .where(library_folders.c.id == str(folder_id))
                    .values(name=name, name_key=key)
                )
                if not result.rowcount:
                    raise FolderNotFound
                project_id = connection.execute(
                    select(library_folders.c.upload_project_id).where(
                        library_folders.c.id == str(folder_id)
                    )
                ).scalar_one()
                return LibraryFolder(folder_id, name, UUID(str(project_id)))
        except IntegrityError as error:
            if "UNIQUE constraint failed: library_folders.name_key" in str(error.orig):
                raise FolderNameConflict from error
            raise

    def delete(self, folder_id: UUID) -> bool:
        with self._engine.begin() as connection:
            return self._remove(connection, folder_id)

    def merge(self, source_id: UUID, target_id: UUID) -> bool:
        if source_id == target_id:
            raise SameFolder
        with self._engine.begin() as connection:
            for folder_id in (source_id, target_id):
                if (
                    connection.execute(
                        select(library_folders.c.id).where(
                            library_folders.c.id == str(folder_id)
                        )
                    ).first()
                    is None
                ):
                    raise FolderNotFound
            connection.execute(
                update(library_folder_assignments)
                .where(library_folder_assignments.c.folder_id == str(source_id))
                .values(folder_id=str(target_id))
            )
            return self._remove(connection, source_id)

    def adopt(
        self, project_id: UUID, folder_id: UUID, key_of: Callable[[str], str]
    ) -> LibraryFolder:
        try:
            with self._engine.begin() as connection:
                existing = (
                    connection.execute(
                        select(library_folders).where(
                            library_folders.c.upload_project_id == str(project_id)
                        )
                    )
                    .mappings()
                    .first()
                )
                if existing is not None:
                    return LibraryFolder(
                        UUID(existing["id"]), existing["name"], project_id
                    )
                name = connection.execute(
                    select(projects.c.name).where(projects.c.id == str(project_id))
                ).scalar_one_or_none()
                if name is None:
                    raise ProjectNotFound
                connection.execute(
                    insert(library_folders).values(
                        id=str(folder_id),
                        name=name,
                        name_key=key_of(name),
                        upload_project_id=str(project_id),
                    )
                )
                # Only audios nobody has organized yet come in: placements stay.
                loose = (
                    connection.execute(
                        select(media_assets.c.id)
                        .where(media_assets.c.project_id == str(project_id))
                        .where(
                            media_assets.c.id.not_in(
                                select(library_folder_assignments.c.media_asset_id)
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                if loose:
                    connection.execute(
                        insert(library_folder_assignments),
                        [
                            {"media_asset_id": item, "folder_id": str(folder_id)}
                            for item in loose
                        ],
                    )
                return LibraryFolder(folder_id, name, project_id)
        except IntegrityError as error:
            if "UNIQUE constraint failed: library_folders.name_key" in str(error.orig):
                raise FolderNameConflict from error
            raise

    def _remove(self, connection: Connection, folder_id: UUID) -> bool:
        project_id = connection.execute(
            select(library_folders.c.upload_project_id).where(
                library_folders.c.id == str(folder_id)
            )
        ).scalar_one_or_none()
        if project_id is None:
            raise FolderNotFound
        connection.execute(
            delete(library_folders).where(library_folders.c.id == str(folder_id))
        )
        # The upload project only exists to hold this folder's imports: drop
        # it with the folder unless it holds media or a glossary.
        in_use = (
            connection.execute(
                select(media_assets.c.id)
                .where(media_assets.c.project_id == project_id)
                .limit(1)
            ).first()
            or connection.execute(
                select(project_glossaries.c.project_id).where(
                    project_glossaries.c.project_id == project_id
                )
            ).first()
        )
        if in_use:
            return False
        connection.execute(delete(projects).where(projects.c.id == project_id))
        return True

    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None:
        ids = list(dict.fromkeys(str(item) for item in media_ids))
        with self._engine.begin() as connection:
            if (
                folder_id is not None
                and connection.execute(
                    select(library_folders.c.id).where(
                        library_folders.c.id == str(folder_id)
                    )
                ).first()
                is None
            ):
                raise FolderNotFound
            found = set(
                connection.execute(
                    select(media_assets.c.id).where(media_assets.c.id.in_(ids))
                ).scalars()
            )
            if len(found) != len(ids):
                raise MediaNotFound
            connection.execute(
                delete(library_folder_assignments).where(
                    library_folder_assignments.c.media_asset_id.in_(ids)
                )
            )
            if folder_id is not None:
                connection.execute(
                    insert(library_folder_assignments),
                    [
                        {"media_asset_id": item, "folder_id": str(folder_id)}
                        for item in ids
                    ],
                )

    def has_placed_recordings(self, project_id: UUID) -> bool:
        with self._engine.connect() as connection:
            if (
                connection.execute(
                    select(library_folders.c.id).where(
                        library_folders.c.upload_project_id == str(project_id)
                    )
                ).first()
                is not None
            ):
                return True
            return (
                connection.execute(
                    select(library_folder_assignments.c.media_asset_id)
                    .join(
                        media_assets,
                        media_assets.c.id
                        == library_folder_assignments.c.media_asset_id,
                    )
                    .where(media_assets.c.project_id == str(project_id))
                    .limit(1)
                ).first()
                is not None
            )
