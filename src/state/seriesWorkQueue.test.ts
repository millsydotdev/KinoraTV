import { describe, expect, it } from 'vitest'
import type { Channel, Programme } from '../data/types'
import type { SeriesRule } from '../lib/native'
import { seriesGuideCandidates } from './scheduledSources'
import { SeriesWorkQueue } from './seriesWorkQueue'

describe('fair series work', () => {
  it('advances past 2,000 retryable rows and retention failures before retrying them', () => {
    const channel: Channel = { id: 'channel', number: 1, name: 'Channel', group: 'One', categories: ['One'],
      logoUrl: null, mark: { text: 'C', tone: 'accent' }, streamUrl: null, hd: false, sourceId: 'playlist', tvgId: 'one' }
    const rule: SeriesRule = { id: 'rule', title: 'Show', channelId: null, recordType: 'all_episodes',
      paddingStartMins: 0, paddingEndMins: 0, retentionDays: null, keepMaxEpisodes: null, isActive: true, createdAt: 1 }
    const rows: Programme[] = Array.from({ length: 4001 }, (_, i) => ({ id: String(i), channelId: channel.id,
      title: 'Show', start: i * 1000 + 1, stop: i * 1000 + 1000, desc: '', category: '', episode: null }))
    const guide = { guideWindowReadiness: () => 'ready' as const,
      schedule: (_: Channel, _day: number, include: (row: Programme) => boolean) => rows.filter(include) }
    const windows = new Map([[0, new Map([[channel.id, rows]])]])
    const queue = new SeriesWorkQueue<Programme>()
    const fresh = () => seriesGuideCandidates([channel], [rule], guide, windows, [0], 0, queue.seen)
    const first = fresh()
    expect(first.claimed).toHaveLength(2000)
    queue.accept(first.claimed, new Set(first.claimed.map((_, i) => i)), true, 0)
    const second = fresh()
    expect(second.claimed[0]?.id).toBe('2000')
    queue.accept(second.claimed, new Set(), true, 0)
    const last = fresh()
    expect(last.claimed[0]?.id).toBe('4000')
    queue.accept(last.claimed, new Set(), true, 0)
    expect(fresh().claimed).toHaveLength(0)
    const due = () => seriesGuideCandidates([channel], [rule], guide, windows, [0], 0, new WeakSet(), row => queue.isDue(row, 5000))
    const retry = due()
    expect(retry.claimed).toHaveLength(2000)
    queue.accept(retry.claimed, new Set(), false, 5000)
    expect(due().claimed).toHaveLength(0)
    expect(queue.hasPending).toBe(false)
  })

  it('keeps later retry pages eligible when earlier retries fail again', () => {
    const queue = new SeriesWorkQueue<object>()
    const rows = Array.from({ length: 4001 }, () => ({}))
    queue.fail(rows, 0)
    queue.accept(rows.slice(0, 2000), new Set(Array.from({ length: 2000 }, (_, i) => i)), true, 5000)
    expect(rows.slice(0, 2000).every(row => !queue.isDue(row, 5000))).toBe(true)
    expect(rows.slice(2000).every(row => queue.isDue(row, 5000))).toBe(true)
    expect(queue.retentionDue(15000)).toBe(true)
  })

  it('keeps cleanup pending after an empty failed receipt and reports discarded work', () => {
    const queue = new SeriesWorkQueue<object>()
    const row = {}
    queue.accept([row], new Set([0]), false, 0)
    expect(queue.discardAbsentDue(5000)).toBe(true)
    expect(queue.hasPending).toBe(false)
    queue.accept([], new Set(), true, 5000)
    expect(queue.hasRetention).toBe(true)
    expect(queue.retentionDue(10000)).toBe(true)
    queue.accept([], new Set(), false, 10000)
    expect(queue.hasPending).toBe(false)
  })
})
