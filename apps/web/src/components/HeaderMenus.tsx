import { useId, useState, type ReactNode } from 'react'
import { HeaderGlobalAction, Popover, PopoverContent, Tag, Tooltip } from '@carbon/react'
import { Checkmark, Language, Settings } from '@carbon/icons-react'

import { LOCALES, useI18n } from '../i18n/i18n'
import type { MessageKey } from '../i18n/messages'
import {
  ACCENT_SWATCH,
  ACCENTS,
  DESIGN_SYSTEMS,
  THEME_PREFERENCES,
  THEME_SWATCH,
  useAppearance,
  type Accent,
  type DesignSystem,
  type ThemePreference,
} from '../theme/appearance'
import { AppVersion } from './AppVersion'
import { DesktopShortcut } from './DesktopShortcut'
import { DiagnosticsDownload } from './DiagnosticsDownload'
import './HeaderMenus.scss'

interface MenuProps {
  label: string
  icon: ReactNode
  /** El contenido sabe si el panel está abierto (para consultar datos solo entonces) y puede cerrarlo. */
  children: (open: boolean, close: () => void) => ReactNode
}

/** Acción global del header que abre un panel anclado debajo (se cierra con Esc o al salir). */
function HeaderMenu({ label, icon, children }: MenuProps) {
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      align="bottom-end"
      dropShadow
      onRequestClose={close}
      className="voz-headermenu"
    >
      <HeaderGlobalAction
        aria-label={label}
        tooltipAlignment="end"
        isActive={open}
        onClick={() => {
          setOpen((current) => !current)
        }}
      >
        {icon}
      </HeaderGlobalAction>
      <PopoverContent className="voz-headermenu__content">{children(open, close)}</PopoverContent>
    </Popover>
  )
}

/** Selector de idioma (persistido; por defecto el del navegador). */
export function LanguageMenu() {
  const { t, lang, setLang } = useI18n()
  return (
    <HeaderMenu label={t('lang.label')} icon={<Language size={20} />}>
      {() => (
      <ul className="voz-menu" aria-label={t('lang.label')}>
        {LOCALES.map((entry) => (
          <li key={entry.code}>
            <button
              type="button"
              className="voz-menu__item"
              aria-pressed={entry.code === lang}
              lang={entry.code}
              onClick={() => {
                setLang(entry.code)
              }}
            >
              <span>
                {entry.nativeName}
                {'beta' in entry && entry.beta ? (
                  <>
                    {' '}
                    <Tag size="sm" type="cool-gray">
                      {t('lang.beta')}
                    </Tag>
                  </>
                ) : null}
              </span>
              {entry.code === lang ? <Checkmark size={16} aria-hidden="true" /> : null}
            </button>
          </li>
        ))}
      </ul>
      )}
    </HeaderMenu>
  )
}

const THEME_LABELS: Record<ThemePreference, MessageKey> = {
  system: 'theme.system',
  white: 'theme.white',
  g10: 'theme.g10',
  g90: 'theme.g90',
  g100: 'theme.g100',
}

const DESIGN_LABELS: Record<DesignSystem, [label: MessageKey, hint: MessageKey]> = {
  carbon: ['design.carbon', 'design.carbon.hint'],
  m3: ['design.m3', 'design.m3.hint'],
}

const ACCENT_LABELS: Record<Accent, MessageKey> = {
  blue: 'accent.blue',
  teal: 'accent.teal',
  green: 'accent.green',
  purple: 'accent.purple',
  magenta: 'accent.magenta',
  red: 'accent.red',
  orange: 'accent.orange',
  neutral: 'accent.neutral',
}

/** Ajustes: tema de Carbon, color de acento (se recuerdan en este navegador) e icono de escritorio. */
export function SettingsMenu() {
  const { t } = useI18n()
  const { theme, accent, design, setTheme, setAccent, setDesign } = useAppearance()
  const groupId = useId()
  return (
    <HeaderMenu label={t('settings.label')} icon={<Settings size={20} />}>
      {(open, close) => (
      <>
      <fieldset className="voz-choices">
        <legend className="voz-choices__legend">{t('appearance.design')}</legend>
        {DESIGN_SYSTEMS.map((option) => (
          <Tooltip key={option} description={t(DESIGN_LABELS[option][1])} align="left">
            <label className="voz-choice">
              <input
                type="radio"
                name={groupId + '-design'}
                className="voz-choice__input"
                checked={design === option}
                onChange={() => {
                  setDesign(option)
                }}
              />
              <span
                className={'voz-choice__swatch voz-choice__shape voz-choice__shape--' + option}
                aria-hidden="true"
              />
              <span>{t(DESIGN_LABELS[option][0])}</span>
            </label>
          </Tooltip>
        ))}
      </fieldset>
      <fieldset className="voz-choices voz-choices--accent">
        <legend className="voz-choices__legend">{t('appearance.theme')}</legend>
        {THEME_PREFERENCES.map((option) => {
          const item = (
            <label key={option} className="voz-choice">
              <input
                type="radio"
                name={groupId + '-theme'}
                className="voz-choice__input"
                checked={theme === option}
                onChange={() => {
                  setTheme(option)
                }}
              />
              <span
                className="voz-choice__swatch voz-choice__swatch--theme"
                aria-hidden="true"
                data-system={option === 'system' ? 'true' : undefined}
                style={
                  option === 'system'
                    ? undefined
                    : { backgroundColor: THEME_SWATCH[option] }
                }
              />
              <span>{t(THEME_LABELS[option])}</span>
            </label>
          )
          return option === 'system' ? (
            <Tooltip key={option} description={t('theme.system.hint')} align="left">
              {item}
            </Tooltip>
          ) : (
            item
          )
        })}
      </fieldset>
      <fieldset className="voz-choices voz-choices--accent">
        <legend className="voz-choices__legend">{t('appearance.accent')}</legend>
        <div className="voz-accents">
          {ACCENTS.map((option) => (
            <Tooltip key={option} description={t(ACCENT_LABELS[option])} align="top">
              <label className="voz-accent">
                <input
                  type="radio"
                  name={groupId + '-accent'}
                  className="voz-choice__input"
                  checked={accent === option}
                  aria-label={t(ACCENT_LABELS[option])}
                  onChange={() => {
                    setAccent(option)
                  }}
                />
                <span
                  className="voz-accent__swatch"
                  aria-hidden="true"
                  style={{ backgroundColor: ACCENT_SWATCH[option] }}
                />
              </label>
            </Tooltip>
          ))}
        </div>
      </fieldset>
      <div className="voz-settings__nav">
        <a
          href="#/proveedores"
          className="voz-menu__item voz-settings__link"
          onClick={close}
        >
          {t('nav.proveedores')}
        </a>
      </div>
      <DesktopShortcut active={open} />
      <DiagnosticsDownload />
      <AppVersion active={open} />
      </>
      )}
    </HeaderMenu>
  )
}
