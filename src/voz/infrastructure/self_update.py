"""Update a git checkout of V to the newest ``main`` with a fast-forward pull.

V usually runs from a clone (the launchers call ``uv run`` inside it), so the
newest version is whatever ``origin/main`` holds. Only a clean checkout on
``main`` that is strictly behind ``origin/main`` is updated; anything else is
reported and left untouched. Dependencies and the database follow on the next
start: ``uv run`` syncs the environment and the app migrates on startup.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

UpdateState = Literal["unavailable", "up_to_date", "available", "blocked", "updated"]

BRANCH = "main"
REMOTE = "origin"
GIT_TIMEOUT_S = 60.0

Runner = Callable[..., subprocess.CompletedProcess[str]]


@dataclass(frozen=True, slots=True)
class UpdateStatus:
    """What the update check found; ``reason`` is a stable code, never a path."""

    state: UpdateState
    behind: int = 0
    reason: str | None = None


def checkout_root() -> Path:
    """The repository root when V runs from its source tree (src/voz/..)."""
    return Path(__file__).resolve().parents[3]


class GitSelfUpdate:
    """Check for and apply fast-forward updates of the checkout at ``root``."""

    def __init__(
        self,
        root: Path | None = None,
        *,
        git: str | None = None,
        run: Runner = subprocess.run,
    ) -> None:
        self._root = checkout_root() if root is None else root
        self._git = shutil.which("git") if git is None else git
        self._run = run

    def check(self) -> UpdateStatus:
        problem = self._unavailable()
        if problem is not None:
            return problem
        if not self._fetch():
            return UpdateStatus("unavailable", reason="fetch_failed")
        return self._compare()

    def apply(self) -> UpdateStatus:
        status = self.check()
        if status.state != "available":
            return status
        merged = self._git_call("merge", "--ff-only", "--quiet", f"{REMOTE}/{BRANCH}")
        if merged is None or merged.returncode != 0:
            return UpdateStatus("blocked", behind=status.behind, reason="merge_failed")
        return UpdateStatus("updated", behind=status.behind)

    def _unavailable(self) -> UpdateStatus | None:
        if self._git is None:
            return UpdateStatus("unavailable", reason="git_missing")
        if (
            not (self._root / ".git").exists()
            or not (self._root / "pyproject.toml").is_file()
        ):
            return UpdateStatus("unavailable", reason="not_a_checkout")
        return None

    def _fetch(self) -> bool:
        # An explicit refspec updates ``origin/main`` even when the clone only
        # tracks another branch (``--single-branch`` or an old feature branch);
        # a bare ``fetch origin main`` would leave it stale or missing.
        refspec = f"+refs/heads/{BRANCH}:refs/remotes/{REMOTE}/{BRANCH}"
        fetched = self._git_call("fetch", "--quiet", REMOTE, refspec)
        return fetched is not None and fetched.returncode == 0

    def _compare(self) -> UpdateStatus:
        branch = self._git_output("rev-parse", "--abbrev-ref", "HEAD")
        counts = self._git_output(
            "rev-list", "--left-right", "--count", f"HEAD...{REMOTE}/{BRANCH}"
        )
        if branch is None or counts is None:
            return UpdateStatus("unavailable", reason="git_failed")
        ahead_text, _, behind_text = counts.partition("\t")
        try:
            ahead, behind = int(ahead_text), int(behind_text)
        except ValueError:
            return UpdateStatus("unavailable", reason="git_failed")
        if behind == 0:
            return UpdateStatus("up_to_date")
        if branch != BRANCH:
            return UpdateStatus("blocked", behind=behind, reason="not_on_main")
        if ahead > 0:
            return UpdateStatus("blocked", behind=behind, reason="local_commits")
        changes = self._git_output("status", "--porcelain", "--untracked-files=no")
        if changes is None:
            return UpdateStatus("unavailable", reason="git_failed")
        if changes:
            return UpdateStatus("blocked", behind=behind, reason="local_changes")
        return UpdateStatus("available", behind=behind)

    def _git_output(self, *args: str) -> str | None:
        result = self._git_call(*args)
        if result is None or result.returncode != 0:
            return None
        return result.stdout.strip()

    def _git_call(self, *args: str) -> subprocess.CompletedProcess[str] | None:
        assert self._git is not None
        command: Sequence[str] = (self._git, "-C", str(self._root), *args)
        # No prompt can ever block the server: a remote that wants credentials fails.
        env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
        try:
            return self._run(
                command,
                capture_output=True,
                text=True,
                timeout=GIT_TIMEOUT_S,
                env=env,
                check=False,
                stdin=subprocess.DEVNULL,
            )
        except (OSError, subprocess.SubprocessError):
            return None


__all__ = ["GitSelfUpdate", "UpdateState", "UpdateStatus", "checkout_root"]
