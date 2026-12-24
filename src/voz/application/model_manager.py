"""Query and remove locally installed models, always by canonical catalog id."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Protocol
from uuid import UUID

from voz.application.admission import AdmissionGate
from voz.application.asr_device_selection import HardwareCapabilities
from voz.application.hardware_recommendation import (
    PARAKEET_LONG_AUDIO_REASON,
    PARAKEET_MODEL_ID,
    is_measured,
    recommend,
)
from voz.application.model_keys import model_key, normalize_key
from voz.application.ports.disk_space import DiskLocation, DiskSpacePort
from voz.application.ports.external_models import ExternalModelSource
from voz.application.ports.transcription_job_selection import JobSelection
from voz.domain.entities.model_descriptor import ModelDescriptor
from voz.domain.entities.processing_profile import DevicePreference
from voz.domain.entities.synthesis_job import SynthesisJob
from voz.domain.entities.transcription_job import TranscriptionJob


class CatalogFile(Protocol):
    @property
    def size_bytes(self) -> int: ...


class CatalogItem(Protocol):
    """Shape of an infrastructure catalog entry, without importing it."""

    @property
    def descriptor(self) -> ModelDescriptor: ...
    @property
    def files(self) -> Sequence[CatalogFile]: ...
    @property
    def license(self) -> str: ...
    @property
    def multilingual(self) -> bool: ...
    @property
    def kind(self) -> str:
        """``asr``, ``diarization`` or ``tts``."""
        ...

    @property
    def requires(self) -> str | None:
        """Runtime the model needs to be usable (``whisper-cli``), if any."""
        ...

    @property
    def runtime_available(self) -> bool: ...
    @property
    def languages(self) -> tuple[str, ...]:
        """ISO 639-1 codes the entry declares; empty when it lists none."""
        ...

    @property
    def license_id(self) -> str | None:
        """One SPDX identifier for the weights, or ``None``."""
        ...

    @property
    def ram_bytes(self) -> int | None:
        """Measured peak memory, only where a measurement exists."""
        ...

    @property
    def published_quality(self) -> tuple[PublishedFigure, ...]: ...


class ModelCatalog(Protocol):
    def entries(self) -> Sequence[CatalogItem]: ...


class ModelStore(Protocol):
    def is_installed(self, descriptor: ModelDescriptor) -> bool: ...
    def disk_usage(self, descriptor: ModelDescriptor) -> int | None: ...
    def reclaimable_usage(self, descriptor: ModelDescriptor) -> int | None: ...
    def remove(self, descriptor: ModelDescriptor) -> int: ...


class RecoverableJobs(Protocol):
    """Subset of ``TranscriptionJobRepository``: jobs that have not finished."""

    def list_recoverable(self) -> Sequence[TranscriptionJob]: ...


class RecoverableSynthesisJobs(Protocol):
    """Subset of ``SynthesisJobRepository``: synthesis jobs not finished."""

    def list_recoverable(self) -> Sequence[SynthesisJob]: ...


class SelectionLookup(Protocol):
    """Subset of ``TranscriptionJobSelectionRepository``."""

    def get(self, job_id: UUID) -> JobSelection | None: ...


class ModelManagementFailureCode:
    DELETE_UNCONFIRMED = "model_delete_unconfirmed"
    NOT_INSTALLED = "model_not_installed"
    IN_USE = "model_in_use"
    REMOVE_FAILED = "model_remove_failed"


class ModelManagementError(Exception):
    """Typed failure with a stable code and a path-free message."""

    def __init__(self, code: str, user_message: str) -> None:
        self.code = code
        self.user_message = user_message
        super().__init__(user_message)


@dataclass(frozen=True, slots=True)
class PublishedFigure:
    """An error rate read in a primary source, for the upstream model."""

    metric: str
    """``wer`` (word error rate)."""
    value: float
    """A fraction: 0.056 is 5.6 %."""
    dataset: str
    language: str
    source_url: str
    note: str


@dataclass(frozen=True, slots=True)
class ExternalOrigin:
    origin: str


_MODEL_DISPLAY_NAME_CODES: dict[tuple[str, str], str] = {
    ("faster-whisper", "tiny"): "model.name.faster_whisper.tiny",
    ("faster-whisper", "base"): "model.name.faster_whisper.base",
    ("faster-whisper", "small"): "model.name.faster_whisper.small",
    ("faster-whisper", "medium"): "model.name.faster_whisper.medium",
    ("faster-whisper", "large-v3"): "model.name.faster_whisper.large_v3",
    ("faster-whisper", "turbo"): "model.name.faster_whisper.turbo",
    ("diarization", "sherpa-default"): "model.name.diarization.sherpa_default",
    ("sherpa-onnx-tts", "piper-es_MX-ald-medium"): "model.name.tts.piper_es_mx_ald",
    (
        "sherpa-onnx-tts",
        "piper-es_MX-claude-high-int8",
    ): "model.name.tts.piper_es_mx_claude",
    (
        "sherpa-onnx-tts",
        "piper-es_ES-davefx-medium",
    ): "model.name.tts.piper_es_es_davefx",
    (
        "sherpa-onnx-tts",
        "piper-en_US-lessac-medium",
    ): "model.name.tts.piper_en_us_lessac",
    ("sherpa-onnx-tts", "kitten-nano-en-v0_8-int8"): "model.name.tts.kitten_nano_en",
    ("sherpa-onnx-tts", "kitten-mini-en-v0_8"): "model.name.tts.kitten_mini_en",
    ("sherpa-onnx-tts", "kokoro-int8-multi-lang-v1_0"): "model.name.tts.kokoro_multi",
}


def model_display_name_code(provider_id: str, model_id: str) -> str | None:
    """Stable UI translation code for built-in catalog models, or ``None``."""
    return _MODEL_DISPLAY_NAME_CODES.get((provider_id, model_id))


@dataclass(frozen=True, slots=True)
class ModelStatus:
    key: str
    provider_id: str
    kind: str
    requires: str | None
    runtime_available: bool
    model_id: str
    display_name: str
    source: str | None
    revision: str | None
    license: str
    multilingual: bool
    capabilities: tuple[str, ...]
    """``ModelCapability`` values the model declares, sorted (vocabulary in
    ``docs/api/models.md``)."""
    profile: str | None
    size_bytes: int
    installed: bool
    disk_bytes: int | None
    reclaimable_bytes: int | None
    """Bytes freed by deleting it: ``disk_bytes`` minus files shared (hardlinked)
    with another tool's cache, which stay on disk. ``None`` when not installed."""
    shared_bytes: int | None
    """``disk_bytes - reclaimable_bytes``: the model's size that deleting would not
    free because another copy (e.g. Buzz) still holds it."""
    external: tuple[ExternalOrigin, ...]
    languages: tuple[str, ...] = ()
    """Declared ISO 639-1 codes; empty with ``multilingual`` means not listed."""
    device: str = "cpu_only"
    """``gpu_preferred`` (also runs on CPU) or ``cpu_only``."""
    license_id: str | None = None
    ram_bytes: int | None = None
    published_quality: tuple[PublishedFigure, ...] = ()
    display_name_code: str | None = None
    recommended: bool = False
    recommendation_reason: str | None = None


