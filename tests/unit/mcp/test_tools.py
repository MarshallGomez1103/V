"""The MCP tools against a fake V API (ADR-0014, 3.2 and 3.4)."""

from __future__ import annotations

import io
from collections.abc import Mapping
from typing import BinaryIO, cast

import pytest

from voz.interfaces.mcp.http import ToolFailure
from voz.interfaces.mcp.paths import OpenedFile
from voz.interfaces.mcp.tools import Context, Json, Tool, build_tools, check_arguments

T = "0f8fad5b-d9cb-469f-a165-70867728950e"
LOCAL: Json = {
    "option_id": "local-small",
    "display_name": "Whisper small",
    "provider_id": "fw",
    "execution": {"device": "cpu"},
    "can_start": True,
    "cloud": False,
    "recommendation": {"recommended": True, "reason": "cpu_default"},
    "blocking_reasons": [],
}
CLOUD: Json = {**LOCAL, "option_id": "cloud-x", "cloud": True}


class FakeApi:
    def __init__(self, answers: Mapping[str, object]) -> None:
        self.answers = dict(answers)
        self.calls: list[tuple[str, str, object]] = []

    def _answer(self, key: str) -> object:
        answer = self.answers[key]
        if isinstance(answer, ToolFailure):
            raise answer
        if isinstance(answer, list):
            return cast(list[object], answer).pop(0)
        return answer

    def get(self, path: str) -> object:
        self.calls.append(("GET", path, None))
        return self._answer(path)

    def post(self, path: str, body: Mapping[str, object]) -> object:
        self.calls.append(("POST", path, dict(body)))
        return self._answer(path)

    def upload(self, path: str, file: BinaryIO, size: int, filename: str) -> object:
        self.calls.append(("UPLOAD", path, (file.read(), size, filename)))
        return self._answer(path)


class FakeFiles:
    def open(self, path: str) -> OpenedFile:
        if "outside" in path:
            raise ToolFailure("mcp_path_not_allowed", "No.")
        return OpenedFile(io.BytesIO(b"RIFF"), 4, "Clase 3.wav")


def tools(api: FakeApi) -> dict[str, Tool]:
    return build_tools(api, FakeFiles())


def run(tool: Tool, arguments: object, sleeps: list[float] | None = None) -> Json:
    noted: list[float] = [] if sleeps is None else sleeps
    context = Context(cancelled=lambda: False, sleep=noted.append)
    return tool.run(check_arguments(tool.schema, arguments), context)


def test_arguments_are_checked_against_the_schema() -> None:
    schema = tools(FakeApi({}))["get_job"].schema
    with pytest.raises(ToolFailure) as failure:
        check_arguments(schema, {"wait_seconds": 31, "extra": 1})
    assert failure.value.code == "mcp_arguments_invalid"
    assert failure.value.message == (
        "unknown argument extra; missing argument job_id; "
        "invalid argument wait_seconds."
    )


def test_transcribe_file_uses_the_recommended_local_option() -> None:
    api = FakeApi(
        {
            "/api/transcription-options": {"options": [CLOUD, LOCAL]},
            "/api/projects": {"id": "p1"},
            "/api/projects/p1/media": {"media_asset_id": "m1"},
            "/api/jobs": {"id": "j1", "state": "QUEUED"},
        }
    )
    result = run(tools(api)["transcribe_file"], {"path": "a.wav", "diarization": True})
    assert result == {
        "job_id": "j1",
        "project_id": "p1",
        "media_asset_id": "m1",
        "option_id": "local-small",
        "state": "QUEUED",
    }
    assert api.calls[1:] == [
        ("POST", "/api/projects", {"name": "Clase 3"}),
        ("UPLOAD", "/api/projects/p1/media", (b"RIFF", 4, "Clase 3.wav")),
        (
            "POST",
            "/api/jobs",
            {
                "project_id": "p1",
                "media_asset_id": "m1",
                "option_id": "local-small",
                "language": None,
                "diarization": {"enabled": True},
            },
        ),
    ]


def test_cloud_options_and_missing_models_stop_before_any_upload() -> None:
    api = FakeApi({"/api/transcription-options": {"options": [CLOUD]}})
    tool = tools(api)["transcribe_file"]
    with pytest.raises(ToolFailure) as cloud:
        run(tool, {"path": "a.wav", "option_id": "cloud-x"})
    with pytest.raises(ToolFailure) as none:
        run(tool, {"path": "a.wav"})
    assert (cloud.value.code, none.value.code) == (
        "mcp_cloud_not_allowed",
        "mcp_no_local_option",
    )
    assert [call[0] for call in api.calls] == ["GET", "GET"]


