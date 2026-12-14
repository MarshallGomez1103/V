"""HTTP access to the recording trash."""

# pyright: reportUnusedFunction=false

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from voz.application.recording_trash import (
    RecordingTrash,
    TrashedRecording,
    TrashError,
)
from voz.interfaces.api.errors import api_error

_STATUS = {
    "trash_selection_invalid": 422,
    "media_not_found": 404,
    "recording_busy": 409,
    "recording_not_in_trash": 409,
    "recording_erase_failed": 500,
}


# Erasing cannot be undone, so it needs the same explicit header as deleting a project.
ERASE_HEADER = "X-VOZ-Action"
ERASE_VALUE = "erase-recordings"


class TrashRequest(BaseModel):
    media_asset_ids: list[UUID]


def _view(item: TrashedRecording) -> dict[str, object]:
    return {
        "media_asset_id": str(item.media_asset_id),
        "project_id": str(item.project_id),
        "filename": item.filename,
        "duration_ms": item.duration_ms,
        "trashed_at": item.trashed_at.isoformat(),
        "folder_id": None if item.folder_id is None else str(item.folder_id),
        "folder_name": item.folder_name,
    }


def _failure(error: TrashError) -> HTTPException:
    return api_error(
        _STATUS[error.code],
        error.code,
        error.message,
        media_asset_ids=[str(media_id) for media_id in error.ids],
    )


def create_recording_trash_router(trash: RecordingTrash) -> APIRouter:
    router = APIRouter(prefix="/api/library/trash", tags=["library"])

    @router.get("")
    def listing() -> dict[str, object]:
        return {"recordings": [_view(item) for item in trash.listing()]}

    @router.post("")
    def put(request: TrashRequest) -> dict[str, int]:
        try:
            return {"trashed": trash.trash(request.media_asset_ids)}
        except TrashError as error:
            raise _failure(error) from None

    @router.post("/restore")
    def restore(request: TrashRequest) -> dict[str, int]:
        try:
            return {"restored": trash.restore(request.media_asset_ids)}
        except TrashError as error:
            raise _failure(error) from None

    @router.post("/erase")
    def erase(
        request: TrashRequest,
        action: str | None = Header(default=None, alias=ERASE_HEADER),
    ) -> dict[str, int]:
        if action != ERASE_VALUE:
            raise api_error(
                403,
                "recording_erase_forbidden",
                f"Send the header {ERASE_HEADER}: {ERASE_VALUE}.",
            )
        try:
            return {"erased": trash.erase(request.media_asset_ids)}
        except TrashError as error:
            raise _failure(error) from None

    return router


__all__ = ["create_recording_trash_router"]
