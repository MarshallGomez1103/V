import { describe, expect, it } from 'vitest'

import { queueTiming } from './queueTiming'

const START = '2026-12-14T10:00:00Z'
const at = (seconds: number) => Date.parse(START) + seconds * 1000

describe('queueTiming', () => {
  it('counts the time since the queue was created', () => {
    expect(queueTiming(START, 0, at(75))?.elapsed).toBe(75)
  })

  it('extrapolates the remaining time from the share already done', () => {
    // A quarter done in 5 minutes leaves three quarters: about 15 minutes.
    expect(queueTiming(START, 0.25, at(300))).toEqual({ elapsed: 300, remaining: 900 })
  })

  it('gives no estimate until there is enough to go on', () => {
    expect(queueTiming(START, 0, at(600))?.remaining).toBeNull()
    expect(queueTiming(START, 0.01, at(600))?.remaining).toBeNull()
    expect(queueTiming(START, 0.5, at(10))?.remaining).toBeNull()
  })

  it('never reports negative time when the clocks disagree', () => {
    expect(queueTiming(START, 0.5, at(-30))?.elapsed).toBe(0)
  })

  it('gives nothing without a valid start', () => {
    expect(queueTiming('not a date', 0.5, at(60))).toBeNull()
  })
})
