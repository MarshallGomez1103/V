"""Unit tests for the pinned sherpa-onnx ASR catalog and safe model store."""

from __future__ import annotations

import hashlib
import io
import tarfile
from pathlib import Path

import pytest

from voz.application.ports.model_installation import (
    ModelInstallationError,
    ModelInstallationFailureCode,
)
from voz.application.ports.transcription_options import InstallationStatus
from voz.domain.entities.model_descriptor import ModelCapability
from voz.infrastructure.artifact_download import ArtifactFetcher
from voz.infrastructure.asr.sherpa_onnx_catalog import (
    PARAKEET_DESCRIPTOR,
    PARAKEET_LANGUAGES,
    PARAKEET_MODEL_ID,
    SherpaAsrArtifact,
    SherpaAsrModelStore,
    SherpaOnnxTranscriptionModelCatalog,
)


def _make_archive(
    archive_path: Path,
    root: str,
    files: dict[str, bytes],
    *,
    extra_symlink: str | None = None,
) -> tuple[int, str]:
    with tarfile.open(archive_path, "w:bz2") as bundle:
        for name, data in files.items():
            info = tarfile.TarInfo(name=f"{root}/{name}")
            info.size = len(data)
            bundle.addfile(info, io.BytesIO(data))
        if extra_symlink is not None:
            link = tarfile.TarInfo(name=f"{root}/{extra_symlink}")
            link.type = tarfile.SYMTYPE
            link.linkname = "/etc/passwd"
            bundle.addfile(link)
    raw = archive_path.read_bytes()
    return len(raw), hashlib.sha256(raw).hexdigest()


_ROLES = {
    "encoder": "encoder.int8.onnx",
    "decoder": "decoder.int8.onnx",
    "joiner": "joiner.int8.onnx",
    "tokens": "tokens.txt",
}
_VALID_FILES = {
    "encoder.int8.onnx": b"enc",
    "decoder.int8.onnx": b"dec",
    "joiner.int8.onnx": b"joi",
    "tokens.txt": b"tok",
    "LICENSE": b"CC-BY-4.0",
}


def test_parakeet_descriptor_lists_25_european_languages_and_word_timestamps() -> None:
    assert len(PARAKEET_LANGUAGES) == 25
    assert "es" in PARAKEET_LANGUAGES
    assert "en" in PARAKEET_LANGUAGES
    assert "zh" not in PARAKEET_LANGUAGES
    assert "ja" not in PARAKEET_LANGUAGES
    assert "ko" not in PARAKEET_LANGUAGES
    assert ModelCapability.WORD_TIMESTAMPS in PARAKEET_DESCRIPTOR.capabilities
    assert PARAKEET_DESCRIPTOR.model_id == PARAKEET_MODEL_ID


def _stub_fetch(monkeypatch: pytest.MonkeyPatch, archive: Path) -> None:
    def _fake(
        self: ArtifactFetcher,
        artifact: object,
        on_bytes: object,
        cancelled: object,
    ) -> Path:
        del self, artifact, on_bytes, cancelled
        return archive

    monkeypatch.setattr(ArtifactFetcher, "fetch", _fake)


