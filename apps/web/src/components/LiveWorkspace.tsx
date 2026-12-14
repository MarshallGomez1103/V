import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Select, SelectItem } from '@carbon/react'
import { ArrowRight, Copy, Download, Microphone, StopFilledAlt, TrashCan } from '@carbon/icons-react'

import {
  LiveError,
  listLiveModels,
  pushLive,
  startLive,
  stopLive,
  type LiveLine,
  type LiveModel,
  type LiveUpdate,
} from '../api/live'
import { localeOf, useI18n } from '../i18n/i18n'
import type { MessageKey } from '../i18n/messages'
import { formatDuration, formatStamp } from '../lib/formatTime'
import { LIVE_RATE, MicrophoneError, openMicrophone, type Microphone as MicrophoneHandle } from '../lib/microphone'
import { Busy } from './Busy'
import { Notice } from './Notice'
import { Panel } from './Panel'
import './LiveWorkspace.scss'

/** Cada cuánto se manda el audio acumulado (ms). */
export const SEND_INTERVAL_MS = 500
/** Máximo de muestras por envío: 2 s, el límite del servidor. */
const MAX_SAMPLES = LIVE_RATE * 2

type Status = 'idle' | 'starting' | 'listening' | 'stopping'

const ERRORS: Record<string, MessageKey> = {
  insecure: 'live.error.insecure',
  denied: 'live.error.denied',
  unavailable: 'live.error.unavailable',
  live_session_active: 'live.error.live_session_active',
  live_model_not_installed: 'live.error.live_model_not_installed',
  live_session_not_found: 'live.error.live_session_not_found',
}

function errorCode(error: unknown): string {
  return error instanceof LiveError || error instanceof MicrophoneError ? error.code : 'other'
}

export interface LiveWorkspaceProps {
  /** La página está a la vista; al salir se suelta el micrófono. */
  active: boolean
  modelsVersion: number
  onOpenModels: () => void
}

