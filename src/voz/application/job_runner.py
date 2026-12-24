"""Single-worker transcription pipeline with typed failure and cooperative cancel.

The runner owns the explicit job state machine: it advances a job through the
pipeline states, delegates the only heavy stage to ``RecoverableTranscription``
(which keeps atomic chunk checkpoints), and persists a stable ``error_code`` on
failure. Cancellation is requested from any thread through ``cancel``; the
worker honours it between recoverable units. Shutdown leaves a running job in
its processable state so that ``recover`` can resume it on the next start;
shutdown reaches the in-flight chunk or normalization through its token.
"""

from __future__ import annotations

import logging
import queue
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from enum import StrEnum
from typing import Protocol
from uuid import UUID, uuid5

from voz.application.assign_speakers import AssignProviderSpeakers, AssignSpeakers
from voz.application.chunked_transcription import (
    ChunkProgress,
    merge_transcription_language,
)
from voz.application.compute_slot import ComputeKind, ComputeSlot, SlotWaitCancelled
from voz.application.ports.chunk_planner import ChunkPlannerPort
from voz.application.ports.diarization import (
    DiarizationError,
    DiarizationFailureCode,
    DiarizationProvider,
    DiarizationResult,
    DiarizedTurn,
)
from voz.application.ports.inference_audio import (
    InferenceAudioError,
    InferenceAudioFailureCode,
    InferenceAudioSource,
)
from voz.application.ports.media_normalization import (
    MediaNormalizationCancellationToken,
    MediaNormalizationProgress,
)
from voz.application.ports.repositories import (
    MediaAssetRepository,
    SegmentRepository,
    TranscriptionJobRepository,
    TranscriptRepository,
)
from voz.application.ports.transcription import (
    TranscriptionOptions,
    TranscriptionProvider,
    TranscriptionResult,
    TranscriptionSegment,
    TranscriptionWord,
    clamp_words,
)
from voz.application.ports.transcription_checkpoint import (
    TranscriptionCheckpoint,
    TranscriptionCheckpointStore,
)
from voz.application.ports.transcription_job_selection import (
    JobSelection,
    TranscriptionJobSelectionRepository,
)
from voz.application.progress_throttle import ProgressThrottle
from voz.application.quality_flags import AUTO_REDECODED, sequence_quality_flags
from voz.application.recoverable_transcription import RecoverableTranscription
from voz.application.redecode_flagged import redecode_flagged_spans
from voz.application.runner_support import AnyEventToken, not_before
from voz.domain.entities.model_descriptor import ModelCapability, ModelDescriptor
from voz.domain.entities.segment import Segment
from voz.domain.entities.transcript import Transcript
from voz.domain.entities.transcription_job import (
    TranscriptionJob,
    TranscriptionJobState,
)
from voz.domain.entities.word import Word

_LOG = logging.getLogger(__name__)

DEFAULT_CHUNK_DURATION_MS = 30 * 60 * 1_000
DEFAULT_OVERLAP_MS = 5_000

# Global progress by stage: normalization, transcription, speakers, persistence.
# Without speaker diarization the transcription takes the speakers' share too.
PREPROCESS_END = 0.02
TRANSCRIBE_END_WITH_SPEAKERS = 0.8
SPEAKERS_END = 0.98


class JobRunnerFailureCode(StrEnum):
    """Runner-level failures; provider/media adapters carry their own codes."""

    SELECTION_MISSING = "job_selection_missing"
    MEDIA_ASSET_MISSING = "job_media_asset_missing"
    DURATION_UNKNOWN = "job_media_duration_unknown"
    INTERNAL = "job_internal_error"
    CRASHED = "job_runner_crashed"
    CLOUD_CONSENT_EXPIRED = "cloud_consent_expired"


class JobNotFound(LookupError):
    """The referenced job does not exist."""


class JobTerminal(RuntimeError):
    """The job already finished and cannot be cancelled."""


class InferenceAudioPreparer(Protocol):
    """Create the normalized derivative for one media asset when it is missing."""

    def prepare(
        self,
        *,
        project_id: UUID,
        media_asset_id: UUID,
        cancellation: MediaNormalizationCancellationToken | None = None,
        on_progress: Callable[[MediaNormalizationProgress], None] | None = None,
    ) -> None: ...


