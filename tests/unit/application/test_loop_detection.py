"""Unit tests for cross-segment loop detection (A04)."""

from __future__ import annotations

from voz.application.loop_detection import (
    count_repeated_segments,
    detect_cross_segment_loops,
)
from voz.application.ports.transcription import TranscriptionSegment
from voz.application.quality_flags import (
    REPETITION,
    SILENCE_HALLUCINATION,
    sequence_quality_flags,
)


def _seg(
    text: str,
    idx: int,
    *,
    no_speech_prob: float | None = 0.05,
    avg_logprob: float | None = -0.2,
) -> TranscriptionSegment:
    return TranscriptionSegment(
        start_ms=idx * 1_000,
        end_ms=(idx + 1) * 1_000,
        text=text,
        no_speech_prob=no_speech_prob,
        avg_logprob=avg_logprob,
    )


def test_three_consecutive_gracias_under_speech_are_flagged() -> None:
    segments = [
        _seg("Buenos días a todos.", 0),
        _seg("Gracias.", 1, no_speech_prob=0.05),
        _seg(" ¡Gracias! ", 2, no_speech_prob=0.04),
        _seg("gracias", 3, no_speech_prob=0.03),
        _seg("Continuamos con el tema.", 4),
    ]

    flags = detect_cross_segment_loops(segments)

    assert flags[0] == frozenset()
    assert flags[1] == frozenset({REPETITION, SILENCE_HALLUCINATION})
    assert flags[2] == frozenset({REPETITION, SILENCE_HALLUCINATION})
    assert flags[3] == frozenset({REPETITION, SILENCE_HALLUCINATION})
    assert flags[4] == frozenset()
    assert count_repeated_segments(segments) == 3
    assert [s.text for s in segments] == [
        "Buenos días a todos.",
        "Gracias.",
        " ¡Gracias! ",
        "gracias",
        "Continuamos con el tema.",
    ]


def test_two_consecutive_known_hallucinations_flag_silence_hallucination() -> None:
    segments = [
        _seg("Hola.", 0),
        _seg("Thank you.", 1, no_speech_prob=0.05),
        _seg("thank you", 2, no_speech_prob=0.02),
        _seg("Sigamos.", 3),
    ]

    flags = detect_cross_segment_loops(segments)

    assert flags[0] == frozenset()
    assert flags[1] == frozenset({SILENCE_HALLUCINATION})
    assert flags[2] == frozenset({SILENCE_HALLUCINATION})
    assert flags[3] == frozenset()


def test_single_legitimate_gracias_is_never_flagged() -> None:
    segments = [
        _seg("Les comparto los resultados.", 0),
        _seg("Gracias.", 1, no_speech_prob=0.05),
        _seg("Ahora pasamos a las preguntas.", 2),
    ]

    assert detect_cross_segment_loops(segments) == (
        frozenset(),
        frozenset(),
        frozenset(),
    )
    assert sequence_quality_flags(segments) == ((), (), ())
    assert count_repeated_segments(segments) == 0


def test_sliding_window_compression_ratio_catches_near_duplicate_loop() -> None:
    segments = [
        _seg("Este bloque se repite una y otra vez en el audio.", 0),
        _seg("Este bloque se repite una y otra vez en el audio hoy.", 1),
        _seg("Este bloque se repite una y otra vez en el audio.", 2),
        _seg("Este bloque se repite una y otra vez en el audio hoy.", 3),
        _seg("Este bloque se repite una y otra vez en el audio.", 4),
    ]

    flags = detect_cross_segment_loops(segments)

    assert all(REPETITION in item for item in flags)
    assert count_repeated_segments(segments) == 5


def test_ordinary_conversation_is_not_flagged() -> None:
    segments = [
        _seg("Hoy revisamos la arquitectura del servidor local.", 0),
        _seg("Primero verificamos el formato de exportación en zip.", 1),
        _seg("Luego analizamos los tiempos de carga con audios largos.", 2),
        _seg("Por último definimos el plan de pruebas unitarias.", 3),
        _seg("Todo quedó listo para la siguiente revisión.", 4),
    ]

    assert all(item == frozenset() for item in detect_cross_segment_loops(segments))
    assert count_repeated_segments(segments) == 0


def test_sequence_quality_flags_merges_per_segment_and_cross_segment_in_order() -> None:
    segments = [
        _seg("Gracias.", 0, no_speech_prob=0.05, avg_logprob=-1.5),
        _seg("Gracias.", 1, no_speech_prob=0.05, avg_logprob=-0.2),
        _seg("Gracias.", 2, no_speech_prob=0.05, avg_logprob=-0.2),
    ]

    merged = sequence_quality_flags(segments)

    assert merged[0] == (REPETITION, SILENCE_HALLUCINATION, "low_confidence")
    assert merged[1] == (REPETITION, SILENCE_HALLUCINATION)
    assert merged[2] == (REPETITION, SILENCE_HALLUCINATION)


def test_empty_segments_returns_empty() -> None:
    assert detect_cross_segment_loops(()) == ()
    assert sequence_quality_flags(()) == ()
    assert count_repeated_segments(()) == 0
