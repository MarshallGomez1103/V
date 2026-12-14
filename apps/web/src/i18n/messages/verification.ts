import type { Catalog } from '../messages'

export const verification = {
  'ver.title': ['Verificación', 'Verification'],
  'ver.description': [
    'Revisa la transcripción con reglas fijas: silencios largos, líneas repetidas, turnos imposibles, idioma. No cambia el texto.',
    'Checks the transcript with fixed rules: long silences, repeated lines, impossible turns, language. It never changes the text.',
  ],
  'ver.policy': ['Reglas', 'Rules'],
  'ver.policy.default': ['Predeterminadas', 'Default'],
  'ver.run': ['Verificar', 'Verify'],
  'ver.rerun': ['Verificar de nuevo', 'Verify again'],
  'ver.running': ['Verificando…', 'Verifying…'],
  'ver.loadFailed': ['No se pudieron cargar las reglas', 'Could not load the rules'],
  'ver.failed': ['No se pudo verificar', 'Could not verify'],
  'ver.result.pass': ['Sin problemas', 'No problems'],
  'ver.result.warn': ['Con avisos', 'With warnings'],
  'ver.result.fail': ['No pasa', 'Does not pass'],
  'ver.counts': ['{fail} errores · {warn} avisos · {info} notas', '{fail} errors · {warn} warnings · {info} notes'],
  'ver.none': ['Ninguna regla encontró algo que revisar.', 'No rule found anything to check.'],
  'ver.truncated': [
    'Se muestran los primeros 500 hallazgos; el recuento incluye todos.',
    'Showing the first 500 findings; the count includes all of them.',
  ],
  'ver.skipped': [
    'Sin ejecutar (necesitan un modelo): {checks}',
    'Not run (they need a model): {checks}',
  ],
  'ver.go': ['Ir a este punto del audio', 'Go to this point in the audio'],
  'ver.sev.fail': ['Error', 'Error'],
  'ver.sev.warn': ['Aviso', 'Warning'],
  'ver.sev.info': ['Nota', 'Note'],
  'ver.check.gap_without_text': ['Silencios sin texto', 'Silences without text'],
  'ver.check.low_confidence_share': ['Habla dudosa', 'Doubtful speech'],
  'ver.check.flagged_segments': ['Segmentos marcados', 'Flagged segments'],
  'ver.check.repeated_segments': ['Líneas repetidas', 'Repeated lines'],
  'ver.check.speaker_turn_flip': ['Turnos de hablante', 'Speaker turns'],
  'ver.check.speaker_count': ['Número de hablantes', 'Number of speakers'],
  'ver.check.language_mismatch': ['Idioma', 'Language'],
  'ver.check.llm_review': ['Revisión con un modelo', 'Review with a model'],
  'ver.code.gap_without_text': ['{measured} sin texto (máximo {limit})', '{measured} without text (at most {limit})'],
  'ver.code.no_text': ['La transcripción no tiene texto', 'The transcript has no text'],
  'ver.code.low_confidence_share': [
    '{measured} de las palabras son dudosas (máximo {limit})',
    '{measured} of the words are doubtful (at most {limit})',
  ],
  'ver.code.flagged_segment': [
    'Segmento marcado ({measured} en total, máximo {limit})',
    'Flagged segment ({measured} in total, at most {limit})',
  ],
  'ver.code.repeated_segments': [
    'La misma línea {measured} veces seguidas (máximo {limit})',
    'The same line {measured} times in a row (at most {limit})',
  ],
  'ver.code.speaker_turn_short': [
    'Turno de {measured} entre hablantes (mínimo {limit})',
    'A {measured} turn between speakers (at least {limit})',
  ],
  'ver.code.speaker_overlap': [
    'Dos hablantes se pisan {measured} (máximo {limit})',
    'Two speakers overlap by {measured} (at most {limit})',
  ],
  'ver.code.speaker_count': ['{measured} hablantes (límite {limit})', '{measured} speakers (limit {limit})'],
  'ver.code.language_mismatch': [
    'Transcrita en «{measured}», pero se pidió «{limit}»',
    'Transcribed in "{measured}", but "{limit}" was requested',
  ],
  'ver.code.other': ['{code}: {measured} (límite {limit})', '{code}: {measured} (limit {limit})'],
} as const satisfies Catalog
