import { parseIso } from './time'

export interface QueueTiming {
  /** Seconds since the queue was created. */
  elapsed: number
  /** Estimated seconds left, or null while there is too little progress to estimate. */
  remaining: number | null
}

// An estimate needs some progress and some time behind it, or the first seconds swing wildly.
const MIN_PROGRESS = 0.05
const MIN_ELAPSED_SECONDS = 20

/** Elapsed and estimated remaining time of a running queue, from when it was created and how much is done. */
export function queueTiming(createdAt: string, progress: number, now: number): QueueTiming | null {
  const started = parseIso(createdAt)
  if (started === null) return null
  const elapsed = Math.max(0, (now - started) / 1000)
  // ponytail: a straight line from the share done so far; audios of very different lengths make it rougher.
  const remaining =
    progress >= MIN_PROGRESS && progress < 1 && elapsed >= MIN_ELAPSED_SECONDS
      ? (elapsed * (1 - progress)) / progress
      : null
  return { elapsed, remaining }
}
