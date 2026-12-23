import { Button } from '@carbon/react'
import { Download } from '@carbon/icons-react'

import { downloadFrom } from '../api/exportDocument'
import { useI18n } from '../i18n/i18n'

export const DIAGNOSTICS_BUNDLE_URL = '/api/diagnostics/bundle'

/** Download button for the redacted server diagnostic ZIP inside Settings. */
export function DiagnosticsDownload() {
  const { t } = useI18n()
  return (
    <div className="voz-shortcut">
      <p className="voz-choices__legend">{t('settings.diagnostics.title')}</p>
      <div className="voz-shortcut__body">
        <Button
          kind="tertiary"
          size="sm"
          renderIcon={Download}
          onClick={() => {
            downloadFrom(DIAGNOSTICS_BUNDLE_URL)
          }}
        >
          {t('settings.diagnostics.download')}
        </Button>
        <p className="voz-field-note">{t('settings.diagnostics.help')}</p>
      </div>
    </div>
  )
}
