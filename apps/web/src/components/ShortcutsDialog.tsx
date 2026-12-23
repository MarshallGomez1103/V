import { Modal } from '@carbon/react'

import { useI18n } from '../i18n/i18n'
import { SHORTCUTS } from '../lib/shortcuts'
import './ShortcutsDialog.scss'

interface ShortcutsDialogProps {
  open: boolean
  onClose: () => void
}

/** Keyboard shortcuts reference dialog opened with `?`. */
export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const { t } = useI18n()
  if (!open) {
    return null
  }
  return (
    <Modal
      open
      passiveModal
      size="sm"
      modalHeading={t('shortcuts.title')}
      closeButtonLabel={t('common.close')}
      onRequestClose={onClose}
      className="voz-shortcuts"
    >
      <p className="voz-shortcuts__desc">{t('shortcuts.description')}</p>
      <dl className="voz-shortcuts__list">
        {SHORTCUTS.map((entry) => (
          <div key={entry.id} className="voz-shortcuts__row">
            <dt className="voz-shortcuts__keys">
              {entry.keys.map((key) => (
                <kbd key={key} className="voz-shortcuts__kbd">
                  {key}
                </kbd>
              ))}
            </dt>
            <dd className="voz-shortcuts__label">{t(entry.labelKey)}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
