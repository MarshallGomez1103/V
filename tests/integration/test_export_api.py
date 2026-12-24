"""Transcript export download exercised through ASGI over real SQLite repositories."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from sqlalchemy import Engine
from starlette.types import Message

from voz.application.export.service import ExportTranscript
from voz.domain.entities.media_asset import MediaAsset
from voz.domain.entities.project import Project
from voz.domain.entities.segment import Segment
from voz.domain.entities.speaker import Speaker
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
from voz.interfaces.api.export import create_export_router

NOW = datetime(2026, 9, 21, 9, tzinfo=UTC)


@dataclass(frozen=True, slots=True)
class Response:
    status: int
    headers: dict[str, str]
    body: bytes

    def json(self) -> dict[str, object]:
        return cast(dict[str, object], json.loads(self.body))

    def detail(self) -> dict[str, object]:
        return cast(dict[str, object], self.json()["detail"])


class Harness:
    def __init__(
        self, engine: Engine, project_name: str, display_name: str = "clase.wav"
    ) -> None:
        self.engine = engine
        self.project = Project(project_name, created_at=NOW)
        SqliteProjectRepository(engine).add(self.project)
        asset = MediaAsset(
            self.project.id, "a" * 64, display_name, 10, duration_ms=5_000
        )
        SqliteMediaAssetRepository(engine).add(asset)
        transcript = Transcript(
            self.project.id, asset.id, language="es", created_at=NOW
        )
        SqliteTranscriptRepository(engine).add(transcript)
        speaker = Speaker(self.project.id, "Ana", "#112233")
        SqliteSpeakerRepository(engine).add(speaker)
        segments = SqliteSegmentRepository(engine)
        segments.add(Segment(transcript.id, 0, 1_000, "Hola", speaker_id=speaker.id))
        segments.add(Segment(transcript.id, 1_000, 2_500, "sin dueño"))
        self.transcript_id = transcript.id
        self.app = FastAPI()
        self.app.include_router(
            create_export_router(
                ExportTranscript(
                    SqliteTranscriptRepository(engine),
                    segments,
                    SqliteSpeakerRepository(engine),
                    SqliteProjectRepository(engine),
                    SqliteMediaAssetRepository(engine),
                )
            )
        )

    def get(self, transcript_id: UUID | None = None, query: str = "") -> Response:
        path = f"/api/transcripts/{transcript_id or self.transcript_id}/export"
        return asyncio.run(_get(self.app, path, query))


async def _get(app: FastAPI, path: str, query: str) -> Response:
    messages: list[Message] = []

    async def receive() -> Message:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: Message) -> None:
        messages.append(message)

    await app(
        {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": query.encode(),
            "headers": [],
            "server": ("127.0.0.1", 8000),
            "client": ("127.0.0.1", 1234),
            "root_path": "",
        },
        receive,
        send,
    )
    start = messages[0]
    headers = {
        key.decode().lower(): value.decode()
        for key, value in cast(list[tuple[bytes, bytes]], start["headers"])
    }
    body = b"".join(cast(bytes, m.get("body", b"")) for m in messages[1:])
    return Response(int(cast(int, start["status"])), headers, body)


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    engine = create_sqlite_engine(tmp_path / "voz.sqlite3")
    metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.mark.parametrize(
    ("query", "media_type", "extension", "needle"),
    [
        ("", "text/plain; charset=utf-8", "txt", "Hola\nsin dueño\n"),
        ("format=txt", "text/plain; charset=utf-8", "txt", "Hola\nsin dueño\n"),
        ("format=markdown", "text/markdown; charset=utf-8", "md", "# Transcript"),
        ("format=srt", "application/x-subrip; charset=utf-8", "srt", "00:00:01,000"),
        ("format=vtt", "text/vtt; charset=utf-8", "vtt", "WEBVTT"),
        ("format=json", "application/json", "json", '"voz.transcript"'),
    ],
)
def test_export_formats_return_attachment_with_content_type(
    engine: Engine, query: str, media_type: str, extension: str, needle: str
) -> None:
    response = Harness(engine, "Clase 1").get(query=query)

    assert response.status == 200
    assert response.headers["content-type"] == media_type
    assert (
        response.headers["content-disposition"]
        == f'attachment; filename="clase.{extension}"'
    )
    assert response.headers["x-content-type-options"] == "nosniff"
    assert needle in response.body.decode("utf-8")


def test_export_options_change_the_document(engine: Engine) -> None:
    harness = Harness(engine, "Clase 1")

    timestamps = harness.get(query="format=txt&timestamps=true")
    grouped = harness.get(query="format=txt&group_by_speaker=true")

    assert timestamps.body.decode() == (
        "[00:00:00.000] Hola\n[00:00:01.000] sin dueño\n"
    )
    assert grouped.body.decode() == "Ana:\nHola\n\nSin speaker:\nsin dueño\n"


def test_export_unicode_audio_name_adds_rfc5987_filename(engine: Engine) -> None:
    response = Harness(engine, "Carpeta", display_name="Reunión ñandú.wav").get(
        query="format=txt"
    )

    assert response.headers["content-disposition"] == (
        'attachment; filename="Reunion nandu.txt"; '
        "filename*=UTF-8''Reuni%C3%B3n%20%C3%B1and%C3%BA.txt"
    )


def test_export_filename_never_carries_paths(engine: Engine) -> None:
    response = Harness(engine, "../../etc/passwd", display_name=".wav").get(
        query="format=txt"
    )

    disposition = response.headers["content-disposition"]
    assert disposition == 'attachment; filename="passwd.txt"'
    assert "/" not in disposition


def test_export_unknown_transcript_is_404(engine: Engine) -> None:
    response = Harness(engine, "Clase").get(uuid4(), "format=txt")

    assert response.status == 404
    assert response.detail()["code"] == "transcript_not_found"


def test_export_unknown_format_is_422(engine: Engine) -> None:
    response = Harness(engine, "Clase").get(query="format=docx")

    assert response.status == 422
    assert response.detail()["code"] == "export_format_unknown"


@pytest.mark.parametrize("fmt", ["srt", "vtt", "json"])
@pytest.mark.parametrize("option", ["timestamps=true", "group_by_speaker=true"])
def test_export_options_on_unsupported_format_are_422(
    engine: Engine, fmt: str, option: str
) -> None:
    response = Harness(engine, "Clase").get(query=f"format={fmt}&{option}")

    assert response.status == 422
    assert response.detail()["code"] == "export_option_unsupported"


def _bundle(harness: Harness, query: str) -> Response:
    return asyncio.run(_get(harness.app, "/api/transcripts/export.zip", query))


def test_bundle_zips_every_transcript_with_unique_names(engine: Engine) -> None:
    import io
    import zipfile

    first = Harness(engine, "Clase")
    second = Harness(engine, "Clase")
    query = (
        f"ids={first.transcript_id}&ids={second.transcript_id}"
        "&format=txt&timestamps=true"
    )
    response = _bundle(first, query)
    assert response.status == 200
    assert response.headers["content-type"] == "application/zip"
    assert (
        'filename="transcripciones-txt.zip"' in response.headers["content-disposition"]
    )
    with zipfile.ZipFile(io.BytesIO(response.body)) as archive:
        names = archive.namelist()
        assert names == ["clase.txt", "clase (2).txt"]
        assert "Hola" in archive.read("clase (2).txt").decode("utf-8")
        assert all(not name.startswith(("/", "..")) for name in names)


def test_bundle_names_three_audios_in_one_folder_after_each_audio(
    engine: Engine,
) -> None:
    import io
    import zipfile

    harness = Harness(engine, "Analitica", display_name="intro.wav")
    second_asset = MediaAsset(
        harness.project.id, "b" * 64, "unidad-dos.m4a", 10, duration_ms=5_000
    )
    third_asset = MediaAsset(
        harness.project.id, "c" * 64, "cierre final.opus", 10, duration_ms=5_000
    )
    assets = SqliteMediaAssetRepository(engine)
    transcripts = SqliteTranscriptRepository(engine)
    segments = SqliteSegmentRepository(engine)
    assets.add(second_asset)
    assets.add(third_asset)
    second_tx = Transcript(
        harness.project.id, second_asset.id, language="es", created_at=NOW
    )
    third_tx = Transcript(
        harness.project.id, third_asset.id, language="es", created_at=NOW
    )
    transcripts.add(second_tx)
    transcripts.add(third_tx)
    segments.add(Segment(second_tx.id, 0, 1_000, "Contenido dos"))
    segments.add(Segment(third_tx.id, 0, 1_000, "Contenido tres"))

    response = _bundle(
        harness,
        f"ids={harness.transcript_id}&ids={second_tx.id}&ids={third_tx.id}"
        "&format=txt&folder=Analitica&lang=es",
    )
    assert response.status == 200
    assert response.headers["content-disposition"] == (
        'attachment; filename="Analitica-txt.zip"'
    )
    with zipfile.ZipFile(io.BytesIO(response.body)) as archive:
        assert archive.namelist() == [
            "intro.txt",
            "unidad-dos.txt",
            "cierre final.txt",
        ]
        assert "Hola" in archive.read("intro.txt").decode("utf-8")
        assert "Contenido dos" in archive.read("unidad-dos.txt").decode("utf-8")
        assert "Contenido tres" in archive.read("cierre final.txt").decode("utf-8")


def test_bundle_translates_default_zip_name_for_english(engine: Engine) -> None:
    harness = Harness(engine, "Clase")
    response = _bundle(harness, f"ids={harness.transcript_id}&format=markdown&lang=en")
    assert response.status == 200
    assert response.headers["content-disposition"] == (
        'attachment; filename="transcripts-markdown.zip"'
    )


def test_bundle_repeated_id_is_exported_once(engine: Engine) -> None:
    import io
    import zipfile

    harness = Harness(engine, "Clase")
    ids = f"ids={harness.transcript_id}&ids={harness.transcript_id}"
    response = _bundle(harness, ids)
    with zipfile.ZipFile(io.BytesIO(response.body)) as archive:
        assert archive.namelist() == ["clase.txt"]


@pytest.mark.parametrize(
    ("query", "status", "code"),
    [
        ("", 422, "export_bundle_empty"),
        (f"ids={uuid4()}", 404, "transcript_not_found"),
        ("ids={id}&format=srt&timestamps=true", 422, "export_option_unsupported"),
        ("ids={id}&format=doc", 422, "export_format_unknown"),
    ],
)
def test_bundle_errors_have_stable_codes(
    engine: Engine, query: str, status: int, code: str
) -> None:
    harness = Harness(engine, "Clase")
    response = _bundle(harness, query.replace("{id}", str(harness.transcript_id)))
    assert response.status == status
    assert response.detail()["code"] == code


def test_bundle_refuses_more_than_the_limit(engine: Engine) -> None:
    from voz.application.export.bundle import MAX_BUNDLE_TRANSCRIPTS

    harness = Harness(engine, "Clase")
    ids = "&".join(f"ids={uuid4()}" for _ in range(MAX_BUNDLE_TRANSCRIPTS + 1))
    response = _bundle(harness, ids)
    assert response.status == 422
    assert response.detail()["code"] == "export_bundle_too_large"


def test_create_app_serves_single_and_zip_exports_without_route_shadowing(
    tmp_path: Path,
) -> None:
    import io
    import zipfile

    import httpx
    from fastapi.testclient import TestClient

    from voz.bootstrap import create_app
    from voz.infrastructure.paths import VozPaths

    for name in ("config", "data", "cache", "state"):
        (tmp_path / name).mkdir()
    paths = VozPaths(
        config=tmp_path / "config",
        data=tmp_path / "data",
        cache=tmp_path / "cache",
        state=tmp_path / "state",
    )
    app = create_app(paths=paths)
    with TestClient(app) as raw_client:
        client = cast(httpx.Client, raw_client)
        seeded_engine = create_sqlite_engine(paths.data / "voz.sqlite3")
        try:
            first = Harness(seeded_engine, "Primera", display_name="primera.wav")
            second = Harness(seeded_engine, "Segunda", display_name="segunda.wav")
        finally:
            seeded_engine.dispose()

        single = client.get(f"/api/transcripts/{first.transcript_id}/export?format=txt")
        assert single.status_code == 200
        assert single.headers["content-type"] == "text/plain; charset=utf-8"
        assert "attachment" in single.headers["content-disposition"]
        assert "Hola" in single.text

        bundle = client.get(
            f"/api/transcripts/export.zip?ids={first.transcript_id}"
            f"&ids={second.transcript_id}&format=txt"
        )
        assert bundle.status_code == 200
        assert bundle.headers["content-type"] == "application/zip"
        with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
            assert archive.namelist() == ["primera.txt", "segunda.txt"]
            assert "Hola" in archive.read("primera.txt").decode("utf-8")
            assert "sin dueño" in archive.read("segunda.txt").decode("utf-8")

        empty = client.get("/api/transcripts/export.zip")
        assert empty.status_code == 422
        assert empty.json()["detail"]["code"] == "export_bundle_empty"

        meta = client.get(f"/api/transcripts/{first.transcript_id}")
        assert meta.status_code == 200
        assert meta.json()["id"] == str(first.transcript_id)
