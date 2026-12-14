"""The loopback client: address pinning, headers, errors (ADR-0014, 3.1)."""

from __future__ import annotations

import io
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar

import pytest

from voz.interfaces.mcp.http import LoopbackApi, ToolFailure, UrlNotAllowed


@pytest.mark.parametrize(
    ("url", "addresses"),
    [
        ("https://127.0.0.1:8765", ["127.0.0.1"]),
        ("http://user@127.0.0.1:8765", ["127.0.0.1"]),
        ("http://127.0.0.1:8765/api", ["127.0.0.1"]),
        ("http://evil.example:8765", ["127.0.0.1", "203.0.113.5"]),
        ("http://192.168.1.4:8765", ["192.168.1.4"]),
        ("http://localhost:8765", []),
    ],
)
def test_only_loopback_urls_are_accepted(url: str, addresses: list[str]) -> None:
    with pytest.raises(UrlNotAllowed):
        LoopbackApi(url, resolve=lambda _host, _port: addresses)


def test_mapped_and_v6_loopback_are_accepted() -> None:
    LoopbackApi("http://[::1]:8765", resolve=lambda _h, _p: ["::1"])
    LoopbackApi("http://localhost:8765", resolve=lambda _h, _p: ["::ffff:127.0.0.1"])


class Handler(BaseHTTPRequestHandler):
    seen: ClassVar[list[dict[str, str | bytes]]] = []

    def log_message(self, format: str, *args: object) -> None:
        pass

    def _answer(self, status: int, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        if status == 302:
            self.send_header("Location", "http://example.com/")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        Handler.seen.append(
            {
                "path": self.path,
                "host": self.headers["Host"] or "",
                "auth": self.headers["Authorization"] or "",
            }
        )
        if self.path == "/missing":
            self._answer(
                409,
                {
                    "detail": {
                        "code": "option_not_startable",
                        "message": "No.",
                        "blocking_reasons": ["x"],
                    }
                },
            )
        elif self.path == "/moved":
            self._answer(302, {})
        else:
            self._answer(200, {"ok": True})

    def do_POST(self) -> None:
        length = int(self.headers["Content-Length"])
        Handler.seen.append(
            {
                "path": self.path,
                "body": self.rfile.read(length),
                "name": self.headers["X-Voz-Filename"] or "",
            }
        )
        self._answer(201, {"media_asset_id": "m"})


@pytest.fixture
def port() -> Iterator[int]:
    Handler.seen = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


def test_requests_keep_the_host_name_and_send_the_token(port: int) -> None:
    api = LoopbackApi(
        f"http://localhost:{port}", token="secret", resolve=lambda _h, _p: ["127.0.0.1"]
    )
    assert api.get("/api/projects") == {"ok": True}
    assert Handler.seen[-1] == {
        "path": "/api/projects",
        "host": f"localhost:{port}",
        "auth": "Bearer secret",
    }


def test_uploads_stream_the_body_with_an_encoded_name(port: int) -> None:
    api = LoopbackApi(f"http://127.0.0.1:{port}")
    body = b"RIFF" * 1000
    answer = api.upload(
        "/api/projects/p/media", io.BytesIO(body), len(body), "clase 1 ñ.wav"
    )
    assert answer == {"media_asset_id": "m"}
    assert Handler.seen[-1] == {
        "path": "/api/projects/p/media",
        "body": body,
        "name": "clase%201%20%C3%B1.wav",
    }


def test_errors_keep_the_api_code_and_redirects_are_refused(port: int) -> None:
    api = LoopbackApi(f"http://127.0.0.1:{port}")
    with pytest.raises(ToolFailure) as failure:
        api.get("/missing")
    assert (failure.value.code, failure.value.extra) == (
        "option_not_startable",
        {"blocking_reasons": ["x"], "status": 409},
    )
    with pytest.raises(ToolFailure) as moved:
        api.get("/moved")
    assert moved.value.code == "mcp_redirect_refused"


def test_a_stopped_server_is_reported_plainly() -> None:
    api = LoopbackApi("http://127.0.0.1:9")
    with pytest.raises(ToolFailure) as failure:
        api.get("/api/projects")
    assert failure.value.code == "mcp_server_unreachable"
