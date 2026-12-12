import type { DragEvent } from 'react'
import { OverflowMenu, OverflowMenuItem } from '@carbon/react'
import { Folder } from '@carbon/icons-react'

import { useI18n } from '../i18n/i18n'
import type { RowAction } from './recordingRow'

export interface CollectionCardProps {
  name: string
  /** Recordings in the project. */
  count: number
  /** How many of them already have a transcript. */
  done: number
  /** Accessible name of the open button. */
  openLabel: string
  onOpen: () => void
  actions: RowAction[]
  /** Highlighted while recordings are dragged over it. */
  target?: boolean
  onDragOver?: (event: DragEvent) => void
  onDragLeave?: (event: DragEvent) => void
  onDrop?: (event: DragEvent) => void
}

/** One card per project on Home, the same for library projects and older ones. */
export function CollectionCard({ name, count, done, openLabel, onOpen, actions, target = false, onDragOver, onDragLeave, onDrop }: CollectionCardProps) {
  const { t, tn } = useI18n()
  return (
    <div
      className={target ? 'voz-card voz-card--target' : 'voz-card'}
      {...(onDragOver ? { onDragOver } : {})}
      {...(onDragLeave ? { onDragLeave } : {})}
      {...(onDrop ? { onDrop } : {})}
    >
      <button type="button" className="voz-card__open" aria-label={openLabel} onClick={onOpen}>
        <Folder size={20} aria-hidden="true" className="voz-card__icon" />
        <span className="voz-card__name">{name}</span>
        <span className="voz-card__meta">
          {tn('organized.folder.count', count)}
          {count > 0 ? ' · ' + tn('organized.folder.done', done) : ''}
        </span>
      </button>
      {actions.length > 0 ? (
        <div className="voz-card__menu">
          <OverflowMenu size="sm" flipped aria-label={t('organized.card.menu', { name })} iconDescription={t('organized.card.menu', { name })}>
            {actions.map((action) => (
              <OverflowMenuItem key={action.id} itemText={action.label} isDelete={action.danger === true} hasDivider={action.danger === true} onClick={action.onClick} />
            ))}
          </OverflowMenu>
        </div>
      ) : null}
    </div>
  )
}
