"""Which files transcribe_file may read (ADR-0014, 3.3)."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from voz.interfaces.mcp.http import ToolFailure
from voz.interfaces.mcp.paths import FileGate, RootNotAllowed


@pytest.fixture
def layout(tmp_path: Path) -> tuple[Path, Path, Path]:
    root = tmp_path / "work"
    outside = tmp_path / "other"
    data = tmp_path / "v-data"
    for folder in (root, outside, data):
        folder.mkdir()
    (root / "clase.wav").write_bytes(b"RIFF1234")
    (outside / "private.wav").write_bytes(b"secret")
    return root, outside, data


def code(gate: FileGate, path: str) -> str:
    with pytest.raises(ToolFailure) as failure:
        gate.open(path)
    assert os.sep not in failure.value.message
    return failure.value.code


def test_files_inside_the_root_open_and_others_do_not(
    layout: tuple[Path, Path, Path],
) -> None:
    root, outside, data = layout
    gate = FileGate([str(root)], [data], max_bytes=1024)
    opened = gate.open(str(root / "clase.wav"))
    with opened.file:
        assert (opened.size, opened.name, opened.file.read()) == (
            8,
            "clase.wav",
            b"RIFF1234",
        )
    assert code(gate, str(outside / "private.wav")) == "mcp_path_not_allowed"
    assert (
        code(gate, str(root / ".." / "other" / "private.wav")) == "mcp_path_not_allowed"
    )
    assert code(gate, str(root / "missing.wav")) == "mcp_file_not_found"
    assert code(gate, str(root)) == "mcp_not_a_file"


@pytest.mark.skipif(os.name == "nt", reason="symlinks need privileges on Windows")
def test_a_link_out_of_the_root_is_refused(layout: tuple[Path, Path, Path]) -> None:
    root, outside, data = layout
    (root / "link.wav").symlink_to(outside / "private.wav")
    gate = FileGate([str(root)], [data], max_bytes=1024)
    assert code(gate, str(root / "link.wav")) == "mcp_path_not_allowed"


@pytest.mark.parametrize(
    "path",
    ["\\\\server\\share\\a.wav", "//server/share/a.wav", "a.wav:stream", "C:a:b"],
)
def test_windows_forms_are_refused(layout: tuple[Path, Path, Path], path: str) -> None:
    root, _, data = layout
    assert code(FileGate([str(root)], [data], max_bytes=1024), path) == (
        "mcp_path_not_allowed"
    )


def test_size_and_v_folders(layout: tuple[Path, Path, Path]) -> None:
    root, _, data = layout
    assert code(
        FileGate([str(root)], [data], max_bytes=4), str(root / "clase.wav")
    ) == ("mcp_file_too_large")
    with pytest.raises(RootNotAllowed):
        FileGate([str(root)], [root / "state"], max_bytes=1024)
    with pytest.raises(RootNotAllowed):
        FileGate([str(root.parent)], [data], max_bytes=1024)


def test_home_and_filesystem_root_need_allow_dir(tmp_path: Path) -> None:
    with pytest.raises(RootNotAllowed):
        FileGate.default_roots(tmp_path, tmp_path)
    with pytest.raises(RootNotAllowed):
        FileGate.default_roots(Path(tmp_path.anchor), tmp_path)
    assert FileGate.default_roots(tmp_path, tmp_path / "home") == [
        os.path.realpath(tmp_path)
    ]
