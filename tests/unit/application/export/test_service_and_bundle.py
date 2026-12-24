"""Unit tests for export naming per audio and bundle archive filenames (A01)."""

from __future__ import annotations

import io
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import Engine

from voz.application.export.bundle import bundle_filename, export_bundle
from voz.application.export.service import ExportError, ExportTranscript
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.domain.entities.segment import Segment
from voz.domain.entities.transcript import Transcript
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.repositories import (
    SqliteMediaAssetRepository,
    SqliteProjectRepository,
    SqliteSegmentRepository,
    SqliteSpeakerRepository,
    SqliteTranscriptRepository,
)
from voz.infrastructure.persistence.schema import metadata

NOW = datetime(2026, 12, 22, 12, tzinfo=UTC)


def _service(engine: Engine) -> ExportTranscript:
    return ExportTranscript(
        SqliteTranscriptRepository(engine),
        SqliteSegmentRepository(engine),
        SqliteSpeakerRepository(engine),
        SqliteProjectRepository(engine),
        SqliteMediaAssetRepository(engine),
    )


def _seed(
    engine: Engine,
    project: Project,
    display_name: str,
    text: str,
    sha_char: str,
) -> Transcript:
    asset = MediaAsset(project.id, sha_char * 64, display_name, 10, duration_ms=5_000)
    SqliteMediaAssetRepository(engine).add(asset)
    transcript = Transcript(project.id, asset.id, language="es", created_at=NOW)
    SqliteTranscriptRepository(engine).add(transcript)
    SqliteSegmentRepository(engine).add(Segment(transcript.id, 0, 1_000, text))
    return transcript


def test_single_export_uses_audio_display_name_stem_over_project_name(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine(tmp_path / "voz.sqlite3")
    metadata.create_all(engine)
    try:
        project = Project("Analitica", created_at=NOW)
        SqliteProjectRepository(engine).add(project)
        transcript = _seed(engine, project, "sesion-01-intro.m4a", "Hola", "a")

        doc = _service(engine).execute(transcript.id, "txt")

        assert doc.filename == "sesion-01-intro.txt"
        assert doc.ascii_filename == "sesion-01-intro.txt"
    finally:
        engine.dispose()


def test_single_export_falls_back_to_project_name_when_stem_empty(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine(tmp_path / "voz.sqlite3")
    metadata.create_all(engine)
    try:
        project = Project("Analitica", created_at=NOW)
        SqliteProjectRepository(engine).add(project)
        transcript = _seed(engine, project, ".wav", "Hola", "b")

        doc = _service(engine).execute(transcript.id, "txt")

        assert doc.filename == "Analitica.txt"
    finally:
        engine.dispose()


def test_single_export_uses_asset_name_even_when_project_differs(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine(tmp_path / "voz.sqlite3")
    metadata.create_all(engine)
    try:
        project = Project("Carpeta General", created_at=NOW)
        SqliteProjectRepository(engine).add(project)
        transcript = _seed(engine, project, "Reunión ñandú.opus", "Hola", "c")

        doc = _service(engine).execute(transcript.id, "txt")

        assert doc.filename == "Reunión ñandú.txt"
        assert doc.ascii_filename == "Reunion nandu.txt"
    finally:
        engine.dispose()


def test_bundle_keeps_each_audio_name_for_three_files_in_one_folder(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine(tmp_path / "voz.sqlite3")
    metadata.create_all(engine)
    try:
        project = Project("Analitica", created_at=NOW)
        SqliteProjectRepository(engine).add(project)
        first = _seed(engine, project, "uno-bienvenida.wav", "Uno", "1")
        second = _seed(engine, project, "dos-datos.wav", "Dos", "2")
        third = _seed(engine, project, "tres-cierre.wav", "Tres", "3")

        archive_bytes = export_bundle(
            _service(engine),
            [first.id, second.id, third.id],
            "txt",
        )

        with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
            assert archive.namelist() == [
                "uno-bienvenida.txt",
                "dos-datos.txt",
                "tres-cierre.txt",
            ]
            assert archive.read("uno-bienvenida.txt").decode() == "Uno\n"
            assert archive.read("dos-datos.txt").decode() == "Dos\n"
            assert archive.read("tres-cierre.txt").decode() == "Tres\n"
    finally:
        engine.dispose()


@pytest.mark.parametrize(
    ("format_id", "folder", "lang", "expected_name", "expected_ascii"),
    [
        ("txt", "Analitica", "es", "Analitica-txt.zip", "Analitica-txt.zip"),
        (
            "markdown",
            "Reunión ñandú",
            "es",
            "Reunión ñandú-markdown.zip",
            "Reunion nandu-markdown.zip",
        ),
        ("srt", "../../etc/passwd", "en", "passwd-srt.zip", "passwd-srt.zip"),
        ("txt", None, "es", "transcripciones-txt.zip", "transcripciones-txt.zip"),
        ("vtt", "   ", "en", "transcripts-vtt.zip", "transcripts-vtt.zip"),
        ("json", None, None, "transcripciones-json.zip", "transcripciones-json.zip"),
    ],
)
def test_bundle_filename_uses_folder_and_format_with_translation_fallback(
    format_id: str,
    folder: str | None,
    lang: str | None,
    expected_name: str,
    expected_ascii: str,
) -> None:
    assert bundle_filename(format_id, folder_name=folder, lang=lang) == (
        expected_name,
        expected_ascii,
    )


def test_bundle_filename_rejects_unknown_format() -> None:
    with pytest.raises(ExportError) as exc:
        bundle_filename("docx", folder_name="Analitica")
    assert exc.value.code == "export_format_unknown"
