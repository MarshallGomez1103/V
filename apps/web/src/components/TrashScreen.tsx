import { useCallback, useEffect, useId, useState } from 'react'
import {
  Button,
  Checkbox,
  Modal,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@carbon/react'

import { isAbortError } from '../api/errors'
import { eraseRecordings, fetchTrash, restoreRecordings, TrashError, type TrashedRecording } from '../api/recordingTrash'
import { localeOf, translateCode, useI18n } from '../i18n/i18n'
import { formatDuration } from '../lib/formatTime'
import { parseIso } from '../lib/time'
import { Busy } from './Busy'
import { Notice } from './Notice'
import './TrashScreen.scss'

type Load = { phase: 'loading' } | { phase: 'error'; code: string } | { phase: 'ready'; rows: TrashedRecording[] }
/** What the confirmation dialog would erase for good. */
type Erase = { ids: string[]; all: boolean }

/** Recordings moved to the trash: put them back, or erase them for good. */
export function TrashScreen() {
  const { t, tn, lang } = useI18n()
  const id = useId()
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [erase, setErase] = useState<Erase | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchTrash(controller.signal)
      .then((rows) => {
        setLoad({ phase: 'ready', rows })
        setSelected((ids) => ids.filter((value) => rows.some((row) => row.media_asset_id === value)))
      })
      .catch((caught: unknown) => {
        if (!isAbortError(caught)) setLoad({ phase: 'error', code: caught instanceof TrashError ? caught.code : 'generic' })
      })
    return () => {
      controller.abort()
    }
  }, [attempt])

  const reload = useCallback(() => {
    setAttempt((value) => value + 1)
  }, [])
  const act = (work: () => Promise<void>, message: string) => {
    setBusy(true)
    setError(null)
    setDone(null)
    work()
      .then(() => {
        setSelected([])
        setDone(message)
      })
      .catch((caught: unknown) => {
        setError(caught instanceof TrashError ? caught.code : 'generic')
      })
      .finally(() => {
        setBusy(false)
        setErase(null)
        reload()
      })
  }

  if (load.phase === 'loading') return <Busy description={t('common.loading')} />
  if (load.phase === 'error') {
    return (
      <Notice
        kind="error"
        title={t('trash.error.load')}
        subtitle={translateCode('trash.error.', load.code, 'trash.error.generic')}
        action={{ label: t('common.retry'), onClick: () => { setLoad({ phase: 'loading' }); reload() } }}
      />
    )
  }

  const rows = load.rows
  const all = rows.length > 0 && selected.length === rows.length
  const when = (iso: string) => {
    const at = parseIso(iso)
    return at === null ? '—' : new Date(at).toLocaleDateString(localeOf(lang), { dateStyle: 'medium' })
  }
  const place = (row: TrashedRecording) =>
    row.folder_id === null ? t('organized.root') : (row.folder_name ?? t('trash.folder.unknown'))

  return (
    <div className="voz-trash">
      <p className="voz-field-note">{t('trash.note')}</p>
      {error ? <Notice kind="error" title={t('trash.error')} subtitle={translateCode('trash.error.', error, 'trash.error.generic')} /> : null}
      {done ? <Notice kind="success" title={done} /> : null}
      {rows.length === 0 ? (
        <p className="voz-trash__empty">{t('trash.empty')}</p>
      ) : (
        <>
          <div className="voz-trash__actions" role="group" aria-label={t('trash.actions')}>
            {selected.length > 0 ? (
              <>
                <span role="status">{tn('organized.selected', selected.length)}</span>
                <Button size="md" kind="primary" disabled={busy} onClick={() => {
                  const ids = selected
                  act(() => restoreRecordings(ids), tn('trash.restored', ids.length))
                }}>
                  {tn('trash.restore', selected.length)}
                </Button>
                <Button size="md" kind="danger--tertiary" disabled={busy} onClick={() => { setErase({ ids: selected, all: false }) }}>
                  {tn('trash.erase', selected.length)}
                </Button>
              </>
            ) : null}
            <Button size="md" kind="danger--ghost" disabled={busy} onClick={() => { setErase({ ids: rows.map((row) => row.media_asset_id), all: true }) }}>
              {t('trash.empty.all')}
            </Button>
          </div>
          <TableContainer className="voz-trash__table">
            <Table aria-label={t('trash.table')} size="md" useZebraStyles={false}>
              <TableHead>
                <TableRow>
                  <TableHeader className="voz-recordings__select">
                    <Checkbox id={id + '-all'} labelText={t('organized.select_all')} hideLabel checked={all}
                      indeterminate={selected.length > 0 && !all}
                      onChange={() => { setSelected(all ? [] : rows.map((row) => row.media_asset_id)) }} />
                  </TableHeader>
                  <TableHeader>{t('lib.col.name')}</TableHeader>
                  <TableHeader>{t('lib.col.duration')}</TableHeader>
                  <TableHeader>{t('trash.col.place')}</TableHeader>
                  <TableHeader>{t('trash.col.when')}</TableHeader>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.media_asset_id}>
                    <TableCell className="voz-recordings__select">
                      <Checkbox id={id + '-' + row.media_asset_id} labelText={t('organized.select', { name: row.filename })} hideLabel
                        checked={selected.includes(row.media_asset_id)}
                        onChange={(_event, { checked }) => {
                          setSelected((ids) => (checked ? [...ids, row.media_asset_id] : ids.filter((value) => value !== row.media_asset_id)))
                        }} />
                    </TableCell>
                    <TableCell>{row.filename}</TableCell>
                    <TableCell>{row.duration_ms === null ? '—' : formatDuration(row.duration_ms)}</TableCell>
                    <TableCell>{place(row)}</TableCell>
                    <TableCell>{when(row.trashed_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
      {erase ? (
        <Modal open danger size="sm"
          modalHeading={erase.all ? t('trash.empty.title') : tn('trash.erase.title', erase.ids.length)}
          primaryButtonText={erase.all ? t('trash.empty.all') : tn('trash.erase', erase.ids.length)}
          secondaryButtonText={t('common.cancel')}
          closeButtonLabel={t('common.close')}
          primaryButtonDisabled={busy}
          onRequestClose={() => { if (!busy) setErase(null) }}
          onSecondarySubmit={() => { setErase(null) }}
          onRequestSubmit={() => {
            const { ids } = erase
            act(() => eraseRecordings(ids), tn('trash.erased', ids.length))
          }}>
          <p>{t('trash.erase.body')}</p>
        </Modal>
      ) : null}
    </div>
  )
}
