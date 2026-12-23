"""Thin HTTP adapter that downloads a transcript export (S10.14)."""

from __future__ import annotations

from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Response

from voz.application.export.bundle import bundle_filename, export_bundle
from voz.application.export.service import ExportError, ExportTranscript

_MEDIA_TYPES = {
    "txt": "text/plain; charset=utf-8",
    "markdown": "text/markdown; charset=utf-8",
    "srt": "application/x-subrip; charset=utf-8",
    "vtt": "text/vtt; charset=utf-8",
    "json": "application/json",
}
_STATUS = {
    "export_format_unknown": 422,
    "export_option_unsupported": 422,
    "transcript_not_found": 404,
    "export_bundle_empty": 422,
    "export_bundle_too_large": 422,
}


def _failure(error: ExportError) -> HTTPException:
    return HTTPException(
        status_code=_STATUS[error.code],
        detail={"code": error.code, "message": error.message},
    )


def _content_disposition(filename: str, ascii_filename: str) -> str:
    disposition = f'attachment; filename="{ascii_filename}"'
    if filename != ascii_filename:
        disposition += f"; filename*=UTF-8''{quote(filename, safe='')}"
    return disposition


def create_export_router(export: ExportTranscript) -> APIRouter:
    router = APIRouter(prefix="/api", tags=["export"])

    def download(
        transcript_id: UUID,
        format: str = "txt",
        timestamps: bool = False,
        group_by_speaker: bool = False,
    ) -> Response:
        try:
            document = export.execute(
                transcript_id,
                format,
                timestamps=timestamps,
                group_by_speaker=group_by_speaker,
            )
        except ExportError as error:
            raise _failure(error) from None
        return Response(
            document.content.encode("utf-8"),
            headers={
                "Content-Type": _MEDIA_TYPES[document.format_id],
                "Content-Disposition": _content_disposition(
                    document.filename, document.ascii_filename
                ),
                "X-Content-Type-Options": "nosniff",
            },
        )

    def download_bundle(
        ids: Annotated[list[UUID] | None, Query()] = None,
        format: str = "txt",
        timestamps: bool = False,
        group_by_speaker: bool = False,
        folder: str | None = None,
        lang: str | None = None,
    ) -> Response:
        try:
            filename, ascii_filename = bundle_filename(
                format, folder_name=folder, lang=lang
            )
            archive = export_bundle(
                export,
                ids or [],
                format,
                timestamps=timestamps,
                group_by_speaker=group_by_speaker,
            )
        except ExportError as error:
            raise _failure(error) from None
        return Response(
            archive,
            headers={
                "Content-Type": "application/zip",
                "Content-Disposition": _content_disposition(filename, ascii_filename),
                "X-Content-Type-Options": "nosniff",
            },
        )

    # Registered first so "export.zip" is never read as a transcript id.
    router.add_api_route("/transcripts/export.zip", download_bundle)
    router.add_api_route("/transcripts/{transcript_id}/export", download)
    return router


__all__ = ["create_export_router"]
