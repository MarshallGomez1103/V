"""Several transcripts exported at once as one zip archive."""

from __future__ import annotations

import io
import zipfile
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import PurePosixPath
from uuid import UUID

from voz.application.export.service import ExportError, ExportTranscript

MAX_BUNDLE_TRANSCRIPTS = 200
BUNDLE_FILENAME = "transcripciones.zip"
# A fixed timestamp keeps the archive reproducible for the same transcripts.
_ENTRY_TIME = datetime(2026, 1, 1, tzinfo=UTC).timetuple()[:6]


def _unique(name: str, taken: set[str]) -> str:
    """``clase.txt`` stays as is; a second one becomes ``clase (2).txt``."""
    path = PurePosixPath(name)
    candidate, number = name, 1
    while candidate.casefold() in taken:
        number += 1
        candidate = f"{path.stem} ({number}){path.suffix}"
    taken.add(candidate.casefold())
    return candidate


def export_bundle(
    export: ExportTranscript,
    transcript_ids: Sequence[UUID],
    format_id: str,
    *,
    timestamps: bool = False,
    group_by_speaker: bool = False,
) -> bytes:
    """Render every transcript with the same options into one zip.

    Entry names come from ``safe_export_filename`` and are made unique, so no
    entry can escape the archive's root. A missing transcript fails the whole
    bundle, as a single export would.
    """
    ids = list(dict.fromkeys(transcript_ids))
    if not ids:
        raise ExportError("export_bundle_empty", "Choose at least one transcript.")
    if len(ids) > MAX_BUNDLE_TRANSCRIPTS:
        raise ExportError(
            "export_bundle_too_large",
            f"Choose at most {MAX_BUNDLE_TRANSCRIPTS} transcripts.",
        )
    documents = [
        export.execute(
            transcript_id,
            format_id,
            timestamps=timestamps,
            group_by_speaker=group_by_speaker,
        )
        for transcript_id in ids
    ]
    buffer = io.BytesIO()
    taken: set[str] = set()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for document in documents:
            entry = zipfile.ZipInfo(_unique(document.filename, taken), _ENTRY_TIME)
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, document.content.encode("utf-8"))
    return buffer.getvalue()


__all__ = ["BUNDLE_FILENAME", "MAX_BUNDLE_TRANSCRIPTS", "export_bundle"]
