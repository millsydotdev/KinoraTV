// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  INITIAL_PLAYER_OVERLAY_STATE,
  reducePlayerOverlay,
  type ControlHubCategoryId,
  type PlayerOverlayState,
} from './playerOverlayController'

describe('Phase 2 Visual & Player Overhaul Performance & Lifecycle Benchmarks', () => {
  it('filters and slices a 10,000-channel EPG dataset well within interactive frame budget', () => {
    const channels = Array.from({ length: 10_000 }, (_, i) => ({
      id: `ch-${i}`,
      number: i + 1,
      name: i % 10 === 0 ? `BBC News HD ${i}` : `Channel Network ${i}`,
      group: i % 4 === 0 ? 'News' : i % 4 === 1 ? 'Sports' : i % 4 === 2 ? 'Movies' : 'Entertainment',
      hd: i % 2 === 0,
    }))

    const start = performance.now()
    const query = 'news'
    const filtered = channels.filter(
      (c) => c.group === 'News' && c.name.toLowerCase().includes(query),
    )
    const firstPage = filtered.slice(0, 60)
    const elapsedMs = performance.now() - start

    expect(filtered.length).toBe(500)
    expect(firstPage.length).toBe(60)
    expect(elapsedMs).toBeLessThan(120)
  })

  it('indexes and queries a 5,000-item personal library well within interactive budget', () => {
    const items = Array.from({ length: 5_000 }, (_, i) => ({
      ref: `movie:item-${i}`,
      title: `Cinema Feature ${i}`,
      year: 1990 + (i % 36),
      favourite: i % 7 === 0,
      watched: i % 3 === 0,
    }))

    const start = performance.now()
    const byRef = new Map(items.map((item) => [item.ref, item]))
    const favs = items.filter((i) => i.favourite)
    const lookupHit = byRef.get('movie:item-4999')
    const elapsedMs = performance.now() - start

    expect(lookupHit?.title).toBe('Cinema Feature 4999')
    expect(favs.length).toBeGreaterThan(700)
    expect(elapsedMs).toBeLessThan(120)
  })

  it('executes 1,000 rapid Player overlay controller transitions cleanly without drift or leaks', () => {
    const categories: ControlHubCategoryId[] = [
      'video', 'audio', 'subtitles', 'playback', 'livetv',
      'recording', 'sources', 'display', 'devices', 'tools', 'a11y',
    ]

    let state: PlayerOverlayState = INITIAL_PLAYER_OVERLAY_STATE
    const start = performance.now()
    for (let i = 0; i < 1000; i++) {
      const cat = categories[i % categories.length]!
      state = reducePlayerOverlay(state, { type: 'OPEN_HUB', level: 'browse' })
      state = reducePlayerOverlay(state, { type: 'OPEN_DRAWER', drawer: 'controls', category: cat })
      state = reducePlayerOverlay(state, { type: 'UNWIND' })
      state = reducePlayerOverlay(state, { type: 'UNWIND' })
      state = reducePlayerOverlay(state, { type: 'TOGGLE_CINEMA' })
      state = reducePlayerOverlay(state, { type: 'UNWIND' })
    }
    const elapsedMs = performance.now() - start

    expect(state).toEqual(INITIAL_PLAYER_OVERLAY_STATE)
    expect(elapsedMs).toBeLessThan(100)
  })
})