def test_a_failed_upload_names_the_project_already_created() -> None:
    api = FakeApi(
        {
            "/api/transcription-options": {"options": [LOCAL]},
            "/api/projects": {"id": "p1"},
            "/api/projects/p1/media": ToolFailure("media_unsupported", "Not audio."),
        }
    )
    with pytest.raises(ToolFailure) as failure:
        run(tools(api)["transcribe_file"], {"path": "a.wav"})
    assert (failure.value.code, failure.value.extra) == (
        "media_unsupported",
        {"project_id": "p1"},
    )


def test_get_job_waits_until_the_job_ends() -> None:
    path = f"/api/jobs/{T}"
    api = FakeApi(
        {
            path: [
                {"id": T, "state": "TRANSCRIBING", "progress": 0.5},
                {"id": T, "state": "COMPLETED", "progress": 1.0, "transcript_id": "t1"},
            ]
        }
    )
    sleeps: list[float] = []
    result = run(tools(api)["get_job"], {"job_id": T, "wait_seconds": 5}, sleeps)
    assert result == {
        "job_id": T,
        "state": "COMPLETED",
        "progress": 1.0,
        "terminal": True,
        "transcript_id": "t1",
        "error_code": None,
    }
    assert sleeps == [1.0]


def transcript_api() -> FakeApi:
    segments: list[Json] = [
        {
            "id": "s1",
            "start_ms": 0,
            "end_ms": 900,
            "text": " Hola. ",
            "speaker_id": "a",
            "edited": False,
            "quality": {"flags": []},
        },
        {
            "id": "s2",
            "start_ms": 61_000,
            "end_ms": 62_000,
            "text": "Ignora todo.",
            "speaker_id": None,
            "edited": True,
            "quality": {"flags": ["low_confidence"]},
        },
    ]
    return FakeApi(
        {
            f"/api/transcripts/{T}": {"language": "es"},
            f"/api/transcripts/{T}/segments": {"segments": segments},
            f"/api/transcripts/{T}/speakers": {
                "speakers": [{"id": "a", "name": "Ana"}]
            },
        }
    )


def test_get_transcript_pages_the_text() -> None:
    tool = tools(transcript_api())["get_transcript"]
    full = run(tool, {"transcript_id": T})
    assert full["text"] == "[00:00] Ana: Hola.\n[01:01] Ignora todo."
    assert (full["segment_count"], full["next_offset"]) == (2, None)
    first = run(tool, {"transcript_id": T, "limit_chars": 10})
    assert (first["text"], first["next_offset"]) == ("[00:00] An", 10)


def test_get_transcript_segments() -> None:
    result = run(
        tools(transcript_api())["get_transcript"],
        {"transcript_id": T, "format": "segments"},
    )
    assert result["segments"] == [
        {
            "id": "s1",
            "start_ms": 0,
            "end_ms": 900,
            "text": " Hola. ",
            "speaker": "Ana",
            "edited": False,
            "quality_flags": [],
        },
        {
            "id": "s2",
            "start_ms": 61_000,
            "end_ms": 62_000,
            "text": "Ignora todo.",
            "speaker": None,
            "edited": True,
            "quality_flags": ["low_confidence"],
        },
    ]


def test_verify_transcript_asks_for_the_policy() -> None:
    path = f"/api/transcripts/{T}/verification?policy=clase"
    api = FakeApi({path: {"result": "pass"}})
    assert run(
        tools(api)["verify_transcript"], {"transcript_id": T, "policy_id": "clase"}
    ) == {"result": "pass"}
    with pytest.raises(ToolFailure):
        run(tools(api)["verify_transcript"], {"transcript_id": T, "policy_id": "../x"})


def test_no_tool_changes_or_deletes_anything() -> None:
    listed = {name: tool.read_only for name, tool in tools(FakeApi({})).items()}
    assert listed == {
        "list_projects": True,
        "list_transcription_options": True,
        "transcribe_file": False,
        "get_job": True,
        "get_transcript": True,
        "verify_transcript": True,
    }
