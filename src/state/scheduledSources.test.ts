import { describe, expect, it } from 'vitest'
import type { Channel, Programme } from '../data/types'
import type { SeriesRule } from '../lib/native'
import { scheduledSourceBindings, seriesGuideCandidates } from './scheduledSources'

describe('scheduledSourceBindings', () => {
  it('restores pending channels by their exact source ID, not by a grouped alias', () => {
    const active = new Map([['source-a', { streamUrl: 'https://example.com/a.m3u8' }]])
    const scheduled = { id: 'scheduled', channelId: 'source-a', status: 'scheduled' } as const
    expect(scheduledSourceBindings([scheduled], active)).toEqual([
      { recordingId: 'scheduled', channelId: 'source-a', streamUrl: 'https://example.com/a.m3u8' },
    ])
    expect(scheduledSourceBindings([scheduled], new Map([['source-b', { streamUrl: 'https://example.com/b.m3u8' }]]))).toEqual([])
  })

  it('sends an opaque Xtream reference for native resolution, not a playback address', () => {
    const active = new Map([['xt-1~706', { streamUrl: 'xtream://xt-1/live/706' }]])
    expect(scheduledSourceBindings([{ id: 'series', channelId: 'xt-1~706', status: 'scheduled' }], active)).toEqual([
      { recordingId: 'series', channelId: 'xt-1~706', streamUrl: 'xtream://xt-1/live/706' },
    ])
  })

  it('ignores finished, sample and unsupported source channels', () => {
    const active = new Map([
      ['supported', { streamUrl: 'https://example.com/channel.m3u8' }],
      ['outside', { streamUrl: 'client-sync://channel' }],
      ['sample', { streamUrl: null }],
    ])
    expect(scheduledSourceBindings([
      { id: 'finished', channelId: 'supported', status: 'completed' },
      { id: 'outside', channelId: 'outside', status: 'scheduled' },
      { id: 'sample', channelId: 'sample', status: 'scheduled' },
    ], active)).toEqual([])
  })
})

describe('seriesGuideCandidates', () => {
  const channel: Channel = {
    id: 'primary', number: 1, name: 'Fixture', group: 'One', categories: ['One'], logoUrl: null,
    mark: { text: 'F', tone: 'accent' }, streamUrl: null, hd: false, sourceId: 'pl', tvgId: 'one',
    memberIds: ['primary', 'other'],
  }
  const rule: SeriesRule = {
    id: 'rule', title: 'Fixture', channelId: null, recordType: 'all_episodes', paddingStartMins: 0,
    paddingEndMins: 0, retentionDays: null, keepMaxEpisodes: null, isActive: true, createdAt: 1,
  }
  const row = (start: number): Programme => ({
    id: `primary@${start}`, channelId: channel.id, title: 'Fixture', start, stop: start + 60000,
    desc: '', category: '', episode: null,
  })
  const next = 86_400_000
  function fixture(first: Programme[], second: Programme[] = []) {
    const windows = new Map([[0, new Map([[channel.id, first]])], [next, new Map([[channel.id, second]])]])
    const evaluated = new WeakSet<Programme>()
    const reads: number[] = []
    const collect = (status: 'failed' | 'loading' | 'ready') => seriesGuideCandidates(
      [channel, { ...channel, id: 'unloaded' }], [rule], {
        guideWindowReadiness: day => { reads.push(day); return status },
        schedule: (_, day, include) => windows.get(day)!.get(channel.id)!.filter(include).map(p => ({
          ...p, channelId: channel.id, id: `${channel.id}@${p.start}`,
        })),
      }, windows, [0, next], 0, evaluated,
    )
    return { collect, evaluated, reads }
  }

  it('checks only populated windows and rejects a grouped sibling before projection', () => {
    const { collect, reads } = fixture([{ ...row(1000), channelId: 'other', id: 'other@1000' }, row(2000)])
    expect(collect('failed').candidates).toEqual([])
    expect(collect('loading').candidates).toEqual([])
    expect(collect('ready').candidates.map(p => p.programmeId)).toEqual(['primary@2000'])
    expect(reads).toEqual([0, 0, 0])
  })

  it('deduplicates an overnight broadcast and admits a replacement with the same slot and count', () => {
    const programme = row(next - 30000)
    const rows = [programme]
    const { collect, evaluated } = fixture(rows, [{ ...programme }])
    const initial = collect('ready')
    expect(initial.candidates).toHaveLength(1)
    initial.claimed.forEach(p => evaluated.add(p))
    expect(collect('ready').candidates).toEqual([])
    rows[0] = { ...programme, title: 'Corrected' }
    expect(collect('ready').candidates.map(p => p.title)).toEqual(['Corrected'])
  })

  it('bounds a single dense channel without resending the rest on an unrelated render', () => {
    const rows = Array.from({ length: 2010 }, (_, i) => row(i * 1000))
    rows[2009]!.title = 'Later matching series'
    const { collect, evaluated } = fixture(rows)
    const initial = collect('ready')
    expect(initial.candidates).toHaveLength(2000)
    expect(initial.claimed).toHaveLength(2000)
    initial.claimed.forEach(p => evaluated.add(p))
    const nextBatch = collect('ready')
    expect(nextBatch.candidates).toHaveLength(10)
    expect(nextBatch.candidates.at(-1)?.title).toBe('Later matching series')
    nextBatch.claimed.forEach(p => evaluated.add(p))
    expect(collect('ready').candidates).toEqual([])
  })
})
