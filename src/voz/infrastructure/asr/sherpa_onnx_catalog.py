"""First-class pinned catalog and safe store for sherpa-onnx ASR models."""

from __future__ import annotations

import json
import os
import shutil
import tarfile
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

from voz.application.ports.model_installation import (
    CancelCheck,
    ModelFile,
    ModelInstallationError,
    ModelInstallationFailureCode,
    ProgressCallback,
)
from voz.application.ports.transcription_options import (
    InstallationStatus,
    ModelRegistration,
)
from voz.domain.entities.model_descriptor import ModelCapability, ModelDescriptor
from voz.infrastructure.artifact_download import ArtifactFetcher
from voz.infrastructure.asr.sherpa_onnx_options import (
    PROVIDER_ID,
    SHERPA_ONNX_PROFILE,
)

_Code = ModelInstallationFailureCode
_MANIFEST_NAME = ".voz-sherpa-asr.json"
_CUSTOM_MANIFEST_NAME = ".voz-custom.json"
_MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024  # 1 GiB decompression-bomb guard

PARAKEET_MODEL_ID = "parakeet-tdt-0.6b-v3-int8"
PARAKEET_LANGUAGES: tuple[str, ...] = (
    "bg",
    "cs",
    "da",
    "de",
    "el",
    "en",
    "es",
    "et",
    "fi",
    "fr",
    "hr",
    "hu",
    "it",
    "lt",
    "lv",
    "mt",
    "nl",
    "pl",
    "pt",
    "ro",
    "ru",
    "sk",
    "sl",
    "sv",
    "uk",
)


@dataclass(frozen=True, slots=True)
class SherpaAsrArtifact:
    """One pinned sherpa-onnx ASR release archive."""

    model_id: str
    name: str
    url: str
    size_bytes: int
    sha256: str
    archive_root: str
    file_roles: Mapping[str, str]
    license: str
    license_id: str


PARAKEET_ARCHIVE = SherpaAsrArtifact(
    model_id=PARAKEET_MODEL_ID,
    name="sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
    url=(
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
        "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2"
    ),
    size_bytes=488_251_891,
    sha256="a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1",
    archive_root="sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8",
    file_roles={
        "encoder": "encoder.int8.onnx",
        "decoder": "decoder.int8.onnx",
        "joiner": "joiner.int8.onnx",
        "tokens": "tokens.txt",
    },
    license="CC-BY-4.0 (NVIDIA Parakeet TDT 0.6B v3)",
    license_id="CC-BY-4.0",
)

PARAKEET_DESCRIPTOR = ModelDescriptor(
    provider_id=PROVIDER_ID,
    model_id=PARAKEET_MODEL_ID,
    display_name="Parakeet TDT 0.6B v3 (Parakeet Ultra)",
    capabilities=frozenset(
        {
            ModelCapability.TRANSCRIPTION,
            ModelCapability.CPU,
            ModelCapability.WORD_TIMESTAMPS,
        }
    ),
    source="nvidia/parakeet-tdt-0.6b-v3",
    revision="541d1f99c6b0c3cd0b11a95167540bb8edefd82b",
    profile=SHERPA_ONNX_PROFILE,
)

PARAKEET_FILES: tuple[ModelFile, ...] = (
    ModelFile(
        PARAKEET_ARCHIVE.name,
        PARAKEET_ARCHIVE.size_bytes,
        PARAKEET_ARCHIVE.sha256,
    ),
)

_OPTIONAL_NOTICE_FILES = ("LICENSE", "README.md")


def _safe_member_name(name: str) -> PurePosixPath | None:
    if not name or "\x00" in name or "\\" in name or name.startswith("/"):
        return None
    parts = name.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    return PurePosixPath(*parts)


