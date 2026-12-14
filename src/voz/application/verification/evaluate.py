"""Run a policy over a transcript snapshot (ADR-0014, 4.3).

Every check is a pure function of the input document, so the same transcript
and policy always give the same report. No text is ever changed.
"""

from __future__ import annotations

import itertools
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final, cast

from voz.application.verification.policy import Policy, Rule

MAX_FINDINGS: Final = 500
Measured = int | float | str | None


@dataclass(frozen=True, slots=True)
class VerifySegment:
    id: str
    start_ms: int
    end_ms: int
    text: str
    speaker_id: str | None
    flags: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class VerificationInput:
    transcript_id: str
    language: str | None
    requested_language: str | None
    duration_ms: int | None
    segments: tuple[VerifySegment, ...]


@dataclass(frozen=True, slots=True)
class Finding:
    rule_id: str
    check: str
    severity: str
    code: str
    path: str
    """JSON Pointer into the input document: ``/segments/41``."""
    segment_ids: tuple[str, ...]
    start_ms: int | None
    end_ms: int | None
    measured: Measured
    limit: Measured


@dataclass(frozen=True, slots=True)
class Report:
    transcript_id: str
    policy_id: str
    policy_version: int
    policy_sha256: str
    result: str
    counts: Mapping[str, int]
    run: tuple[str, ...]
    skipped: tuple[str, ...]
    truncated: bool
    findings: tuple[Finding, ...]


@dataclass(frozen=True, slots=True)
class _Hit:
    code: str
    path: str
    segment_ids: tuple[str, ...]
    start_ms: int | None
    end_ms: int | None
    measured: Measured
    limit: Measured


Params = Mapping[str, object]


def _int(params: Params, key: str) -> int:
    value = params[key]
    assert isinstance(value, int)
    return value


def _gap(doc: VerificationInput, params: Params) -> list[_Hit]:
    limit = _int(params, "max_gap_ms")
    spoken = [(i, s) for i, s in enumerate(doc.segments) if s.text.strip()]
    hits: list[_Hit] = []
    if not spoken:
        if doc.duration_ms is not None and doc.duration_ms > limit:
            hits.append(
                _Hit(
                    "no_text",
                    "/segments",
                    (),
                    0,
                    doc.duration_ms,
                    doc.duration_ms,
                    limit,
                )
            )
        return hits
    edges = bool(params["include_edges"])
    first_index, first = spoken[0]
    if edges and first.start_ms > limit:
        hits.append(
            _Hit(
                "gap_without_text",
                f"/segments/{first_index}",
                (first.id,),
                0,
                first.start_ms,
                first.start_ms,
                limit,
            )
        )
    for (_, before), (index, after) in itertools.pairwise(spoken):
        gap = after.start_ms - before.end_ms
        if gap > limit:
            hits.append(
                _Hit(
                    "gap_without_text",
                    f"/segments/{index}",
                    (before.id, after.id),
                    before.end_ms,
                    after.start_ms,
                    gap,
                    limit,
                )
            )
    last_index, last = spoken[-1]
    if edges and doc.duration_ms is not None and doc.duration_ms - last.end_ms > limit:
        hits.append(
            _Hit(
                "gap_without_text",
                f"/segments/{last_index}",
                (last.id,),
                last.end_ms,
                doc.duration_ms,
                doc.duration_ms - last.end_ms,
                limit,
            )
        )
    return hits


def _words(text: str) -> int:
    return len(text.split())


def _low_confidence(doc: VerificationInput, params: Params) -> list[_Hit]:
    total = sum(_words(s.text) for s in doc.segments)
    if total == 0 or total < _int(params, "min_words"):
        return []
    doubtful = [s for s in doc.segments if "low_confidence" in s.flags]
    share = sum(_words(s.text) for s in doubtful) / total
    limit = params["max_share"]
    assert isinstance(limit, float | int)
    if share <= limit:
        return []
    return [
        _Hit(
            "low_confidence_share",
            "/segments",
            tuple(s.id for s in doubtful),
            None,
            None,
            round(share, 4),
            limit,
        )
    ]


def _flagged(doc: VerificationInput, params: Params) -> list[_Hit]:
    wanted = set(cast(tuple[str, ...], params["flags"]))
    flagged = [(i, s) for i, s in enumerate(doc.segments) if set(s.flags) & wanted]
    limit = _int(params, "max_count")
    if len(flagged) <= limit:
        return []
    return [
        _Hit(
            "flagged_segment",
            f"/segments/{i}",
            (s.id,),
            s.start_ms,
            s.end_ms,
            len(flagged),
            limit,
        )
        for i, s in flagged
    ]


_NOT_WORD = re.compile(r"[\W_]+")