@dataclass(frozen=True, slots=True)
class DiskSummary:
    models_bytes: int
    free_bytes: int | None
    reclaimable_bytes: int = 0
    """Sum of ``reclaimable_bytes`` of the installed models."""


@dataclass(frozen=True, slots=True)
class ModelList:
    models: tuple[ModelStatus, ...]
    disk: DiskSummary
    custom_engines: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ListModels:
    catalog: ModelCatalog
    store: ModelStore
    disk_space: DiskSpacePort | None = None
    external: ExternalModelSource | None = None
    custom_engines: tuple[str, ...] = ()
    hardware_probe: Callable[[], HardwareCapabilities | None] | None = None

    def execute(self) -> ModelList:
        candidates = () if self.external is None else self.external.find_candidates()
        hardware = None if self.hardware_probe is None else self.hardware_probe()
        measured = hardware is not None and is_measured(hardware)
        models: list[ModelStatus] = []
        for entry in self.catalog.entries():
            descriptor = entry.descriptor
            recommended = False
            recommendation_reason: str | None = None
            is_parakeet = (
                descriptor.provider_id == "sherpa-onnx-asr"
                and descriptor.model_id == PARAKEET_MODEL_ID
            )
            if (
                entry.kind == "asr"
                and entry.runtime_available
                and (descriptor.provider_id == "faster-whisper" or is_parakeet)
            ):
                rec = (
                    recommend(descriptor.model_id, hardware)
                    if measured and hardware is not None
                    else None
                )
                if rec is not None:
                    recommended = rec.recommended
                    recommendation_reason = rec.reason
                elif is_parakeet:
                    recommendation_reason = PARAKEET_LONG_AUDIO_REASON
            installed = self.store.is_installed(descriptor)
            disk_bytes = self.store.disk_usage(descriptor) if installed else None
            reclaimable = (
                self.store.reclaimable_usage(descriptor) if installed else None
            )
            origins = sorted(
                {
                    item.origin
                    for item in candidates
                    if (item.source, item.revision) == descriptor.provenance
                }
            )
            models.append(
                ModelStatus(
                    key=model_key(descriptor),
                    provider_id=descriptor.provider_id,
                    kind=entry.kind,
                    requires=entry.requires,
                    runtime_available=entry.runtime_available,
                    model_id=descriptor.model_id,
                    display_name=descriptor.display_name,
                    display_name_code=model_display_name_code(
                        descriptor.provider_id, descriptor.model_id
                    ),
                    source=descriptor.source,
                    revision=descriptor.revision,
                    license=entry.license,
                    multilingual=entry.multilingual,
                    capabilities=tuple(
                        sorted(c.value for c in descriptor.capabilities)
                    ),
                    profile=None
                    if descriptor.profile is None
                    else descriptor.profile.name.value,
                    size_bytes=sum(file.size_bytes for file in entry.files),
                    installed=installed,
                    disk_bytes=disk_bytes,
                    reclaimable_bytes=reclaimable,
                    shared_bytes=(
                        None
                        if disk_bytes is None or reclaimable is None
                        else max(0, disk_bytes - reclaimable)
                    ),
                    external=tuple(ExternalOrigin(origin) for origin in origins),
                    languages=tuple(entry.languages),
                    device=(
                        DevicePreference.CPU_ONLY
                        if descriptor.profile is None
                        else descriptor.profile.device_preference
                    ).value,
                    license_id=entry.license_id,
                    ram_bytes=entry.ram_bytes,
                    published_quality=tuple(entry.published_quality),
                    recommended=recommended,
                    recommendation_reason=recommendation_reason,
                )
            )
        # ponytail: models share the data volume with originals/derivatives.
        free = (
            None
            if self.disk_space is None
            else self.disk_space.free_bytes(DiskLocation.ORIGINALS)
        )
        used = sum(item.disk_bytes or 0 for item in models)
        reclaimable_total = sum(item.reclaimable_bytes or 0 for item in models)
        return ModelList(
            tuple(models),
            DiskSummary(used, free, reclaimable_total),
            self.custom_engines,
        )


