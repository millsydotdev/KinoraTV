import { describe, expect, it } from 'vitest'
import { addDays, startOfDay } from '../data/channels'
import type { Programme } from '../data/types'
import { missingEpgSlot, presentOwnedEpgWindow } from './epgWidgetPresentation'

const at = new Date(2026, 11, 20, 23, 45).getTime()
const nextDay = addDays(startOfDay(at), 1)
const minute = 60_000
const item = (id: string, start: number, stop: number): Programme => ({
  id, channelId: 'owned-fixture-channel', title: id, start, stop, desc: '', category: 'Test', episode: null,
})
const current = item('Authored current', at - minute, at + 5 * minute)
const sameDay = item('Authored same-day', at + 5 * minute, nextDay)
const tomorrow = item('Authored tomorrow', nextDay, nextDay + 20 * minute)
const ready = { at, nextDay, todayState: 'ready', tomorrowState: 'ready' } as const

describe('owned EPG widget presentation', () => {
  it('retains exact confirmed identity and prefers the same-day receipt', () => {
    expect(presentOwnedEpgWindow({
      ...ready, tomorrowState: 'failed', currentCandidate: current, nextCandidate: sameDay,
    })).toEqual({
      current, next: sameDay, lastKnownCurrent: undefined, todayState: 'ready', nextState: 'ready',
    })
  })

  it.each(['loading', 'failed', 'unavailable'] as const)('does not promote an unconfirmed current or next: %s', (todayState) => {
    const result = presentOwnedEpgWindow({
      ...ready, todayState, currentCandidate: current, nextCandidate: sameDay,
    })
    expect(result.current).toBeUndefined()
    expect(result.next).toBeUndefined()
    expect(result.lastKnownCurrent).toBe(todayState === 'unavailable' ? undefined : current)
    expect(result.nextState).toBe(todayState)
    expect(missingEpgSlot(result.todayState, 'now')).not.toBe('Nothing scheduled now')
  })

  it.each(['loading', 'failed', 'unavailable', 'ready'] as const)('requires the actual tomorrow receipt after midnight: %s', (tomorrowState) => {
    const result = presentOwnedEpgWindow({
      ...ready, tomorrowState, currentCandidate: current, nextCandidate: tomorrow,
    })
    expect(result.current).toBe(current)
    expect(result.next).toBe(tomorrowState === 'ready' ? tomorrow : undefined)
    expect(result.nextState).toBe(tomorrowState)
  })

  it('does not label expired/out-of-scope candidates as present or leave a real empty result loading', () => {
    const ended = item('Expired now', at - minute, at)
    const outside = addDays(nextDay, 1)
    const result = presentOwnedEpgWindow({
      ...ready, currentCandidate: ended, nextCandidate: item('Beyond requested days', outside, outside + minute),
    })
    expect(result.current).toBeUndefined()
    expect(result.lastKnownCurrent).toBeUndefined()
    expect(result.next).toBeUndefined()
    expect(missingEpgSlot(result.todayState, 'now')).toBe('Nothing scheduled now')
    expect(missingEpgSlot(result.nextState, 'next')).toBe('No next programme listed')
  })
})
