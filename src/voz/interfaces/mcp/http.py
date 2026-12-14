"""HTTP client of a running V, pinned to loopback addresses (ADR-0014, 3.1).

The host is resolved once, at startup; every address must be loopback and the
client then connects to that literal address while sending the original
``Host`` header, so a name that later resolves elsewhere cannot redirect it.
``http.client`` follows no redirects and uses no proxy.
"""

from __future__ import annotations

import http.client
import ipaddress
import json
import socket
from collections.abc import Callable, Mapping
from typing import BinaryIO, Final, cast
from urllib.parse import quote, urlsplit

DEFAULT_URL: Final = "http://127.0.0.1:8765"
REQUEST_TIMEOUT_SECONDS: Final = 30.0
UPLOAD_TIMEOUT_SECONDS: Final = 600.0
MAX_RESPONSE_BYTES: Final = 16 * 1024 * 1024
_CHUNK: Final = 1024 * 1024

Resolver = Callable[[str, int], list[str]]


class ToolFailure(Exception):
    """A tool ran and failed; ``code`` is stable and safe to show."""

    def __init__(self, code: str, message: str, **extra: object) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra


class UrlNotAllowed(ValueError):
    """``--url`` is not plain HTTP on a loopback address."""


def _open_connection(
    host: str, port: int, timeout: float
) -> http.client.HTTPConnection:
    return http.client.HTTPConnection(host, port, timeout=timeout)


def _resolve(host: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


def _is_loopback(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped.is_loopback
    return ip.is_loopback


class LoopbackApi:
    """JSON requests to V's ``/api`` at one pinned loopback address."""

    def __init__(
        self,
        url: str = DEFAULT_URL,
        *,
        token: str | None = None,
        resolve: Resolver = _resolve,
        connect: Callable[[str, int, float], http.client.HTTPConnection] | None = None,
    ) -> None:
        parts = urlsplit(url)
        if (
            parts.scheme != "http"
            or not parts.hostname
            or parts.username is not None
            or parts.password is not None
            or parts.path not in {"", "/"}
            or parts.query
            or parts.fragment
        ):
            raise UrlNotAllowed("--url must be http://<loopback host>:<port>")
        try:
            port = parts.port or 80
        except ValueError:
            raise UrlNotAllowed("--url has an invalid port") from None
        try:
            addresses = resolve(parts.hostname, port)
        except OSError:
            raise UrlNotAllowed("--url names a host that does not resolve") from None
        if not addresses or not all(_is_loopback(item) for item in addresses):
            raise UrlNotAllowed("--url must resolve to loopback addresses only")
        self._address = addresses[0]
        self._port = port
        self._host_header = parts.netloc
        self._token = token
        self._connect = connect or _open_connection

    def get(self, path: str) -> object:
        return self._send("GET", path)

    def post(self, path: str, body: Mapping[str, object]) -> object:
        data = json.dumps(body).encode("utf-8")
        return self._send(
            "POST", path, data=data, headers={"Content-Type": "application/json"}
        )

    def upload(self, path: str, file: BinaryIO, size: int, filename: str) -> object:
        return self._send(
            "POST",
            path,
            data=file,
            size=size,
            headers={
                "Content-Type": "application/octet-stream",
                "X-Voz-Filename": quote(filename, safe=""),
            },
            timeout=UPLOAD_TIMEOUT_SECONDS,
        )

    def _send(
        self,
        method: str,
        path: str,
        *,
        data: bytes | BinaryIO | None = None,
        size: int | None = None,
        headers: Mapping[str, str] | None = None,
        timeout: float = REQUEST_TIMEOUT_SECONDS,
    ) -> object:
        connection = self._connect(self._address, self._port, timeout)
        try:
            connection.putrequest(
                method, path, skip_host=True, skip_accept_encoding=True
            )
            connection.putheader("Host", self._host_header)
            connection.putheader("Accept", "application/json")
            if self._token is not None:
                connection.putheader("Authorization", f"Bearer {self._token}")
            for name, value in (headers or {}).items():
                connection.putheader(name, value)
            length = len(data) if isinstance(data, bytes) else size
            if data is not None:
                connection.putheader("Content-Length", str(length))
            connection.endheaders()
            if isinstance(data, bytes):
                connection.send(data)
            elif data is not None:
                while chunk := data.read(_CHUNK):
                    connection.send(chunk)
            response = connection.getresponse()
            body = response.read(MAX_RESPONSE_BYTES + 1)
            status = response.status
        except OSError:
            raise ToolFailure(
                "mcp_server_unreachable",
                "V is not answering at this address. Start V first, then try again.",
            ) from None
        except http.client.HTTPException:
            raise ToolFailure(
                "mcp_server_unreachable", "V gave an incomplete HTTP answer."
            ) from None
        finally:
            connection.close()
        if len(body) > MAX_RESPONSE_BYTES:
            raise ToolFailure("mcp_response_too_large", "V's answer was too large.")
        if 300 <= status < 400:
            raise ToolFailure("mcp_redirect_refused", "V answered with a redirect.")
        payload: object = None
        if body:
            try:
                payload = cast(object, json.loads(body))
            except ValueError:
                payload = None
        if status >= 400:
            raise _failure(status, payload)
        return payload


def _failure(status: int, payload: object) -> ToolFailure:
    detail = (
        cast(dict[str, object], payload).get("detail")
        if isinstance(payload, dict)
        else None
    )
    if isinstance(detail, dict):
        fields = cast(dict[str, object], detail)
        code = fields.get("code")
        message = fields.get("message")
        extra = {
            key: value
            for key, value in fields.items()
            if key not in {"code", "message"}
        }
        if isinstance(code, str):
            return ToolFailure(
                code,
                message if isinstance(message, str) else "V refused the request.",
                **{**extra, "status": status},
            )
    return ToolFailure(f"http_{status}", "V refused the request.", status=status)
