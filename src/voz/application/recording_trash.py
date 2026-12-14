"""The recording trash: hide recordings, bring them back or erase them for good.

Moving to the trash only hides a recording; its file, transcripts and folder
stay as they were, so restoring puts it back where it was. Erasing removes the
recording's files first and its rows after, as deleting a project does, so a
failed erase can be retried.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Protocol
from uuid import UUID

from voz.application.admission import AdmissionGate
from voz.application.ports.repositories import TranscriptionJobRepository

_LOG = logging.getLogger(__name__)

MAX_TRASH_BATCH = 1000


class TrashError(Exception):
    """Typed failure with a stable ``code``."""

    def __init__(self, code: str, message: str, ids: Sequence[UUID] = ()) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.ids = tuple(ids)


@dataclass(frozen=True, slots=True)
class TrashedRecording:
    media_asset_id: UUID
    project_id: UUID
    filename: str
    duration_ms: int | None
    trashed_at: datetime
    folder_id: UUID | None
    folder_name: str | None = None


class TrashStore(Protocol):
    def owners(self, media_ids: Sequence[UUID]) -> dict[UUID, UUID]:
        """Project of each recording that exists; unknown ids are left out."""
        ...

    def trashed(self) -> Sequence[TrashedRecording]: ...
    def put(self, media_ids: Sequence[UUID], at: datetime) -> None: ...
    def take_out(self, media_ids: Sequence[UUID]) -> None: ...
    def erase(self, media_id: UUID) -> None:
        """Delete the recording's row; its jobs and transcripts cascade."""
        ...


class MediaFileEraser(Protocol):
    def delete_media_files(self, project_id: UUID, media_asset_id: UUID) -> None:
        """Idempotently delete one recording's original and derivatives."""
        ...


@dataclass(frozen=True, slots=True)
class RecordingTrash:
    store: TrashStore
    jobs: TranscriptionJobRepository
    files: MediaFileEraser
    admission: AdmissionGate = field(default_factory=AdmissionGate)
    """Shared with job creation, so no job can start on a recording being moved."""
    now: Callable[[], datetime] = field(default=lambda: datetime.now(UTC))

    def listing(self) -> Sequence[TrashedRecording]:
        return self.store.trashed()

    def trash(self, media_ids: Sequence[UUID]) -> int:
        ids = self._checked(media_ids)
        with self.admission.hold():
            owners = self._owners(ids)
            self._refuse_busy(owners)
            self.store.put(ids, self.now())
        return len(ids)

    def restore(self, media_ids: Sequence[UUID]) -> int:
        ids = self._checked(media_ids)
        self._owners(ids)
        self.store.take_out(ids)
        return len(ids)

    def erase(self, media_ids: Sequence[UUID]) -> int:
        """Erase recordings for good; only recordings already in the trash."""
        ids = self._checked(media_ids)
        with self.admission.hold():
            owners = self._owners(ids)
            inside = {item.media_asset_id for item in self.store.trashed()}
            outside = [media_id for media_id in ids if media_id not in inside]
            if outside:
                raise TrashError(
                    "recording_not_in_trash",
                    "Only recordings in the trash can be erased.",
                    outside,
                )
            self._refuse_busy(owners)
            for media_id in ids:
                try:
                    self.files.delete_media_files(owners[media_id], media_id)
                except Exception as error:
                    # Boundary: the API shows a stable code, so the cause is logged.
                    _LOG.exception("Could not delete the files of %s", media_id)
                    raise TrashError(
                        "recording_erase_failed",
                        "The recording files could not be deleted.",
                        [media_id],
                    ) from error
                self.store.erase(media_id)
        return len(ids)

    @staticmethod
    def _checked(media_ids: Sequence[UUID]) -> list[UUID]:
        ids = list(dict.fromkeys(media_ids))
        if not 1 <= len(ids) <= MAX_TRASH_BATCH:
            raise TrashError(
                "trash_selection_invalid",
                f"Choose between 1 and {MAX_TRASH_BATCH} recordings.",
            )
        return ids

    def _owners(self, ids: Sequence[UUID]) -> dict[UUID, UUID]:
        owners = self.store.owners(ids)
        missing = [media_id for media_id in ids if media_id not in owners]
        if missing:
            raise TrashError(
                "media_not_found", "A recording no longer exists.", missing
            )
        return owners

    def _refuse_busy(self, owners: dict[UUID, UUID]) -> None:
        busy = [
            media_id
            for media_id in owners
            if any(
                not job.state.is_terminal
                for job in self.jobs.list_by_media_asset(media_id)
            )
        ]
        if busy:
            raise TrashError(
                "recording_busy",
                "A recording is being transcribed; cancel it first.",
                busy,
            )


__all__ = [
    "MAX_TRASH_BATCH",
    "MediaFileEraser",
    "RecordingTrash",
    "TrashError",
    "TrashStore",
    "TrashedRecording",
]
