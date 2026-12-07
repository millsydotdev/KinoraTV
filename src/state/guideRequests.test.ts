import { describe, expect, it } from 'vitest'
import { createGuideRequestTracker } from './guideRequests'

describe('guide request tracking', () => {
  it('keeps only the channel IDs and shares them across duplicate requests for the same day', () => {
    const tracker = createGuideRequestTracker()
    const generation = JSON.stringify(Array.from({ length: 10_000 }, (_, i) => `ch.${i}`))
    const today = tracker.forDay(generation, 1)
    today.add('pl~ch.99')
    expect(tracker.forDay(generation, 1)).toBe(today)
    expect([...today]).toEqual(['pl~ch.99'])
    expect(tracker.forDay(generation, 2).has('pl~ch.99')).toBe(false)
  })

  it('does not let a late failure delete a channel from the replacement generation', () => {
    const tracker = createGuideRequestTracker()
    const previous = tracker.forDay('before refresh', 1)
    previous.add('pl~ch.99')
    const current = tracker.forDay('after refresh', 1)
    expect(current.has('pl~ch.99')).toBe(false)
    current.add('pl~ch.99')
    previous.delete('pl~ch.99')
    expect(current.has('pl~ch.99')).toBe(true)
  })

  it('discards all old days on change, even if the catalogue later returns to a previous state', () => {
    const tracker = createGuideRequestTracker()
    const first = tracker.forDay('A', 1)
    first.add('first')
    tracker.forDay('A', 2).add('second')
    expect(tracker.forDay('B', 2).size).toBe(0)
    const replacement = tracker.forDay('A', 1)
    expect(replacement.size).toBe(0)
    expect(tracker.isCurrent('A', 1, first)).toBe(false)
    expect(tracker.isCurrent('A', 1, replacement)).toBe(true)
    expect(tracker.forDay('A', 2).size).toBe(0)
  })
})