ProviderFactory = Callable[[JobSelection], TranscriptionProvider]
DiarizationProviderFactory = Callable[[], DiarizationProvider]
ReleaseAsr = Callable[[JobSelection], None]
AudioSourceFactory = Callable[[UUID, UUID], InferenceAudioSource]


def transcript_id_for(job_id: UUID) -> UUID:
    """Deterministic transcript identity: reproducible and idempotent on resume."""
    return uuid5(job_id, "transcript")


class _Stopping(Exception):
    """Raised inside the worker to leave the current job recoverable on shutdown."""


@dataclass(frozen=True, slots=True)
class _EventToken:
    event: threading.Event

    def is_cancelled(self) -> bool:
        return self.event.is_set()


_CANCEL_PATH = frozenset(
    {TranscriptionJobState.CANCELLING, TranscriptionJobState.CANCELLED}
)


def _confirmed_cancel(
    jobs: TranscriptionJobRepository, cancel: threading.Event, job: TranscriptionJob
) -> TranscriptionJob | None:
    """The persisted CANCELLING that a worker write of ``job`` must not overwrite.

    Cancel wins: once the API confirmed CANCELLING, only CANCELLED may follow it.
    Callers hold the runner lock, the same one ``JobRunner.cancel`` writes under.
    """
    if not cancel.is_set() or job.state in _CANCEL_PATH:
        return None
    persisted = jobs.get(job.id)
    if persisted is None or persisted.state is not TranscriptionJobState.CANCELLING:
        return None
    return persisted


@dataclass(slots=True)
class _LockedJobs:
    """Serialize job writes with ``JobRunner.cancel`` so progress never regresses."""

    inner: TranscriptionJobRepository
    lock: threading.Lock
    cancel: threading.Event

    def add(self, job: TranscriptionJob) -> None:
        with self.lock:
            self.inner.add(job)

    def save(self, job: TranscriptionJob) -> None:
        with self.lock:
            if _confirmed_cancel(self.inner, self.cancel, job) is None:
                self.inner.save(job)

    def get(self, job_id: UUID) -> TranscriptionJob | None:
        return self.inner.get(job_id)

    def list_by_project(self, project_id: UUID) -> Sequence[TranscriptionJob]:
        return self.inner.list_by_project(project_id)

    def list_by_media_asset(self, media_asset_id: UUID) -> Sequence[TranscriptionJob]:
        return self.inner.list_by_media_asset(media_asset_id)

    def list_recoverable(self) -> Sequence[TranscriptionJob]:
        return self.inner.list_recoverable()


@dataclass(slots=True)
class _LockedCheckpoints:
    inner: TranscriptionCheckpointStore
    lock: threading.Lock
    jobs: TranscriptionJobRepository
    cancel: threading.Event

    def commit(
        self, checkpoint: TranscriptionCheckpoint, job: TranscriptionJob
    ) -> None:
        with self.lock:
            cancelling = _confirmed_cancel(self.jobs, self.cancel, job)
            if cancelling is not None:
                # Keep the transcribed chunk; the job keeps its persisted state.
                checkpoint = replace(checkpoint, job_progress=cancelling.progress)
                job = cancelling
            self.inner.commit(checkpoint, job)

    def list_for_job(self, job_id: UUID) -> Sequence[TranscriptionCheckpoint]:
        return self.inner.list_for_job(job_id)


