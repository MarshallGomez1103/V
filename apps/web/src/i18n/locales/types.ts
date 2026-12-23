import type { MessageKey } from '../messages'

/** Full message catalog for one locale. */
export type FullLocaleCatalog = Readonly<Record<MessageKey, string>>

/** Partial catalog allowed while drafting a locale; missing keys fall back to English. */
export type PartialLocaleCatalog = Readonly<Partial<Record<MessageKey, string>>>

export interface LocaleDefinition {
  readonly code: string
  readonly nativeName: string
  readonly bcp47: string
  readonly beta?: boolean
  readonly catalog: PartialLocaleCatalog
}
