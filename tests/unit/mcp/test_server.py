"""JSON-RPC over stdio (ADR-0014, section 2)."""

from __future__ import annotations

import io
import json
from typing import Any, cast

from voz.interfaces.mcp.http import ToolFailure
from voz.interfaces.mcp.server import PROTOCOL_VERSION, McpServer
from voz.interfaces.mcp.tools import UNTRUSTED_MARKER, Context, Json, Tool


def echo(arguments: Json, _: Context) -> Json:
    if arguments.get("fail"):
        raise ToolFailure("transcript_not_found", "No such transcript.", status=404)
    return {"text": "hola"}


TOOL = Tool(
    "get_transcript",
    "Read.",
    {
        "type": "object",
        "properties": {"fail": {"type": "boolean"}},
        "required": [],
        "additionalProperties": False,
    },
    True,
    echo,
    carries_transcript=True,
)


def call(server: McpServer, method: str, params: object = None, id_: object = 1) -> Any:
    message: Json = {"jsonrpc": "2.0", "id": id_, "method": method}
    if params is not None:
        message["params"] = params
    return server.handle(message)


def test_handshake_and_listing() -> None:
    server = McpServer({"get_transcript": TOOL})
    result = call(server, "initialize", {"protocolVersion": "2026-07-28"})["result"]
    assert result["protocolVersion"] == PROTOCOL_VERSION
    assert result["capabilities"] == {"tools": {"listChanged": False}}
    assert (
        server.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None
    )
    assert call(server, "ping") == {"jsonrpc": "2.0", "id": 1, "result": {}}
    tools = call(server, "tools/list")["result"]["tools"]
    assert [tool["name"] for tool in tools] == ["get_transcript"]
    assert tools[0]["annotations"]["readOnlyHint"] is True


def test_protocol_errors() -> None:
    server = McpServer({"get_transcript": TOOL})
    assert call(server, "resources/list")["error"]["code"] == -32601
    unknown = call(server, "tools/call", {"name": "delete_everything"})
    assert unknown["error"]["code"] == -32602
    assert cast(Any, server.handle([1]))["error"]["code"] == -32600


def test_results_mark_transcript_text_and_failures_are_tool_errors() -> None:
    server = McpServer({"get_transcript": TOOL})
    ok = call(server, "tools/call", {"name": "get_transcript", "arguments": {}})[
        "result"
    ]
    assert ok["isError"] is False
    assert ok["structuredContent"] == {"text": "hola"}
    assert ok["content"][0]["text"] == UNTRUSTED_MARKER + '\n{"text": "hola"}'
    failed = call(
        server, "tools/call", {"name": "get_transcript", "arguments": {"fail": True}}
    )["result"]
    assert failed["isError"] is True
    assert failed["structuredContent"] == {
        "code": "transcript_not_found",
        "message": "No such transcript.",
        "status": 404,
    }
    bad = call(server, "tools/call", {"name": "get_transcript", "arguments": {"x": 1}})
    assert bad["result"]["structuredContent"]["code"] == "mcp_arguments_invalid"


def test_serve_reads_lines_until_stdin_closes() -> None:
    lines = [
        "not json",
        json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"}),
        json.dumps(
            {
                "jsonrpc": "2.0",
                "method": "notifications/cancelled",
                "params": {"requestId": 8},
            }
        ),
        json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {"name": "get_transcript", "arguments": {}},
            }
        ),
    ]
    stdout = io.StringIO()
    McpServer({"get_transcript": TOOL}).serve(
        io.StringIO("\n".join(lines) + "\n"), stdout
    )
    answers = [json.loads(line) for line in stdout.getvalue().splitlines()]
    assert answers == [
        {
            "jsonrpc": "2.0",
            "id": None,
            "error": {"code": -32700, "message": "Parse error"},
        },
        {"jsonrpc": "2.0", "id": 7, "result": {}},
    ]