def _normal(text: str) -> str:
    return _NOT_WORD.sub(" ", text.casefold()).strip()


def _repeated(doc: VerificationInput, params: Params) -> list[_Hit]:
    limit = _int(params, "max_consecutive")
    min_chars = _int(params, "min_chars")
    hits: list[_Hit] = []
    start = 0
    segments = doc.segments
    while start < len(segments):
        key = _normal(segments[start].text)
        end = start + 1
        while end < len(segments) and _normal(segments[end].text) == key:
            end += 1
        run = segments[start:end]
        if len(key) >= min_chars and len(run) > limit:
            hits.append(
                _Hit(
                    "repeated_segments",
                    f"/segments/{start}",
                    tuple(s.id for s in run),
                    run[0].start_ms,
                    run[-1].end_ms,
                    len(run),
                    limit,
                )
            )
        start = end
    return hits


def _turns(doc: VerificationInput, params: Params) -> list[_Hit]:
    min_turn = _int(params, "min_turn_ms")
    max_overlap = _int(params, "max_overlap_ms")
    hits: list[_Hit] = []
    pairs = itertools.pairwise(doc.segments)
    for index, (before, after) in enumerate(pairs, start=1):
        if (
            before.speaker_id is None
            or after.speaker_id is None
            or before.speaker_id == after.speaker_id
        ):
            continue
        ids = (before.id, after.id)
        overlap = before.end_ms - after.start_ms
        shorter = min(before.end_ms - before.start_ms, after.end_ms - after.start_ms)
        if overlap > max_overlap:
            hits.append(
                _Hit(
                    "speaker_overlap",
                    f"/segments/{index}",
                    ids,
                    after.start_ms,
                    before.end_ms,
                    overlap,
                    max_overlap,
                )
            )
        elif shorter < min_turn:
            hits.append(
                _Hit(
                    "speaker_turn_short",
                    f"/segments/{index}",
                    ids,
                    before.start_ms,
                    after.end_ms,
                    shorter,
                    min_turn,
                )
            )
    return hits


def _speaker_count(doc: VerificationInput, params: Params) -> list[_Hit]:
    speakers = {s.speaker_id for s in doc.segments if s.speaker_id is not None}
    if not speakers:  # no diarization: nothing to judge
        return []
    low, high = _int(params, "min"), _int(params, "max")
    if low <= len(speakers) <= high:
        return []
    limit = high if len(speakers) > high else low
    return [_Hit("speaker_count", "/segments", (), None, None, len(speakers), limit)]


def _primary(tag: str) -> str:
    return re.split(r"[-_]", tag.strip().casefold(), maxsplit=1)[0]


def _language(doc: VerificationInput, _: Params) -> list[_Hit]:
    if not doc.requested_language or not doc.language:
        return []
    if _primary(doc.requested_language) == _primary(doc.language):
        return []
    return [
        _Hit(
            "language_mismatch",
            "/transcript/language",
            (),
            None,
            None,
            doc.language,
            doc.requested_language,
        )
    ]


_RUNNERS: Final[Mapping[str, Callable[[VerificationInput, Params], Sequence[_Hit]]]] = {
    "gap_without_text": _gap,
    "low_confidence_share": _low_confidence,
    "flagged_segments": _flagged,
    "repeated_segments": _repeated,
    "speaker_turn_flip": _turns,
    "speaker_count": _speaker_count,
    "language_mismatch": _language,
}


def _finding(rule: Rule, hit: _Hit) -> Finding:
    return Finding(
        rule.id,
        rule.check,
        rule.severity,
        hit.code,
        hit.path,
        hit.segment_ids,
        hit.start_ms,
        hit.end_ms,
        hit.measured,
        hit.limit,
    )


def evaluate(policy: Policy, document: VerificationInput) -> Report:
    findings: list[Finding] = []
    run: list[str] = []
    skipped: list[str] = []
    for rule in policy.rules:
        runner = _RUNNERS.get(rule.check)
        if runner is None:
            skipped.append(rule.check)
            continue
        if rule.check not in run:
            run.append(rule.check)
        findings.extend(_finding(rule, hit) for hit in runner(document, rule.params))
    counts = {
        severity: sum(1 for f in findings if f.severity == severity)
        for severity in ("info", "warn", "fail")
    }
    result = "fail" if counts["fail"] else "warn" if counts["warn"] else "pass"
    return Report(
        transcript_id=document.transcript_id,
        policy_id=policy.id,
        policy_version=policy.version,
        policy_sha256=policy.sha256(),
        result=result,
        counts=counts,
        run=tuple(run),
        skipped=tuple(skipped),
        truncated=len(findings) > MAX_FINDINGS,
        findings=tuple(findings[:MAX_FINDINGS]),
    )
