import { useId, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Button } from '@carbon/react'

import { useI18n } from '../i18n/i18n'
import {
  formatTrimTime,
  parseTrimTime,
  TRIM_STEP_MS,
  trimSummary,
  validateTrim,
  type TrimRange,
} from '../lib/trimRange'
import { Notice } from './Notice'
import { Panel } from './Panel'
import './TrimControls.scss'

interface TrimControlsProps {
  /** Duración que el servidor midió al importar; `null` = no se puede recortar. */
  durationMs: number | null
  /** Tramo elegido; `null` = grabación completa. */
  value: TrimRange | null
  /** Posición actual del reproductor, para «Inicio aquí» y «Fin aquí». */
  currentMs: number
  onChange: (range: TrimRange | null) => void
  /** Reproduce desde `ms` y se detiene en `stopAtMs`. */
  onSeek: (ms: number, stopAtMs?: number) => void
  disabled?: boolean
}

function fill(ms: number, durationMs: number): CSSProperties {
  return { '--voz-fill': String(durationMs > 0 ? (ms / durationMs) * 100 : 0) + '%' } as CSSProperties
}

/** Inicio y fin del tramo a transcribir: deslizadores nativos con paso de 100 ms y tiempos escritos en mm:ss. */
export function TrimControls({
  durationMs,
  value,
  currentMs,
  onChange,
  onSeek,
  disabled = false,
}: TrimControlsProps) {
  const { t } = useI18n()
  const id = useId()
  const known = durationMs !== null
  const total = durationMs ?? 0
  const range = value ?? { startMs: 0, endMs: total }
  const error = known && value !== null ? validateTrim(range.startMs, range.endMs, total) : null
  const off = disabled || !known
  // Texto a medio escribir de un campo; mientras exista, manda sobre el tiempo del deslizador.
  const [draft, setDraft] = useState<{ key: 'start' | 'end'; text: string; invalid: boolean } | null>(null)

  // Un tramo que cubre toda la grabación vuelve a ser «sin recorte».
  const emit = (startMs: number, endMs: number) => {
    setDraft(null)
    onChange(startMs <= 0 && endMs >= total ? null : { startMs, endMs })
  }
  // El range nativo no llega a un `max` que no sea múltiplo del paso: el último paso vale «hasta el final».
  const snap = (ms: number) =>
    ms >= total - TRIM_STEP_MS / 2 ? total : Math.min(total, Math.max(0, Math.round(ms / TRIM_STEP_MS) * TRIM_STEP_MS))
  const arrows = (current: number, set: (ms: number) => void) => (event: KeyboardEvent<HTMLInputElement>) => {
    const sign =
      event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1
          : 0
    if (sign !== 0) {
      event.preventDefault()
      set(snap(current + sign * TRIM_STEP_MS))
    }
  }

  const commit = (key: 'start' | 'end') => {
    if (draft?.key !== key) {
      return
    }
    const ms = parseTrimTime(draft.text, total)
    if (ms === null) {
      setDraft({ ...draft, invalid: true })
    } else if (key === 'start') {
      emit(ms, range.endMs)
    } else {
      emit(range.startMs, ms)
    }
  }

  const slider = (key: 'start' | 'end', ms: number, set: (ms: number) => void) => (
    <div className="voz-trim__field">
      <label htmlFor={id + key}>{t(key === 'start' ? 'trim.start' : 'trim.end')}</label>
      <input
        id={id + key}
        type="range"
        className="voz-range voz-trim__slider"
        min={0}
        max={total}
        step={TRIM_STEP_MS}
        value={ms}
        disabled={off}
        style={fill(ms, total)}
        aria-valuetext={formatTrimTime(ms)}
        onChange={(event) => {
          set(snap(Number(event.currentTarget.value)))
        }}
        onKeyDown={arrows(ms, set)}
      />
      <label htmlFor={id + key + 'time'} className="cds--visually-hidden">
        {t(key === 'start' ? 'trim.start.typed' : 'trim.end.typed')}
      </label>
      <input
        id={id + key + 'time'}
        type="text"
        className="voz-trim__time"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        value={draft?.key === key ? draft.text : formatTrimTime(ms)}
        disabled={off}
        aria-invalid={draft?.key === key && draft.invalid ? true : undefined}
        onChange={(event) => {
          setDraft({ key, text: event.currentTarget.value, invalid: false })
        }}
        onBlur={() => { commit(key) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit(key)
          } else if (event.key === 'Escape') {
            setDraft(null)
          }
        }}
      />
    </div>
  )

  return (
    <Panel titleId={id + 'title'} title={t('trim.title')} description={t('trim.description')}>
      <div className="voz-trim">
        {!known ? <Notice kind="warning" title={t('trim.unknownDuration')} /> : null}
        {slider('start', range.startMs, (ms) => { emit(ms, range.endMs) })}
        {slider('end', range.endMs, (ms) => { emit(range.startMs, ms) })}
        <div className="voz-trim__actions">
          <Button
            kind="tertiary"
            size="sm"
            disabled={off}
            onClick={() => { emit(snap(currentMs), range.endMs) }}
          >
            {t('trim.startHere')}
          </Button>
          <Button
            kind="tertiary"
            size="sm"
            disabled={off}
            onClick={() => { emit(range.startMs, snap(currentMs)) }}
          >
            {t('trim.endHere')}
          </Button>
          <Button
            kind="tertiary"
            size="sm"
            disabled={off || error !== null}
            onClick={() => { onSeek(range.startMs, range.endMs) }}
          >
            {t('trim.play')}
          </Button>
          <Button
            kind="ghost"
            size="sm"
            disabled={off || value === null}
            onClick={() => { onChange(null) }}
          >
            {t('trim.clear')}
          </Button>
        </div>
        {draft?.invalid ? <Notice kind="error" title={t('trim.error.format')} /> : null}
        {error !== null ? (
          <Notice kind="error" title={t(`trim.error.${error}`)} />
        ) : known ? (
          <p className="voz-field-note" role="status">
            {value === null ? t('trim.whole') : t('trim.summary', trimSummary(range.startMs, range.endMs, total))}
          </p>
        ) : null}
      </div>
    </Panel>
  )
}
