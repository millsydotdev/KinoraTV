import { describe, expect, it } from 'vitest'
import { movies, series } from '../data/catalog'
import type { Resolved } from '../data/refs'
import { isResolvedPlaybackRestrictedForKids } from './resolvedKidsMode'

const route = { ref: 'test', title: 'Title', meta: '', art: '', focus: 50, href: '/', play: '/' }
const movie = movies[0]!
const show = series[0]!
const episode = { id: 'ep', number: 1, seasonNumber: 1, title: 'Episode', plot: null, runtimeSeconds: null, extension: 'mp4', artworkKey: null }

describe('shared routed Kids Mode restriction', () => {
  it('honors explicit deny before even an apparently family-safe legacy title', () => {
    const resolved: Resolved = { ...route, kind: 'movie', item: { ...movie, genres: ['Family'], certificate: 'PG', kidSafetySourceUnverified: true } }
    expect(isResolvedPlaybackRestrictedForKids(resolved)).toBe(true)
  })

  it('does not require legacy certificate presence for a mature source series', () => {
    const resolved: Resolved = { ...route, kind: 'episode', item: episode, series: { name: 'Owner', year: 2025, artworkKey: null, kidSafetySourceUnverified: true } }
    expect(isResolvedPlaybackRestrictedForKids(resolved)).toBe(true)
    expect(isResolvedPlaybackRestrictedForKids({ ...resolved, series: { name: 'Unclassified', year: 2025, artworkKey: null } })).toBe(false)
  })

  it('retains legacy catalog restrictions and family admission', () => {
    expect(isResolvedPlaybackRestrictedForKids({ ...route, kind: 'movie', item: { ...movie, genres: ['Family'], certificate: 'PG' } })).toBe(false)
    expect(isResolvedPlaybackRestrictedForKids({ ...route, kind: 'episode', item: episode, series: { ...show, genres: ['Family'], certificate: '18' } })).toBe(true)
  })
})
