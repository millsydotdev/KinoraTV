import { describe, expect, it } from 'vitest'
import {
  calculateViewingAnalytics,
  detectFormatCategory,
  resolveRefGenres,
} from './analytics'
import type { Library } from '../data/types'

describe('Viewing Habits & Analytics Engine', () => {
  const emptyLibrary: Library = {
    favourites: [],
    watchlist: [],
    progress: {},
    watched: [],
    history: [],
    collections: [],
    reminders: [],
    recentSearches: [],
  }

  it('handles empty library without crashing', () => {
    const report = calculateViewingAnalytics(emptyLibrary)
    expect(report.savedResumeSeconds).toBe(0)
    expect(report.savedResumeFormatted).toBe('None')
    expect(report.activeStreakDays).toBe(0)
    expect(report.last7DaysDaily.length).toBe(7)
    expect(report.completedCount).toBe(0)
    expect(report.inProgressCount).toBe(0)
    expect(report.peakActivityHourFormatted).toBeNull()
    expect(report.formatBreakdown).toEqual([])
  })

  it('does not treat a manually watched mark as a timed playback or activity event', () => {
    const report = calculateViewingAnalytics({ ...emptyLibrary, watched: ['movie:low-orbit'] })
    expect(report.completedCount).toBe(1)
    expect(report.savedResumeSeconds).toBe(0)
    expect(report.activeStreakDays).toBe(0)
    expect(report.topItems).toEqual([])
  })

  it('does not assign any viewing minutes to opening a title or changing channel', () => {
    const now = new Date(2026, 10, 23, 20, 30).getTime()
    const report = calculateViewingAnalytics({
      ...emptyLibrary,
      history: [{ ref: 'movie:low-orbit', at: now }, { ref: 'channel:sample', at: now }],
    }, now)
    expect(report.savedResumeSeconds).toBe(0)
    expect(report.last7DaysDaily.at(-1)?.records).toBe(2)
    expect(report.averageDailyRecordsLast7Days).toBe(0.3)
  })

  it('detects correct format categories for various refs', () => {
    expect(detectFormatCategory('channel:bbc-one')).toBe('Live TV')
    expect(detectFormatCategory('movie:inception')).toBe('Movies')
    expect(detectFormatCategory('series:breaking-bad')).toBe('Series')
    expect(detectFormatCategory('episode:stranger-things/s1e1')).toBe('Series')
    expect(detectFormatCategory('local:movie-123')).toBe('Local Media')
    expect(detectFormatCategory('local-movie:lm-1')).toBe('Local Media')
    expect(detectFormatCategory('local-episode:le-1')).toBe('Local Media')
    expect(detectFormatCategory('res-rad-somafm')).toBe('Audio & Radio')
    expect(detectFormatCategory('audio:track-1')).toBe('Audio & Radio')
  })

  it('uses custom metadata resolver for real-catalogue titles and genres', () => {
    const fixedNow = new Date('2026-11-23T12:00:00Z').getTime()
    const report = calculateViewingAnalytics(
      {
        ...emptyLibrary,
        history: [{ ref: 'channel:pl-1~bbc', at: fixedNow }],
      },
      fixedNow,
      (ref) =>
        ref === 'channel:pl-1~bbc'
          ? { title: 'BBC News Live', genres: ['News'], format: 'Live TV' }
          : undefined,
    )
    expect(report.topItems[0]?.title).toBe('BBC News Live')
    expect(report.topGenres[0]?.genre).toBe('News')
  })

  it('keeps unfinished resume positions separate from format distribution and watched marks', () => {
    const fixedNow = new Date(2026, 10, 23, 12).getTime()
    const testLibrary: Library = {
      ...emptyLibrary,
      progress: {
        'movie:synthetic-dawn': {
          pos: 3600, // 60 mins
          dur: 7200,
          at: fixedNow - 3600_000,
        },
        'channel:film4': {
          pos: 1800, // 30 mins
          dur: 3600,
          at: fixedNow - 7200_000,
        },
      },
      watched: ['movie:synthetic-dawn'],
      history: [
        { ref: 'channel:film4', at: fixedNow - 7200_000 },
        { ref: 'series:neon-city', at: fixedNow - 10000_000 },
      ],
    }

    const report = calculateViewingAnalytics(testLibrary, fixedNow)

    expect(report.savedResumeSeconds).toBe(1800)
    expect(report.savedResumeFormatted).toBe('30m')
    expect(report.completedCount).toBe(1)
    expect(report.inProgressCount).toBe(1)
    expect(report.formatBreakdown.length).toBe(3)

    const moviesFormat = report.formatBreakdown.find((f) => f.format === 'Movies')
    const liveTvFormat = report.formatBreakdown.find((f) => f.format === 'Live TV')
    expect(moviesFormat?.count).toBe(1)
    expect(liveTvFormat?.count).toBe(1)
    expect(report.last7DaysDaily.at(-1)?.records).toBe(3)
  })

  it('deduplicates same-title activity on one local day and computes the observed hour', () => {
    const fixedNow = new Date(2026, 10, 23, 20, 30, 0).getTime() // 8:30 PM local time
    const testLibrary: Library = {
      ...emptyLibrary,
      progress: {
        'movie:demo': {
          pos: 5400, // 90 mins
          dur: 7200,
          at: fixedNow,
        },
      },
      history: [{ ref: 'movie:demo', at: fixedNow }],
    }

    const report = calculateViewingAnalytics(testLibrary, fixedNow)
    expect(report.last7DaysDaily.length).toBe(7)
    // The activity and resume update describe the same title on the same day.
    const today = report.last7DaysDaily[report.last7DaysDaily.length - 1]
    expect(today?.records).toBe(1)
    expect(report.peakActivityHourFormatted).toContain('20:00')
    expect(report.activeStreakDays).toBeGreaterThanOrEqual(1)
  })

  it('keeps an opened title on its original day and ignores zero positions and future dates', () => {
    const now = new Date(2026, 10, 23, 0, 15).getTime()
    const yesterday = new Date(2026, 10, 22, 23, 55).getTime()
    const report = calculateViewingAnalytics({
      ...emptyLibrary,
      history: [{ ref: 'movie:low-orbit', at: yesterday }, { ref: 'movie:glasshouse', at: now + 60_000 }],
      progress: {
        'movie:low-orbit': { pos: 9, dur: 120, at: now },
        'movie:glasshouse': { pos: 0, dur: 120, at: now },
      },
    }, now)
    expect(report.last7DaysDaily.slice(-2).map((day) => [day.date, day.records])).toEqual([
      ['2026-11-22', 1], ['2026-11-23', 1],
    ])
    expect(report.savedResumeFormatted).toBe('<1m')
    expect(report.activeStreakDays).toBe(2)
    expect(report.topItems.map((item) => item.title)).toEqual(['Low Orbit'])
  })

  it('resolves catalog movie and series genres', () => {
    // In catalog, synthetic-dawn is a movie
    const genres = resolveRefGenres('movie:synthetic-dawn')
    expect(Array.isArray(genres)).toBe(true)
  })
})
