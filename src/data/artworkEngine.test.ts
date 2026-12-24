// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  canonicalizeTitle,
  scoreArtworkMatch,
  isGenuineArtwork,
  isGenericOrPromoGraphic,
  artworkEngine,
  type ArtworkRecord,
  type TrackedAuditArtworkType,
} from './artworkEngine'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from './metadataProviders'
import * as native from '../lib/native'
import type { Channel, Programme, XtreamTitle } from './types'
import { movies as demoMovies, series as demoSeries } from './catalog'

describe('Content Artwork Engine - Identity Resolution & Disambiguation', () => {
  it('normalises titles and strips resolution, feed, and quality tags', () => {
    const res1 = canonicalizeTitle('Dune: Part Two [4K] [UHD]')
    expect(res1.cleanTitle).toBe('Dune: Part Two')
    expect(res1.tags).toEqual(['4K', 'UHD'])

    const res2 = canonicalizeTitle('BBC News at Ten (HD) +1')
    expect(res2.cleanTitle).toBe('BBC News at Ten')
    expect(res2.tags).toEqual(['HD'])

    const res3 = canonicalizeTitle('The.Matrix.1999.[HEVC]')
    expect(res3.cleanTitle).toBe('The Matrix 1999')
    expect(res3.tags).toEqual(['HEVC'])
  })

  it('extracts release year enclosed in brackets or parentheses', () => {
    const res1 = canonicalizeTitle('Blade Runner (1982)')
    expect(res1.cleanTitle).toBe('Blade Runner')
    expect(res1.extractedYear).toBe(1982)

    const res2 = canonicalizeTitle('Solaris [2002] [FHD]')
    expect(res2.cleanTitle).toBe('Solaris')
    expect(res2.extractedYear).toBe(2002)
  })

  it('scores exact title and exact year matches with 1.0 confidence', () => {
    const score = scoreArtworkMatch('Harbour Lights', 2024, 'Harbour Lights', 2024)
    expect(score.confidence).toBe(1.0)
    expect(score.status).toBe('verified')
  })

  it('detects known remakes without year and rejects automatic association as ambiguous', () => {
    // "Solaris" has 1972 and 2002 productions; without year it must be flagged ambiguous
    const score = scoreArtworkMatch('Solaris', undefined, 'Solaris', 2002)
    expect(score.status).toBe('ambiguous')
    expect(score.confidence).toBeLessThan(0.60)
    expect(score.reason).toContain('multiple productions exist')
  })

  it('verifies known remake when year matches candidate correctly', () => {
    const score1972 = scoreArtworkMatch('Solaris', 1972, 'Solaris', 1972)
    expect(score1972.status).toBe('verified')
    expect(score1972.confidence).toBe(1.0)

    const score2002 = scoreArtworkMatch('Solaris', 2002, 'Solaris', 2002)
    expect(score2002.status).toBe('verified')
    expect(score2002.confidence).toBe(1.0)
  })

  it('rejects candidate match when query year differs from candidate year by multiple years', () => {
    const score = scoreArtworkMatch('The Thing', 1982, 'The Thing', 2011)
    expect(score.status).toBe('ambiguous')
    expect(score.confidence).toBeLessThan(0.60)
    expect(score.reason).toContain('Production year mismatch')
  })

  it('verifies non-remake exact titles without year with 0.85 confidence', () => {
    const score = scoreArtworkMatch('Uncut Gems', undefined, 'Uncut Gems', 2019)
    expect(score.status).toBe('verified')
    expect(score.confidence).toBe(0.85)
  })

  it('scores partial/subtitle match with 0.75 confidence', () => {
    const score = scoreArtworkMatch('Dune', 2021, 'Dune: Part One', 2021)
    expect(score.status).toBe('verified')
    expect(score.confidence).toBe(0.75)
  })

  it('rejects partial matches that lack word boundaries such as NCIS matching NCISverse', () => {
    const score = scoreArtworkMatch('NCIS', undefined, 'NCISverse: The First 1,000', 2024)
    expect(score.status).toBe('unresolved')
    expect(score.confidence).toBe(0.0)
  })

  it('marks subtitle/spin-off matches without matching release year as ambiguous', () => {
    const score = scoreArtworkMatch('NCIS', undefined, 'NCIS: Sydney', 2023)
    expect(score.status).toBe('ambiguous')
    expect(score.confidence).toBe(0.45)
  })

  it.each([undefined, 2023])('uses an exact cached release year before an earlier %s candidate', (firstYear) => {
    const title = firstYear === undefined ? 'Cache Identity Yearless Fixture' : 'Cache Identity Offset Fixture'
    const record: ArtworkRecord = {
      id: title + '-first',
      contentId: title + '-first',
      artworkType: 'movie-poster',
      title,
      year: firstYear,
      sourceUrl: 'https://images.example.test/weak-poster.jpg',
      sourceProvider: 'tmdb',
      aspectRatio: '2:3',
      orientation: 'portrait',
      retrievalTime: 1,
      verificationStatus: 'verified',
      confidence: 1,
      cacheKey: title + '-first',
    }
    artworkEngine.registerArtwork(record)
    artworkEngine.registerArtwork({
      ...record,
      id: title + '-exact',
      contentId: title + '-exact',
      year: 2024,
      sourceUrl: 'https://images.example.test/exact-poster.jpg',
      cacheKey: title + '-exact',
    })

    expect(artworkEngine.findArtwork(title, 'movie-poster', 2024)?.sourceUrl)
      .toBe('https://images.example.test/exact-poster.jpg')
  })

  it('filters cached provider candidates before early return and year ranking', () => {
    const title = 'Eligibility Rank Fixture'
    const record: ArtworkRecord = {
      id: 'eligible-rank-first', contentId: 'eligible-rank-first', artworkType: 'series-poster',
      title, year: 2024, sourceUrl: 'https://images.example.test/disabled.jpg',
      sourceProvider: 'tmdb', aspectRatio: '2:3', orientation: 'portrait', retrievalTime: 1,
      verificationStatus: 'cached', confidence: 1, cacheKey: 'eligible-rank-first',
    }
    artworkEngine.registerArtwork(record)
    artworkEngine.registerArtwork({ ...record, id: 'eligible-rank-offset', contentId: 'eligible-rank-offset',
      sourceProvider: 'tvmaze', year: 2023, sourceUrl: 'https://images.example.test/offset.jpg' })
    artworkEngine.registerArtwork({ ...record, id: 'eligible-rank-exact', contentId: 'eligible-rank-exact',
      sourceProvider: 'tvmaze', sourceUrl: 'https://images.example.test/enabled.jpg' })
    expect(artworkEngine.findArtwork(title, 'series-poster', 2024)).toEqual(record)
    expect(artworkEngine.findArtwork(title, 'series-poster', 2024, undefined, item => item.sourceProvider === 'tvmaze')?.sourceUrl)
      .toBe('https://images.example.test/enabled.jpg')
    expect(artworkEngine.findArtwork(title, 'series-poster', 2024, undefined, () => false)).toBeNull()
  })

  it('refuses ambiguous cached remakes and requires an actual exact release year', () => {
    const title = 'Ambiguous remake fixture'
    const first: ArtworkRecord = {
      id: 'remake-first', contentId: 'movie:remake-first', artworkType: 'movie-poster',
      title, year: 1998, sourceUrl: 'https://images.example.test/old.jpg', sourceProvider: 'tmdb',
      aspectRatio: '2:3', orientation: 'portrait', retrievalTime: 1, verificationStatus: 'verified',
      confidence: 1, cacheKey: 'remake-first',
    }
    artworkEngine.registerArtwork(first)
    artworkEngine.registerArtwork({ ...first, id: 'remake-second', contentId: 'movie:remake-second', year: 2024,
      sourceProvider: 'tvmaze', sourceUrl: 'https://images.example.test/new.jpg' })
    expect(artworkEngine.findArtwork(title, 'movie-poster')).toBeNull()
    expect(artworkEngine.findArtwork(title, 'movie-poster', undefined, undefined, r => r.sourceProvider === 'tvmaze')).toBeNull()
    expect(artworkEngine.findArtwork(title, 'movie-poster', 2024)?.sourceUrl).toContain('new.jpg')
    expect(artworkEngine.findArtwork(title, 'movie-poster', 2023)).toBeNull()
    expect(artworkEngine.findArtwork(title + ' (2024)', 'movie-poster')?.sourceUrl).toContain('new.jpg')
    expect(artworkEngine.findArtwork(title + ' (2024)', 'movie-poster', 1998)).toBeNull()
    artworkEngine.registerArtwork({ ...first, id: 'yearless-art', contentId: 'movie:yearless-art',
      title: 'Yearless fixture', year: undefined, sourceUrl: 'https://images.example.test/yearless.jpg' })
    expect(artworkEngine.findArtwork('Yearless fixture', 'movie-poster', 2024)).toBeNull()
    expect(artworkEngine.findArtwork('Yearless fixture', 'movie-poster')?.sourceUrl).toContain('yearless.jpg')
  })

  it('does not manufacture an imported owner binding from a name-only enrichment', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-key' })
    const fetch = vi.spyOn(native,'fetchMetadata').mockResolvedValue(JSON.stringify({ movie_results: [{id:75,title:'Exact fixture',poster_path:'/owned.jpg'}] }))
    const id = 'movie:xt:strict-test:75'
    expect(await artworkEngine.requestEnrichment({ id, title:'Same title fixture',type:'movie' })).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(await artworkEngine.requestEnrichment({ id, title:'Same title fixture',type:'movie',imdbId:'tt1234567' })).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[0]).toContain('/find/tt1234567')
    expect(artworkEngine.getArtwork(id,'movie-poster')).toMatchObject({
      contentId:id,sourceIdentifier:'tt1234567',identityBinding:{kind:'imdb',ownerId:id,value:'tt1234567'},
    })
    fetch.mockRestore()
    await saveMetadataConfig(DEFAULT_METADATA_CONFIG)
  })

  it('requires exact programme channel ownership even when an unscoped record was inserted first', () => {
    const title = 'Channel Ownership Fixture'
    const record: ArtworkRecord = {
      id: 'channel-owner-unscoped', contentId: 'channel-owner-unscoped', artworkType: 'epg-programme-artwork',
      title, sourceUrl: 'https://images.example.test/unscoped-still.jpg', sourceProvider: 'xmltv',
      aspectRatio: '16:9', orientation: 'landscape', retrievalTime: 1, verificationStatus: 'cached',
      confidence: 1, cacheKey: 'channel-owner-unscoped',
    }
    artworkEngine.registerArtwork(record)
    artworkEngine.registerArtwork({ ...record, id: 'channel-owner-a', contentId: 'channel-owner-a',
      sourceIdentifier: 'channel-A', sourceUrl: 'https://images.example.test/a-still.jpg' })
    artworkEngine.registerArtwork({ ...record, id: 'channel-owner-b', contentId: 'channel-owner-b',
      sourceIdentifier: 'channel-B', sourceUrl: 'https://images.example.test/b-still.jpg' })
    expect(artworkEngine.findArtwork(title, 'epg-programme-artwork', undefined, 'channel-A')?.sourceUrl)
      .toBe('https://images.example.test/a-still.jpg')
    expect(artworkEngine.findArtwork(title, 'epg-programme-artwork', undefined, 'channel-B')?.sourceUrl)
      .toBe('https://images.example.test/b-still.jpg')
    expect(artworkEngine.findArtwork(title, 'epg-programme-artwork', undefined, 'channel-C')).toBeNull()
    expect(artworkEngine.findArtwork(title, 'epg-programme-artwork')).toBeNull()
    expect(artworkEngine.findArtwork(title)).toBeNull()
  })

  it('detects generic category graphics and promotional cards with isGenericOrPromoGraphic', () => {
    expect(isGenericOrPromoGraphic('http://jiotv.catchup.cdn.jio.com/dare_images/shows/epgdata/fef7d9e050359f02bbc034eb3ecef417.jpg')).toBe(true)
    expect(isGenericOrPromoGraphic('https://images.metadata.sky.com/pd-image/abc/16-9')).toBe(false)
  })
})

