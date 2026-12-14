"""Policy format ``v.transcript-policy/1`` and its validator (ADR-0014, 4.2).

The set of checks is closed: a policy picks checks V implements and sets their
parameters. Validation walks a table of parameter specs, so the documented
format and the validator cannot drift.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final, cast

SCHEMA: Final = "v.transcript-policy/1"
DEFAULT_POLICY_ID: Final = "default"
MAX_RULES: Final = 50
MAX_POLICY_BYTES: Final = 64 * 1024
POLICY_ID: Final = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
SEVERITIES: Final = ("info", "warn", "fail")
QUALITY_FLAGS: Final = (
    "repetition",
    "silence_hallucination",
    "out_of_bounds",
    "low_confidence",
)
_MAX_TEXT: Final = 200


@dataclass(frozen=True, slots=True)
class Param:
    kind: str  # int | float | bool | flags
    default: int | float | bool | tuple[str, ...]
    minimum: float | None = None
    maximum: float | None = None


CHECKS: Final[Mapping[str, Mapping[str, Param]]] = {
    "gap_without_text": {
        "max_gap_ms": Param("int", 30_000, 1, 86_400_000),
        "include_edges": Param("bool", True),
    },
    "low_confidence_share": {
        "max_share": Param("float", 0.2, 0, 1),
        "min_words": Param("int", 50, 0, 1_000_000),
    },
    "flagged_segments": {
        "flags": Param("flags", QUALITY_FLAGS),
        "max_count": Param("int", 0, 0, 1_000_000),
    },
    "repeated_segments": {
        "max_consecutive": Param("int", 3, 1, 10_000),
        "min_chars": Param("int", 3, 0, 10_000),
    },
    "speaker_turn_flip": {
        "min_turn_ms": Param("int", 1_000, 0, 600_000),
        "max_overlap_ms": Param("int", 200, 0, 600_000),
    },
    "speaker_count": {
        "min": Param("int", 1, 0, 1_000),
        "max": Param("int", 8, 0, 1_000),
    },
    "language_mismatch": {},
    # Accepted so a policy can name it; it needs a model and is not run here
    # (ADR-0014 section 7), so reports list it in ``checks.skipped``.
    "llm_review": {},
}


@dataclass(frozen=True, slots=True)
class Rule:
    id: str
    check: str
    severity: str
    params: Mapping[str, int | float | bool | tuple[str, ...]] = field(
        default_factory=dict[str, int | float | bool | tuple[str, ...]]
    )


@dataclass(frozen=True, slots=True)
class Policy:
    id: str
    version: int
    name: str
    description: str
    rules: tuple[Rule, ...]

    def to_json(self) -> dict[str, object]:
        return {
            "schema": SCHEMA,
            "id": self.id,
            "version": self.version,
            "name": self.name,
            "description": self.description,
            "rules": [
                {
                    "id": rule.id,
                    "check": rule.check,
                    "severity": rule.severity,
                    "params": {
                        key: list(value) if isinstance(value, tuple) else value
                        for key, value in rule.params.items()
                    },
                }
                for rule in self.rules
            ],
        }

    def sha256(self) -> str:
        """Digest of the canonical JSON text: names the exact policy in a report."""
        text = json.dumps(self.to_json(), sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class PolicyError:
    path: str
    """JSON Pointer into the submitted policy."""
    code: str


class PolicyInvalid(ValueError):
    def __init__(self, errors: tuple[PolicyError, ...]) -> None:
        self.errors = errors
        super().__init__("policy_invalid")


def _text(value: object, path: str, errors: list[PolicyError]) -> str:
    if not isinstance(value, str) or len(value) > _MAX_TEXT:
        errors.append(PolicyError(path, "text_invalid"))
        return ""
    return value


def _param(
    spec: Param, value: object, path: str, errors: list[PolicyError]
) -> int | float | bool | tuple[str, ...] | None:
    if spec.kind == "bool":
        if type(value) is bool:
            return value
    elif spec.kind == "int":
        if type(value) is int:
            return _bounded(spec, value, path, errors)
    elif spec.kind == "float":
        if type(value) in (int, float):
            return _bounded(spec, float(cast(float, value)), path, errors)
    elif isinstance(value, list):
        flags: list[str] = []
        for index, item in enumerate(cast(list[object], value)):
            if not isinstance(item, str) or item not in QUALITY_FLAGS or item in flags:
                errors.append(PolicyError(f"{path}/{index}", "flag_invalid"))
                return None
            flags.append(item)
        return tuple(flags)
    errors.append(PolicyError(path, "type_invalid"))
    return None


def _bounded(
    spec: Param, value: float, path: str, errors: list[PolicyError]
) -> int | float | None:
    if (spec.minimum is not None and value < spec.minimum) or (
        spec.maximum is not None and value > spec.maximum
    ):
        errors.append(PolicyError(path, "out_of_range"))
        return None
    return value


def _rule(
    raw: object, path: str, seen: set[str], errors: list[PolicyError]
) -> Rule | None:
    if not isinstance(raw, dict):
        errors.append(PolicyError(path, "type_invalid"))
        return None
    item = {str(key): value for key, value in cast(dict[object, object], raw).items()}
    for key in item.keys() - {"id", "check", "severity", "params"}:
        errors.append(PolicyError(f"{path}/{key}", "unknown_key"))
    rule_id = item.get("id")
    if not isinstance(rule_id, str) or POLICY_ID.fullmatch(rule_id) is None:
        errors.append(PolicyError(f"{path}/id", "id_invalid"))
        rule_id = ""
    elif rule_id in seen:
        errors.append(PolicyError(f"{path}/id", "id_duplicate"))
    seen.add(rule_id)
    check = item.get("check")
    if not isinstance(check, str) or check not in CHECKS:
        errors.append(PolicyError(f"{path}/check", "check_unknown"))
        return None
    severity = item.get("severity")
    if severity not in SEVERITIES:
        errors.append(PolicyError(f"{path}/severity", "severity_invalid"))
    raw_params = item.get("params", {})
    if not isinstance(raw_params, dict):
        errors.append(PolicyError(f"{path}/params", "type_invalid"))
        return None
    specs = CHECKS[check]
    given = {str(k): v for k, v in cast(dict[object, object], raw_params).items()}
    params: dict[str, int | float | bool | tuple[str, ...]] = {}
    for key in given.keys() - specs.keys():
        errors.append(PolicyError(f"{path}/params/{key}", "unknown_key"))
    for key, spec in specs.items():
        if key in given:
            value = _param(spec, given[key], f"{path}/params/{key}", errors)
            if value is not None:
                params[key] = value
        else:
            params[key] = spec.default
    low, high = params.get("min", 0), params.get("max", 0)
    if check == "speaker_count" and cast(int, low) > cast(int, high):
        errors.append(PolicyError(f"{path}/params/min", "out_of_range"))
    return Rule(rule_id, check, str(severity), params)


def parse_policy(raw: object, *, expected_id: str | None = None) -> Policy:
    """Validate ``raw`` (decoded JSON) or raise ``PolicyInvalid`` with every error."""
    errors: list[PolicyError] = []
    if not isinstance(raw, dict):
        raise PolicyInvalid((PolicyError("", "type_invalid"),))
    document = {
        str(key): value for key, value in cast(dict[object, object], raw).items()
    }
    allowed = {"schema", "id", "version", "name", "description", "rules"}
    for key in document.keys() - allowed:
        errors.append(PolicyError(f"/{key}", "unknown_key"))
    if document.get("schema") != SCHEMA:
        errors.append(PolicyError("/schema", "schema_unknown"))
    policy_id = document.get("id")
    if not isinstance(policy_id, str) or POLICY_ID.fullmatch(policy_id) is None:
        errors.append(PolicyError("/id", "id_invalid"))
        policy_id = ""
    elif expected_id is not None and policy_id != expected_id:
        errors.append(PolicyError("/id", "id_mismatch"))
    version = document.get("version")
    if type(version) is not int or version < 1:
        errors.append(PolicyError("/version", "type_invalid"))
        version = 0
    name = _text(document.get("name", ""), "/name", errors)
    description = _text(document.get("description", ""), "/description", errors)
    raw_rules = document.get("rules")
    rules_raw = cast(list[object], raw_rules) if isinstance(raw_rules, list) else []
    rules: list[Rule] = []
    if not rules_raw:
        errors.append(PolicyError("/rules", "rules_invalid"))
    elif len(rules_raw) > MAX_RULES:
        errors.append(PolicyError("/rules", "too_many_rules"))
    else:
        seen: set[str] = set()
        for index, item in enumerate(rules_raw):
            rule = _rule(item, f"/rules/{index}", seen, errors)
            if rule is not None:
                rules.append(rule)
    if errors:
        raise PolicyInvalid(tuple(errors))
    return Policy(policy_id, version, name, description, tuple(rules))


def parse_policy_text(text: str, *, expected_id: str | None = None) -> Policy:
    if len(text.encode("utf-8")) > MAX_POLICY_BYTES:
        raise PolicyInvalid((PolicyError("", "too_large"),))
    try:
        raw: object = json.loads(text)
    except ValueError:
        raise PolicyInvalid((PolicyError("", "json_invalid"),)) from None
    return parse_policy(raw, expected_id=expected_id)


def _default_rule(rule_id: str, check: str) -> Rule:
    return Rule(
        rule_id,
        check,
        "warn",
        {key: spec.default for key, spec in CHECKS[check].items()},
    )


DEFAULT_POLICY: Final = Policy(
    id=DEFAULT_POLICY_ID,
    version=1,
    name="Default",
    description="Conservative warnings that need no setup.",
    rules=(
        _default_rule("long-gap", "gap_without_text"),
        _default_rule("doubtful-speech", "low_confidence_share"),
        _default_rule("loops", "repeated_segments"),
        _default_rule("quick-turns", "speaker_turn_flip"),
        _default_rule("speakers", "speaker_count"),
        _default_rule("language", "language_mismatch"),
    ),
)
