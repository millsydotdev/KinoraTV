import { afterAll, describe, expect, it } from 'vitest'
import {
  collectCatchupProgrammes,
  getCatchupDayBuckets,
  getCatchupWatchRef,
  isCatchupSupportedChannel,
  isProgrammeCatchupAvailable,
  getProgrammeCatchupAvailability,
  getProgrammeStartOverAvailability,
} from './xtreamCatchup'
import type { Channel, Programme } from '../data/types'

process.env.TZ = 'Europe/London'
afterAll(() => { delete process.env.TZ })

describe('Xtream & M3U Catch-up Programme Linkage', () => {
  const baseChannel: Channel = {
    id: 'ch-xt-1',
    number: 101,
    name: 'BBC One HD',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: 'https://logos.example/bbc1.png',
    mark: { text: 'BBC', tone: '#222' },
    streamUrl: 'xtream://source-1/live/101.ts',
    hd: true,
    sourceId: 'src-xtream-1',
    xtreamStreamId: '101',
    tvgId: 'bbc1.uk',
    tvArchive: 1,
    tvArchiveDuration: 7,
  }

  const m3uChannel: Channel = {
    id: 'ch-m3u-1',
    number: 102,
    name: 'ITV 1 HD',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: null,
    mark: { text: 'ITV', tone: '#333' },
    streamUrl: 'https://streams.example/itv1.m3u8',
    hd: true,
    sourceId: 'src-m3u-1',
    tvgId: 'itv1.uk',
    catchupType: 'append',
    catchupSource: '?playpath=${start}&duration=${duration}',
    tvArchive: 1,
    tvArchiveDuration: 3,
  }

  const noArchiveChannel: Channel = {
    ...baseChannel,
    id: 'ch-no-archive',
    tvArchive: 0,
  }

  it('detects catch-up support correctly across Xtream and M3U channels', () => {
    expect(isCatchupSupportedChannel(baseChannel)).toBe(true)
    expect(isCatchupSupportedChannel(m3uChannel)).toBe(true)
    expect(isCatchupSupportedChannel(noArchiveChannel)).toBe(false)
    expect(isCatchupSupportedChannel({ ...m3uChannel, catchupType: 'none', catchupSource: null })).toBe(false)
    expect(isCatchupSupportedChannel(null)).toBe(false)
  })

  it('determines if a programme is currently available on catch-up', () => {
    const now = 1731636000000 // Fixed reference time

    const pastProg: Programme = {
      id: 'p-past',
      channelId: 'ch-xt-1',
      title: 'News at Ten',
      desc: 'Nightly news broadcast',
      category: 'News',
      episode: null,
      start: now - 3600000,
      stop: now - 1800000,
    }

    const futureProg: Programme = {
      id: 'p-future',
      channelId: 'ch-xt-1',
      title: 'Breakfast Show',
      desc: 'Morning news and magazine',
      category: 'News',
      episode: null,
      start: now + 3600000,
      stop: now + 7200000,
    }

    const ancientProg: Programme = {
      id: 'p-ancient',
      channelId: 'ch-xt-1',
      title: 'Old Broadcast',
      desc: 'Archive recording',
      category: 'Archive',
      episode: null,
      start: now - 8 * 86400000, // 8 days ago (exceeds 7-day retention)
      stop: now - 8 * 86400000 + 3600000,
    }

    expect(isProgrammeCatchupAvailable(baseChannel, pastProg, now)).toBe(true)
    const inProgressProg = { ...pastProg, id: 'p-in-progress', stop: now + 1800000 }
    expect(getProgrammeCatchupAvailability(baseChannel, inProgressProg, now)).toBe('unavailable')
    expect(isProgrammeCatchupAvailable(baseChannel, inProgressProg, now)).toBe(false)
    expect(getProgrammeCatchupAvailability(baseChannel, { ...pastProg, stop: now }, now)).toBe('available')
    expect(isProgrammeCatchupAvailable(baseChannel, futureProg, now)).toBe(false)
    expect(isProgrammeCatchupAvailable(baseChannel, ancientProg, now)).toBe(false)
    expect(isProgrammeCatchupAvailable(noArchiveChannel, pastProg, now)).toBe(false)
  })

  it('keeps a missing archive duration unknown and rejects programmes outside a known window', () => {
    const now = 1731636000000
    const programme: Programme = {
      id: 'p-archive', channelId: baseChannel.id, title: 'Archive Show', desc: '', category: '',
      episode: null, start: now - 2 * 86400000, stop: now - 86400000,
    }
    const unknownDuration = { ...baseChannel, tvArchiveDuration: 0 }

    expect(getProgrammeCatchupAvailability(unknownDuration, programme, now)).toBe('unknown')
    expect(isProgrammeCatchupAvailable(unknownDuration, programme, now)).toBe(false)
    expect(getProgrammeCatchupAvailability(baseChannel, programme, now)).toBe('available')
    expect(getProgrammeCatchupAvailability({ ...baseChannel, tvArchiveDuration: 1 }, programme, now)).toBe('unavailable')
  })

  it('checks Start Over separately from completed Catch-up and respects the archive window', () => {
    const now = 1731636000000
    const inProgress: Programme = {
      id: 'p-live', channelId: baseChannel.id, title: 'Live Show', desc: '', category: '', episode: null,
      start: now - 3600000, stop: now + 1800000,
    }

    expect(getProgrammeStartOverAvailability(baseChannel, inProgress, now)).toBe('available')
    expect(getProgrammeStartOverAvailability({ ...baseChannel, tvArchiveDuration: 0 }, inProgress, now)).toBe('unknown')
    expect(getProgrammeStartOverAvailability(baseChannel, { ...inProgress, start: now + 1 }, now)).toBe('unavailable')
    expect(getProgrammeStartOverAvailability(baseChannel, { ...inProgress, stop: now }, now)).toBe('unavailable')
    expect(getProgrammeStartOverAvailability({ ...baseChannel, tvArchiveDuration: 0.01 }, {
      ...inProgress, start: now - 86400000,
    }, now)).toBe('unavailable')
  })

  it('includes the exact archive cutoff and excludes the first millisecond outside it', () => {
    const now = 1731636000000
    const atCutoff: Programme = {
      id: 'p-cutoff', channelId: baseChannel.id, title: 'Cutoff Show', desc: '', category: '', episode: null,
      start: now - 86400000, stop: now - 82800000,
    }
    expect(getProgrammeCatchupAvailability({ ...baseChannel, tvArchiveDuration: 1 }, atCutoff, now)).toBe('available')
    expect(getProgrammeCatchupAvailability({ ...baseChannel, tvArchiveDuration: 1 }, {
      ...atCutoff, start: atCutoff.start - 1,
    }, now)).toBe('unavailable')
  })

  it('rejects malformed programme time ranges before availability or reference generation', () => {
    const now = 1731636000000
    const valid: Programme = {
      id: 'p-invalid-range', channelId: baseChannel.id, title: 'Invalid range', desc: '', category: '', episode: null,
      start: now - 3600000, stop: now - 1800000,
    }

    for (const programme of [
      { ...valid, stop: valid.start },
      { ...valid, stop: valid.start - 1 },
      { ...valid, start: Number.NaN },
      { ...valid, stop: Number.POSITIVE_INFINITY },
    ]) {
      expect(getProgrammeCatchupAvailability(baseChannel, programme, now)).toBe('unavailable')
      expect(getCatchupWatchRef(baseChannel, programme)).toBeNull()
    }
  })

  it('generates exact catch-up playback references for Xtream and M3U', () => {
    const prog: Programme = {
      id: 'p-match',
      channelId: 'ch-xt-1',
      title: 'Match of the Day',
      desc: 'Premier League highlights',
      category: 'Sports',
      episode: null,
      start: 1731600000000,
      stop: 1731603600000, // 60 mins
    }

    const xtRef = getCatchupWatchRef(baseChannel, prog)
    expect(xtRef).toBe('catchup:xt:src-xtream-1:101:1731600000:60')

    const m3uRef = getCatchupWatchRef(m3uChannel, prog)
    expect(m3uRef).toBe('catchup:m3u:ch-m3u-1:1731600000:60:1731603600')

    expect(getCatchupWatchRef(noArchiveChannel, prog)).toBeNull()
  })

  it('generates day buckets with proper labels and dates', () => {
    const now = 1731636000000
    const buckets = getCatchupDayBuckets(7, now)

    expect(buckets).toHaveLength(8) // 0 to -7
    expect(buckets[0]?.dayOffset).toBe(0)
    expect(buckets[0]?.label).toBe('Today')
    expect(buckets[1]?.dayOffset).toBe(-1)
    expect(buckets[1]?.label).toBe('Yesterday')
    expect(buckets[2]?.label).toBe('2 days ago')
  })

  it('uses local calendar boundaries on 23-hour and 25-hour days', () => {
    const springBuckets = getCatchupDayBuckets(1, new Date(2026, 2, 30, 12).getTime())
    const autumnBuckets = getCatchupDayBuckets(1, new Date(2026, 9, 26, 12).getTime())
    expect(springBuckets[1]!.endOfDay - springBuckets[1]!.startOfDay + 1).toBe(23 * 60 * 60 * 1000)
    expect(autumnBuckets[1]!.endOfDay - autumnBuckets[1]!.startOfDay + 1).toBe(25 * 60 * 60 * 1000)
  })

  it('collects and filters catch-up programmes by channel and search query', () => {
    const now = 1731636000000
    const prog1: Programme = {
      id: 'p1',
      channelId: 'ch-xt-1',
      title: 'Planet Earth Special',
      desc: 'Documentary about deep oceans',
      category: 'Nature',
      episode: null,
      start: now - 7200000,
      stop: now - 3600000,
    }
    const prog2: Programme = {
      id: 'p2',
      channelId: 'ch-m3u-1',
      title: 'Drama Night',
      desc: 'Gripping detective story',
      category: 'Drama',
      episode: null,
      start: now - 14400000,
      stop: now - 10800000,
    }

    const unknownWindowChannel = { ...baseChannel, id: 'ch-xt-unknown', tvArchiveDuration: 0 }
    const unknownProg = { ...prog1, id: 'p-unknown-window', channelId: unknownWindowChannel.id }
    const schedules = {
      'ch-xt-1': [prog1],
      'ch-m3u-1': [prog2],
      [unknownWindowChannel.id]: [unknownProg],
    }

    const all = collectCatchupProgrammes([baseChannel, m3uChannel, unknownWindowChannel], schedules, { now })
    expect(all).toHaveLength(3)
    expect(all.find((item) => item.channelId === unknownWindowChannel.id)?.availability).toBe('unknown')

    // Filter by channel
    const onlyBbc = collectCatchupProgrammes([baseChannel, m3uChannel], schedules, {
      now,
      channelId: 'ch-xt-1',
    })
    expect(onlyBbc).toHaveLength(1)
    expect(onlyBbc[0]?.title).toBe('Planet Earth Special')

    // Filter by search query
    const searchDoc = collectCatchupProgrammes([baseChannel, m3uChannel], schedules, {
      now,
      searchQuery: 'ocean',
    })
    expect(searchDoc).toHaveLength(1)
    expect(searchDoc[0]?.title).toBe('Planet Earth Special')

    const searchNone = collectCatchupProgrammes([baseChannel, m3uChannel], schedules, {
      now,
      searchQuery: 'nonexistent-query-string',
    })
    expect(searchNone).toHaveLength(0)
  })

  it('does not list an in-progress programme as a completed replay', () => {
    const now = 1731636000000
    const currentlyAiring: Programme = {
      id: 'p-live', channelId: baseChannel.id, title: 'Live Show', desc: '', category: '', episode: null,
      start: now - 30 * 60_000, stop: now + 30 * 60_000,
    }
    const completed: Programme = {
      ...currentlyAiring, id: 'p-ended', title: 'Ended Show', start: now - 60 * 60_000, stop: now - 30 * 60_000,
    }
    const results = collectCatchupProgrammes([baseChannel], {
      [baseChannel.id]: [currentlyAiring, completed],
    }, { now })
    expect(results.map((item) => item.programmeId)).toEqual(['p-ended'])
  })
})
