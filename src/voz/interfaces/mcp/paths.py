"""Which local files ``transcribe_file`` may read (ADR-0014, 3.3).

A path must resolve, symbolic links followed, inside an allowed root and
outside V's own directories. The file is then opened and checked to be the same
regular file, so a swap between the check and the open is caught. No message
names an absolute path.
"""

from __future__ import annotations

import os
import re
import stat
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Final

from voz.interfaces.mcp.http import ToolFailure

_DRIVE: Final = re.compile(r"^[A-Za-z]:")


class RootNotAllowed(ValueError):
    """An ``--allow-dir`` root, or the default one, cannot be used."""


def _windows_form(path: str) -> bool:
    """UNC and device prefixes, and alternate data streams (``a:b`` after a drive)."""
    if path.startswith(("\\\\", "//")):
        return True
    return ":" in _DRIVE.sub("", path, count=1)


def _real(path: str) -> str:
    return os.path.normcase(os.path.realpath(path))


def _inside(path: str, root: str) -> bool:
    try:
        return os.path.commonpath([path, root]) == root
    except ValueError:
        return False


@dataclass(frozen=True, slots=True)
class OpenedFile:
    file: BinaryIO
    size: int
    name: str


class FileGate:
    """Opens files for upload, only inside the allowed roots."""

    def __init__(
        self, roots: Sequence[str], protected: Sequence[Path], max_bytes: int
    ) -> None:
        if not roots:
            raise RootNotAllowed("at least one allowed directory is needed")
        self._protected = tuple(_real(str(item)) for item in protected)
        checked: list[str] = []
        for root in roots:
            if _windows_form(root):
                raise RootNotAllowed("an allowed directory uses a refused path form")
            real = _real(root)
            if not os.path.isdir(real):
                raise RootNotAllowed("an allowed directory does not exist")
            if any(
                _inside(real, item) or _inside(item, real) for item in self._protected
            ):
                raise RootNotAllowed(
                    "an allowed directory overlaps V's own data, config, cache or "
                    "state directory"
                )
            checked.append(real)
        self._roots = tuple(checked)
        self._max_bytes = max_bytes

    @staticmethod
    def default_roots(cwd: Path, home: Path) -> list[str]:
        """The working directory, unless it is the home folder or a filesystem root."""
        real = Path(os.path.realpath(cwd))
        if real == Path(os.path.realpath(home)) or real.parent == real:
            raise RootNotAllowed(
                "run v mcp from a project folder or pass --allow-dir; the home "
                "folder and a filesystem root are refused"
            )
        return [str(real)]

    def open(self, path: str) -> OpenedFile:
        refused = ToolFailure(
            "mcp_path_not_allowed",
            "The file is outside the folders this server may read.",
        )
        if not path or "\x00" in path or _windows_form(path):
            raise refused
        real = _real(os.path.expanduser(path))
        if not any(_inside(real, root) for root in self._roots) or any(
            _inside(real, item) for item in self._protected
        ):
            raise refused
        try:
            before = os.stat(real)
        except FileNotFoundError:
            raise ToolFailure(
                "mcp_file_not_found", "The file does not exist."
            ) from None
        except OSError:
            raise refused from None
        if not stat.S_ISREG(before.st_mode):
            raise ToolFailure("mcp_not_a_file", "The path is not a regular file.")
        try:
            descriptor = os.open(real, os.O_RDONLY | getattr(os, "O_BINARY", 0))
        except OSError:
            raise refused from None
        file = os.fdopen(descriptor, "rb")
        opened = os.fstat(file.fileno())
        if not stat.S_ISREG(opened.st_mode) or (opened.st_dev, opened.st_ino) != (
            before.st_dev,
            before.st_ino,
        ):
            file.close()
            raise refused
        if opened.st_size > self._max_bytes:
            file.close()
            raise ToolFailure(
                "mcp_file_too_large", "The file is larger than V accepts for upload."
            )
        return OpenedFile(file, opened.st_size, os.path.basename(real))
