import type { MessageKey } from '../i18n/messages'

export interface ShortcutEntry {
  readonly id: string
  readonly keys: readonly string[]
  readonly labelKey: MessageKey
}

/** Global and player keyboard shortcuts listed in the help dialog (`?`). */
export const SHORTCUTS: readonly ShortcutEntry[] = [
  { id: 'help', keys: ['?'], labelKey: 'shortcuts.help' },
  { id: 'play', keys: ['Space'], labelKey: 'shortcuts.play' },
  { id: 'seek-back', keys: ['←'], labelKey: 'shortcuts.seekBack' },
  { id: 'seek-forward', keys: ['→'], labelKey: 'shortcuts.seekForward' },
  { id: 'close', keys: ['Esc'], labelKey: 'shortcuts.close' },
]

/** True when keyboard focus sits inside an editable control that owns typed keys. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true
  }
  return Boolean(target.isContentEditable)
}
