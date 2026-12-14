"""Each check of the closed table, on hand-made documents (ADR-0014, 4.2)."""

from __future__ import annotations

from typing import Any, cast

from voz.application.verification.evaluate import (
    MAX_FINDINGS,
    VerificationInput,
    VerifySegment,
    evaluate,
)
from voz.application.verification.policy import CHECKS, Policy, Rule


def seg(
    n: int,
    start: int,
    end: int,
    text: str = "hola a todos",
    *,
    speaker: str | None = None,
    flags: tuple[str, ...] = (),
) -> VerifySegment:
    return VerifySegment(f"s{n}", start, end, text, speaker, flags)


def doc(
    *segments: VerifySegment,
    duration: int | None = None,
    language: str | None = "es",
    requested: str | None = None,
) -> VerificationInput:
    return VerificationInput("t", language, requested, duration, segments)


def rule(check: str, severity: str = "warn", **params: object) -> Policy:
    full: dict[str, object] = {key: spec.default for key, spec in CHECKS[check].items()}
    full.update(params)
    return Policy("p", 1, "P", "", (Rule("r", check, severity, cast(Any, full)),))


def found(policy: Policy, document: VerificationInput) -> list[tuple[str, str, object]]:
    return [(f.code, f.path, f.measured) for f in evaluate(policy, document).findings]


def test_gaps_between_segments_and_at_the_edges() -> None:
    document = doc(
        seg(0, 40_000, 41_000),
        seg(1, 41_500, 42_000, " "),
        seg(2, 80_000, 81_000),
        duration=200_000,
    )
    assert found(rule("gap_without_text"), document) == [
        ("gap_without_text", "/segments/0", 40_000),
        ("gap_without_text", "/segments/2", 39_000),
        ("gap_without_text", "/segments/2", 119_000),
    ]
    assert len(found(rule("gap_without_text", include_edges=False), document)) == 1
    assert found(rule("gap_without_text"), doc(duration=60_000)) == [
        ("no_text", "/segments", 60_000)
    ]


def test_low_confidence_share_counts_words_and_needs_enough_of_them() -> None:
    sure = seg(0, 0, 1, "uno dos tres cuatro cinco seis")
    doubtful = seg(1, 1, 2, "siete ocho", flags=("low_confidence",))
    policy = rule("low_confidence_share", min_words=5)
    assert found(policy, doc(sure, doubtful)) == [
        ("low_confidence_share", "/segments", 0.25)
    ]
    assert found(rule("low_confidence_share"), doc(sure, doubtful)) == []


def test_flagged_segments_only_over_the_allowed_count() -> None:
    document = doc(
        seg(0, 0, 1, flags=("repetition",)),
        seg(1, 1, 2),
        seg(2, 2, 3, flags=("out_of_bounds",)),
    )
    assert [p for _, p, _ in found(rule("flagged_segments"), document)] == [
        "/segments/0",
        "/segments/2",
    ]
    assert found(rule("flagged_segments", max_count=2), document) == []
    assert found(rule("flagged_segments", flags=("low_confidence",)), document) == []


def test_repeated_segments_ignore_case_and_punctuation() -> None:
    document = doc(
        seg(0, 0, 1, "Gracias."),
        *(seg(n, n, n + 1, "gracias") for n in range(1, 4)),
        seg(4, 4, 5, "otra cosa"),
        *(seg(n, n, n + 1, "ah") for n in range(5, 10)),
    )
    assert found(rule("repeated_segments"), document) == [
        ("repeated_segments", "/segments/0", 4)
    ]


def test_speaker_turns_too_short_or_overlapping() -> None:
    document = doc(
        seg(0, 0, 5_000, speaker="a"),
        seg(1, 5_000, 5_400, speaker="b"),
        seg(2, 5_000, 9_000, speaker="a"),
        seg(3, 9_000, 12_000, speaker=None),
    )
    assert found(rule("speaker_turn_flip"), document) == [
        ("speaker_turn_short", "/segments/1", 400),
        ("speaker_overlap", "/segments/2", 400),
    ]


def test_speaker_count_is_judged_only_with_diarization() -> None:
    many = doc(*(seg(n, n, n + 1, speaker=f"sp{n}") for n in range(10)))
    assert found(rule("speaker_count"), many) == [("speaker_count", "/segments", 10)]
    assert found(rule("speaker_count"), doc(seg(0, 0, 1))) == []


def test_language_mismatch_compares_the_primary_subtag() -> None:
    policy = rule("language_mismatch", "fail")
    assert found(policy, doc(seg(0, 0, 1), language="es-CO", requested="es")) == []
    assert found(policy, doc(seg(0, 0, 1), language="en", requested=None)) == []
    report = evaluate(policy, doc(seg(0, 0, 1), language="en", requested="es"))
    assert report.result == "fail"
    assert [(f.path, f.measured, f.limit) for f in report.findings] == [
        ("/transcript/language", "en", "es")
    ]


def test_result_counts_and_the_cap_on_findings() -> None:
    clean = evaluate(rule("repeated_segments"), doc(seg(0, 0, 1)))
    assert (clean.result, clean.counts) == ("pass", {"info": 0, "warn": 0, "fail": 0})
    assert clean.run == ("repeated_segments",)
    info = evaluate(
        rule("flagged_segments", "info"), doc(seg(0, 0, 1, flags=("repetition",)))
    )
    assert info.result == "pass"
    assert info.counts["info"] == 1
    flood = doc(
        *(seg(n, n, n + 1, flags=("repetition",)) for n in range(MAX_FINDINGS + 5))
    )
    report = evaluate(rule("flagged_segments"), flood)
    assert report.truncated
    assert len(report.findings) == MAX_FINDINGS


def test_the_same_input_always_gives_the_same_report() -> None:
    document = doc(seg(0, 40_000, 41_000), duration=90_000)
    assert evaluate(rule("gap_without_text"), document) == evaluate(
        rule("gap_without_text"), document
    )


def test_a_model_review_rule_is_skipped_and_never_passes_by_itself() -> None:
    report = evaluate(rule("llm_review", "fail"), doc(seg(0, 0, 1_000)))
    assert (report.run, report.skipped, report.findings) == ((), ("llm_review",), ())
