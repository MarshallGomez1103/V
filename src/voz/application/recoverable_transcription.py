"""Restart-safe ASR orchestration with one atomic checkpoint per chunk."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime

from voz.application.chunked_transcription import (
    AudioChunk,
    ChunkProgress,
    ChunkProgressCallback,
    globalize_chunk_result,
    merge_transcription_language,
    owned_chunk_segments,
)
from voz.application.language_lock import (
    can_lock_language,
    select_locked_language,
)
from voz.application.ports.chunk_planner import (
    FIXED_CHUNK_PLAN_VERSION,
    ChunkPlan,
    ChunkPlannerPort,
    FixedChunkPlanner,
)
from voz.application.ports.inference_audio import InferenceAudioSource
from voz.application.ports.repositories import TranscriptionJobRepository
from voz.application.ports.transcription import (
    TranscriptionCancellationToken,
    TranscriptionClip,
    TranscriptionError,
    TranscriptionFailureCode,
    TranscriptionOptions,
    TranscriptionProvider,
    TranscriptionResult,
    TranscriptionSegment,
)
from voz.application.ports.transcription_checkpoint import (
    TranscriptionCheckpoint,
    TranscriptionCheckpointStore,
)
from voz.application.progress_throttle import MIN_SAVE_INTERVAL_S, ProgressThrottle
from voz.domain.entities.transcription_job import (
    TranscriptionJob,
    TranscriptionJobState,
)


@dataclass(frozen=True, slots=True)
class RecoverableTranscriptionOutcome:
    """Current durable result and job snapshot: complete, cancelled or stopped."""

    result: TranscriptionResult
    job: TranscriptionJob
    completed_chunks: int
    total_chunks: int

    @property
    def cancelled(self) -> bool:
        return self.job.state is TranscriptionJobState.CANCELLED

    @property
    def stopped(self) -> bool:
        """Shutdown interrupted it; the job stays TRANSCRIBING for ``recover``."""
        return not self.cancelled and self.completed_chunks < self.total_chunks


@dataclass(frozen=True, slots=True)
class _EitherToken:
    """What the engine sees: the user's cancel or the server's shutdown."""

    tokens: tuple[TranscriptionCancellationToken, ...]

    def is_cancelled(self) -> bool:
        return any(token.is_cancelled() for token in self.tokens)


@dataclass(slots=True)
class RecoverableTranscription:
    """Skip confirmed chunks and commit each new result before progressing."""

    provider: TranscriptionProvider
    audio_source: InferenceAudioSource
    checkpoints: TranscriptionCheckpointStore
    jobs: TranscriptionJobRepository
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    monotonic: Callable[[], float] = time.monotonic
    min_save_interval_s: float = MIN_SAVE_INTERVAL_S
    chunk_planner: ChunkPlannerPort | None = None

    def execute(
        self,
        *,
        job: TranscriptionJob,
        duration_ms: int,
        options: TranscriptionOptions,
        clip: TranscriptionClip | None = None,
        chunk_duration_ms: int = 30 * 60 * 1_000,
        overlap_ms: int = 5_000,
        on_progress: ChunkProgressCallback | None = None,
        cancellation: TranscriptionCancellationToken | None = None,
        shutdown: TranscriptionCancellationToken | None = None,
        progress_range: tuple[float, float] = (0.0, 1.0),
        lock_language: bool = True,
    ) -> RecoverableTranscriptionOutcome:
        """Transcribe the missing chunks.

        ``progress_range`` maps the stage onto the job's global progress (the first
        value is where transcription starts, the second where it ends). Besides the
        atomic checkpoint per chunk, ``stage_progress`` (chunks done plus the position
        inside the current one) is saved
        while a chunk is decoded, at most twice per second.

        ``cancellation`` is the user's cancel (the job ends CANCELLED);
        ``shutdown`` stops between or inside chunks without touching the job
        state, so the outcome is ``stopped`` and the job stays resumable.

        ``clip`` limits the plan to a range of the original; times stay on the
        original's timeline and the checkpoints are validated against that plan.
        """
        if job.state is not TranscriptionJobState.TRANSCRIBING:
            raise ValueError("recoverable transcription requires a TRANSCRIBING job")
        existing = tuple(self.checkpoints.list_for_job(job.id))
        plan = self._resolve_plan(
            existing,
            duration_ms=duration_ms,
            clip=clip,
            chunk_duration_ms=chunk_duration_ms,
            overlap_ms=overlap_ms,
        )
        chunks = plan.chunks
        self._validate_existing(existing, plan, options)
        # In-chunk saves may leave the job ahead of its last checkpoint, never behind.
        if existing and job.progress < existing[-1].job_progress:
            raise ValueError("job progress does not match its latest checkpoint")
        low, high = progress_range
        throttle = ProgressThrottle(self.min_save_interval_s, self.monotonic)
        output: list[TranscriptionSegment] = []
        language: str | None = None
        for checkpoint in existing:
            output.extend(checkpoint.segments)
            language = merge_transcription_language(language, checkpoint.language)

        locking = lock_language and len(chunks) > 1 and can_lock_language(options)
        plan_start_ms = chunks[0].owned_start_ms if chunks else 0
        locked_language: str | None = (
            language if (locking and language is not None) else None
        )

        current_job = job
        engine_token = (
            cancellation
            if shutdown is None
            else shutdown
            if cancellation is None
            else _EitherToken((cancellation, shutdown))
        )

        def interrupted(done: int) -> RecoverableTranscriptionOutcome | None:
            """User cancel wins over shutdown; ``None`` means keep going."""
            if self._is_cancelled(cancellation):
                return self._cancelled_outcome(
                    current_job, output, language, done, len(chunks)
                )
            if self._is_cancelled(shutdown):
                return RecoverableTranscriptionOutcome(
                    result=TranscriptionResult(tuple(output), language),
                    job=current_job,
                    completed_chunks=done,
                    total_chunks=len(chunks),
                )
            return None

        def publish(stage: float) -> None:
            """Throttled in-chunk progress; the checkpoint covers chunk ends."""
            nonlocal current_job
            if self._is_cancelled(cancellation) or not throttle.ready():
                return
            stage = max(stage, current_job.stage_progress or 0.0)
            current_job = current_job.with_stage_progress(
                stage,
                progress=low + (high - low) * stage,
                at=self._timestamp_not_before(current_job.updated_at),
            )
            self.jobs.save(current_job)

        def position_callback(chunk: AudioChunk, done: int) -> Callable[[int], None]:
            span = chunk.process_end_ms - chunk.process_start_ms

            def on_position(local_ms: int) -> None:
                publish((done + min(0.99, local_ms / span)) / len(chunks))

            return on_position

        for chunk in chunks[len(existing) :]:
            stop = interrupted(len(existing))
            if stop is not None:
                return stop
            try:
                with self.audio_source.open(chunk.clip) as audio:
                    local_result = self.provider.transcribe(
                        audio=audio,
                        options=replace(
                            options,
                            clip=None,
                            language=(locked_language if locking else options.language),
                            on_position=position_callback(chunk, len(existing)),
                        ),
                        cancellation=engine_token,
                    )
            except TranscriptionError as error:
                if error.code is not TranscriptionFailureCode.CANCELLED:
                    raise
                stop = interrupted(len(existing))
                if stop is not None:
                    return stop
                return self._cancelled_outcome(
                    current_job,
                    output,
                    language,
                    len(existing),
                    len(chunks),
                )
            result = globalize_chunk_result(chunk, local_result)
            if self._is_cancelled(cancellation):
                return self._cancelled_outcome(
                    current_job,
                    output,
                    language,
                    len(existing),
                    len(chunks),
                )

            owned = owned_chunk_segments(chunk, result.segments)
            chunk_language = result.language
            if locking and locked_language is None:
                has_speech = any(item.text.strip() for item in owned)
                locked_language = select_locked_language(
                    locked_language,
                    chunk_end_ms=chunk.owned_end_ms,
                    start_ms=plan_start_ms,
                    detected_language=result.language,
                    has_speech=has_speech,
                )
                if not has_speech and locked_language is None:
                    chunk_language = None
            language = merge_transcription_language(language, chunk_language)
            completed_count = len(existing) + 1
            progress = completed_count / len(chunks)
            stage = max(progress, current_job.stage_progress or 0.0)
            current_job = current_job.with_stage_progress(
                stage,
                progress=low + (high - low) * stage,
                at=self._timestamp_not_before(current_job.updated_at),
            )
            checkpoint = TranscriptionCheckpoint(
                job_id=job.id,
                chunk_index=chunk.index,
                process_start_ms=chunk.process_start_ms,
                process_end_ms=chunk.process_end_ms,
                owned_start_ms=chunk.owned_start_ms,
                owned_end_ms=chunk.owned_end_ms,
                provider_id=options.model.provider_id,
                model_id=options.model.model_id,
                model_source=options.model.source,
                model_revision=options.model.revision,
                requested_language=options.language,
                segments=owned,
                language=chunk_language,
                progress=progress,
                job_progress=current_job.progress,
                completed_at=current_job.updated_at,
                plan_version=plan.version,
            )
            self.checkpoints.commit(checkpoint, current_job)
            existing = (*existing, checkpoint)
            output.extend(owned)
            if on_progress is not None:
                on_progress(ChunkProgress(completed_count, len(chunks)))

        return RecoverableTranscriptionOutcome(
            result=TranscriptionResult(tuple(output), language),
            job=current_job,
            completed_chunks=len(existing),
            total_chunks=len(chunks),
        )

    def _cancelled_outcome(
        self,
        job: TranscriptionJob,
        segments: list[TranscriptionSegment],
        language: str | None,
        completed_chunks: int,
        total_chunks: int,
    ) -> RecoverableTranscriptionOutcome:
        timestamp = self._timestamp_not_before(job.updated_at)
        cancelling = job.transition_to(
            TranscriptionJobState.CANCELLING,
            at=timestamp,
        )
        cancelled = cancelling.transition_to(
            TranscriptionJobState.CANCELLED,
            at=timestamp,
        )
        self.jobs.save(cancelled)
        return RecoverableTranscriptionOutcome(
            result=TranscriptionResult(tuple(segments), language),
            job=cancelled,
            completed_chunks=completed_chunks,
            total_chunks=total_chunks,
        )

    def _timestamp_not_before(self, minimum: datetime) -> datetime:
        timestamp = self.clock()
        return minimum if timestamp < minimum else timestamp

    @staticmethod
    def _is_cancelled(
        cancellation: TranscriptionCancellationToken | None,
    ) -> bool:
        return cancellation is not None and cancellation.is_cancelled()

    def _resolve_plan(
        self,
        existing: tuple[TranscriptionCheckpoint, ...],
        *,
        duration_ms: int,
        clip: TranscriptionClip | None,
        chunk_duration_ms: int,
        overlap_ms: int,
    ) -> ChunkPlan:
        if existing:
            versions = {checkpoint.plan_version for checkpoint in existing}
            if len(versions) != 1:
                raise ValueError("checkpoints mix incompatible plan versions")
            existing_version = next(iter(versions))
            if existing_version == FIXED_CHUNK_PLAN_VERSION:
                return FixedChunkPlanner().plan(
                    self.audio_source,
                    duration_ms=duration_ms,
                    clip=clip,
                    chunk_duration_ms=chunk_duration_ms,
                    overlap_ms=overlap_ms,
                )
            if self.chunk_planner is None:
                raise ValueError(
                    "cannot resume non-fixed checkpoint plan without a chunk planner"
                )
            plan = self.chunk_planner.plan(
                self.audio_source,
                duration_ms=duration_ms,
                clip=clip,
                chunk_duration_ms=chunk_duration_ms,
                overlap_ms=overlap_ms,
            )
            if plan.version != existing_version:
                raise ValueError("chunk planner version does not match checkpoints")
            return plan
        planner = (
            FixedChunkPlanner() if self.chunk_planner is None else self.chunk_planner
        )
        return planner.plan(
            self.audio_source,
            duration_ms=duration_ms,
            clip=clip,
            chunk_duration_ms=chunk_duration_ms,
            overlap_ms=overlap_ms,
        )

    @staticmethod
    def _validate_existing(
        checkpoints: tuple[TranscriptionCheckpoint, ...],
        plan: ChunkPlan,
        options: TranscriptionOptions,
    ) -> None:
        chunks = plan.chunks
        if len(checkpoints) > len(chunks):
            raise ValueError("checkpoint count exceeds the chunk plan")
        for expected_index, checkpoint in enumerate(checkpoints):
            chunk = chunks[expected_index]
            if checkpoint.plan_version != plan.version:
                raise ValueError("checkpoint plan version does not match the plan")
            if checkpoint.chunk_index != expected_index:
                raise ValueError("checkpoints must form a contiguous prefix")
            if checkpoint.progress != (expected_index + 1) / len(chunks):
                raise ValueError("checkpoint progress does not match the chunk plan")
            if (
                checkpoint.process_start_ms != chunk.process_start_ms
                or checkpoint.process_end_ms != chunk.process_end_ms
                or checkpoint.owned_start_ms != chunk.owned_start_ms
                or checkpoint.owned_end_ms != chunk.owned_end_ms
                or checkpoint.provider_id != options.model.provider_id
                or checkpoint.model_id != options.model.model_id
                or checkpoint.model_source != options.model.source
                or checkpoint.model_revision != options.model.revision
                or checkpoint.requested_language != options.language
            ):
                raise ValueError(
                    "checkpoint does not match the requested plan, model, "
                    "or requested language"
                )


__all__ = ["RecoverableTranscription", "RecoverableTranscriptionOutcome"]
