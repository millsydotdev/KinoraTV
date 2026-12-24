import { describe, expect, it } from 'vitest'
import { demoLibrary, emptyLibrary, type Library } from '../state/store'
import { isFictionalRef, realLibrary, sanitizeLibrary } from './migrate'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { curatedMovies, curatedSeries } from '../data/catalog'
import { channels } from '../data/channels'
import { channelRef, episodeRef, localMovieRef, mediaServerMovieRef, movieRef, seriesRef, stalkerVodRef } from '../data/refs'

const real = 'channel:pl-abc~tvg_3a_one'

describe('separating sample activity from a real library', () => {
  it('drops malformed persisted library entries before restoring state', () => {
    expect(sanitizeLibrary({
      favourites: ['movie:one', 2],
      progress: { 'movie:one': { pos: 5, dur: 10, at: 20 }, bad: { pos: -1, dur: 10, at: 20 } },
      history: [{ ref: 'movie:one', at: 20 }, { ref: 4, at: 20 }],
      collections: [{ id: 'mine', name: 'Mine', items: ['movie:one', null], createdAt: 1 }, { id: 2, name: 'Bad', items: [], createdAt: 1 }],
      reminders: null,
    })).toEqual({
      ...emptyLibrary,
      favourites: ['movie:one'],
      progress: { 'movie:one': { pos: 5, dur: 10, at: 20 } },
      history: [{ ref: 'movie:one', at: 20 }],
      collections: [{ id: 'mine', name: 'Mine', items: ['movie:one'], createdAt: 1 }],
    })
  })

  it('leaves nothing of the old sample library', () => {
    expect(realLibrary(demoLibrary(1000))).toEqual({
      ...emptyLibrary,
      recentSearches: ['harbour', 'football', 'kingsmoor'],
    })
  })

  it('keeps everything real, in order, next to sample entries', () => {
    const mixed: Library = {
      ...emptyLibrary,
      favourites: ['movie:harbour-lights', real],
      watchlist: [real],
      watched: ['episode:ninth-ward/s1e1', real],
      progress: { 'movie:glasshouse': { pos: 1, dur: 2, at: 3 }, [real]: { pos: 4, dur: 5, at: 6 } },
      history: [{ ref: 'channel:pitchside', at: 1 }, { ref: real, at: 2 }],
      collections: [
        { id: 'c-rainy', name: 'Rainy Sunday', items: ['movie:velvet-hour'], createdAt: 1 },
        { id: 'c-night', name: 'Night shift', items: ['movie:undertow', real], createdAt: 2 },
        { id: 'c-mine', name: 'Mine', items: [], createdAt: 3 },
      ],
      reminders: ['pitchside@100', 'pl-abc~tvg_3a_one@200'],
      recentSearches: ['harbour', 'news'],
    }
    const out = realLibrary(mixed)
    expect(out.favourites).toEqual([real])
    expect(out.watchlist).toEqual([real])
    expect(out.watched).toEqual([real])
    expect(Object.keys(out.progress)).toEqual([real])
    expect(out.history).toEqual([{ ref: real, at: 2 }])
    expect(out.collections.map((c) => [c.id, c.items])).toEqual([['c-night', [real]], ['c-mine', []]])
    expect(out.reminders).toEqual(['pl-abc~tvg_3a_one@200'])
    expect(out.recentSearches).toEqual(['harbour', 'news'])
  })

  it('a sample id that is not in the catalogue is not treated as sample', () => {
    expect(isFictionalRef('movie:not-in-catalogue')).toBe(false)
    expect(isFictionalRef('movie:harbour-lights')).toBe(true)
    expect(isFictionalRef('channel:northlight-one')).toBe(true)
    expect(isFictionalRef(real)).toBe(false)
  })

  it('keeps real open catalogue identities and source-qualified or unknown references', () => {
    const open = [
      ...OPEN_MOVIES.map(m => movieRef(m.id)),
      ...OPEN_SERIES.map(s => seriesRef(s.id)),
      ...OPEN_SERIES.flatMap(s => s.seasons.flat().map(e => episodeRef(s.id, e.id))),
    ]
    expect(open.length).toBeGreaterThan(0)
    for (const ref of open) expect(isFictionalRef(ref), ref).toBe(false)
    const imported = [
      real, localMovieRef('harbour-lights'), mediaServerMovieRef('source-a', 'harbour-lights'),
      stalkerVodRef('harbour-lights'), 'movie:xt:source-b:harbour-lights',
      'movie:harbour-lights:external', 'series:ninth-ward:external',
      'episode:ninth-ward/s1e1:external', 'episode:ninth-ward/s99e99', 'channel:northlight-one:external',
    ]
    for (const ref of imported) expect(isFictionalRef(ref), ref).toBe(false)
    const authored = [
      ...curatedMovies.map(m => movieRef(m.id)),
      ...curatedSeries.map(s => seriesRef(s.id)),
      ...curatedSeries.flatMap(s => s.seasons.flat().map(e => episodeRef(s.id, e.id))),
      ...channels.map(c => channelRef(c.id)),
    ]
    expect(authored.length).toBeGreaterThan(0)
    for (const ref of authored) expect(isFictionalRef(ref), ref).toBe(true)
    expect(authored.filter(ref => open.includes(ref))).toEqual([])
  })

  it('preserves lawful open titles across every durable legacy collection and activity field', () => {
    const open = OPEN_MOVIES.map(m => movieRef(m.id))
    expect(open.length).toBeGreaterThan(0)
    const allowed = [...open, real, mediaServerMovieRef('source-a', 'harbour-lights')]
    const mix = ['movie:harbour-lights', ...allowed, 'episode:ninth-ward/s1e1', 'channel:northlight-one']
    const progress = Object.fromEntries(mix.map((ref, index) => [ref, { pos: index + 1, dur: 90, at: index + 1 }]))
    const history = mix.map((ref, index) => ({ ref, at: index + 1 }))
    const legacy: Library = {
      ...emptyLibrary, favourites: mix, watchlist: mix, watched: mix, progress, history,
      collections: [
        { id: 'c-rainy', name: 'Sample only', items: ['movie:harbour-lights'], createdAt: 1 },
        { id: 'c-night', name: 'Mixed legacy', items: mix, createdAt: 2 },
        { id: 'mine', name: 'My open movies', items: open, createdAt: 3 },
      ],
      reminders: ['northlight-one@100', 'pl-abc~tvg_3a_one@200'],
      recentSearches: ['harbour', 'Nosferatu', 'news'],
    }
    const before = JSON.stringify(legacy)
    const expected: Library = {
      ...emptyLibrary, favourites: allowed, watchlist: allowed, watched: allowed,
      progress: Object.fromEntries(allowed.map(ref => [ref, progress[ref]!])),
      history: history.filter(h => allowed.includes(h.ref)),
      collections: [
        { id: 'c-night', name: 'Mixed legacy', items: allowed, createdAt: 2 },
        { id: 'mine', name: 'My open movies', items: open, createdAt: 3 },
      ],
      reminders: ['pl-abc~tvg_3a_one@200'], recentSearches: legacy.recentSearches,
    }
    expect(realLibrary(legacy)).toEqual(expected)
    expect(JSON.stringify(legacy)).toBe(before)
    expect(realLibrary(expected)).toEqual(expected)
  })
})
