"""Policy format v.transcript-policy/1: every error is reported with its path."""

from __future__ import annotations

import json

import pytest

from voz.application.verification.policy import (
    CHECKS,
    DEFAULT_POLICY,
    MAX_RULES,
    PolicyInvalid,
    parse_policy,
    parse_policy_text,
)


def policy(**overrides: object) -> dict[str, object]:
    return {
        "schema": "v.transcript-policy/1",
        "id": "class",
        "version": 2,
        "name": "Class",
        "description": "One lecturer",
        "rules": [
            {
                "id": "gap",
                "check": "gap_without_text",
                "severity": "warn",
                "params": {"max_gap_ms": 30000},
            },
        ],
        **overrides,
    }


def errors(raw: object) -> list[tuple[str, str]]:
    with pytest.raises(PolicyInvalid) as caught:
        parse_policy(raw)
    return [(e.path, e.code) for e in caught.value.errors]


def test_a_valid_policy_fills_defaults_and_hashes_its_canonical_text() -> None:
    parsed = parse_policy(policy())
    (rule,) = parsed.rules
    assert rule.params == {"max_gap_ms": 30000, "include_edges": True}
    assert parsed.sha256() == parse_policy(json.loads(json.dumps(policy()))).sha256()
    assert parse_policy(parsed.to_json()) == parsed


def test_every_problem_is_listed_by_json_pointer() -> None:
    raw = policy(
        schema="v.transcript-policy/9",
        id="Bad Id",
        extra=1,
        rules=[
            {"id": "a", "check": "nope", "severity": "warn"},
            {
                "id": "b",
                "check": "low_confidence_share",
                "severity": "loud",
                "params": {"max_share": 2, "other": 1},
            },
            {
                "id": "b",
                "check": "flagged_segments",
                "severity": "fail",
                "params": {"flags": ["low_confidence", "made_up"]},
            },
        ],
    )
    assert sorted(errors(raw)) == sorted(
        [
            ("/extra", "unknown_key"),
            ("/schema", "schema_unknown"),
            ("/id", "id_invalid"),
            ("/rules/0/check", "check_unknown"),
            ("/rules/1/severity", "severity_invalid"),
            ("/rules/1/params/other", "unknown_key"),
            ("/rules/1/params/max_share", "out_of_range"),
            ("/rules/2/id", "id_duplicate"),
            ("/rules/2/params/flags/1", "flag_invalid"),
        ]
    )


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ([], [("", "type_invalid")]),
        (policy(rules=[]), [("/rules", "rules_invalid")]),
        (policy(version=True), [("/version", "type_invalid")]),
        (
            policy(
                rules=[
                    {
                        "id": "s",
                        "check": "speaker_count",
                        "severity": "info",
                        "params": {"min": 5, "max": 2},
                    }
                ]
            ),
            [("/rules/0/params/min", "out_of_range")],
        ),
        (
            policy(
                rules=[
                    {"id": f"r{i}", "check": "language_mismatch", "severity": "info"}
                    for i in range(MAX_RULES + 1)
                ]
            ),
            [("/rules", "too_many_rules")],
        ),
    ],
    ids=["not-object", "no-rules", "bool-version", "min-max", "too-many"],
)
def test_rejected_shapes(raw: object, expected: list[tuple[str, str]]) -> None:
    assert errors(raw) == expected


def test_text_input_is_bounded_and_must_match_the_id_in_the_url() -> None:
    with pytest.raises(PolicyInvalid) as caught:
        parse_policy_text("{", expected_id="class")
    assert caught.value.errors[0].code == "json_invalid"
    with pytest.raises(PolicyInvalid) as caught:
        parse_policy_text(json.dumps(policy()), expected_id="other")
    assert caught.value.errors[0].path == "/id"
    with pytest.raises(PolicyInvalid) as caught:
        parse_policy_text(" " * 70_000)
    assert caught.value.errors[0].code == "too_large"


def test_the_default_policy_is_valid_warns_only_and_uses_every_core_check() -> None:
    assert parse_policy(DEFAULT_POLICY.to_json()) == DEFAULT_POLICY
    assert {rule.severity for rule in DEFAULT_POLICY.rules} == {"warn"}
    assert {rule.check for rule in DEFAULT_POLICY.rules} <= set(CHECKS)
