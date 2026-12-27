import { describe, expect, it } from 'vitest'
import { createGuideRequestTracker, GUIDE_RESIDENT_DAY_LIMIT, withoutGuideDays } from './guideRequests'

describe('guide request tracking', () => {
  it('retires changed members across days while preserving sibling tickets', () => {
    const tracker = createGuideRequestTracker()
    const tickets = [1, 2].map(day => tracker.forDay('first', day))
    for (const ticket of tickets) { ticket.add('changed'); ticket.add('sibling') }
    const retired: Set<string>[] = []
    tracker.rebind('second', new Set(['changed']), ticket => retired.push(ticket))
    expect(retired).toEqual(tickets)
    for (const [i, ticket] of tickets.entries()) {
      expect(tracker.isCurrent('first', i + 1, ticket)).toBe(false)
      expect(tracker.forDay('second', i + 1)).toBe(ticket)
      expect([...ticket]).toEqual(['sibling'])
    }
  })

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

  it('exposes a fixed seven-day budget across long Guide navigation and protects the current calendar and active surface', () => {
    const tracker = createGuideRequestTracker()
    const resident = new Map<number, Set<string>>()
    const gone: number[] = []
    const options = { calendarDays: [0, 1] as const, onEvict: (days: readonly number[]) => gone.push(...days) }
    const retain = tracker.retainDays([-1, -2])
    for (const day of [0, 1, -1, -2, ...Array.from({ length: 40 }, (_, index) => index + 2)]) {
      resident.set(day, tracker.forDay('live', day, options))
      expect([...resident].filter(([key, ticket]) => tracker.isCurrent('live', key, ticket)).length)
        .toBeLessThanOrEqual(GUIDE_RESIDENT_DAY_LIMIT)
    }
    expect([0, 1, -1, -2, 39, 40, 41].filter((day) => tracker.isCurrent('live', day, resident.get(day)!)))
      .toEqual([0, 1, -1, -2, 39, 40, 41])
    expect(gone).toHaveLength(37)
    retain()
    tracker.forDay('live', 42, options)
    expect(gone.at(-1)).toBe(-1)
  })

  it('evicts pending ownership as well as readback and accepts only a new ticket when the date returns', () => {
    const tracker = createGuideRequestTracker()
    const departed: number[] = []
    const options = { calendarDays: [0, 1] as const, onEvict: (days: readonly number[]) => departed.push(...days) }
    const put = (date: number) => tracker.forDay('same', date, options)
    put(0); put(1)
    const old = put(2)
    old.add('station')
    for (const date of [3, 4, 5, 6, 7]) put(date)
    expect(departed).toContain(2)
    expect(tracker.hasDay('same', 2)).toBe(false)
    const current = put(2)
    expect(current.size).toBe(0)
    current.add('station')
    old.delete('station')
    expect(current.has('station')).toBe(true)
    expect(tracker.isCurrent('same', 2, old)).toBe(false)
    expect(tracker.isCurrent('same', 2, current)).toBe(true)
  })

  it('invalidates a held A ticket when an intervening committed scope requested no native data', () => {
    const tracker = createGuideRequestTracker()
    const old = tracker.forDay('A', 9)
    old.add('stale-owner')
    tracker.advanceGeneration('B without any available guide or channel')
    tracker.advanceGeneration('A')
    expect(tracker.hasDay('A', 9)).toBe(false)
    expect(tracker.isCurrent('A', 9, old)).toBe(false)
    const fresh = tracker.forDay('A', 9)
    expect(fresh.size).toBe(0)
    fresh.add('fresh-owner')
    old.clear()
    expect([...fresh]).toEqual(['fresh-owner'])
    expect(tracker.isCurrent('A', 9, fresh)).toBe(true)
  })

  it('does not reset date residency when only the catalogue generation changes', () => {
    const tracker = createGuideRequestTracker()
    const departed: number[] = []
    const options = { calendarDays: [0, 1] as const, onEvict: (days: readonly number[]) => departed.push(...days) }
    const old = Array.from({ length: 7 }, (_, date) => tracker.forDay('A', date, options))
    tracker.forDay('B', 7, options)
    expect(departed).toEqual([2])
    expect(tracker.isCurrent('A', 0, old[0]!)).toBe(false)
    const back = tracker.forDay('A', 0, options)
    expect(tracker.isCurrent('A', 0, old[0]!)).toBe(false)
    expect(tracker.isCurrent('A', 0, back)).toBe(true)
  })

  it('applies the same bounded eviction to all readback indexes without mutating their snapshots', () => {
    const dates = new Map([[0, ['today']], [2, ['evicted']], [3, ['visible']]])
    const after = withoutGuideDays(dates, [2])
    expect([...after.keys()]).toEqual([0, 3])
    expect(dates.has(2)).toBe(true)
    expect(withoutGuideDays(after, [8])).toBe(after)
  })
})
