import { afterAll, describe, expect, it } from 'vitest'
import { clock, findLocalClockFold, guideClockInFold, guideDetailClock, localTimeOnDay } from './time'
import { addDays, startOfDay } from '../data/channels'

process.env.TZ = 'Europe/London'
afterAll(() => { delete process.env.TZ })

const DAY = 86_400_000
const reference = (t: number, format: '24h' | '12h') =>
  new Date(t).toLocaleTimeString('en-GB', { hour: format === '24h' ? '2-digit' : 'numeric', minute: '2-digit', hour12: format === '12h' })

describe('clock', () => {
  it('formats exactly as before, in both formats', () => {
    const base = Date.UTC(2026, 9, 29, 0, 0)
    for (let m = 0; m < DAY / 60_000; m += 37) {
      const t = base + m * 60_000
      expect(clock(t)).toBe(reference(t, '24h'))
      expect(clock(t, '12h')).toBe(reference(t, '12h'))
    }
  })

  // D8: a Live TV render formats thousands of times; building a formatter per call made each render
  // take hundreds of milliseconds. One formatter per format is reused.
  it('is much cheaper than building a formatter per call', () => {
    const n = 3000
    let a = performance.now()
    for (let i = 0; i < n; i++) reference(i * 60_000, '24h')
    const perCall = performance.now() - a
    a = performance.now()
    for (let i = 0; i < n; i++) clock(i * 60_000)
    const cached = performance.now() - a
    expect(cached).toBeLessThan(perCall / 3)
  })
})

describe('repeated Guide clock hour', () => {
  it('uses the exact elapsed fold and distinguishes both 1:30 cells in either clock preference', () => {
    const day = startOfDay(new Date(2026, 9, 25, 12).getTime())
    const fold = findLocalClockFold(day, addDays(day, 1))
    expect(fold).toEqual({
      first: Date.UTC(2026, 9, 25, 0),
      transition: Date.UTC(2026, 9, 25, 1),
      end: Date.UTC(2026, 9, 25, 2),
      earlierLabel: 'UTC+1',
      laterLabel: 'UTC+0',
    })
    for (const format of ['24h', '12h'] as const) {
      const first = Date.UTC(2026, 9, 25, 0, 30)
      const second = Date.UTC(2026, 9, 25, 1, 30)
      expect(clock(first, format)).toBe(clock(second, format))
      expect(guideClockInFold(first, format, fold)).toBe(clock(first, format) + ' UTC+1')
      expect(guideClockInFold(second, format, fold)).toBe(clock(second, format) + ' UTC+0')
      expect(guideDetailClock(second, format)).toBe(guideClockInFold(second, format, fold))
      const after = Date.UTC(2026, 9, 25, 2)
      expect(guideClockInFold(after, format, fold)).toBe(clock(after, format))
    }
  })

  it('does not add offset labels to a spring-forward or ordinary day', () => {
    for (const date of [new Date(2026, 2, 29, 12), new Date(2026, 9, 26, 12)]) {
      const day = startOfDay(date.getTime())
      expect(findLocalClockFold(day, addDays(day, 1))).toBeNull()
      expect(guideDetailClock(date.getTime(), '24h')).toBe(clock(date.getTime(), '24h'))
    }
  })
})

describe('localTimeOnDay', () => {
  it('selects wall-clock hours on 23 and 25 hour calendar days', () => {
    const spring = startOfDay(new Date(2026, 2, 29, 12).getTime())
    const autumn = startOfDay(new Date(2026, 9, 25, 12).getTime())
    expect(new Date(localTimeOnDay(spring, 20)).getHours()).toBe(20)
    expect(new Date(localTimeOnDay(autumn, 20)).getHours()).toBe(20)
    expect(addDays(spring, 1) - spring).toBe(23 * 60 * 60 * 1000)
    expect(addDays(autumn, 1) - autumn).toBe(25 * 60 * 60 * 1000)
  })
})