@dataclass(slots=True)
class JobRunner:
    """One daemon worker draining a FIFO of job identities.

    # ponytail: un worker global; N workers cuando importe.
    """

    jobs: TranscriptionJobRepository
    selections: TranscriptionJobSelectionRepository
    media_assets: MediaAssetRepository
    transcripts: TranscriptRepository
    segments: SegmentRepository
    checkpoints: TranscriptionCheckpointStore
    provider_for: ProviderFactory
    audio_source_for: AudioSourceFactory
    audio_preparer: InferenceAudioPreparer
    clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    diarization_provider_for: DiarizationProviderFactory | None = None
    assign_speakers: AssignSpeakers | None = None
    assign_provider_speakers: AssignProviderSpeakers | None = None
    """Speakers from cloud ASR labels; only used when no local diarization is asked."""
    release_asr: ReleaseAsr = lambda selection: None
    """Free the ASR engine before diarizing (S6.15/S14.07); must be idempotent."""
    cloud_provider_ids: frozenset[str] = frozenset()
    """Providers that send audio off this machine; ``recover`` never resumes them."""
    chunk_duration_ms: int = DEFAULT_CHUNK_DURATION_MS
    overlap_ms: int = DEFAULT_OVERLAP_MS
    chunk_planner: ChunkPlannerPort | None = None
    fallback_redecode_for: (
        Callable[[JobSelection], tuple[TranscriptionProvider, ModelDescriptor] | None]
        | None
    ) = None
    compute_slot: ComputeSlot = field(default_factory=ComputeSlot)
    """Shared with synthesis (V3-03); the default is a private slot."""
    _queue: queue.Queue[UUID | None] = field(
        default_factory=queue.Queue[UUID | None], repr=False
    )
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    _cancel: threading.Event = field(default_factory=threading.Event, repr=False)
    _stopping: threading.Event = field(default_factory=threading.Event, repr=False)
    _current: UUID | None = field(default=None, repr=False)
    _queued: set[UUID] = field(default_factory=set[UUID], repr=False)
    _thread: threading.Thread | None = field(default=None, repr=False)

    # -- lifecycle -----------------------------------------------------------

    def start(self) -> None:
        # A worker that outlived ``stop`` keeps its handle: never run two on one queue.
        if self._thread is not None and self._thread.is_alive():
            return
        self._stopping.clear()
        self._thread = threading.Thread(
            target=self._loop, name="voz-job-runner", daemon=True
        )
        self._thread.start()

    def request_stop(self) -> None:
        """Signal the worker to leave its job recoverable; does not wait for it."""
        thread = self._thread
        if not self._stopping.is_set():
            self._stopping.set()
            # One sentinel, and only for a live worker: a leftover would end a restart.
            if thread is not None and thread.is_alive():
                self._queue.put(None)

    def join(self, timeout: float) -> bool:
        """Wait for the worker after ``request_stop``; ``False`` if it is still alive.

        Then the caller must not release what the worker uses, and ``start``
        will not replace it.
        """
        thread = self._thread
        if thread is None:
            return True
        thread.join(timeout)
        if thread.is_alive():
            return False
        self._thread = None
        return True

    def stop(self, timeout: float = 10.0) -> bool:
        """``request_stop`` then ``join``; ``True`` when the worker has exited."""
        self.request_stop()
        return self.join(timeout)

    def enqueue(self, job_id: UUID) -> None:
        """Queue a job once; a job already waiting or running is not duplicated."""
        with self._lock:
            if job_id in self._queued or job_id == self._current:
                return
            self._queued.add(job_id)
        self._queue.put(job_id)

    def recover(self) -> tuple[UUID, ...]:
        """Re-enqueue every non-terminal local job; checkpoints make resume idempotent.

        Consent to use a cloud provider covers one run, so a cloud job left
        unfinished by a restart is failed instead of sent again.
        """
        recovered: list[UUID] = []
        for job in self.jobs.list_recoverable():
            if job.state is not TranscriptionJobState.CANCELLING and self._is_cloud(
                job
            ):
                self._fail(job, JobRunnerFailureCode.CLOUD_CONSENT_EXPIRED.value)
                continue
            self.enqueue(job.id)
            recovered.append(job.id)
        return tuple(recovered)

    def _is_cloud(self, job: TranscriptionJob) -> bool:
        selection = self.selections.get(job.id)
        return (
            selection is not None
            and selection.model.provider_id in self.cloud_provider_ids
        )

    def wait_idle(self, timeout: float) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._lock:
                # unfinished_tasks also counts the item the worker already took
                # but has not yet marked as current (task_done runs in _loop).
                idle = self._queue.unfinished_tasks == 0 and self._current is None
            if idle:
                return True
            time.sleep(0.01)
        return False

    # -- cancellation --------------------------------------------------------

    def cancel(self, job_id: UUID) -> TranscriptionJob:
        """Mark CANCELLING now; the worker finishes to CANCELLED between units."""
        with self._lock:
            job = self.jobs.get(job_id)
            if job is None:
                raise JobNotFound(str(job_id))
            if job.state.is_terminal:
                raise JobTerminal(job.state.value)
            running = self._current == job_id
            if running:
                self._cancel.set()
            if job.state is TranscriptionJobState.CANCELLING:
                return job
            at = self._not_before(job)
            cancelling = job.transition_to(TranscriptionJobState.CANCELLING, at=at)
            if not running:
                cancelling = cancelling.transition_to(
                    TranscriptionJobState.CANCELLED, at=at
                )
            self.jobs.save(cancelling)
            return cancelling

    # -- execution -----------------------------------------------------------

    def run_job(self, job_id: UUID) -> TranscriptionJob | None:
        """Process one job synchronously; the worker thread calls this per item."""
        with self._lock:
            self._queued.discard(job_id)
            job = self.jobs.get(job_id)
            if job is None or job.state.is_terminal:
                return job
            self._current = job_id
            self._cancel.clear()
        try:
            wait = AnyEventToken((self._cancel, self._stopping))
            try:
                with self.compute_slot.hold(
                    ComputeKind.TRANSCRIPTION, job_id, cancellation=wait
                ):
                    return self._execute(job)
            except SlotWaitCancelled:
                # Cancel or shutdown is set: this finishes CANCELLED or leaves the
                # job resumable before any heavy work starts.
                return self._execute(job)
        finally:
            with self._lock:
                self._current = None

    def _loop(self) -> None:
        while True:
            item = self._queue.get()
            try:
                if item is None:
                    return
                self.run_job(item)
            except Exception:
                # ponytail: run_job already persisted FAILED when it could; a
                # persistence outage must not kill the only worker. Log it and
                # try once more to leave the job FAILED; if that fails too the
                # job stays recoverable. No retry loop until an outage proves it.
                _LOG.exception("Job runner crashed on job %s", item)
                if item is not None:
                    self._mark_crashed(item)
            finally:
                self._queue.task_done()

    def _mark_crashed(self, job_id: UUID) -> None:
        try:
            job = self.jobs.get(job_id)
            if job is not None and not job.state.is_terminal:
                self._fail(job, JobRunnerFailureCode.CRASHED.value)
        except Exception:
            _LOG.exception("Could not mark job %s as failed", job_id)

    def _execute(self, job: TranscriptionJob) -> TranscriptionJob:
        token = _EventToken(self._cancel)
        shutdown = _EventToken(self._stopping)
        # Long work (normalization, a chunk) must also see shutdown, not just cancel.
        stop = AnyEventToken((self._cancel, self._stopping))
        try:
            if job.state is TranscriptionJobState.CANCELLING:
                return self._save(
                    job.transition_to(
                        TranscriptionJobState.CANCELLED, at=self._not_before(job)
                    )
                )
            selection = self.selections.get(job.id)
            if selection is None:
                return self._fail(job, JobRunnerFailureCode.SELECTION_MISSING.value)
            media_asset = self.media_assets.get(job.media_asset_id)
            if media_asset is None:
                return self._fail(job, JobRunnerFailureCode.MEDIA_ASSET_MISSING.value)
            if media_asset.duration_ms is None:
                return self._fail(job, JobRunnerFailureCode.DURATION_UNKNOWN.value)
            audio_source = self.audio_source_for(job.project_id, job.media_asset_id)
            result: TranscriptionResult | None = None
            redecoded_originals: Mapping[int, str] = {}
            persisted = False
            wants_speakers = _wants_diarization(selection)
            transcribe_end = (
                TRANSCRIBE_END_WITH_SPEAKERS if wants_speakers else SPEAKERS_END
            )

            def report(
                stage: float, low: float, high: float, throttle: ProgressThrottle
            ) -> None:
                """Throttled stage progress; cancellation wins over a late write."""
                nonlocal job
                if token.is_cancelled() or not throttle.ready():
                    return
                job = self._save_stage_progress(job, stage, low + (high - low) * stage)

            def ensure_transcript(current: JobSelection) -> TranscriptionResult:
                """Persist the text as soon as it exists (idempotent on resume)."""
                nonlocal result, persisted
                if result is None:
                    result = self._result_from_checkpoints(job.id)
                if not persisted:
                    self._persist_transcript(
                        job,
                        current,
                        result,
                        media_asset.duration_ms,
                        originals=redecoded_originals,
                    )
                    persisted = True
                return result

            while job.state is not TranscriptionJobState.COMPLETED:
                if token.is_cancelled():
                    return self._finish_cancelled(job)
                if self._stopping.is_set():
                    raise _Stopping
                # Work belongs to the *current* state so a recovered job resumes
                # exactly where it stopped; the transition follows the work.
                if job.state is TranscriptionJobState.PREPROCESSING:
                    if not self._derivative_exists(audio_source):
                        job = self._restart_stage(job)
                        throttle = ProgressThrottle()
                        self.audio_preparer.prepare(
                            project_id=job.project_id,
                            media_asset_id=job.media_asset_id,
                            cancellation=stop,
                            on_progress=lambda sample, throttle=throttle: report(
                                sample.processed_ms / sample.total_ms,
                                0.0,
                                PREPROCESS_END,
                                throttle,
                            ),
                        )
                elif job.state is TranscriptionJobState.TRANSCRIBING:
                    outcome = RecoverableTranscription(
                        provider=self.provider_for(selection),
                        audio_source=audio_source,
                        checkpoints=_LockedCheckpoints(
                            self.checkpoints, self._lock, self.jobs, self._cancel
                        ),
                        jobs=_LockedJobs(self.jobs, self._lock, self._cancel),
                        clock=self.clock,
                        chunk_planner=(
                            None
                            if selection.model.provider_id in self.cloud_provider_ids
                            else self.chunk_planner
                        ),
                    ).execute(
                        job=job,
                        duration_ms=media_asset.duration_ms,
                        clip=selection.clip,
                        options=TranscriptionOptions(
                            model=selection.model,
                            language=selection.language,
                            glossary=selection.glossary,
                            quality_profile=selection.quality_profile,
                            prompt=selection.prompt,
                        ),
                        chunk_duration_ms=self.chunk_duration_ms,
                        overlap_ms=self.overlap_ms,
                        on_progress=self._on_progress,
                        cancellation=token,
                        shutdown=shutdown,
                        progress_range=(PREPROCESS_END, transcribe_end),
                    )
                    job = outcome.job
                    if outcome.cancelled:
                        return job
                    if outcome.stopped:
                        raise _Stopping
                    result = outcome.result
                    if selection.model.provider_id not in self.cloud_provider_ids:
                        fallback = (
                            None
                            if self.fallback_redecode_for is None
                            else self.fallback_redecode_for(selection)
                        )
                        effective_language = selection.language or (
                            result.language
                            if ModelCapability.LANGUAGE_DETECTION
                            in selection.model.capabilities
                            else None
                        )
                        try:
                            redecoded = redecode_flagged_spans(
                                result.segments,
                                audio_source=audio_source,
                                provider=self.provider_for(selection),
                                options=TranscriptionOptions(
                                    model=selection.model,
                                    language=effective_language,
                                    glossary=selection.glossary,
                                    quality_profile=selection.quality_profile,
                                    prompt=selection.prompt,
                                ),
                                duration_ms=media_asset.duration_ms,
                                fallback_provider=(
                                    None if fallback is None else fallback[0]
                                ),
                                fallback_model=(
                                    None if fallback is None else fallback[1]
                                ),
                                cancellation=stop,
                            )
                            result = replace(result, segments=redecoded.segments)
                            redecoded_originals = redecoded.originals
                        except Exception as error:
                            if token.is_cancelled():
                                return self._finish_cancelled(job)
                            if self._stopping.is_set():
                                raise _Stopping from error
                            _LOG.warning(
                                "Flagged span re-decode skipped for job %s: %s",
                                job.id,
                                error,
                            )
                elif job.state is TranscriptionJobState.ALIGNING:
                    # The text is final here: show it before the speakers exist.
                    ensure_transcript(selection)
                elif job.state is TranscriptionJobState.DIARIZING:
                    ensure_transcript(
                        selection
                    )  # also for jobs recovered from older runs
                    if wants_speakers:
                        if job.stage_progress is not None:
                            job = self._restart_stage(job)  # the work starts over
                        throttle = ProgressThrottle()
                        diarized, selection = self._diarize(
                            job,
                            selection,
                            audio_source,
                            token,
                            lambda stage, throttle=throttle: report(
                                stage,
                                TRANSCRIBE_END_WITH_SPEAKERS,
                                SPEAKERS_END,
                                throttle,
                            ),
                        )
                        selection = self._assign_speakers(job, selection, diarized)
                elif job.state is TranscriptionJobState.PERSISTING:
                    # ponytail: a job that an older version left here keeps its
                    # text but no speakers; newer runs assign them in DIARIZING.
                    final = ensure_transcript(selection)
                    if selection.diarization is None:
                        selection = self._assign_provider_speakers(
                            job, selection, final
                        )
                # QUEUED / PROBING / MERGING: no work yet.
                # ponytail: the original was probed at import; PROBING exists for
                # the state contract and future re-validation.
                job = self._advance(job)
            return job
        except _Stopping:
            return job
        except Exception as error:
            # Boundary: whatever the adapters raise ends in a persisted FAILED
            # (or CANCELLED) job; the traceback is logged because only the code
            # is stored.
            job = self._latest(job)
            if token.is_cancelled() or job.state is TranscriptionJobState.CANCELLING:
                return self._finish_cancelled(job)
            if self._stopping.is_set():
                # Shutdown interrupted the work (e.g. normalization): resumable.
                _LOG.info("Job %s left resumable on shutdown (%s)", job.id, error)
                return job
            code = _error_code(error)
            _LOG.error("Job %s failed (%s)", job.id, code, exc_info=error)
            return self._fail(job, code)

    def _diarize(
        self,
        job: TranscriptionJob,
        selection: JobSelection,
        audio_source: InferenceAudioSource,
        token: _EventToken,
        on_progress: Callable[[float], None] | None = None,
    ) -> tuple[DiarizationResult | None, JobSelection]:
        """Run diarization; a failure is recorded and never loses the transcript."""
        options = selection.diarization
        assert options is not None
        stop = AnyEventToken((self._cancel, self._stopping))
        try:
            # The ASR engine and the diarization models must not share memory.
            self.release_asr(selection)
            if self.diarization_provider_for is None:
                raise DiarizationError(
                    DiarizationFailureCode.RUNTIME_UNAVAILABLE,
                    "Speaker diarization is not wired.",
                )
            provider = self.diarization_provider_for()
            if not self._derivative_exists(audio_source):
                # A speakers-only rerun may find the derivative gone.
                self.audio_preparer.prepare(
                    project_id=job.project_id,
                    media_asset_id=job.media_asset_id,
                    cancellation=stop,
                )
            with audio_source.open(selection.clip) as audio:
                result = provider.diarize(
                    audio=audio,
                    options=options,
                    cancellation=stop,
                    on_progress=on_progress,
                )
            if selection.clip is not None:
                result = _shift_turns(result, selection.clip.start_ms)
            return result, selection
        except Exception as error:
            # Diarization is best-effort: its failure is recorded (and logged
            # there) and the transcript is kept. Cancel/shutdown re-raise.
            if token.is_cancelled():
                raise
            if self._stopping.is_set():
                raise _Stopping from error
            return None, self._record_diarization_error(job, selection, error)

    def _assign_speakers(
        self,
        job: TranscriptionJob,
        selection: JobSelection,
        diarized: DiarizationResult | None,
    ) -> JobSelection:
        if diarized is None:
            return selection  # the failure was already recorded
        try:
            if self.assign_speakers is None:
                raise DiarizationError(
                    DiarizationFailureCode.RUNTIME_UNAVAILABLE,
                    "Speaker assignment is not wired.",
                )
            self.assign_speakers.execute(transcript_id_for(job.id), diarized)
        except Exception as error:  # best-effort: recorded and logged, not fatal
            return self._record_diarization_error(job, selection, error)
        return selection

    def _assign_provider_speakers(
        self,
        job: TranscriptionJob,
        selection: JobSelection,
        result: TranscriptionResult,
    ) -> JobSelection:
        """Entities for the labels a cloud ASR already gave; idempotent on resume."""
        if self.assign_provider_speakers is None:
            return selection
        transcript_id = transcript_id_for(job.id)
        labels = {
            uuid5(transcript_id, f"segment:{index}"): item.speaker
            for index, item in enumerate(result.segments)
            if item.speaker and item.text.strip()
        }
        if not labels:
            return selection
        try:
            self.assign_provider_speakers.execute(transcript_id, job.project_id, labels)
        except Exception as error:  # best-effort: recorded and logged, not fatal
            return self._record_diarization_error(job, selection, error)
        return selection

    def _record_diarization_error(
        self, job: TranscriptionJob, selection: JobSelection, error: Exception
    ) -> JobSelection:
        code = _error_code(error, DiarizationFailureCode.PROVIDER_FAILED.value)
        _LOG.error("Diarization failed for job %s (%s)", job.id, code, exc_info=error)
        self.selections.record_diarization_error(job.id, code)
        return replace(selection, diarization_error_code=code)

    def _on_progress(self, progress: ChunkProgress) -> None:
        # Progress was persisted atomically with the checkpoint; this hook only
        # gives shutdown a safe point between recoverable units.
        del progress
        if self._stopping.is_set():
            raise _Stopping

    def _advance(self, job: TranscriptionJob) -> TranscriptionJob:
        if job.state is TranscriptionJobState.CANCELLING:
            return job  # a cancel won a write race; the loop finishes it
        successor = {
            TranscriptionJobState.QUEUED: TranscriptionJobState.PROBING,
            TranscriptionJobState.PROBING: TranscriptionJobState.PREPROCESSING,
            TranscriptionJobState.PREPROCESSING: TranscriptionJobState.TRANSCRIBING,
            TranscriptionJobState.TRANSCRIBING: TranscriptionJobState.ALIGNING,
            TranscriptionJobState.ALIGNING: TranscriptionJobState.DIARIZING,
            TranscriptionJobState.DIARIZING: TranscriptionJobState.MERGING,
            TranscriptionJobState.MERGING: TranscriptionJobState.PERSISTING,
            TranscriptionJobState.PERSISTING: TranscriptionJobState.COMPLETED,
        }[job.state]
        return self._save(job.transition_to(successor, at=self._not_before(job)))

    def _save_stage_progress(
        self, job: TranscriptionJob, stage: float, progress: float
    ) -> TranscriptionJob:
        """Persist progress inside the current stage (callers throttle)."""
        updated = job.with_stage_progress(
            max(stage, job.stage_progress or 0.0),
            progress=progress,
            at=self._not_before(job),
        )
        return self._save(updated)

    def _restart_stage(self, job: TranscriptionJob) -> TranscriptionJob:
        return job.restart_stage(at=self._not_before(job))

    def _derivative_exists(self, audio_source: InferenceAudioSource) -> bool:
        try:
            with audio_source.open():
                return True
        except InferenceAudioError as error:
            if error.code is InferenceAudioFailureCode.NOT_FOUND:
                return False
            raise

    def _result_from_checkpoints(self, job_id: UUID) -> TranscriptionResult:
        segments: list[TranscriptionSegment] = []
        language: str | None = None
        for checkpoint in self.checkpoints.list_for_job(job_id):
            segments.extend(checkpoint.segments)
            language = merge_transcription_language(language, checkpoint.language)
        return TranscriptionResult(tuple(segments), language)

    def _persist_transcript(
        self,
        job: TranscriptionJob,
        selection: JobSelection,
        result: TranscriptionResult,
        audio_duration_ms: int | None = None,
        *,
        originals: Mapping[int, str] | None = None,
    ) -> None:
        transcript_id = transcript_id_for(job.id)
        # Identities are deterministic, so a crash between the transcript insert
        # and the last segment (or before COMPLETED) resumes by adding only the
        # missing segments instead of duplicating or skipping them.
        if self.transcripts.get(transcript_id) is None:
            self.transcripts.add(
                Transcript(
                    job.project_id,
                    job.media_asset_id,
                    id=transcript_id,
                    language=result.language or selection.language,
                    created_at=self._not_before(job),
                )
            )
        stored = {s.id for s in self.segments.list_by_transcript(transcript_id)}
        batch_flags = sequence_quality_flags(
            result.segments, audio_duration_ms=audio_duration_ms
        )
        for index, item in enumerate(result.segments):
            segment_id = uuid5(transcript_id, f"segment:{index}")
            # Whisper prefixes a word-boundary space; it is not content. A
            # whitespace-only span has no literal text to keep.
            text = item.text.strip()
            if text and segment_id not in stored:
                original_text = None if originals is None else originals.get(index)
                flags = batch_flags[index]
                if original_text is not None and AUTO_REDECODED not in flags:
                    flags = (*flags, AUTO_REDECODED)
                self.segments.add(
                    Segment(
                        transcript_id,
                        item.start_ms,
                        item.end_ms,
                        text,
                        id=segment_id,
                        words=_domain_words(segment_id, item),
                        # S13.04: hints only; ``text`` stays the literal ASR output.
                        quality_flags=flags,
                        avg_logprob=item.avg_logprob,
                        original_text=original_text,
                    )
                )

    def _latest(self, job: TranscriptionJob) -> TranscriptionJob:
        """Re-read after a failure so persisted checkpoint progress is kept."""
        persisted = self.jobs.get(job.id)
        return job if persisted is None or persisted.state.is_terminal else persisted

    def _finish_cancelled(self, job: TranscriptionJob) -> TranscriptionJob:
        at = self._not_before(job)
        if job.state is not TranscriptionJobState.CANCELLING:
            job = job.transition_to(TranscriptionJobState.CANCELLING, at=at)
        return self._save(job.transition_to(TranscriptionJobState.CANCELLED, at=at))

    def _fail(self, job: TranscriptionJob, code: str) -> TranscriptionJob:
        failed = job.transition_to(
            TranscriptionJobState.FAILED,
            at=self._not_before(job),
            error_code=code,
        )
        saved = self._save(failed)
        return saved if saved is failed else self._finish_cancelled(saved)

    def _save(self, job: TranscriptionJob) -> TranscriptionJob:
        """Persist ``job``, or return the persisted CANCELLING it must not replace."""
        with self._lock:
            cancelling = _confirmed_cancel(self.jobs, self._cancel, job)
            if cancelling is not None:
                return cancelling
            self.jobs.save(job)
        return job

    def _not_before(self, job: TranscriptionJob) -> datetime:
        return not_before(self.clock(), job.updated_at)


