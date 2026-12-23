"""Several transcripts exported at once as one zip archive."""

from __future__ import annotations

import io
import unicodedata
import zipfile
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import PurePosixPath
from uuid import UUID

from voz.application.export.filenames import safe_export_filename
from voz.application.export.service import EXPORT_FORMATS, ExportError, ExportTranscript

MAX_BUNDLE_TRANSCRIPTS = 200
BUNDLE_FILENAME = "transcripciones.zip"
_DEFAULT_BUNDLE_STEMS = {
    "en": "transcripts",
    "es": "transcripciones",
}
_MAX_STEM_LENGTH = 100
# A fixed timestamp keeps the archive reproducible for the same transcripts.
_ENTRY_TIME = datetime(2026, 1, 1, tzinfo=UTC).timetuple()[:6]


def bundle_filename(
    format_id: str,
    *,
    folder_name: str | None = None,
    lang: str | None = None,
) -> tuple[str, str]:
    """Return ``(filename, ascii_filename)`` for a bundle download.

    Uses ``<folder>-<format>.zip`` when ``folder_name`` is given; otherwise
    falls back to a localized ``transcripciones-<format>.zip`` /
    ``transcripts-<format>.zip`` name.
    """
    if format_id not in EXPORT_FORMATS:
        raise ExportError("export_format_unknown", "The export format is unknown.")
    raw_folder = (folder_name or "").strip()
    if raw_folder:
        base = safe_export_filename(raw_folder, "zip").removesuffix(".zip")
    else:
        code = (lang or "").strip().lower().split("-")[0].split("_")[0]
        base = _DEFAULT_BUNDLE_STEMS.get(code, "transcripciones")
    suffix = f"-{format_id}"
    trimmed_base = base[: _MAX_STEM_LENGTH - len(suffix)].rstrip(" .") or "transcript"
    stem = f"{trimmed_base}{suffix}"
    ascii_stem = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode()
    return (
        safe_export_filename(stem, "zip"),
        safe_export_filename(ascii_stem, "zip"),
    )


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


__all__ = [
    "BUNDLE_FILENAME",
    "MAX_BUNDLE_TRANSCRIPTS",
    "bundle_filename",
    "export_bundle",
]
