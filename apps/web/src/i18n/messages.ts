import { addModel } from './messages/addModel'
import { endpoints } from './messages/endpoints'
import { errors } from './messages/errors'
import { job } from './messages/job'
import { library } from './messages/library'
import { live } from './messages/live'
import { models } from './messages/models'
import { organizedLibrary } from './messages/organizedLibrary'
import { shell } from './messages/shell'
import { speak } from './messages/speak'
import { speakHistory } from './messages/speakHistory'
import { transcribe } from './messages/transcribe'
import { project } from './messages/project'
import { trash } from './messages/trash'
import { trim } from './messages/trim'
import { verification } from './messages/verification'
import { workspace } from './messages/workspace'

/** Cada mensaje es [español, inglés]; `{nombre}` marca una variable. */
export type Pair = readonly [string, string]
export type Catalog = Readonly<Record<string, Pair>>

export const MESSAGES = {
  ...shell,
  ...transcribe,
  ...trim,
  ...project,
  ...job,
  ...workspace,
  ...library,
  ...organizedLibrary,
  ...trash,
  ...models,
  ...addModel,
  ...endpoints,
  ...speak,
  ...speakHistory,
  ...live,
  ...verification,
  ...errors,
} as const

export type MessageKey = keyof typeof MESSAGES
