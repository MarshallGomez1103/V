"""User verification policies as JSON files in ``<config>/policies`` (ADR-0014).

One file per policy, written atomically with private permissions. A file that
does not parse or validate is skipped, never guessed. Paths are never returned.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

from voz.application.verification.policy import (
    POLICY_ID,
    Policy,
    PolicyInvalid,
    parse_policy_text,
)
from voz.infrastructure.secrets import (
    InsecureFileError,
    read_private_text,
    write_private_text,
)

_LOG = logging.getLogger(__name__)
POLICIES_DIRNAME = "policies"


class FilePolicyStore:
    def __init__(self, config_dir: Path) -> None:
        self._root = config_dir / POLICIES_DIRNAME

    def _path(self, policy_id: str) -> Path:
        if POLICY_ID.fullmatch(policy_id) is None:
            raise ValueError("policy_id must be a safe identifier")
        return self._root / f"{policy_id}.json"

    def _read(self, path: Path) -> Policy | None:
        try:
            text = read_private_text(path)
            if text is None:
                return None
            return parse_policy_text(text, expected_id=path.stem)
        except (OSError, UnicodeDecodeError, InsecureFileError, PolicyInvalid):
            _LOG.warning("skipping an unreadable verification policy")
            return None

    def list(self) -> list[Policy]:
        if not self._root.is_dir():
            return []
        found: list[Policy] = []
        for path in sorted(self._root.glob("*.json")):
            if POLICY_ID.fullmatch(path.stem) is None:
                continue
            policy = self._read(path)
            if policy is not None:
                found.append(policy)
        return found

    def get(self, policy_id: str) -> Policy | None:
        if POLICY_ID.fullmatch(policy_id) is None:
            return None
        return self._read(self._path(policy_id))

    def save(self, policy: Policy) -> None:
        body = json.dumps(policy.to_json(), indent=2, ensure_ascii=False) + "\n"
        write_private_text(self._path(policy.id), body)

    def delete(self, policy_id: str) -> bool:
        if POLICY_ID.fullmatch(policy_id) is None:
            return False
        try:
            self._path(policy_id).unlink()
        except FileNotFoundError:
            return False
        return True
