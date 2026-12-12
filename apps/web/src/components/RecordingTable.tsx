import { useId, type DragEvent } from 'react'
import {
  Button,
  Checkbox,
  OverflowMenu,
  OverflowMenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
} from '@carbon/react'
import { Draggable } from '@carbon/icons-react'

import { localeOf, useI18n } from '../i18n/i18n'
import { formatDuration } from '../lib/formatTime'
import { routeToHash } from '../lib/navigation'
import { parseIso } from '../lib/time'
import { formatTrimTime, type TrimRange } from '../lib/trimRange'
import { needsTranscription, stateTag, type RecordingRow, type RowAction } from './recordingRow'
import './RecordingTable.scss'

export interface RecordingTableProps {
  /** Accessible name of the table. */
  label: string
  rows: readonly RecordingRow[]
  /** Ticked recording ids; without `onSelectionChange` the table has no checkboxes. */
  selected?: readonly string[]
  onSelectionChange?: (ids: string[]) => void
  /** Range chosen per recording in this session, shown beside its name. */
  trims?: Record<string, TrimRange>
  onOpenJob: (jobId: string) => void
  /** Opens the screen that transcribes this one recording (engine, range, speakers). */
  onTranscribe?: (row: RecordingRow) => void
  /** Extra actions in the row menu (delete, …). */
  extraActions?: (row: RecordingRow) => RowAction[]
  /** Native drag of rows (onto a project card). */
  onRowDragStart?: (event: DragEvent, mediaAssetId: string) => void
  onRowDragEnd?: () => void
}

/**
 * The single table for recordings: name, length, date, state and one clear action per row.
 * «Transcribir» opens the full screen for that recording; a transcript opens with «Abrir».
 */
export function RecordingTable({
  label,
  rows,
  selected,
  onSelectionChange,
  trims = {},
  onOpenJob,
  onTranscribe,
  extraActions,
  onRowDragStart,
  onRowDragEnd,
}: RecordingTableProps) {
  const { t, lang } = useI18n()
  const id = useId()
  const selectable = onSelectionChange !== undefined
  const ticked = selected ?? []
  const chosen = rows.filter((row) => ticked.includes(row.media_asset_id)).length
  const all = rows.length > 0 && chosen === rows.length
  const formatDate = (iso: string) => {
    const when = parseIso(iso)
    return when === null ? '—' : new Date(when).toLocaleDateString(localeOf(lang), { dateStyle: 'medium' })
  }

  return (
    <TableContainer className="voz-recordings">
      <Table aria-label={label} size="md" useZebraStyles={false}>
        <TableHead>
          <TableRow>
            {selectable ? (
              <TableHeader className="voz-recordings__select">
                <Checkbox
                  id={id + '-all'}
                  labelText={t('organized.select_all')}
                  hideLabel
                  checked={all}
                  indeterminate={chosen > 0 && !all}
                  onChange={() => {
                    onSelectionChange(all ? [] : rows.map((row) => row.media_asset_id))
                  }}
                />
              </TableHeader>
            ) : null}
            <TableHeader>{t('lib.col.name')}</TableHeader>
            <TableHeader className="voz-recordings__num">{t('lib.col.duration')}</TableHeader>
            <TableHeader className="voz-recordings__date">{t('rec.col.added')}</TableHeader>
            <TableHeader>{t('lib.col.state')}</TableHeader>
            <TableHeader className="voz-recordings__actions">
              <span className="cds--visually-hidden">{t('queue.col.actions')}</span>
            </TableHeader>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const job = row.latest_job
            const range = trims[row.media_asset_id]
            const open = job !== null && !needsTranscription(row)
            const menu: RowAction[] = [
              ...(onTranscribe && open && job.state === 'COMPLETED'
                ? [{ id: 'again', label: t('rec.again'), onClick: () => { onTranscribe(row) } }]
                : []),
              ...(extraActions?.(row) ?? []),
            ]
            return (
              <TableRow
                key={row.media_asset_id}
                {...(onRowDragStart
                  ? {
                      draggable: true,
                      className: 'voz-recordings__row--drag',
                      onDragStart: (event: DragEvent) => { onRowDragStart(event, row.media_asset_id) },
                      onDragEnd: () => { onRowDragEnd?.() },
                    }
                  : {})}
              >
                {selectable ? (
                  <TableCell className="voz-recordings__select">
                    <Checkbox
                      id={id + '-' + row.media_asset_id}
                      labelText={t('organized.select', { name: row.filename })}
                      hideLabel
                      checked={ticked.includes(row.media_asset_id)}
                      onChange={(_event, { checked }) => {
                        onSelectionChange(
                          checked
                            ? [...ticked, row.media_asset_id]
                            : ticked.filter((value) => value !== row.media_asset_id),
                        )
                      }}
                    />
                  </TableCell>
                ) : null}
                <TableCell className="voz-recordings__name">
                  <span className="voz-recordings__name-line">
                    {onRowDragStart ? <Draggable size={16} aria-hidden="true" className="voz-recordings__grip" /> : null}
                    {open ? (
                      <a
                        className="voz-recordings__link"
                        href={routeToHash({ name: 'trabajo', jobId: job.id })}
                        onClick={(event) => {
                          if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
                            event.preventDefault()
                            onOpenJob(job.id)
                          }
                        }}
                      >
                        {row.filename}
                      </a>
                    ) : (
                      <span>{row.filename}</span>
                    )}
                  </span>
                  {range ? (
                    <span className="voz-recordings__sub">
                      {t('trim.row', { start: formatTrimTime(range.startMs), end: formatTrimTime(range.endMs) })}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="voz-recordings__num">
                  {row.duration_ms === null ? '—' : formatDuration(row.duration_ms)}
                </TableCell>
                <TableCell className="voz-recordings__date">{formatDate(row.created_at)}</TableCell>
                <TableCell>
                  <Tag type={job ? stateTag(job.state) : 'gray'} size="md">
                    {job ? t(`job.state.${job.state}`) : t('lib.state.none')}
                  </Tag>
                </TableCell>
                <TableCell className="voz-recordings__actions">
                  <div className="voz-recordings__buttons">
                    {open ? (
                      <Button
                        kind="ghost"
                        size="sm"
                        aria-label={t('organized.open.job', { name: row.filename })}
                        onClick={() => { onOpenJob(job.id) }}
                      >
                        {t('lib.open')}
                      </Button>
                    ) : onTranscribe ? (
                      <Button
                        kind="tertiary"
                        size="sm"
                        aria-label={t('rec.transcribe.named', { name: row.filename })}
                        onClick={() => { onTranscribe(row) }}
                      >
                        {t('rec.transcribe')}
                      </Button>
                    ) : null}
                    {menu.length > 0 ? (
                      <OverflowMenu
                        size="sm"
                        flipped
                        aria-label={t('rec.menu.named', { name: row.filename })}
                        iconDescription={t('rec.menu.named', { name: row.filename })}
                      >
                        {menu.map((action) => (
                          <OverflowMenuItem
                            key={action.id}
                            itemText={action.label}
                            isDelete={action.danger === true}
                            hasDivider={action.danger === true}
                            onClick={action.onClick}
                          />
                        ))}
                      </OverflowMenu>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </TableContainer>
  )
}
