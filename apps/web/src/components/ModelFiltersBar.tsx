import { useId } from 'react'
import { Button, Checkbox, Search, Select, SelectItem } from '@carbon/react'

import { MODEL_GROUPS } from '../api/models'
import { useLanguageName } from '../hooks/useLanguageName'
import { useI18n } from '../i18n/i18n'
import type { MessageKey } from '../i18n/messages'
import { formatBytes } from '../lib/formatBytes'
import {
  FIGURE_DATASET,
  isFiltered,
  NO_FILTERS,
  type DeviceFilter,
  type ModelFilters,
  type SortKey,
} from '../lib/modelFilters'
import './ModelFiltersBar.scss'

const SIZE_LIMITS = [100e6, 500e6, 1e9, 2e9] as const

const GROUP_LABEL = {
  transcription: 'mm.group.transcription',
  diarization: 'mm.group.diarization',
  synthesis: 'mm.group.synthesis',
} as const satisfies Record<(typeof MODEL_GROUPS)[number], MessageKey>

interface ModelFiltersBarProps {
  filters: ModelFilters
  onChange: (filters: ModelFilters) => void
  languages: string[]
  licenseIds: string[]
  shown: number
  total: number
  figureLanguage: string
}

export function ModelFiltersBar({
  filters,
  onChange,
  languages,
  licenseIds,
  shown,
  total,
  figureLanguage,
}: ModelFiltersBarProps) {
  const { t } = useI18n()
  const id = useId()
  const languageName = useLanguageName()
  const set = (patch: Partial<ModelFilters>) => {
    onChange({ ...filters, ...patch })
  }
  const filtered = isFiltered(filters)

  return (
    <div className="voz-model-filters" role="search" aria-label={t('mmf.label')}>
      <Search
        id={id + '-text'}
        size="md"
        labelText={t('mmf.search')}
        placeholder={t('mmf.search')}
        value={filters.text}
        onChange={(event) => {
          set({ text: event.target.value })
        }}
      />
      <div className="voz-model-filters__row">
        <Select
          id={id + '-group'}
          size="md"
          labelText={t('mmf.task')}
          value={filters.group}
          onChange={(event) => {
            set({ group: event.target.value as ModelFilters['group'] })
          }}
        >
          <SelectItem value="all" text={t('mmf.all')} />
          {MODEL_GROUPS.map((group) => (
            <SelectItem key={group} value={group} text={t(GROUP_LABEL[group])} />
          ))}
        </Select>
        <Select
          id={id + '-language'}
          size="md"
          labelText={t('mmf.language')}
          value={filters.language}
          onChange={(event) => {
            set({ language: event.target.value })
          }}
        >
          <SelectItem value="" text={t('mmf.all')} />
          {languages.map((code) => (
            <SelectItem key={code} value={code} text={languageName(code)} />
          ))}
        </Select>
        <Select
          id={id + '-device'}
          size="md"
          labelText={t('mmf.device')}
          value={filters.device}
          onChange={(event) => {
            set({ device: event.target.value as DeviceFilter })
          }}
        >
          <SelectItem value="any" text={t('mmf.device.any')} />
          <SelectItem value="gpu_preferred" text={t('mmf.device.gpu')} />
          <SelectItem value="cpu_only" text={t('mmf.device.cpu')} />
        </Select>
        <Select
          id={id + '-size'}
          size="md"
          labelText={t('mmf.size')}
          value={filters.maxBytes === null ? '' : String(filters.maxBytes)}
          onChange={(event) => {
            set({ maxBytes: event.target.value === '' ? null : Number(event.target.value) })
          }}
        >
          <SelectItem value="" text={t('mmf.size.any')} />
          {SIZE_LIMITS.map((limit) => (
            <SelectItem
              key={limit}
              value={String(limit)}
              text={t('mmf.size.upTo', { size: formatBytes(limit) })}
            />
          ))}
        </Select>
        {licenseIds.length > 0 ? (
          <Select
            id={id + '-license'}
            size="md"
            labelText={t('mmf.license')}
            value={filters.licenseId}
            onChange={(event) => {
              set({ licenseId: event.target.value })
            }}
          >
            <SelectItem value="" text={t('mmf.all')} />
            {licenseIds.map((license) => (
              <SelectItem key={license} value={license} text={license} />
            ))}
          </Select>
        ) : null}
        <Select
          id={id + '-sort'}
          size="md"
          labelText={t('mmf.sort')}
          value={filters.sort}
          onChange={(event) => {
            set({ sort: event.target.value as SortKey })
          }}
        >
          <SelectItem value="catalog" text={t('mmf.sort.catalog')} />
          <SelectItem value="name" text={t('mmf.sort.name')} />
          <SelectItem value="size" text={t('mmf.sort.size')} />
          <SelectItem
            value="figure"
            text={t('mmf.sort.figure', {
              dataset: FIGURE_DATASET,
              language: languageName(figureLanguage),
            })}
          />
        </Select>
      </div>
      <div className="voz-model-filters__row voz-model-filters__row--end">
        <Checkbox
          id={id + '-installed'}
          labelText={t('mmf.installed')}
          checked={filters.installedOnly}
          onChange={(_, { checked }) => {
            set({ installedOnly: checked })
          }}
        />
        <p className="voz-model-filters__count" aria-live="polite">
          {t('mmf.count', { shown, total })}
        </p>
        {filtered ? (
          <Button
            kind="ghost"
            size="sm"
            onClick={() => {
              onChange({ ...NO_FILTERS, sort: filters.sort })
            }}
          >
            {t('mmf.clear')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
