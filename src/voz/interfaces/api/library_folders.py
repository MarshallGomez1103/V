"""HTTP access to virtual folders in the recording library."""

# pyright: reportUnusedFunction=false

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

from voz.application.library_folders import (
    UNSET,
    FolderCycle,
    FolderHasSubfolders,
    FolderNameConflict,
    FolderNotFound,
    FolderTooDeep,
    LibraryFolder,
    LibraryFolders,
    MediaNotFound,
    ProjectNotFound,
    SameFolder,
)
from voz.application.projects import InvalidProjectName
from voz.interfaces.api.errors import api_error


class FolderRequest(BaseModel):
    name: str
    parent_id: UUID | None = None


class FolderUpdateRequest(BaseModel):
    name: str | None = None
    parent_id: UUID | None = None


class AdoptRequest(BaseModel):
    project_id: UUID


class MergeRequest(BaseModel):
    target_folder_id: UUID


class FolderAssignmentRequest(BaseModel):
    folder_id: UUID | None
    media_asset_ids: list[UUID] = Field(min_length=1, max_length=1000)


def _folder(folder: LibraryFolder) -> dict[str, str | None]:
    return {
        "id": str(folder.id),
        "name": folder.name,
        "upload_project_id": str(folder.upload_project_id),
        "parent_id": None if folder.parent_id is None else str(folder.parent_id),
    }


_NAME_TAKEN = "A folder with this name already exists here."
_TOO_DEEP = "Folders can be nested at most five levels deep."
_CYCLE = "A folder cannot be moved inside itself."
_HAS_SUBFOLDERS = "Move or delete the folder's subfolders first."


def create_library_folders_router(service: LibraryFolders) -> APIRouter:
    router = APIRouter(prefix="/api/library", tags=["library"])

    @router.get("/organized")
    def organized() -> dict[str, object]:
        return service.snapshot()

    @router.post("/folders", status_code=201)
    def create(body: FolderRequest) -> dict[str, str | None]:
        try:
            return _folder(service.create(body.name, body.parent_id))
        except InvalidProjectName as error:
            raise api_error(422, "folder_name_invalid", str(error)) from None
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The parent folder does not exist."
            ) from None
        except FolderTooDeep:
            raise api_error(422, "folder_too_deep", _TOO_DEEP) from None
        except FolderNameConflict:
            raise api_error(409, "folder_name_conflict", _NAME_TAKEN) from None

    @router.post("/folders/adopt")
    def adopt(body: AdoptRequest) -> dict[str, str | None]:
        try:
            return _folder(service.adopt(body.project_id))
        except ProjectNotFound:
            raise api_error(
                404, "project_not_found", "The project does not exist."
            ) from None
        except FolderNameConflict:
            raise api_error(409, "folder_name_conflict", _NAME_TAKEN) from None

    @router.post("/folders/{folder_id}/merge")
    def merge(folder_id: UUID, body: MergeRequest) -> dict[str, bool]:
        try:
            return {
                "upload_project_deleted": service.merge(
                    folder_id, body.target_folder_id
                )
            }
        except SameFolder:
            raise api_error(
                422, "folder_same", "A folder cannot be merged into itself."
            ) from None
        except FolderHasSubfolders:
            raise api_error(409, "folder_has_subfolders", _HAS_SUBFOLDERS) from None
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None

    @router.patch("/folders/{folder_id}")
    def update(folder_id: UUID, body: FolderUpdateRequest) -> dict[str, str | None]:
        moving = "parent_id" in body.model_fields_set
        if body.name is None and not moving:
            raise api_error(
                422, "folder_update_empty", "Send a new name, a new parent or both."
            )
        try:
            return _folder(
                service.update(
                    folder_id,
                    name=body.name,
                    parent=body.parent_id if moving else UNSET,
                )
            )
        except InvalidProjectName as error:
            raise api_error(422, "folder_name_invalid", str(error)) from None
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None
        except FolderCycle:
            raise api_error(422, "folder_cycle", _CYCLE) from None
        except FolderTooDeep:
            raise api_error(422, "folder_too_deep", _TOO_DEEP) from None
        except FolderNameConflict:
            raise api_error(409, "folder_name_conflict", _NAME_TAKEN) from None

    @router.delete("/folders/{folder_id}")
    def remove(folder_id: UUID) -> dict[str, bool]:
        try:
            return {"upload_project_deleted": service.delete(folder_id)}
        except FolderHasSubfolders:
            raise api_error(409, "folder_has_subfolders", _HAS_SUBFOLDERS) from None
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None

    @router.put("/folder-assignment", status_code=204)
    def assign(body: FolderAssignmentRequest) -> Response:
        try:
            service.assign(body.folder_id, body.media_asset_ids)
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None
        except MediaNotFound:
            raise api_error(
                404, "media_not_found", "A recording does not exist."
            ) from None
        return Response(status_code=204)

    return router