describe('Content Artwork Engine - Critical Distinction (Logos vs Programme Art)', () => {
  it('correctly distinguishes genuine artwork from fallbacks and channel logos', () => {
    const genuineRecord: ArtworkRecord = {
      id: 'rec-1',
      contentId: 'movie:harbour-lights',
      artworkType: 'movie-poster',
      title: 'Harbour Lights',
      sourceUrl: '/art/harbour-lights.jpg',
      sourceProvider: 'embedded',
      aspectRatio: '2:3',
      orientation: 'portrait',
      retrievalTime: 1000,
      verificationStatus: 'verified',
      confidence: 1.0,
      cacheKey: 'movie:poster:harbour-lights',
    }
    expect(isGenuineArtwork(genuineRecord)).toBe(true)

    // A channel logo is never genuine programme/movie artwork
    const logoRecord: ArtworkRecord = {
      ...genuineRecord,
      artworkType: 'channel-logo',
    }
    expect(isGenuineArtwork(logoRecord)).toBe(false)

    // A fallback ambient representation is never counted as genuine artwork
    const fallbackRecord: ArtworkRecord = {
      ...genuineRecord,
      sourceProvider: 'fallback',
    }
    expect(isGenuineArtwork(fallbackRecord)).toBe(false)

    // Pending or failed items are not genuine artwork
    const failedRecord: ArtworkRecord = {
      ...genuineRecord,
      verificationStatus: 'failed',
    }
    expect(isGenuineArtwork(failedRecord)).toBe(false)
  })

  it('refuses XMLTV icon URLs that point to channel logos', () => {
    const dummyChannel: Channel = {
      id: 'ch-bbc-1',
      number: 1,
      name: 'BBC One',
      group: 'General',
      categories: ['General'],
      mark: { tone: '#b00', text: 'BBC' },
      streamUrl: 'https://example.com/live.m3u8',
      logoUrl: 'https://images.example.com/logos/bbc-one.png',
      hd: true,
      sourceId: 'pl-1',
      tvgId: 'bbcone.uk',
    }

    const progWithChannelLogo: Programme = {
      id: 'p-1',
      channelId: 'ch-bbc-1',
      start: 1000,
      stop: 2000,
      title: 'News at Ten',
      desc: 'Nightly news broadcast',
      category: 'News',
      episode: null,
      icon: 'https://images.example.com/logos/bbc-one.png',
    }

    const result = artworkEngine.registerProgrammeIcon(progWithChannelLogo, dummyChannel)
    // Must return null because icon points to channel logo
    expect(result).toBeNull()

    const progWithRealArt: Programme = {
      id: 'p-2',
      channelId: 'ch-bbc-1',
      start: 1000,
      stop: 2000,
      title: 'Planet Earth III',
      desc: 'Wildlife series',
      category: 'Nature',
      episode: 'S01E01',
      icon: 'https://images.metadata.sky.com/pd-image/abc-123/16-9',
    }

    const genuineResult = artworkEngine.registerProgrammeIcon(progWithRealArt, dummyChannel)
    expect(genuineResult).not.toBeNull()
    expect(genuineResult?.artworkType).toBe('epg-programme-artwork')
    expect(genuineResult?.aspectRatio).toBe('16:9')
    expect(genuineResult?.sourceProvider).toBe('xmltv')
    expect(genuineResult?.confidence).toBe(0.95)
  })
})

