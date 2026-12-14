"""Self-update of a git checkout against a real local ``origin`` repository."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from voz.infrastructure.self_update import GitSelfUpdate, UpdateStatus, checkout_root

GIT = shutil.which("git")
pytestmark = pytest.mark.skipif(GIT is None, reason="git is not installed")


def _git(cwd: Path, *args: str) -> str:
    assert GIT is not None
    result = subprocess.run(
        (GIT, *args),
        cwd=cwd,
        capture_output=True,
        text=True,
        check=True,
        env={
            **os.environ,
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.invalid",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
        },
    )
    return result.stdout.strip()


def _commit(repo: Path, name: str, text: str) -> None:
    (repo / name).write_text(text, encoding="utf-8")
    _git(repo, "add", name)
    _git(repo, "commit", "--quiet", "-m", f"change {name}")


@pytest.fixture
def repos(tmp_path: Path) -> tuple[Path, Path]:
    """A publisher clone that pushes to ``origin`` and the user's checkout."""
    origin = tmp_path / "origin.git"
    _git(tmp_path, "init", "--quiet", "--bare", "--initial-branch=main", str(origin))
    publisher = tmp_path / "publisher"
    _git(tmp_path, "clone", "--quiet", str(origin), str(publisher))
    _git(publisher, "checkout", "--quiet", "-B", "main")
    _commit(publisher, "pyproject.toml", "[project]\nname = 'voz'\n")
    _git(publisher, "push", "--quiet", "origin", "main")
    checkout = tmp_path / "checkout"
    _git(tmp_path, "clone", "--quiet", "--branch", "main", str(origin), str(checkout))
    return publisher, checkout


def _publish(publisher: Path, name: str) -> None:
    _commit(publisher, name, name)
    _git(publisher, "push", "--quiet", "origin", "main")


def test_a_checkout_with_nothing_new_is_up_to_date(repos: tuple[Path, Path]) -> None:
    _, checkout = repos

    assert GitSelfUpdate(checkout).check() == UpdateStatus("up_to_date")


def test_compares_with_the_newest_main_even_if_the_clone_tracks_another_branch(
    tmp_path: Path, repos: tuple[Path, Path]
) -> None:
    publisher, _ = repos
    _git(publisher, "push", "--quiet", "origin", "main:old-feature")
    origin = tmp_path / "origin.git"
    checkout = tmp_path / "single"
    _git(
        tmp_path,
        "clone",
        "--quiet",
        "--single-branch",
        "--branch",
        "old-feature",
        str(origin),
        str(checkout),
    )
    _git(checkout, "checkout", "--quiet", "-b", "main")
    _publish(publisher, "one.txt")
    updater = GitSelfUpdate(checkout)

    assert updater.check() == UpdateStatus("available", behind=1)
    assert updater.apply() == UpdateStatus("updated", behind=1)
    assert (checkout / "one.txt").is_file()


def test_new_commits_on_main_are_available_and_applied_by_fast_forward(
    repos: tuple[Path, Path],
) -> None:
    publisher, checkout = repos
    _publish(publisher, "one.txt")
    _publish(publisher, "two.txt")
    updater = GitSelfUpdate(checkout)

    assert updater.check() == UpdateStatus("available", behind=2)
    assert updater.apply() == UpdateStatus("updated", behind=2)
    assert (checkout / "two.txt").read_text(encoding="utf-8") == "two.txt"
    assert updater.check() == UpdateStatus("up_to_date")


def test_edited_files_block_the_update_and_stay_untouched(
    repos: tuple[Path, Path],
) -> None:
    publisher, checkout = repos
    _publish(publisher, "one.txt")
    (checkout / "pyproject.toml").write_text("mine", encoding="utf-8")
    updater = GitSelfUpdate(checkout)

    assert updater.apply() == UpdateStatus("blocked", behind=1, reason="local_changes")
    assert (checkout / "pyproject.toml").read_text(encoding="utf-8") == "mine"
    assert not (checkout / "one.txt").exists()


def test_untracked_files_do_not_block_the_update(repos: tuple[Path, Path]) -> None:
    publisher, checkout = repos
    _publish(publisher, "one.txt")
    (checkout / "notes.txt").write_text("scratch", encoding="utf-8")

    assert GitSelfUpdate(checkout).apply() == UpdateStatus("updated", behind=1)


def test_local_commits_or_another_branch_are_never_rewritten(
    repos: tuple[Path, Path],
) -> None:
    publisher, checkout = repos
    _publish(publisher, "one.txt")
    _commit(checkout, "local.txt", "local")
    assert GitSelfUpdate(checkout).apply() == UpdateStatus(
        "blocked", behind=1, reason="local_commits"
    )

    _git(checkout, "checkout", "--quiet", "-b", "experiment")
    assert GitSelfUpdate(checkout).apply() == UpdateStatus(
        "blocked", behind=1, reason="not_on_main"
    )


def test_an_unreachable_origin_is_reported_without_raising(
    repos: tuple[Path, Path], tmp_path: Path
) -> None:
    _, checkout = repos
    # Renaming works on Windows too, where git leaves its objects read-only.
    (tmp_path / "origin.git").rename(tmp_path / "moved.git")

    assert GitSelfUpdate(checkout).check() == UpdateStatus(
        "unavailable", reason="fetch_failed"
    )


def test_a_folder_that_is_not_a_checkout_is_unavailable(tmp_path: Path) -> None:
    assert GitSelfUpdate(tmp_path).check() == UpdateStatus(
        "unavailable", reason="not_a_checkout"
    )


def test_missing_git_binary_is_reported(tmp_path: Path) -> None:
    updater = GitSelfUpdate(tmp_path)
    updater._git = None  # pyright: ignore[reportPrivateUsage]

    assert updater.check() == UpdateStatus("unavailable", reason="git_missing")


def test_the_default_root_is_this_source_tree() -> None:
    assert (checkout_root() / "src" / "voz" / "__init__.py").is_file()
