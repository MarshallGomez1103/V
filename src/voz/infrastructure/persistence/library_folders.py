"""SQLite persistence for virtual library folders."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from uuid import UUID

from sqlalchemy import Connection, Engine, RowMapping, delete, insert, select, update
from sqlalchemy.exc import IntegrityError

from voz.application.job_runner import transcript_id_for
from voz.application.library import media_type_or_guess
from voz.application.library_folders import (
    UNSET,
    FolderHasSubfolders,
    FolderNameConflict,
    FolderNotFound,
    LibraryFolder,
    MediaNotFound,
    ProjectNotFound,
    SameFolder,
    check_parent,
    sibling_key,
)
from voz.domain.entities.project import Project
from voz.infrastructure.persistence.schema import (
    library_folder_assignments,
    library_folders,
    media_assets,
    project_glossaries,
    projects,
    recording_trash,
    transcription_job_selections,
    transcription_jobs,
    transcripts,
)


def _uuid(value: object) -> UUID | None:
    return None if value is None else UUID(str(value))


def _parents(connection: Connection) -> dict[UUID, UUID | None]:
    """The whole folder tree as child -> parent (a library has few folders)."""
    rows = connection.execute(
        select(library_folders.c.id, library_folders.c.parent_id)
    ).all()
    known = {UUID(str(row.id)) for row in rows}
    tree: dict[UUID, UUID | None] = {}
    for row in rows:
        parent = _uuid(row.parent_id)
        # A parent that no longer exists leaves the folder at the top level.
        tree[UUID(str(row.id))] = parent if parent in known else None
    return tree


def _is_name_conflict(error: IntegrityError) -> bool:
    return "UNIQUE constraint failed: library_folders.name_key" in str(error.orig)


def _has_subfolders(connection: Connection, folder_id: UUID) -> bool:
    return (
        connection.execute(
            select(library_folders.c.id)
            .where(library_folders.c.parent_id == str(folder_id))
            .limit(1)
        ).first()
        is not None
    )


class SqliteLibraryFolders:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def snapshot(self) -> dict[str, object]:
        with self._engine.connect() as connection:
            folders = sorted(
                connection.execute(select(library_folders)).mappings().all(),
                key=lambda row: (sibling_key(str(row["name"]), None), str(row["id"])),
            )
            tree = _parents(connection)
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
                    # Recordings in the trash are hidden until restored.
                    .where(
                        media_assets.c.id.not_in(
                            select(recording_trash.c.media_asset_id)
                        )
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
                    "parent_id": None
                    if tree[UUID(str(row["id"]))] is None
                    else str(tree[UUID(str(row["id"]))]),
                }
                for row in folders
            ],
            "recordings": recordings,
        }

    def create(self, folder: LibraryFolder, name_key: str, project: Project) -> None:
        try:
            with self._engine.begin() as connection:
                check_parent(_parents(connection), None, folder.parent_id)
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
                        name_key=name_key,
                        upload_project_id=str(folder.upload_project_id),
                        parent_id=None
                        if folder.parent_id is None
                        else str(folder.parent_id),
                    )
                )
        except IntegrityError as error:
            if _is_name_conflict(error):
                raise FolderNameConflict from error
            raise

    def update(
        self, folder_id: UUID, name: str | None, parent: object
    ) -> LibraryFolder:
        try:
            with self._engine.begin() as connection:
                row = (
                    connection.execute(
                        select(library_folders).where(
                            library_folders.c.id == str(folder_id)
                        )
                    )
                    .mappings()
                    .first()
                )
                if row is None:
                    raise FolderNotFound
                tree = _parents(connection)
                parent_id = tree[folder_id]
                if parent is not UNSET:
                    parent_id = parent if isinstance(parent, UUID) else None
                    check_parent(tree, folder_id, parent_id)
                new_name = str(row["name"]) if name is None else name
                connection.execute(
                    update(library_folders)
                    .where(library_folders.c.id == str(folder_id))
                    .values(
                        name=new_name,
                        name_key=sibling_key(new_name, parent_id),
                        parent_id=None if parent_id is None else str(parent_id),
                    )
                )
                return LibraryFolder(
                    folder_id,
                    new_name,
                    UUID(str(row["upload_project_id"])),
                    parent_id,
                )
        except IntegrityError as error:
            if _is_name_conflict(error):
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
            if _has_subfolders(connection, source_id):
                raise FolderHasSubfolders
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
                        UUID(existing["id"]),
                        existing["name"],
                        project_id,
                        _uuid(existing["parent_id"]),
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
            if _is_name_conflict(error):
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
        if _has_subfolders(connection, folder_id):
            raise FolderHasSubfolders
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