@dataclass(frozen=True, slots=True)
class RemovedModel:
    key: str
    model_id: str
    freed_bytes: int


@dataclass(frozen=True, slots=True)
class RemoveModel:
    catalog: ModelCatalog
    store: ModelStore
    jobs: RecoverableJobs
    selections: SelectionLookup
    on_removed: Callable[[ModelDescriptor], None] | None = None
    """Called after a successful delete, e.g. to drop an engine cached on its files."""
    admission: AdmissionGate = field(default_factory=AdmissionGate)
    """Shared with job creation; the default is a private gate."""
    synthesis_jobs: RecoverableSynthesisJobs | None = None
    """Speech synthesis jobs; one still rendering with a model blocks its delete."""

    def execute(self, model_id: str, confirm: str | None) -> RemovedModel:
        """Delete the pinned install after exact-id confirmation and an in-use check.

        ``model_id`` is a key (``provider:model``) or a bare faster-whisper id;
        ``confirm`` must repeat it exactly as sent.
        """
        if confirm != model_id:
            raise ModelManagementError(
                ModelManagementFailureCode.DELETE_UNCONFIRMED,
                "Repeat the exact model id to confirm deletion.",
            )
        key = normalize_key(model_id)
        entry = next(
            (
                item
                for item in self.catalog.entries()
                if model_key(item.descriptor) == key
            ),
            None,
        )
        if entry is None or not self.store.is_installed(entry.descriptor):
            raise ModelManagementError(
                ModelManagementFailureCode.NOT_INSTALLED,
                "The model is not installed.",
            )
        descriptor = entry.descriptor
        # The in-use check and the delete are atomic against job creation.
        with self.admission.hold():
            for job in self.jobs.list_recoverable():
                selection = self.selections.get(job.id)
                if selection is not None and (
                    _uses_asr_model(selection, descriptor)
                    if entry.kind != "diarization"
                    else _wants_speakers(selection)
                ):
                    raise _in_use()
            if self.synthesis_jobs is not None and any(
                (job.request.provider_id, job.request.model_id) == descriptor.identity
                for job in self.synthesis_jobs.list_recoverable()
            ):
                raise _in_use()
            try:
                freed = self.store.remove(descriptor)
            except OSError as error:
                raise ModelManagementError(
                    ModelManagementFailureCode.REMOVE_FAILED,
                    "The model could not be removed.",
                ) from error
        if self.on_removed is not None:
            self.on_removed(descriptor)
        return RemovedModel(key, descriptor.model_id, freed)


def _in_use() -> ModelManagementError:
    return ModelManagementError(
        ModelManagementFailureCode.IN_USE,
        "The model is used by a job that has not finished.",
    )


def _uses_asr_model(selection: JobSelection, descriptor: ModelDescriptor) -> bool:
    return (
        selection.model.identity == descriptor.identity
        and selection.model.provenance == descriptor.provenance
    )


def _wants_speakers(selection: JobSelection) -> bool:
    """Diarization requested and not already given up on (a recorded error is final)."""
    return (
        selection.diarization is not None and selection.diarization_error_code is None
    )


__all__ = [
    "DiskSummary",
    "ExternalOrigin",
    "ListModels",
    "ModelCatalog",
    "ModelList",
    "ModelManagementError",
    "ModelManagementFailureCode",
    "ModelStatus",
    "ModelStore",
    "RecoverableSynthesisJobs",
    "RemoveModel",
    "RemovedModel",
    "model_display_name_code",
]
