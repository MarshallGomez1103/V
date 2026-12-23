"""Pure reconciliation of acoustic diarization turns with ASR segments.

Each segment gets the cluster that covers most of it; a segment barely covered
(or not covered) by any turn gets ``None``. No I/O and no identities: mapping
clusters to editable speakers is the job of ``AssignSpeakers``.
"""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from itertools import accumulate
from uuid import UUID, uuid5

from voz.application.ports.diarization import DiarizedTurn
from voz.application.quality_flags import SILENCE_HALLUCINATION
from voz.domain.entities.segment import Segment
from voz.domain.entities.word import Word

DEFAULT_MIN_OVERLAP_RATIO = 0.3
TINY_SEGMENT_MS = 1_000
EXCLUDED_SPEAKER_FLAGS: frozenset[str] = frozenset({SILENCE_HALLUCINATION})


@dataclass(frozen=True, slots=True)
class SpeakerReconciliation:
    """Outcome of matching turns to segments."""

    assignments: Mapping[UUID, str | None]
    cluster_order: tuple[str, ...]
    """Every cluster of the input turns by first appearance in time."""


def _covered_ms(intervals: list[tuple[int, int]]) -> int:
    """Length of the union of sorted-by-start intervals."""

    total = 0
    current_end = -1
    for start, end in intervals:
        start = max(start, current_end)
        if end > start:
            total += end - start
            current_end = end
    return total


def reconcile_turns(
    segments: Sequence[Segment],
    turns: Sequence[DiarizedTurn],
    *,
    min_overlap_ratio: float = DEFAULT_MIN_OVERLAP_RATIO,
) -> SpeakerReconciliation:
    """Assign each segment the cluster with the largest temporal overlap.

    Rules: the winner is the cluster whose union of turns overlaps the segment
    the most (overlapping turns of one cluster are not double counted); ties go
    to the cluster that started earlier inside the segment, then to the one that
    appears first overall. Overlap of zero, or below ``min_overlap_ratio`` of
    the segment duration, yields ``None``. Overlapped speech still yields a
    single speaker per segment (ponytail: sin multi-speaker por segmento).
    Inputs may come in any order and are not mutated.
    """

    if not 0 <= min_overlap_ratio <= 1:
        raise ValueError("min_overlap_ratio must be between 0 and 1")

    ordered = sorted(
        enumerate(turns), key=lambda item: (item[1].start_ms, item[1].end_ms, item[0])
    )
    ordered_turns = [turn for _, turn in ordered]
    cluster_order: list[str] = []
    for turn in ordered_turns:
        if turn.cluster not in cluster_order:
            cluster_order.append(turn.cluster)
    rank = {cluster: index for index, cluster in enumerate(cluster_order)}

    starts = [turn.start_ms for turn in ordered_turns]
    running_max_end = list(accumulate((turn.end_ms for turn in ordered_turns), max))

    assignments: dict[UUID, str | None] = {}
    excluded_ids: set[UUID] = set()
    for segment in segments:
        if any(flag in EXCLUDED_SPEAKER_FLAGS for flag in segment.quality_flags):
            assignments[segment.id] = None
            excluded_ids.add(segment.id)
            continue
        # Turns that can touch the segment lie in ordered_turns[low:high].
        low = bisect_right(running_max_end, segment.start_ms)
        high = bisect_left(starts, segment.end_ms)
        by_cluster: dict[str, list[tuple[int, int]]] = {}
        for turn in ordered_turns[low:high]:
            start = max(turn.start_ms, segment.start_ms)
            end = min(turn.end_ms, segment.end_ms)
            if end > start:
                by_cluster.setdefault(turn.cluster, []).append((start, end))

        best: tuple[int, int, int, str] | None = None
        for cluster, intervals in by_cluster.items():
            key = (-_covered_ms(intervals), intervals[0][0], rank[cluster], cluster)
            if best is None or key < best:
                best = key
        duration = segment.end_ms - segment.start_ms
        if best is None or -best[0] < min_overlap_ratio * duration:
            assignments[segment.id] = None
        else:
            assignments[segment.id] = best[3]

    # ponytail: smooth only tiny flips flanked by the same non-None speaker so
    # short genuine replies at turn edges or hallucination exclusions stay intact.
    timeline = sorted(segments, key=lambda s: (s.start_ms, s.end_ms))
    snapshot = dict(assignments)
    for index in range(1, len(timeline) - 1):
        current = timeline[index]
        if (
            current.id in excluded_ids
            or current.end_ms - current.start_ms >= TINY_SEGMENT_MS
        ):
            continue
        left = snapshot[timeline[index - 1].id]
        right = snapshot[timeline[index + 1].id]
        if left is not None and left == right and snapshot[current.id] != left:
            assignments[current.id] = left

    return SpeakerReconciliation(assignments, tuple(cluster_order))


def _cluster_at(midpoint: float, ordered_turns: Sequence[DiarizedTurn]) -> str | None:
    for turn in ordered_turns:
        if turn.start_ms <= midpoint < turn.end_ms:
            return turn.cluster
    return None


def split_segments_at_speaker_turns(
    segments: Sequence[Segment],
    turns: Sequence[DiarizedTurn],
) -> tuple[Segment, ...]:
    """Split segments along word boundaries where speaker turns change.

    Wordless segments or segments whose words span fewer than two distinct
    clusters are returned unchanged. Split pieces get deterministic IDs derived
    from the original segment and keep monotonic offsets and literal word text.
    """
    ordered_turns = [
        turn
        for _, turn in sorted(
            enumerate(turns),
            key=lambda item: (item[1].start_ms, item[1].end_ms, item[0]),
        )
    ]
    output: list[Segment] = []
    for segment in segments:
        if not segment.words or not ordered_turns:
            output.append(segment)
            continue
        raw_labels = [
            _cluster_at(w.start_ms + (w.end_ms - w.start_ms) / 2, ordered_turns)
            for w in segment.words
        ]
        distinct = {label for label in raw_labels if label is not None}
        if len(distinct) < 2:
            output.append(segment)
            continue
        first_known = next(label for label in raw_labels if label is not None)
        resolved: list[str] = []
        current = first_known
        for label in raw_labels:
            if label is not None:
                current = label
            resolved.append(current)

        groups: list[list[Word]] = []
        prev_label: str | None = None
        for word, label in zip(segment.words, resolved, strict=True):
            if label != prev_label:
                groups.append([word])
                prev_label = label
            else:
                groups[-1].append(word)

        for piece_index, group in enumerate(groups):
            piece_id = uuid5(segment.id, f"split:{piece_index}")
            words = tuple(
                Word(
                    piece_id,
                    word.start_ms,
                    word.end_ms,
                    word.text,
                    id=uuid5(piece_id, f"word:{word_index}"),
                )
                for word_index, word in enumerate(group)
            )
            output.append(
                Segment(
                    segment.transcript_id,
                    words[0].start_ms,
                    words[-1].end_ms,
                    " ".join(word.text for word in words),
                    id=piece_id,
                    words=words,
                    quality_flags=segment.quality_flags,
                    avg_logprob=segment.avg_logprob,
                )
            )
    return tuple(output)


__all__ = [
    "DEFAULT_MIN_OVERLAP_RATIO",
    "EXCLUDED_SPEAKER_FLAGS",
    "TINY_SEGMENT_MS",
    "SpeakerReconciliation",
    "reconcile_turns",
    "split_segments_at_speaker_turns",
]
