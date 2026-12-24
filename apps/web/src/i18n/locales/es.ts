import { MESSAGES, type MessageKey } from '../messages'
import type { FullLocaleCatalog } from './types'

/** Spanish catalog derived from the canonical message source. */
export const esCatalog: FullLocaleCatalog = Object.freeze(
  Object.fromEntries(
    (Object.entries(MESSAGES) as [MessageKey, readonly [string, string]][]).map(
      ([key, pair]) => [key, pair[0]],
    ),
  ) as Record<MessageKey, string>,
)