describe('Content Artwork Engine - Asset Type Separation & Completeness Audit', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('does not treat curated posters as backdrops when no landscape asset exists', () => {
    const poster = artworkEngine.getArtwork('movie:northern-trace', 'movie-poster')
    expect(poster).not.toBeNull()
    expect(poster?.artworkType).toBe('movie-poster')
    expect(poster?.aspectRatio).toBe('2:3')
    expect(poster?.orientation).toBe('portrait')

    expect(artworkEngine.getArtwork('movie:northern-trace', 'movie-backdrop')).toBeNull()
  })

  it('keeps series posters and episode stills separate without inventing season art or backdrops', () => {
    const seriesPoster = artworkEngine.getArtwork('series:kingsmoor', 'series-poster')
    expect(seriesPoster).not.toBeNull()
    expect(seriesPoster?.artworkType).toBe('series-poster')
    expect(artworkEngine.getArtwork('series:kingsmoor', 'series-backdrop')).toBeNull()

    const season1 = artworkEngine.getArtwork('series:kingsmoor', 'season-artwork')
    expect(season1).toBeNull()

    const epStill = artworkEngine.getArtwork('episode:kingsmoor/s1e1', 'episode-still')
    expect(epStill).toBeNull()
    // The bundled fictional episodes have illustrations, not individual supplied stills.
    const sample = demoSeries.find(s => s.id === 'kingsmoor')!
    expect(sample.seasons[0]?.[0]?.sampleArtwork).toBeTruthy()
    expect(sample.seasons.flat().every(ep => ep.still === '')).toBe(true)
  })

  it('generates the complete 11-category artwork audit table', () => {
    const dummyChannels: Channel[] = [
      {
        id: 'ch-1',
        number: 1,
        name: 'BBC One',
        group: 'General',
        categories: ['General'],
        mark: { tone: '#b00', text: 'BBC' },
        streamUrl: 'https://example.com/1.m3u8',
        logoUrl: 'https://images.example.com/logos/1.png',
        hd: true,
        sourceId: 'pl-1',
        tvgId: 'bbcone.uk',
      },
    ]

    const dummyProgrammes: Programme[] = [
      {
        id: 'prog-1',
        channelId: 'ch-1',
        start: 1000,
        stop: 2000,
        title: 'Documentary Special',
        desc: 'Nature programme',
        category: 'Documentary',
        episode: null,
        icon: 'https://images.metadata.sky.com/pd-image/doc/16-9',
      },
      {
        id: 'prog-2',
        channelId: 'ch-1',
        start: 2000,
        stop: 3000,
        title: 'Unbilled Broadcast',
        desc: 'Late night schedule',
        category: 'General',
        episode: null,
        icon: null, // missing icon
      },
    ]

    const audit = artworkEngine.auditCompleteness(dummyChannels, dummyProgrammes, [], [])

    // Must report figures for all required categories
    const requiredCategories: TrackedAuditArtworkType[] = [
      'movie-poster',
      'movie-backdrop',
      'series-poster',
      'series-backdrop',
      'season-artwork',
      'episode-still',
      'epg-programme-artwork',
      'radio-station-artwork',
      'album-artwork',
      'podcast-artwork',
      'audiobook-cover',
    ]

    for (const cat of requiredCategories) {
      expect(audit.categories[cat]).toBeDefined()
      expect(audit.categories[cat].totalEligible).toBeGreaterThanOrEqual(0)
    }

    expect(audit.epgInventory).toBeDefined()
    expect(audit.epgInventory.totalCachedRecords).toBe(0)
    expect(audit.epgInventory.activeWindowProgrammes).toBe(2)
    expect(audit.epgInventory.uniqueProgrammeIdentities).toBe(2)
    expect(audit.epgInventory.nativeIconCount).toBe(1)
    expect(audit.epgInventory.reconciliationExplanation).toContain('not downloaded or decoded')

    // Verify EPG programme artwork metrics
    const epgCat = audit.categories['epg-programme-artwork']
    expect(epgCat.totalEligible).toBe(2)
    expect(epgCat.genuineFound).toBe(1)
    expect(epgCat.alreadyPresent).toBe(1)
    expect(epgCat.newlyRetrieved).toBe(0)
    expect(epgCat.missing).toBe(1)
    expect(epgCat.genuinePercent).toBe(50)

    // Verify provider metrics table
    expect(audit.providerMetrics).toHaveLength(4)
    const tmdbMetric = audit.providerMetrics.find((p) => p.providerKey === 'tmdb')
    expect(tmdbMetric).toBeDefined()
    expect(tmdbMetric?.queries).toBe(0)
    expect(tmdbMetric?.statusNote).toContain('Disabled by default')

    const broadcasterMetric = audit.providerMetrics.find((p) => p.providerKey === 'broadcaster')
    expect(broadcasterMetric).toBeDefined()
    expect(broadcasterMetric?.queries).toBe(0)
    expect(broadcasterMetric?.matches).toBe(1)
    expect(broadcasterMetric?.imagesRetrieved).toBe(0)

    // Verify missing items diagnosis
    expect(audit.missingItems.length).toBeGreaterThan(0)
    const missingProg = audit.missingItems.find((item) => item.contentId === 'epg:prog-2')
    expect(missingProg).toBeDefined()
    expect(missingProg?.reason).toContain('No distinct suitable icon or exact channel-owned artwork record')
  })

  it('does not report artwork enrichment complete when no provider is enabled', async () => {
    const states: { currentStage: string; processed: number; succeeded: number }[] = []
    const unsubscribe = artworkEngine.subscribe((progress) => {
      states.push({
        currentStage: progress.currentStage,
        processed: progress.processed,
        succeeded: progress.succeeded,
      })
    })

    await artworkEngine.runEnrichment()
    expect(states.at(-1)).toEqual({
      currentStage: 'No artwork refresh: enable a metadata provider in Sources.',
      processed: 0,
      succeeded: 0,
    })
    expect(states.some((state) => state.currentStage.includes('Complete'))).toBe(false)

    unsubscribe()
  })

  it('performs cross-guide icon propagation and computes dual broadcast/title metrics', () => {
    const channels = [
      { id: 'ch-1', name: 'BBC One HD', number: 1, categories: ['General'] },
      { id: 'ch-2', name: 'BBC Two HD', number: 2, categories: ['General'] },
    ] as unknown as Channel[]

    const programmes = [
      {
        id: 'prog-airing-1',
        channelId: 'ch-1',
        title: 'Mastermind (HD)',
        start: 1700000000,
        stop: 1700001800,
        icon: 'https://cdn.example.com/art/mastermind.jpg',
      },
      {
        id: 'prog-airing-2',
        channelId: 'ch-2',
        title: 'Mastermind',
        start: 1700003600,
        stop: 1700005400,
        // No icon on second channel airing
      },
      {
        id: 'prog-airing-3',
        channelId: 'ch-1',
        title: 'Local News Bulletin',
        start: 1700007200,
        stop: 1700009000,
        // No icon anywhere for this title
      },
    ] as unknown as Programme[]

    const audit = artworkEngine.auditCompleteness(channels, programmes, [], [], 1000)

    // Airing 1 has native icon
    // Airing 2 has no icon and cannot borrow a title-only match from another channel.
    // Airing 3 has no icon and no cross-guide match
    expect(audit.epgInventory.activeWindowProgrammes).toBe(3)
    expect(audit.epgInventory.nativeIconCount).toBe(1)
    expect(audit.epgInventory.crossGuideResolvedCount).toBe(0)
    expect(audit.epgInventory.broadcastsWithArtwork).toBe(1)
    expect(audit.epgInventory.broadcastLevelPercent).toBe(33) // 1 / 3

    // Unique channel/airing identities are distinct even when titles match.
    expect(audit.epgInventory.uniqueProgrammeIdentities).toBe(3)
    expect(audit.epgInventory.uniqueTitlesWithArtwork).toBe(1)
    expect(audit.epgInventory.uniqueTitlePercent).toBe(33)
  })

  it('does not count an old XMLTV icon after the same airing refresh removes or replaces its artwork', () => {
    const channel = { id: 'artwork-audit-refresh-ch', name: 'Owned channel', logoUrl: 'https://images.example.test/channel.png' } as Channel
    const programme: Programme = {
      id: 'artwork-audit-refresh-ch@2000', channelId: channel.id, title: 'Owned documentary',
      start: 2000, stop: 3000, desc: '', category: '', episode: null,
      icon: 'https://images.example.test/old.jpg',
    }
    const assertInventory = (p: Programme, native: number, total: number) => {
      const audit = artworkEngine.auditCompleteness([channel], [p])
      expect(audit.epgInventory.nativeIconCount).toBe(native)
      expect(audit.epgInventory.broadcastsWithArtwork).toBe(total)
      expect(audit.epgInventory.uniqueTitlesWithArtwork).toBe(total)
      expect(audit.categories['epg-programme-artwork'].alreadyPresent).toBe(total)
      expect(audit.categories['epg-programme-artwork'].missing).toBe(1 - total)
    }
    const saved = artworkEngine.registerProgrammeIcon(programme, channel)!
    expect(saved?.sourceProvider).toBe('xmltv')
    assertInventory(programme, 1, 1)
    assertInventory({ ...programme, icon: null }, 0, 0)
    assertInventory({ ...programme, icon: channel.logoUrl }, 0, 0)
    assertInventory({ ...programme, icon: 'https://images.example.test/new.jpg' }, 1, 1)
    // Verified exact independent record may fill a missing landscape candidate;
    // previous title/channel or generic title may not.
    // Even an enabled provider's legacy title-only record carries no
    // independently admitted current airing identity. It must not inflate
    // inventory above the exact source candidate.
    void saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true})
    for(const provider of ['tmdb','tvmaze','tvdb','xmltv','xtream','embedded','curated','tv-logo','user-custom','media-server','stalker','fallback'] as const){
      artworkEngine.registerArtwork({ ...saved, sourceProvider: provider, sourceUrl: 'https://images.example.test/external.jpg' })
      assertInventory({ ...programme, icon: null }, 0, 0)
    }
    artworkEngine.registerArtwork({...saved,sourceProvider:'local',verificationStatus:'cached',sourceUrl:'https://images.example.test/cached.jpg'})
    assertInventory({...programme,icon:null},0,0)
    void saveMetadataConfig(DEFAULT_METADATA_CONFIG)
    artworkEngine.registerArtwork({ ...saved, sourceProvider: 'local', sourceUrl: 'https://images.example.test/exact.jpg' })
    assertInventory({ ...programme, icon: null }, 0, 1)
    assertInventory({ ...programme, title: 'Different programme', icon: null }, 0, 0)
    artworkEngine.registerArtwork({ ...saved, title: 'News', sourceProvider: 'local', sourceUrl: 'https://images.example.test/news.jpg' })
    assertInventory({ ...programme, title: 'News', icon: null }, 0, 0)
  })

  it('counts only distinct source artwork roles and exact bundled backdrop/season candidates', () => {
    const baseline = artworkEngine.auditCompleteness([], [])
    const movie = { id: 'fixture', sourceId: 'fixture-source', kind: 'movie', name: 'Fixture',
      artworkKey: 'poster-key' } as XtreamTitle
    const same = artworkEngine.auditCompleteness([], [], [movie, { ...movie, id: 'same', backdropArtworkKey: 'poster-key' }])
    const distinct = artworkEngine.auditCompleteness([], [], [{ ...movie, backdropArtworkKey: 'backdrop-key' }])
    expect(same.categories['movie-poster'].alreadyPresent - baseline.categories['movie-poster'].alreadyPresent).toBe(2)
    expect(same.categories['movie-backdrop'].alreadyPresent).toBe(baseline.categories['movie-backdrop'].alreadyPresent)
    expect(same.categories['movie-backdrop'].missing - baseline.categories['movie-backdrop'].missing).toBe(2)
    expect(distinct.categories['movie-backdrop'].alreadyPresent - baseline.categories['movie-backdrop'].alreadyPresent).toBe(1)
    expect(baseline.categories['movie-backdrop'].alreadyPresent).toBe(demoMovies.filter(m => m.backdropUrl?.startsWith('/art/') && m.backdropUrl !== (m.posterUrl || m.art)).length)
    expect(baseline.categories['series-backdrop'].alreadyPresent).toBe(demoSeries.filter(s => s.backdropUrl?.startsWith('/art/') && s.backdropUrl !== (s.posterUrl || s.art)).length)
    const target = demoSeries[0]
    const firstEpisode = target?.seasons[0]?.[0]
    if (!target || !firstEpisode) throw new Error('Expected the curated series fixture to have a season and episode')
    const n = firstEpisode.season
    const owner = `series:${target.id}`
    const key = `season-artwork:${owner}:s${n}`
    const fake = { id: key, contentId: owner, title: target.title, artworkType: 'season-artwork',
      seasonNumber: n, sourceProvider: 'embedded', sourceUrl: firstEpisode.still,
      aspectRatio: '2:3', orientation: 'portrait', retrievalTime: Date.now(), verificationStatus: 'verified',
      confidence: 1, cacheKey: key } as ArtworkRecord
    artworkEngine.registerArtwork(fake)
    expect(artworkEngine.auditCompleteness([], []).categories['season-artwork'].alreadyPresent).toBe(baseline.categories['season-artwork'].alreadyPresent)
    artworkEngine.registerArtwork({ ...fake, sourceUrl: '/art/fixture-independent-season.jpg' })
    expect(artworkEngine.auditCompleteness([], []).categories['season-artwork'].alreadyPresent).toBe(baseline.categories['season-artwork'].alreadyPresent + 1)
    // Leave the shared singleton in the same role-absence state for following tests.
    artworkEngine.registerArtwork({ ...fake, verificationStatus: 'unresolved' })
  })

  it('supports pausing, resuming, and cancelling background enrichment', async () => {
    // Mock native.fetchMetadata so no outbound network calls are attempted
    const fetchSpy = vi.spyOn(native, 'fetchMetadata').mockResolvedValue(JSON.stringify({ results: [] }))

    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'test-key-valid',
    })

    let lastProgress: { isRunning: boolean; isPaused: boolean; currentStage: string } | null = null
    const unsubscribe = artworkEngine.subscribe((progress) => {
      lastProgress = {
        isRunning: progress.isRunning,
        isPaused: progress.isPaused,
        currentStage: progress.currentStage,
      }
    })

    // Start enrichment (asynchronous because TMDB is enabled)
    const runPromise = artworkEngine.runEnrichment()
    expect(lastProgress).not.toBeNull()

    // Pause enrichment
    artworkEngine.pauseEnrichment()
    expect((lastProgress as any)?.isPaused).toBe(true)
    expect((lastProgress as any)?.isRunning).toBe(false)
    expect((lastProgress as any)?.currentStage).toContain('paused')

    // Resume enrichment
    artworkEngine.resumeEnrichment()
    expect((lastProgress as any)?.isPaused).toBe(false)

    // Cancel enrichment
    artworkEngine.cancelEnrichment()
    expect((lastProgress as any)?.isRunning).toBe(false)
    expect((lastProgress as any)?.currentStage).toContain('cancelled')

    await runPromise.catch(() => {})
    fetchSpy.mockRestore()
    unsubscribe()

    // Reset back to default disabled
    saveMetadataConfig(DEFAULT_METADATA_CONFIG)
  })

  it('manually resolves ambiguous remake titles and updates audit state', () => {
    const ambContentId = 'amb:epg:prog-solaris-test'
    const candidate = {
      title: 'Solaris (1972)',
      year: 1972,
      provider: 'curated' as const,
      confidence: 1.0,
      artworkUrl: '/art/solaris-1972.jpg',
      aspectRatio: '16:9' as const,
    }

    artworkEngine.resolveAmbiguous(ambContentId, candidate)

    const record = artworkEngine.getArtwork(ambContentId)
    expect(record).not.toBeNull()
    expect(record?.title).toBe('Solaris (1972)')
    expect(record?.verificationStatus).toBe('verified')
    expect(record?.confidence).toBe(1.0)
    expect(record?.attribution).toContain('Manual User Resolution')

    // When running audit with this programme, it is no longer ambiguous
    const testChannel = { id: 'ch-test', name: 'Test Channel', number: 99, categories: ['General'] } as unknown as Channel
    const testProg = {
      id: 'prog-solaris-test',
      channelId: 'ch-test',
      title: 'Solaris',
      start: 1700000000,
      stop: 1700007200,
    } as unknown as Programme

    const audit = artworkEngine.auditCompleteness([testChannel], [testProg])
    const foundAmb = audit.ambiguousMatches.find((a) => a.contentId === ambContentId)
    expect(foundAmb).toBeUndefined()
  })

  it('drops persisted embedded poster-as-backdrop records on restore', async () => {
    localStorage.setItem('kinora.artwork_registry.v1', JSON.stringify({
      'movie:backdrop:northern-trace': {
        id: 'movie:backdrop:northern-trace',
        contentId: 'movie:northern-trace',
        artworkType: 'movie-backdrop',
        title: 'Northern Trace',
        sourceUrl: '/art/northern-trace.jpg',
        sourceProvider: 'embedded',
        sourceIdentifier: 'northern-trace',
      },
    }))
    vi.resetModules()

    try {
      const { artworkEngine: restoredEngine } = await import('./artworkEngine')
      expect(restoredEngine.getArtwork('movie:northern-trace', 'movie-backdrop')).toBeNull()
    } finally {
      localStorage.removeItem('kinora.artwork_registry.v1')
    }
  })
  it('refuses legacy embedded sample cycle records while preserving eligible individual provider art', async () => {
    const sampleKey='episode:still:kingsmoor:1:1'
    const exactKey='episode:still:kingsmoor:1:2'
    const base={artworkType:'episode-still',title:'Kingsmoor',sourceIdentifier:'s1e1',aspectRatio:'16:9',orientation:'landscape',retrievalTime:1,verificationStatus:'cached',confidence:1}
    localStorage.setItem('kinora.artwork_registry.v1',JSON.stringify({
      [sampleKey]:{...base,id:sampleKey,contentId:'episode:kingsmoor/s1e1',sourceProvider:'embedded',sourceUrl:'/art/kingsmoor.jpg',cacheKey:sampleKey},
      [exactKey]:{...base,id:exactKey,contentId:'episode:kingsmoor/s1e2',sourceProvider:'tvmaze',sourceUrl:'https://example.test/individual-episode.jpg',cacheKey:exactKey}
    }))
    vi.resetModules()
    try{
      const {artworkEngine:restored}=await import('./artworkEngine')
      expect(restored.getArtwork(sampleKey,'episode-still')).toBeNull()
      expect(restored.getArtwork(exactKey,'episode-still')?.sourceUrl).toBe('https://example.test/individual-episode.jpg')
    }finally{localStorage.removeItem('kinora.artwork_registry.v1')}
  })

})
