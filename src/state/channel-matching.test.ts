import { describe, expect, it } from 'vitest'
import { catchupRef } from '../data/refs'
import type { Channel, Programme } from '../data/types'
import type { GuideMatch } from './guides'
import { canonicalTvgId, combineChannels, projectGuideChannels } from './channel-matching'
import type { PlaylistSource } from './playlists'
import { getCatchupWatchRef } from '../lib/xtreamCatchup'

const channel = (sourceId: string, id: string, tvgId: string | null, name = id, logoUrl: string | null = null): Channel => ({
  id: `${sourceId}~${id}`,
  number: 1,
  name,
  group: 'News',
  categories: ['News'],
  logoUrl,
  mark: { text: 'C', tone: 'blue' },
  streamUrl: `https://stream.example/${sourceId}/${id}.m3u8`,
  hd: false,
  sourceId,
  tvgId,
})

const sources = [
  { id: 'pl-uk', name: 'UK' },
  { id: 'pl-world', name: 'Worldwide' },
] as PlaylistSource[]

describe('automatic channel matching', () => {
  it('preserves a merged owner for Guide-only changes without admitting replaced or ambiguous inputs', () => {
    const one = channel('pl-uk', 'first', 'one.uk')
    const peer = channel('pl-world', 'peer', 'one.uk')
    const other = channel('pl-world', 'other', 'other.uk')
    const raw = [one, peer, other]
    const before = projectGuideChannels(raw, sources, new Map())
    expect(before.rows[0]?.memberIds).toEqual([one.id, peer.id])
    const matches = new Map<string, GuideMatch>([[other.id, { state: 'matched', guide: 'gd-uk', channel: 'other.uk', manual: false }]])
    expect(projectGuideChannels(raw, sources, matches, before)).toBe(before)
    expect(projectGuideChannels([...raw], sources, matches, before).rows[0]).not.toBe(before.rows[0])
    expect(projectGuideChannels(raw, [...sources], matches, before).rows[0]).not.toBe(before.rows[0])
    const duplicated = [one, { ...peer, id: one.id }]
    const unsafe = projectGuideChannels(duplicated, sources, new Map())
    expect(projectGuideChannels(duplicated, sources, new Map(), unsafe)).not.toBe(unsafe)
  })

  it('invalidates a resolved Guide identity change even when the row members stay the same', () => {
    const one = channel('pl-uk', 'one', 'one.uk')
    const raw = [one]
    const initial = projectGuideChannels(raw, sources, new Map())
    const firstMatch = new Map<string, GuideMatch>([[one.id, {
      state: 'matched', guide: 'gd-uk', channel: 'One.uk (original)', manual: false,
    }]])
    const afterFirstMatch = projectGuideChannels(raw, sources, firstMatch, initial)
    expect(afterFirstMatch).toBe(initial)

    // StoreProvider refreshes the comparison baseline even when it retains the
    // row projection, so a later changed binding is compared with this match.
    const baseline = { ...afterFirstMatch, matches: firstMatch }
    const changedMatch = new Map<string, GuideMatch>([[one.id, {
      state: 'matched', guide: 'gd-uk', channel: 'One.uk (updated)', manual: false,
    }]])
    const afterChangedMatch = projectGuideChannels(raw, sources, changedMatch, baseline)
    expect(afterChangedMatch).not.toBe(baseline)
    expect(afterChangedMatch.rows).not.toBe(baseline.rows)
    expect(afterChangedMatch.rows[0]).toBe(one)

    const lostMatch = projectGuideChannels(raw, sources, new Map(), afterChangedMatch)
    expect(lostMatch).not.toBe(afterChangedMatch)
    expect(lostMatch.rows).not.toBe(afterChangedMatch.rows)
  })

  it('keeps the archive provider source when a preferred playlist channel is combined with Xtream', () => {
    const playlist = channel('pl-uk', 'bbc', 'bbc.one.uk', 'BBC One')
    const xtream = {
      ...channel('xt-main', '1001', 'bbc.one.uk', 'BBC One'),
      streamUrl: 'xtream://xt-main/live/1001',
      tvArchive: 1,
      tvArchiveDuration: 3,
      xtreamStreamId: '1001',
    }
    const [combined] = combineChannels([playlist, xtream], [
      { id: 'pl-uk', name: 'UK' }, { id: 'xt-main', name: 'Provider' },
    ], new Map())
    const programme: Programme = {
      id: 'bbc-programme', channelId: combined!.id, title: 'News', desc: '', category: '', episode: null,
      start: 1_800_000_000_000, stop: 1_800_003_600_000,
    }

    expect(getCatchupWatchRef(combined!, programme)).toBe(catchupRef('xt-main', '1001', 1_800_000_000, 60))
  })

  it('combines trimmed, case-insensitive tvg-ids and keeps every source in preferred order', () => {
    const worldwide = channel('pl-world', 'one', ' BBC.One.UK ', 'BBC One HD')
    const uk = channel('pl-uk', 'one', 'bbc.one.uk', 'BBC One')

    const [combined] = combineChannels([worldwide, uk], sources, new Map())

    expect(combined?.name).toBe('BBC One')
    expect(combined?.memberIds).toEqual([uk.id, worldwide.id])
    expect(combined?.sourceIds).toEqual(['pl-uk', 'pl-world'])
    expect(combined?.streamOptions?.map((option) => option.sourceName)).toEqual(['UK', 'Worldwide'])
    expect(combined?.streamOptions?.map((option) => option.streamUrl)).toEqual([uk.streamUrl, worldwide.streamUrl])
  })

  it('combines channels resolved to the same XMLTV identity even when their playlist ids differ', () => {
    const uk = channel('pl-uk', 'one', 'bbc-one', 'BBC One')
    const worldwide = channel('pl-world', 'bbc', 'bbc1', 'BBC 1')
    const matches = new Map<string, GuideMatch>([
      [uk.id, { state: 'matched', guide: 'gd-main', channel: 'bbc1.uk', manual: false }],
      [worldwide.id, { state: 'matched', guide: 'gd-main', channel: 'bbc1.uk', manual: false }],
    ])

    expect(combineChannels([uk, worldwide], sources, matches)).toHaveLength(1)
  })

  it('does not match by display name or merge conflicting resolved XMLTV identities', () => {
    const uk = channel('pl-uk', 'one', 'bbc1', 'BBC One')
    const worldwide = channel('pl-world', 'one', 'bbc1', 'BBC One')
    const matches = new Map<string, GuideMatch>([
      [uk.id, { state: 'matched', guide: 'gd-uk', channel: 'bbc1.uk', manual: false }],
      [worldwide.id, { state: 'matched', guide: 'gd-world', channel: 'bbc1.world', manual: false }],
    ])

    expect(combineChannels([uk, worldwide], sources, matches)).toHaveLength(2)
    expect(combineChannels([channel('pl-uk', 'a', null, 'Same'), channel('pl-world', 'b', null, 'Same')], sources, new Map())).toHaveLength(2)
  })

  it('canonicalises quality feeds and country suffixes deterministically without collapsing regional feeds', () => {
    expect(canonicalTvgId('BBCOne.uk@HD')).toBe('bbcone.uk')
    expect(canonicalTvgId('bbc.one.uk')).toBe('bbcone.uk')
    expect(canonicalTvgId('QVCUK.uk')).toBe('qvc.uk')
    expect(canonicalTvgId('QVC.uk@SD')).toBe('qvc.uk')
    expect(canonicalTvgId('BBCOne.uk@Scotland')).toBe('bbcone.uk@scotland')
    expect(canonicalTvgId('BBCOne.uk@Wales')).toBe('bbcone.uk@wales')
    expect(canonicalTvgId('ITV1.uk@EastMidlandsHD')).toBe('itv1.uk@eastmidlands')
    expect(canonicalTvgId('ITV1.uk@EastMidlands')).toBe('itv1.uk@eastmidlands')

    const scotland = channel('pl-world', 'scot', 'BBCOne.uk@Scotland', 'BBC One Scotland')
    const wales = channel('pl-world', 'wales', 'BBCOne.uk@Wales', 'BBC One Wales')
    const matches = new Map<string, GuideMatch>([
      [scotland.id, { state: 'matched', guide: 'gd-uk', channel: 'BBCOne.uk', manual: false }],
      [wales.id, { state: 'matched', guide: 'gd-uk', channel: 'BBCOne.uk', manual: false }],
    ])
    expect(combineChannels([scotland, wales], sources, new Map())).toHaveLength(2)
    expect(combineChannels([scotland, wales], sources, matches)).toHaveLength(2)
  })

  it('keeps unique channel count stable while preserving the actual primary source logo', () => {
    const ukQvc = channel('pl-uk', 'qvc', 'QVCUK.uk', 'QVC UK', 'https://i.imgur.com/blocked.png')
    const worldQvc = channel('pl-world', 'qvc', 'QVC.uk@SD', 'QVC', 'https://upload.wikimedia.org/qvc.png')
    const beforeGuides = combineChannels([ukQvc, worldQvc], sources, new Map())
    const afterGuides = combineChannels(
      [ukQvc, worldQvc],
      sources,
      new Map([[worldQvc.id, { state: 'matched', guide: 'gd-uk', channel: 'QVC.uk', manual: false }]]),
    )
    expect(beforeGuides).toHaveLength(1)
    expect(afterGuides).toHaveLength(1)
    for (const combined of [beforeGuides[0], afterGuides[0]]) {
      expect(combined?.id).toBe(ukQvc.id)
      expect(combined?.sourceId).toBe(ukQvc.sourceId)
      expect(combined?.logoUrl).toBe(ukQvc.logoUrl)
      expect(combined?.streamOptions?.map(variant => [variant.channelId, variant.logoUrl]))
        .toEqual([[ukQvc.id, ukQvc.logoUrl], [worldQvc.id, worldQvc.logoUrl]])
    }
  })

  it('never substitutes another source logo when the selected combined primary has none', () => {
    const red = channel('pl-uk', 'shared', 'raw-shared.uk', 'Shared', null)
    const blue = channel('pl-world', 'shared', 'raw-shared.uk', 'Shared', 'https://images.example/blue.png')
    const [combined] = combineChannels([blue, red], sources, new Map())
    expect(combined?.id).toBe(red.id)
    expect(combined?.sourceId).toBe(red.sourceId)
    expect(combined?.logoUrl).toBeNull()
    expect(combined?.mark).toEqual(red.mark)
    expect(combined?.streamOptions?.map(variant => [variant.channelId, variant.logoUrl]))
      .toEqual([[red.id, null], [blue.id, blue.logoUrl]])
    // Selecting a different primary owner deliberately selects that source's own logo.
    const [other] = combineChannels([red, blue], [...sources].reverse(), new Map())
    expect(other?.id).toBe(blue.id)
    expect(other?.sourceId).toBe(blue.sourceId)
    expect(other?.logoUrl).toBe(blue.logoUrl)
  })

  it('keeps one channel when its members resolve to the same channel through different guides', () => {
    const freeview = channel('pl-uk', 'one', 'BBCOne.uk', 'BBC One')
    const worldwide = channel('pl-world', 'one', 'BBCOne.uk@HD', 'BBC One HD')
    const noGuides = combineChannels([freeview, worldwide], sources, new Map())
    const twoGuides = combineChannels([freeview, worldwide], sources, new Map<string, GuideMatch>([
      [freeview.id, { state: 'matched', guide: 'gd-freeview', channel: 'BBCOne.uk', manual: false }],
      [worldwide.id, { state: 'matched', guide: 'gd-epg-uk', channel: 'BBC.One.HD.uk', manual: false }],
    ]))
    expect(noGuides).toHaveLength(1)
    expect(twoGuides).toHaveLength(1)
  })

  it('generates rich StreamVariants with meaningful server names and metadata', () => {
    const s1 = channel('pl-uk', 'bbc1', 'BBCOne.uk', 'BBC One [UK] HD')
    const s2 = channel('pl-world', 'bbc1-alt', 'BBCOne.uk@HD', 'BBC One FHD')
    const [combined] = combineChannels([s1, s2], sources, new Map())

    expect(combined).toBeDefined()
    expect(combined?.streamOptions).toHaveLength(2)
    const var1 = combined?.streamOptions?.[0]
    const var2 = combined?.streamOptions?.[1]
    expect(var1).toBeDefined()
    expect(var2).toBeDefined()
    expect(var1?.name).toContain('Server 1')
    expect(var1?.name).toContain('UK')
    expect(var1?.name).toContain('United Kingdom')
    expect(var1?.quality).toBe('HD')
    expect(var1?.availability).toBe('untested')
    expect(var1?.resolution).toBeNull()
    expect(var2?.resolution).toBeNull()

    expect(var2?.name).toContain('Server 2')
    expect(var2?.name).toContain('Worldwide')
    expect(var2?.quality).toBe('FHD')
  })

  it('combines channels with strong matching normalised title and country without merging unrelated generic names', () => {
    const sky1 = channel('pl-uk', 'sky1', null, 'Sky News [UK]')
    const sky2 = channel('pl-world', 'sky2', null, 'Sky News HD [UK]')
    const [combinedSky] = combineChannels([sky1, sky2], sources, new Map())

    expect(combinedSky?.name).toBe('Sky News')
    expect(combinedSky?.streamOptions).toHaveLength(2)

    // Unrelated channels with generic name 'Same' without country or tvgId remain separate
    const generic1 = channel('pl-uk', 'g1', null, 'Same')
    const generic2 = channel('pl-world', 'g2', null, 'Same')
    expect(combineChannels([generic1, generic2], sources, new Map())).toHaveLength(2)
  })

  it('keeps the one Guide identity through unbound aliases and refuses a late conflicting identity in a mixed large source', () => {
    const first = channel('pl-uk', 'first', 'actual-one.uk', 'First [UK]')
    const alias = channel('pl-world', 'alias', 'actual-one.uk', 'Alias [UK]')
    const sameGuide = channel('pl-world', 'same-guide', 'another-one.uk', 'Same Guide Alias [UK]')
    const conflict = channel('pl-world', 'conflict', 'actual-one.uk', 'Conflicting [UK]')
    // IDs and names are distinct; keep the real second-source path active.
    const unrelated = Array.from({ length: 1024 }, (_, i) =>
      channel('pl-uk', 'ordinary-' + i, 'outside-' + i + '.uk', 'Outside ' + i))
    const claims = new Map<string, GuideMatch>([
      [first.id, { state: 'matched', guide: 'gd-first', channel: 'verified-a.uk', manual: false }],
      [sameGuide.id, { state: 'matched', guide: 'gd-second', channel: 'verified-a.uk', manual: true }],
      [conflict.id, { state: 'matched', guide: 'gd-second', channel: 'verified-b.uk', manual: true }],
    ])

    const result = combineChannels([alias, first, sameGuide, conflict, ...unrelated], sources, claims)
    const combined = result.find((item) => item.id === first.id)
    expect(result).toHaveLength(unrelated.length + 2)
    expect(combined?.memberIds).toEqual([first.id, alias.id, sameGuide.id])
    expect(combined?.streamOptions?.map((item) => item.channelId)).toEqual([first.id, alias.id, sameGuide.id])
    expect(result.find((item) => item.id === conflict.id)).toBe(conflict)
    expect(result.at(-1)).toBe(unrelated.at(-1))
  })

  it('reuses single-member channel objects directly without eager StreamVariant bloat at scale', () => {
    const singleSource = [{ id: 'pl-big', name: 'Big' }] as PlaylistSource[]
    const single = channel('pl-big', 'ch-1', 'ch1.uk', 'Channel One')
    const [result] = combineChannels([single], singleSource, new Map())
    expect(result).toBe(single)
    expect(result?.streamOptions).toBeUndefined()
  })
})
