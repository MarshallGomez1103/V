"""Thin HTTP adapter returning the redacted diagnostic bundle as a ZIP."""

from __future__ import annotations

import io
import zipfile

from fastapi import APIRouter, Response

from voz.infrastructure.paths import VozPaths

BUNDLE_ZIP_FILENAME = "voz-diagnostics.zip"
_ENTRY_TIME = (2026, 1, 1, 0, 0, 0)


def create_diagnostics_router(paths: VozPaths) -> APIRouter:
    router = APIRouter(prefix="/api", tags=["diagnostics"])

    def download_bundle() -> Response:
        # Imported lazily to avoid circular import with bootstrap.DATABASE_FILENAME.
        from voz.interfaces.cli.diagnostics_bundle import build_bundle
        from voz.interfaces.cli.doctor import run_doctor

        report = run_doctor(paths=paths, redact=True)
        files = build_bundle(report, paths=paths)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, text in sorted(files.items()):
                info = zipfile.ZipInfo(name, _ENTRY_TIME)
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, text.encode("utf-8"))
        return Response(
            content=buffer.getvalue(),
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{BUNDLE_ZIP_FILENAME}"',
                "X-Content-Type-Options": "nosniff",
            },
        )

    router.add_api_route("/diagnostics/bundle", download_bundle, methods=["GET"])
    return router


__all__ = ["BUNDLE_ZIP_FILENAME", "create_diagnostics_router"]