export function LiveWorkspace({ active, modelsVersion, onOpenModels }: LiveWorkspaceProps) {
  const { t, lang } = useI18n()
  const [models, setModels] = useState<LiveModel[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [modelId, setModelId] = useState('')
  const [status, setStatus] = useState<Status>('idle')
  const [lines, setLines] = useState<LiveLine[]>([])
  const [partial, setPartial] = useState<LiveLine | null>(null)
  const [position, setPosition] = useState(0)
  const [latency, setLatency] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const session = useRef<string | null>(null)
  const microphone = useRef<MicrophoneHandle | null>(null)
  const pending = useRef<Int16Array[]>([])
  const chain = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<number | null>(null)
  const textEnd = useRef<HTMLDivElement | null>(null)
  // Las líneas finales se escriben con el desfase de la sesión actual, así
  // varias sesiones seguidas comparten una sola línea de tiempo.
  const offset = useRef(0)

  const load = useCallback(() => {
    listLiveModels()
      .then((found) => {
        setLoadFailed(false)
        setModels(found)
        setModelId((current) =>
          found.some((model) => model.id === current) ? current : (found[0]?.id ?? ''),
        )
      })
      .catch(() => {
        setLoadFailed(true)
      })
  }, [])

  useEffect(() => {
    if (active) {
      load()
    }
  }, [active, modelsVersion, load])

  const apply = useCallback((update: LiveUpdate) => {
    const shift = offset.current
    if (update.finals.length > 0) {
      setLines((current) => [
        ...current,
        ...update.finals.map((line) => ({
          ...line,
          start_ms: line.start_ms + shift,
          end_ms: line.end_ms + shift,
        })),
      ])
    }
    setPartial(
      update.partial === null
        ? null
        : { ...update.partial, start_ms: update.partial.start_ms + shift, end_ms: update.partial.end_ms + shift },
    )
    setPosition(update.position_ms)
  }, [])

  const release = useCallback(() => {
    if (timer.current !== null) {
      window.clearInterval(timer.current)
      timer.current = null
    }
    microphone.current?.stop()
    microphone.current = null
  }, [])

  const fail = useCallback(
    (cause: unknown) => {
      release()
      pending.current = []
      const id = session.current
      session.current = null
      if (id !== null) {
        stopLive(id).catch(() => undefined)
      }
      setPartial(null)
      setStatus('idle')
      setError(errorCode(cause))
    },
    [release],
  )

  /** Saca hasta 2 s del audio acumulado. */
  const take = useCallback((): Int16Array | null => {
    const queue = pending.current
    if (queue.length === 0) {
      return null
    }
    const total = Math.min(MAX_SAMPLES, queue.reduce((sum, part) => sum + part.length, 0))
    const out = new Int16Array(total)
    let filled = 0
    while (filled < total) {
      const head = queue[0]
      if (head === undefined) {
        break
      }
      const used = Math.min(head.length, total - filled)
      out.set(head.subarray(0, used), filled)
      filled += used
      if (used === head.length) {
        queue.shift()
      } else {
        queue[0] = head.subarray(used)
      }
    }
    return out
  }, [])

  const send = useCallback(() => {
    chain.current = chain.current.then(async () => {
      const id = session.current
      const pcm = take()
      if (id === null || pcm === null || pcm.length === 0) {
        return
      }
      const started = performance.now()
      try {
        apply(await pushLive(id, pcm))
        setLatency(performance.now() - started)
      } catch (cause) {
        fail(cause)
      }
    })
  }, [apply, fail, take])

  const start = useCallback(async () => {
    setError(null)
    setStatus('starting')
    try {
      session.current = await startLive(modelId)
    } catch (cause) {
      fail(cause)
      return
    }
    try {
      microphone.current = await openMicrophone((pcm) => {
        pending.current.push(pcm)
      })
    } catch (cause) {
      fail(cause)
      return
    }
    setPosition(0)
    setLatency(null)
    setStatus('listening')
    timer.current = window.setInterval(send, SEND_INTERVAL_MS)
  }, [fail, modelId, send])

  const stop = useCallback(() => {
    if (session.current === null) {
      return
    }
    release()
    setStatus('stopping')
    // Lo que quedó en cola se manda antes de cerrar, en trozos de 2 s.
    chain.current = chain.current.then(async () => {
      while (session.current !== null && pending.current.length > 0) {
        const pcm = take()
        if (pcm === null) {
          break
        }
        try {
          apply(await pushLive(session.current, pcm))
        } catch (cause) {
          fail(cause)
          return
        }
      }
      const id = session.current
      if (id === null) {
        return
      }
      session.current = null
      try {
        const update = await stopLive(id)
        apply(update)
        offset.current += update.position_ms
      } catch (cause) {
        setError(errorCode(cause))
      }
      setPartial(null)
      setStatus('idle')
    })
  }, [apply, fail, release, take])

  // Salir de la página (o cerrarla) suelta el micrófono y cierra la sesión.
  useEffect(() => {
    if (!active && session.current !== null) {
      stop()
    }
  }, [active, stop])
  useEffect(
    () => () => {
      release()
      const id = session.current
      session.current = null
      if (id !== null) {
        stopLive(id).catch(() => undefined)
      }
    },
    [release],
  )

  useEffect(() => {
    textEnd.current?.scrollIntoView?.({ block: 'nearest' })
  }, [lines, partial])

  const text = lines.map((line) => line.text).join('\n')

  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => {
        setCopied(false)
      }, 2000)
    })
  }

  const download = () => {
    const stamp = new Date().toLocaleDateString(localeOf(lang)).replaceAll('/', '-')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }))
    link.download = `${t('live.fileName')}-${stamp}.txt`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  if (models === null) {
    return loadFailed ? (
      <Notice
        kind="error"
        title={t('live.loadFailed')}
        action={{
          label: t('live.retry'),
          onClick: () => {
            setLoadFailed(false)
            load()
          },
        }}
      />
    ) : (
      <Busy description={t('live.loading')} />
    )
  }

  if (models.length === 0 && lines.length === 0) {
    return (
      <Panel titleId="voz-live-empty" title={t('live.empty.title')} className="voz-live__empty">
        <p className="voz-live__body">{t('live.empty.body')}</p>
        <div>
          <Button kind="primary" size="md" renderIcon={ArrowRight} onClick={onOpenModels}>
            {t('live.empty.action')}
          </Button>
        </div>
      </Panel>
    )
  }

  const busy = status === 'starting' || status === 'stopping'
  const running = status !== 'idle'

  return (
    <div className="voz-live">
      <Panel
        titleId="voz-live-controls"
        title={t('page.vivo.title')}
        actions={
          running ? (
            <Button
              kind="danger"
              size="md"
              renderIcon={StopFilledAlt}
              disabled={status !== 'listening'}
              onClick={stop}
            >
              {t('live.stop')}
            </Button>
          ) : (
            <Button
              kind="primary"
              size="md"
              renderIcon={Microphone}
              disabled={modelId === ''}
              onClick={() => {
                void start()
              }}
            >
              {t('live.start')}
            </Button>
          )
        }
      >
        <div className="voz-live__controls">
          <Select
            id="voz-live-model"
            labelText={t('live.model')}
            value={modelId}
            disabled={running}
            onChange={(event) => {
              setModelId(event.target.value)
            }}
          >
            {models.map((model) => (
              <SelectItem key={model.id} value={model.id} text={model.name} />
            ))}
          </Select>
          <p className="voz-live__status" aria-live="polite">
            {status === 'starting'
              ? t('live.starting')
              : status === 'stopping'
                ? t('live.stopping')
                : status === 'listening'
                  ? t('live.listening', { time: formatDuration(position) })
                  : t('live.idle')}
            {latency !== null && status === 'listening' ? (
              <span className="voz-live__latency">
                {t('live.latency', {
                  seconds: (latency / 1000).toLocaleString(localeOf(lang), {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }),
                })}
              </span>
            ) : null}
          </p>
        </div>
        {busy ? <Busy description={status === 'starting' ? t('live.starting') : t('live.stopping')} /> : null}
        {error === null ? null : (
          <Notice kind="error" title={t('live.error.title')} subtitle={t(ERRORS[error] ?? 'live.error.other')} />
        )}
      </Panel>

      <Panel
        titleId="voz-live-text"
        title={t('live.text.title')}
        actions={
          <div className="voz-live__actions">
            <Button kind="ghost" size="md" renderIcon={Copy} disabled={text === ''} onClick={copy}>
              {copied ? t('live.copied') : t('live.copy')}
            </Button>
            <Button kind="ghost" size="md" renderIcon={Download} disabled={text === ''} onClick={download}>
              {t('live.download')}
            </Button>
            <Button
              kind="ghost"
              size="md"
              renderIcon={TrashCan}
              disabled={running || (lines.length === 0 && partial === null)}
              onClick={() => {
                setLines([])
                setPartial(null)
                offset.current = 0
              }}
            >
              {t('live.clear')}
            </Button>
          </div>
        }
      >
        <div className="voz-live__text" aria-live="polite">
          {lines.length === 0 && partial === null ? (
            <p className="voz-live__placeholder">{t('live.text.empty')}</p>
          ) : null}
          {lines.map((line, index) => (
            <p key={index} className="voz-live__line">
              <span className="voz-live__time">{formatStamp(line.start_ms)}</span>
              <span>{line.text}</span>
            </p>
          ))}
          {partial === null ? null : (
            <p className="voz-live__line voz-live__line--partial">
              <span className="voz-live__time">{formatStamp(partial.start_ms)}</span>
              <span>{partial.text}</span>
            </p>
          )}
          <div ref={textEnd} />
        </div>
      </Panel>
    </div>
  )
}