def test_store_installs_resolves_measures_and_removes_safely(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    archive = tmp_path / "parakeet.tar.bz2"
    size, sha = _make_archive(archive, "pkg", _VALID_FILES)
    artifact = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=archive.name,
        url="https://example.invalid/parakeet.tar.bz2",
        size_bytes=size,
        sha256=sha,
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    store = SherpaAsrModelStore(data_root=tmp_path / "data", artifact=artifact)
    catalog = SherpaOnnxTranscriptionModelCatalog(store)

    assert not store.is_installed(PARAKEET_DESCRIPTOR)
    assert catalog.list_models()[0].installation_status is (
        InstallationStatus.NOT_REGISTERED
    )

    _stub_fetch(monkeypatch, archive)
    installed_dir = store.install()

    assert store.is_installed(PARAKEET_DESCRIPTOR)
    assert store.resolve_path(PARAKEET_DESCRIPTOR) == installed_dir
    assert (installed_dir / ".voz-custom.json").is_file()
    assert (installed_dir / "encoder.int8.onnx").read_bytes() == b"enc"
    usage = store.disk_usage(PARAKEET_DESCRIPTOR)
    assert usage is not None and usage > 0
    assert store.reclaimable_usage(PARAKEET_DESCRIPTOR) == usage
    assert catalog.list_models()[0].installation_status is InstallationStatus.REGISTERED

    freed = store.remove(PARAKEET_DESCRIPTOR)
    assert freed >= usage
    assert not store.is_installed(PARAKEET_DESCRIPTOR)
    with pytest.raises(ModelInstallationError) as exc_info:
        store.resolve_path(PARAKEET_DESCRIPTOR)
    assert exc_info.value.code is ModelInstallationFailureCode.NOT_INSTALLED


def test_store_rejects_symlink_and_missing_required_role(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sym_archive = tmp_path / "sym.tar.bz2"
    size, sha = _make_archive(
        sym_archive, "pkg", _VALID_FILES, extra_symlink="encoder.int8.onnx"
    )
    artifact = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=sym_archive.name,
        url="https://example.invalid/sym.tar.bz2",
        size_bytes=size,
        sha256=sha,
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    store = SherpaAsrModelStore(data_root=tmp_path / "data1", artifact=artifact)
    _stub_fetch(monkeypatch, sym_archive)
    with pytest.raises(ModelInstallationError) as exc_info:
        store.install()
    assert exc_info.value.code is ModelInstallationFailureCode.INVALID_SNAPSHOT

    incomplete = dict(_VALID_FILES)
    del incomplete["joiner.int8.onnx"]
    inc_archive = tmp_path / "inc.tar.bz2"
    size2, sha2 = _make_archive(inc_archive, "pkg", incomplete)
    artifact2 = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=inc_archive.name,
        url="https://example.invalid/inc.tar.bz2",
        size_bytes=size2,
        sha256=sha2,
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    store2 = SherpaAsrModelStore(data_root=tmp_path / "data2", artifact=artifact2)
    _stub_fetch(monkeypatch, inc_archive)
    with pytest.raises(ModelInstallationError) as exc_info2:
        store2.install()
    assert exc_info2.value.code is ModelInstallationFailureCode.INVALID_SNAPSHOT


def test_store_rejects_unsafe_member_and_duplicate_target(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    traversal_archive = tmp_path / "trav.tar.bz2"
    with tarfile.open(traversal_archive, "w:bz2") as bundle:
        for name, data in _VALID_FILES.items():
            info = tarfile.TarInfo(name=f"pkg/{name}")
            info.size = len(data)
            bundle.addfile(info, io.BytesIO(data))
        bad = tarfile.TarInfo(name="../evil.txt")
        bad.size = 3
        bundle.addfile(bad, io.BytesIO(b"bad"))
    raw = traversal_archive.read_bytes()
    artifact = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=traversal_archive.name,
        url="https://example.invalid/trav.tar.bz2",
        size_bytes=len(raw),
        sha256=hashlib.sha256(raw).hexdigest(),
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    store = SherpaAsrModelStore(data_root=tmp_path / "data_trav", artifact=artifact)
    _stub_fetch(monkeypatch, traversal_archive)
    with pytest.raises(ModelInstallationError) as exc_info:
        store.install()
    assert exc_info.value.code is ModelInstallationFailureCode.INVALID_SNAPSHOT

    dup_archive = tmp_path / "dup.tar.bz2"
    with tarfile.open(dup_archive, "w:bz2") as bundle:
        for name, data in _VALID_FILES.items():
            info = tarfile.TarInfo(name=f"pkg/{name}")
            info.size = len(data)
            bundle.addfile(info, io.BytesIO(data))
        dup = tarfile.TarInfo(name="pkg/tokens.txt")
        dup.size = 3
        bundle.addfile(dup, io.BytesIO(b"dup"))
    raw2 = dup_archive.read_bytes()
    artifact2 = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=dup_archive.name,
        url="https://example.invalid/dup.tar.bz2",
        size_bytes=len(raw2),
        sha256=hashlib.sha256(raw2).hexdigest(),
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    store2 = SherpaAsrModelStore(data_root=tmp_path / "data_dup", artifact=artifact2)
    _stub_fetch(monkeypatch, dup_archive)
    with pytest.raises(ModelInstallationError) as exc_info2:
        store2.install()
    assert exc_info2.value.code is ModelInstallationFailureCode.INVALID_SNAPSHOT


def test_store_preserves_staging_part_file_for_resume_and_rejects_dir_symlink(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    archive = tmp_path / "ok.tar.bz2"
    size, sha = _make_archive(archive, "pkg", _VALID_FILES)
    artifact = SherpaAsrArtifact(
        model_id=PARAKEET_MODEL_ID,
        name=archive.name,
        url="https://example.invalid/ok.tar.bz2",
        size_bytes=size,
        sha256=sha,
        archive_root="pkg",
        file_roles=_ROLES,
        license="CC-BY-4.0",
        license_id="CC-BY-4.0",
    )
    data_root = tmp_path / "data_resume"
    store = SherpaAsrModelStore(data_root=data_root, artifact=artifact)
    staging = data_root / "models" / f"sherpa-onnx-asr.{PARAKEET_MODEL_ID}.installing"
    staging.mkdir(parents=True)
    part = staging / f"{archive.name}.part"
    part.write_bytes(b"partial-bytes")
    seen_part: list[bool] = []

    def _check_part(
        self: ArtifactFetcher,
        art: object,
        on_bytes: object,
        cancelled: object,
    ) -> Path:
        del self, art, on_bytes, cancelled
        seen_part.append(part.exists())
        return archive

    monkeypatch.setattr(ArtifactFetcher, "fetch", _check_part)
    store.install()
    assert seen_part == [True]

    # Symlinked model directory must never report as installed.
    data_sym = tmp_path / "data_sym"
    real_dir = data_sym / "models" / "sherpa-onnx-asr" / PARAKEET_MODEL_ID
    real_dir.parent.mkdir(parents=True)
    target = tmp_path / "external_dir"
    target.mkdir()
    real_dir.symlink_to(target)
    sym_store = SherpaAsrModelStore(data_root=data_sym, artifact=artifact)
    assert not sym_store.is_installed(PARAKEET_DESCRIPTOR)
