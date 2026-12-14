"""Use cases: manage policies and verify a stored transcript (ADR-0014)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol
from uuid import UUID

from voz.application.ports.repositories import (
    MediaAssetRepository,
    SegmentRepository,
    TranscriptionJobRepository,
    TranscriptRepository,
)
from voz.application.ports.transcription_job_selection import (
    TranscriptionJobSelectionRepository,
)
from voz.application.verification.evaluate import (
    Report,
    VerificationInput,
    VerifySegment,
    evaluate,
)
from voz.application.verification.policy import (
    DEFAULT_POLICY,
    DEFAULT_POLICY_ID,
    Policy,
)
from voz.domain.entities.transcription_job import TranscriptionJobState


class PolicyStore(Protocol):
    """User policies; the built-in ``default`` never goes through the store."""

    def list(self) -> Sequence[Policy]: ...
    def get(self, policy_id: str) -> Policy | None: ...
    def save(self, policy: Policy) -> None: ...
    def delete(self, policy_id: str) -> bool: ...


class VerificationError(Exception):
    def __init__(self, code: str, user_message: str) -> None:
        self.code = code
        self.user_message = user_message
        super().__init__(user_message)


def _not_found() -> VerificationError:
    return VerificationError("policy_not_found", "The policy does not exist.")


def _builtin() -> VerificationError:
    return VerificationError(
        "policy_builtin_readonly", "The built-in policy cannot be changed."
    )


class Policies:
    def __init__(self, store: PolicyStore) -> None:
        self._store = store

    def list(self) -> tuple[tuple[Policy, bool], ...]:
        """Every policy with ``builtin``; the default first, then by id."""
        users = sorted(self._store.list(), key=lambda policy: policy.id)
        return ((DEFAULT_POLICY, True), *((policy, False) for policy in users))

    def get(self, policy_id: str) -> Policy:
        if policy_id == DEFAULT_POLICY_ID:
            return DEFAULT_POLICY
        policy = self._store.get(policy_id)
        if policy is None:
            raise _not_found()
        return policy

    def save(self, policy: Policy) -> Policy:
        if policy.id == DEFAULT_POLICY_ID:
            raise _builtin()
        self._store.save(policy)
        return policy

    def delete(self, policy_id: str) -> None:
        if policy_id == DEFAULT_POLICY_ID:
            raise _builtin()
        if not self._store.delete(policy_id):
            raise _not_found()


class VerifyTranscript:
    """Builds the input document from storage and evaluates a policy on it."""

    def __init__(
        self,
        policies: Policies,
        transcripts: TranscriptRepository,
        segments: SegmentRepository,
        media_assets: MediaAssetRepository,
        jobs: TranscriptionJobRepository,
        selections: TranscriptionJobSelectionRepository,
    ) -> None:
        self._policies = policies
        self._transcripts = transcripts
        self._segments = segments
        self._media = media_assets
        self._jobs = jobs
        self._selections = selections

    def _requested_language(self, media_asset_id: UUID) -> str | None:
        done = [
            job
            for job in self._jobs.list_by_media_asset(media_asset_id)
            if job.state is TranscriptionJobState.COMPLETED
        ]
        if not done:
            return None
        latest = max(done, key=lambda job: job.created_at)
        selection = self._selections.get(latest.id)
        return None if selection is None else selection.language

    def execute(self, transcript_id: UUID, policy_id: str) -> Report:
        transcript = self._transcripts.get(transcript_id)
        if transcript is None:
            raise VerificationError(
                "transcript_not_found", "The transcript does not exist."
            )
        policy = self._policies.get(policy_id)
        media = self._media.get(transcript.media_asset_id)
        document = VerificationInput(
            transcript_id=str(transcript.id),
            language=transcript.language,
            requested_language=self._requested_language(transcript.media_asset_id),
            duration_ms=None if media is None else media.duration_ms,
            segments=tuple(
                VerifySegment(
                    id=str(segment.id),
                    start_ms=segment.start_ms,
                    end_ms=segment.end_ms,
                    text=segment.text,
                    speaker_id=None
                    if segment.speaker_id is None
                    else str(segment.speaker_id),
                    flags=segment.quality_flags,
                )
                for segment in self._segments.list_by_transcript(transcript.id)
            ),
        )
        return evaluate(policy, document)
