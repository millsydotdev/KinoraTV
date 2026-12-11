import { describe, expect, it } from 'vitest'
import { scheduledSourceBindings } from './scheduledSources'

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
