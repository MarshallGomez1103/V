"""Static checks for the cached tiny-model CI smoke job in ci.yml."""

from __future__ import annotations

import re
from pathlib import Path

from voz.infrastructure.asr.catalog import faster_whisper_catalog

REPO_ROOT = Path(__file__).resolve().parents[2]
CI_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"
SHA_PIN_RE = re.compile(r"uses:\s+[^@\s]+@([0-9a-f]{40})\b")
ANY_USES_RE = re.compile(r"^\s*(?:-\s*)?uses:\s*(\S+)", re.MULTILINE)
UNSAFE_INTERPOLATION_RE = re.compile(r"\$\{\{\s*(?:github\.event\.|github\.head_ref\b)")


def _tiny_revision() -> str:
    for entry in faster_whisper_catalog():
        if entry.descriptor.model_id == "tiny":
            assert entry.descriptor.revision is not None
            return entry.descriptor.revision
    msg = "pinned tiny model missing from catalog"
    raise AssertionError(msg)


def _job_block(text: str, job_name: str) -> str:
    lines = text.splitlines()
    start: int | None = None
    for idx, line in enumerate(lines):
        if line == f"  {job_name}:":
            start = idx
            break
    assert start is not None, f"job {job_name!r} missing from ci.yml"
    end = len(lines)
    for idx in range(start + 1, len(lines)):
        line = lines[idx]
        if line and not line.startswith(" ") and not line.startswith("#"):
            end = idx
            break
        if re.match(r"^  [a-zA-Z0-9_-]+:\s*$", line):
            end = idx
            break
    return "\n".join(lines[start:end])


def test_ci_workflow_pins_all_actions_and_uses_read_only_permissions() -> None:
    text = CI_WORKFLOW.read_text(encoding="utf-8")
    assert "permissions:\n  contents: read\n" in text
    assert "write-all" not in text

    uses_refs = ANY_USES_RE.findall(text)
    assert uses_refs, "expected at least one uses: reference in ci.yml"
    for ref in uses_refs:
        assert re.fullmatch(r"[^@\s]+@[0-9a-f]{40}", ref), (
            f"action reference must be pinned to a 40-hex SHA: {ref}"
        )

    assert not UNSAFE_INTERPOLATION_RE.search(text), (
        "workflow must not interpolate untrusted event fields directly"
    )


def test_ci_tiny_smoke_job_covers_all_platforms_and_pinned_revision() -> None:
    text = CI_WORKFLOW.read_text(encoding="utf-8")
    tiny_rev = _tiny_revision()
    job = _job_block(text, "asr-tiny-smoke")

    for os_name in ("ubuntu-latest", "windows-latest", "macos-latest"):
        assert os_name in job, f"asr-tiny-smoke missing {os_name}"

    assert "persist-credentials: false" in job
    assert "actions/cache@27d5ce7f107fe9357f9df03efb73ab90386fccae" in job
    assert ".ci-tiny-model" in job
    assert f"voz-tiny-smoke-{tiny_rev}" in job
    assert "tests/integration/application/test_tiny_smoke_opt_in.py" in job
    assert "VOZ_TINY_SMOKE_MODEL_DIR" in job
    assert 'end=""' in job
    assert SHA_PIN_RE.search(job) is not None
