"""HTTP access to virtual folders in the recording library."""

# pyright: reportUnusedFunction=false

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

from voz.application.library_folders import (
    FolderNameConflict,
    FolderNotFound,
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


class AdoptRequest(BaseModel):
    project_id: UUID


class MergeRequest(BaseModel):
    target_folder_id: UUID


class FolderAssignmentRequest(BaseModel):
    folder_id: UUID | None
    media_asset_ids: list[UUID] = Field(min_length=1, max_length=1000)


def _folder(folder: LibraryFolder) -> dict[str, str]:
    return {
        "id": str(folder.id),
        "name": folder.name,
        "upload_project_id": str(folder.upload_project_id),
    }


def create_library_folders_router(service: LibraryFolders) -> APIRouter:
    router = APIRouter(prefix="/api/library", tags=["library"])

    @router.get("/organized")
    def organized() -> dict[str, object]:
        return service.snapshot()

    @router.post("/folders", status_code=201)
    def create(body: FolderRequest) -> dict[str, str]:
        try:
            return _folder(service.create(body.name))
        except InvalidProjectName as error:
            raise api_error(422, "folder_name_invalid", str(error)) from None
        except FolderNameConflict:
            raise api_error(
                409, "folder_name_conflict", "A folder with this name already exists."
            ) from None

    @router.post("/folders/adopt")
    def adopt(body: AdoptRequest) -> dict[str, str]:
        try:
            return _folder(service.adopt(body.project_id))
        except ProjectNotFound:
            raise api_error(
                404, "project_not_found", "The project does not exist."
            ) from None
        except FolderNameConflict:
            raise api_error(
                409, "folder_name_conflict", "A folder with this name already exists."
            ) from None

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
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None

    @router.patch("/folders/{folder_id}")
    def rename(folder_id: UUID, body: FolderRequest) -> dict[str, str]:
        try:
            return _folder(service.rename(folder_id, body.name))
        except InvalidProjectName as error:
            raise api_error(422, "folder_name_invalid", str(error)) from None
        except FolderNotFound:
            raise api_error(
                404, "folder_not_found", "The folder does not exist."
            ) from None
        except FolderNameConflict:
            raise api_error(
                409, "folder_name_conflict", "A folder with this name already exists."
            ) from None

    @router.delete("/folders/{folder_id}")
    def remove(folder_id: UUID) -> dict[str, bool]:
        try:
            return {"upload_project_deleted": service.delete(folder_id)}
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