def _domain_words(segment_id: UUID, item: TranscriptionSegment) -> tuple[Word, ...]:
    """Words for one segment: trimmed, non-empty, inside it, ids stable on resume."""
    stripped: list[TranscriptionWord] = []
    for word in item.words:
        text = word.text.strip()  # same boundary-space rule as the segment text
        if text:
            stripped.append(replace(word, text=text))
    return tuple(
        Word(
            segment_id,
            word.start_ms,
            word.end_ms,
            word.text,
            id=uuid5(segment_id, f"word:{index}"),
        )
        for index, word in enumerate(
            clamp_words(tuple(stripped), item.start_ms, item.end_ms)
        )
    )


def _shift_turns(result: DiarizationResult, offset_ms: int) -> DiarizationResult:
    """Move turns heard in a clip onto the original recording's timeline."""
    return DiarizationResult(
        tuple(
            DiarizedTurn(
                turn.start_ms + offset_ms, turn.end_ms + offset_ms, turn.cluster
            )
            for turn in result.turns
        )
    )


def _wants_diarization(selection: JobSelection) -> bool:
    """Requested, and not already given up on (a recorded failure is final)."""
    return (
        selection.diarization is not None and selection.diarization_error_code is None
    )


def _error_code(
    error: BaseException, default: str = JobRunnerFailureCode.INTERNAL.value
) -> str:
    """Adapters raise typed errors whose ``code`` is already a stable identifier."""
    code: object = getattr(error, "code", None)
    if isinstance(code, StrEnum):
        return code.value
    return default


__all__ = [
    "AudioSourceFactory",
    "DiarizationProviderFactory",
    "InferenceAudioPreparer",
    "JobNotFound",
    "JobRunner",
    "JobRunnerFailureCode",
    "JobTerminal",
    "ProviderFactory",
    "ReleaseAsr",
    "transcript_id_for",
]
