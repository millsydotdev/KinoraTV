import { describe, expect, it } from 'vitest'
import { liveRetainedTimeline, retainedTimelineHas, stepLiveRetainedTimeline } from './liveRetainedTimeline'

const ranges = (entries: number[][]) => ({
  length: entries.length,
  start: (i: number) => entries[i]?.[0] ?? Number.NaN,
  end: (i: number) => entries[i]?.[1] ?? Number.NaN,
})

describe('live retained timeline', () => {
  it('limits positions to the fresh retained window, not its gaps or expired history', () => {
    const window = liveRetainedTimeline(ranges([[0, 20], [30, 60]]), 45)!
    expect(window).toMatchObject({ start: 15, end: 59.75, edge: 60 })
    expect(retainedTimelineHas(window, 25)).toBe(false)
    expect(retainedTimelineHas(window, 14)).toBe(false)
    expect(stepLiveRetainedTimeline(window, 19.75, 1)).toBe(30.5)
    expect(stepLiveRetainedTimeline(window, 30.5, -1)).toBe(19.75)
    const latest = liveRetainedTimeline(ranges([[28, 64]]), 45)!
    expect(retainedTimelineHas(latest, 19.75)).toBe(false)
  })

  it('does not expose a linear, unavailable or tiny range', () => {
    expect(liveRetainedTimeline(ranges([]), 60)).toBeNull()
    expect(liveRetainedTimeline(ranges([[0, 1]]), 60)).toBeNull()
    expect(liveRetainedTimeline(ranges([[0, 30]]), 0)).toBeNull()
  })
})
