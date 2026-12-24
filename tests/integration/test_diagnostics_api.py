"""Integration tests for the redacted diagnostic bundle download endpoint."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import cast

import httpx
from fastapi.testclient import TestClient

from voz.bootstrap import create_app
from voz.infrastructure.paths import VozPaths


def test_diagnostics_bundle_returns_redacted_zip_without_host_paths(
    tmp_path: Path,
) -> None:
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
        response = client.get("/api/diagnostics/bundle")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert (
        response.headers["content-disposition"]
        == 'attachment; filename="voz-diagnostics.zip"'
    )
    assert response.headers["x-content-type-options"] == "nosniff"

    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        names = set(archive.namelist())
        assert names == {"README.txt", "database.json", "doctor.json", "versions.json"}
        combined = "\n".join(archive.read(name).decode("utf-8") for name in names)
        assert str(Path.home()) not in combined
        assert str(tmp_path) not in combined
