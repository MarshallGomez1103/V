"""Opt-in CPU smoke test using the pinned Faster Whisper tiny model."""

from __future__ import annotations

import importlib.util
import os
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol, cast

import pytest

from voz.application.asr_device_selection import ComputeDevice, ExecutionDecision
from voz.application.ports.transcription import (
    TranscriptionOptions,
    TranscriptionSegment,
)
from voz.domain.entities.model_descriptor import ModelDescriptor
from voz.domain.entities.processing_profile import ComputePrecision
from voz.infrastructure.asr.catalog import faster_whisper_catalog
from voz.infrastructure.asr.faster_whisper import FasterWhisperProvider

FIXTURES_DIR = Path(__file__).parents[2] / "fixtures"
GRACIAS_WAV = FIXTURES_DIR / "media" / "synthetic-gracias.wav"
ACCEPTANCE_MODULE_PATH = FIXTURES_DIR / "acceptance.py"
MODEL_DIRECTORY = os.environ.get("VOZ_TINY_SMOKE_MODEL_DIR")
# Tiny CPU INT8 can merge "funciona correctamente" across SIMD builds while still
# transcribing the core Spanish words and avoiding repetition loops.
TINY_REQUIRED_WORDS = ("buenos", "dias", "audio", "gracias")


class _GraciasAssert(Protocol):
    def __call__(
        self,
        segments: Sequence[TranscriptionSegment],
        *,
        required_words: Sequence[str] = ...,
    ) -> None: ...


def _load_assert_gracias_acceptance() -> _GraciasAssert:
    spec = importlib.util.spec_from_file_location(
        "voz_test_acceptance", ACCEPTANCE_MODULE_PATH
    )
    if spec is None or spec.loader is None:
        msg = f"could not load acceptance helper from {ACCEPTANCE_MODULE_PATH}"
        raise ImportError(msg)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return cast(_GraciasAssert, module.assert_gracias_acceptance)


class _FixedPathResolver:
    def __init__(self, path: Path) -> None:
        self.path = path

    def resolve_path(self, descriptor: ModelDescriptor) -> Path:
        del descriptor
        return self.path


def _tiny_descriptor() -> ModelDescriptor:
    for entry in faster_whisper_catalog():
        if entry.descriptor.model_id == "tiny":
            return entry.descriptor
    msg = "pinned Faster Whisper tiny model missing from catalog"
    raise LookupError(msg)


@pytest.mark.skipif(
    not MODEL_DIRECTORY,
    reason="set VOZ_TINY_SMOKE_MODEL_DIR to run the cached tiny-model smoke test",
)
def test_cached_tiny_model_transcribes_synthetic_gracias() -> None:
    assert MODEL_DIRECTORY is not None
    model_path = Path(MODEL_DIRECTORY).resolve()
    if not model_path.is_dir():
        pytest.fail("VOZ_TINY_SMOKE_MODEL_DIR must point to an installed directory")

    assert_gracias_acceptance = _load_assert_gracias_acceptance()
    descriptor = _tiny_descriptor()
    provider = FasterWhisperProvider(
        model_resolver=_FixedPathResolver(model_path),
        execution=ExecutionDecision(ComputeDevice.CPU, ComputePrecision.INT8),
    )

    try:
        with GRACIAS_WAV.open("rb") as audio:
            result = provider.transcribe(
                audio=audio,
                options=TranscriptionOptions(model=descriptor, language="es"),
            )
    finally:
        provider.close()

    assert result.segments, "tiny model returned no segments"
    assert_gracias_acceptance(result.segments, required_words=TINY_REQUIRED_WORDS)