class SherpaAsrModelStore:
    """Download, verify and safely extract a pinned sherpa-onnx ASR archive."""

    def __init__(
        self,
        *,
        data_root: Path,
        artifact: SherpaAsrArtifact = PARAKEET_ARCHIVE,
        network_timeout_seconds: float = 30.0,
    ) -> None:
        models_root = Path(data_root).absolute() / "models"
        self._artifact = artifact
        self._directory = models_root / PROVIDER_ID / artifact.model_id
        self._staging = models_root / f"{PROVIDER_ID}.{artifact.model_id}.installing"
        self._fetcher = ArtifactFetcher(
            self._staging,
            label="sherpa-onnx ASR model",
            timeout_seconds=network_timeout_seconds,
        )

    def _matches_descriptor(self, descriptor: ModelDescriptor) -> bool:
        return (
            descriptor.provider_id == PROVIDER_ID
            and descriptor.model_id == self._artifact.model_id
        )

    def matches(self, descriptor: ModelDescriptor) -> bool:
        """Return True when this store owns ``descriptor``."""
        return self._matches_descriptor(descriptor)

    def _manifest_valid(self) -> bool:
        if self._directory.is_symlink():
            return False
        try:
            manifest = json.loads((self._directory / _MANIFEST_NAME).read_text())
            sizes = manifest["files"]
            if manifest["sources"] != self._sources():
                return False
            for name, size in sizes.items():
                target = self._directory / name
                if target.is_symlink() or target.stat().st_size != size:
                    return False
            required = set(self._artifact.file_roles.values()) | {_CUSTOM_MANIFEST_NAME}
            return not (required - set(sizes))
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return False

    def is_installed(self, descriptor: ModelDescriptor) -> bool:
        return self._matches_descriptor(descriptor) and self._manifest_valid()

    def resolve_path(self, descriptor: ModelDescriptor) -> Path:
        if not self.is_installed(descriptor):
            raise ModelInstallationError(
                _Code.NOT_INSTALLED,
                "The requested sherpa-onnx ASR model is not installed.",
            )
        return self._directory

    def disk_usage(self, descriptor: ModelDescriptor) -> int | None:
        if not self.is_installed(descriptor):
            return None
        return sum(
            item.stat().st_size
            for item in self._directory.iterdir()
            if item.is_file() and not item.is_symlink()
        )

    def reclaimable_usage(self, descriptor: ModelDescriptor) -> int | None:
        return self.disk_usage(descriptor)

    def remove(self, descriptor: ModelDescriptor) -> int:
        if not self._matches_descriptor(descriptor):
            return 0
        freed = 0
        for directory in (self._directory, self._staging):
            if directory.is_symlink():
                directory.unlink()
            elif directory.is_dir():
                freed += sum(
                    item.stat().st_size
                    for item in directory.rglob("*")
                    if item.is_file() and not item.is_symlink()
                )
                shutil.rmtree(directory)
        return freed

    def install(
        self,
        *,
        progress: ProgressCallback | None = None,
        cancelled: CancelCheck | None = None,
    ) -> Path:
        if self._manifest_valid():
            return self._directory
        total = self._artifact.size_bytes

        def report(done: int) -> None:
            if progress is not None:
                progress(min(done, total), total)

        try:
            if self._staging.is_symlink():
                self._staging.unlink()
            self._staging.mkdir(mode=0o700, parents=True, exist_ok=True)
            archive = self._fetcher.fetch(self._artifact, report, cancelled)
            for target_name in (
                *self._artifact.file_roles.values(),
                *_OPTIONAL_NOTICE_FILES,
                _CUSTOM_MANIFEST_NAME,
                _MANIFEST_NAME,
            ):
                stale = self._staging / target_name
                if stale.is_symlink() or stale.is_file():
                    stale.unlink()
            try:
                sizes = self._extract_archive(archive, cancelled=cancelled)
            except ModelInstallationError as error:
                if error.code is _Code.INVALID_SNAPSHOT:
                    shutil.rmtree(self._staging, ignore_errors=True)
                raise
            archive.unlink(missing_ok=True)
            self._publish(sizes)
        except ModelInstallationError:
            raise
        except OSError as error:
            raise ModelInstallationError(
                _Code.IO_ERROR, "The sherpa-onnx ASR model could not be written."
            ) from error
        if not self._manifest_valid():
            raise ModelInstallationError(
                _Code.INVALID_SNAPSHOT, "The sherpa-onnx ASR model is incomplete."
            )
        return self._directory

    def _sources(self) -> dict[str, str]:
        return {self._artifact.name: self._artifact.sha256}

    def _extract_archive(
        self, archive: Path, *, cancelled: CancelCheck | None = None
    ) -> dict[str, int]:
        required_targets = {
            f"{self._artifact.archive_root}/{filename}": filename
            for filename in self._artifact.file_roles.values()
        }
        optional_targets = {
            f"{self._artifact.archive_root}/{name}": name
            for name in _OPTIONAL_NOTICE_FILES
        }
        wanted = {**required_targets, **optional_targets}
        sizes: dict[str, int] = {}
        extracted_bytes = 0
        try:
            with tarfile.open(archive, "r:bz2") as bundle:
                for info in bundle.getmembers():
                    parsed = _safe_member_name(info.name)
                    if parsed is None:
                        raise self._invalid()
                    key = parsed.as_posix()
                    target_name = wanted.get(key)
                    if target_name is None:
                        if not info.isdir() and not info.isreg():
                            raise self._invalid()
                        continue
                    if not info.isreg() or target_name in sizes or info.size < 0:
                        raise self._invalid()
                    source = bundle.extractfile(info)
                    if source is None:
                        raise self._invalid()
                    dest = self._staging / target_name
                    written = 0
                    with source, dest.open("xb") as output:
                        while chunk := source.read(65_536):
                            if cancelled is not None and cancelled():
                                raise ModelInstallationError(
                                    _Code.CANCELLED,
                                    "The sherpa-onnx ASR model install was cancelled.",
                                )
                            written += len(chunk)
                            extracted_bytes += len(chunk)
                            if extracted_bytes > _MAX_EXTRACTED_BYTES:
                                raise self._invalid()
                            output.write(chunk)
                        output.flush()
                        os.fsync(output.fileno())
                    if written != info.size:
                        raise self._invalid()
                    sizes[target_name] = written
        except ModelInstallationError:
            raise
        except (tarfile.TarError, EOFError, OSError) as error:
            raise self._invalid() from error
        missing = set(self._artifact.file_roles.values()) - set(sizes)
        if missing:
            raise self._invalid()
        return sizes

    def _publish(self, sizes: dict[str, int]) -> None:
        custom_payload = {
            "family": "nemo_transducer",
            "file_roles": dict(self._artifact.file_roles),
        }
        custom_path = self._staging / _CUSTOM_MANIFEST_NAME
        custom_text = json.dumps(custom_payload, indent=2)
        with custom_path.open("w", encoding="utf-8") as output:
            output.write(custom_text)
            output.flush()
            os.fsync(output.fileno())
        sizes[_CUSTOM_MANIFEST_NAME] = len(custom_text.encode("utf-8"))

        manifest = {
            "sources": self._sources(),
            "files": sizes,
            "installed_at": datetime.now(UTC).isoformat(),
        }
        with (self._staging / _MANIFEST_NAME).open("w", encoding="utf-8") as output:
            json.dump(manifest, output, indent=2)
            output.flush()
            os.fsync(output.fileno())

        self._directory.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if self._directory.is_symlink():
            self._directory.unlink()
        elif self._directory.exists():
            shutil.rmtree(self._directory)
        os.rename(self._staging, self._directory)

    @staticmethod
    def _invalid() -> ModelInstallationError:
        return ModelInstallationError(
            _Code.INVALID_SNAPSHOT, "The sherpa-onnx ASR model archive is invalid."
        )


class SherpaOnnxTranscriptionModelCatalog:
    """Expose pinned sherpa-onnx ASR catalog entries as transcription options."""

    def __init__(self, store: SherpaAsrModelStore) -> None:
        self._store = store

    def list_models(self) -> tuple[ModelRegistration, ...]:
        installed = self._store.is_installed(PARAKEET_DESCRIPTOR)
        return (
            ModelRegistration(
                descriptor=PARAKEET_DESCRIPTOR,
                installation_status=(
                    InstallationStatus.REGISTERED
                    if installed
                    else InstallationStatus.NOT_REGISTERED
                ),
                files_available=installed,
            ),
        )


__all__ = [
    "PARAKEET_ARCHIVE",
    "PARAKEET_DESCRIPTOR",
    "PARAKEET_FILES",
    "PARAKEET_LANGUAGES",
    "PARAKEET_MODEL_ID",
    "SherpaAsrArtifact",
    "SherpaAsrModelStore",
    "SherpaOnnxTranscriptionModelCatalog",
]
