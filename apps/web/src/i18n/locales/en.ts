import { MESSAGES, type MessageKey } from '../messages'
import type { FullLocaleCatalog } from './types'

/** English catalog derived from the canonical message source. */
export const enCatalog: FullLocaleCatalog = Object.freeze(
  Object.fromEntries(
    (Object.entries(MESSAGES) as [MessageKey, readonly [string, string]][]).map(
      ([key, pair]) => [key, pair[1]],
    ),
  ) as Record<MessageKey, string>,
)
