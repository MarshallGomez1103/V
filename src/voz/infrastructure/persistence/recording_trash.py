"""SQLite side of the recording trash (migration 0014)."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Engine, delete, insert, select

from voz.application.recording_trash import TrashedRecording
from voz.infrastructure.persistence.schema import (
    library_folder_assignments,
    library_folders,
    media_assets,
    recording_trash,
)


class SqliteRecordingTrash:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def owners(self, media_ids: Sequence[UUID]) -> dict[UUID, UUID]:
        keys = [str(media_id) for media_id in media_ids]
        with self._engine.connect() as connection:
            rows = connection.execute(
                select(media_assets.c.id, media_assets.c.project_id).where(
                    media_assets.c.id.in_(keys)
                )
            ).all()
        return {UUID(str(row[0])): UUID(str(row[1])) for row in rows}

    def trashed(self) -> Sequence[TrashedRecording]:
        with self._engine.connect() as connection:
            rows = (
                connection.execute(
                    select(
                        media_assets.c.id,
                        media_assets.c.project_id,
                        media_assets.c.display_name,
                        media_assets.c.duration_ms,
                        recording_trash.c.trashed_at,
                        library_folder_assignments.c.folder_id,
                        library_folders.c.name.label("folder_name"),
                    )
                    .join(
                        recording_trash,
                        recording_trash.c.media_asset_id == media_assets.c.id,
                    )
                    .outerjoin(
                        library_folder_assignments,
                        library_folder_assignments.c.media_asset_id
                        == media_assets.c.id,
                    )
                    .outerjoin(
                        library_folders,
                        library_folders.c.id == library_folder_assignments.c.folder_id,
                    )
                    .order_by(recording_trash.c.trashed_at.desc(), media_assets.c.id)
                )
                .mappings()
                .all()
            )
        return tuple(
            TrashedRecording(
                media_asset_id=UUID(str(row["id"])),
                project_id=UUID(str(row["project_id"])),
                filename=str(row["display_name"]),
                duration_ms=row["duration_ms"],
                trashed_at=datetime.fromisoformat(str(row["trashed_at"])),
                folder_id=None
                if row["folder_id"] is None
                else UUID(str(row["folder_id"])),
                folder_name=None
                if row["folder_name"] is None
                else str(row["folder_name"]),
            )
            for row in rows
        )

    def put(self, media_ids: Sequence[UUID], at: datetime) -> None:
        keys = [str(media_id) for media_id in media_ids]
        with self._engine.begin() as connection:
            already = set(
                connection.execute(
                    select(recording_trash.c.media_asset_id).where(
                        recording_trash.c.media_asset_id.in_(keys)
                    )
                ).scalars()
            )
            fresh = [key for key in keys if key not in already]
            if fresh:
                connection.execute(
                    insert(recording_trash),
                    [
                        {"media_asset_id": key, "trashed_at": at.isoformat()}
                        for key in fresh
                    ],
                )

    def take_out(self, media_ids: Sequence[UUID]) -> None:
        keys = [str(media_id) for media_id in media_ids]
        with self._engine.begin() as connection:
            connection.execute(
                delete(recording_trash).where(
                    recording_trash.c.media_asset_id.in_(keys)
                )
            )

    def erase(self, media_id: UUID) -> None:
        with self._engine.begin() as connection:
            connection.execute(
                delete(media_assets).where(media_assets.c.id == str(media_id))
            )
