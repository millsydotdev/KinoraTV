// @vitest-environment happy-dom
/**
 * End-to-end verification tests for Kinora's unified artwork, metadata, and provider system.
 * Covers provider connectivity, authentication, fallback, external ID matching, artwork resolution,
 * caching, user overrides, playback yielding, and screen integration.
 *
 * Strictly adheres to zero em-dash typography standard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import * as native from './native'
import { loadStalkerVodItems, publishOwnedStalkerVod, retireOwnedStalkerVod } from './stalker'
import {
  DEFAULT_METADATA_CONFIG,
  METADATA_PROVIDERS_REGISTRY,
  loadMetadataConfig,
  resolveRichMovieDetails,
  matchesRichMetadataOwner,
  resolveRichSeriesDetails,
  saveMetadataConfig,
  searchMovieMetadata,
  searchSeriesMetadata,
  testProviderConnection,
  tmdbProvider,
  tvdbProvider,
  tvmazeProvider,
} from '../data/metadataProviders'
import { artworkEngine, type ArtworkRecord } from '../data/artworkEngine'
import { isArtworkRecordDisplayEligible, resolveArtwork } from './artworkResolver'
import { clearCustomArtworksForTesting, saveCustomArtwork } from '../state/customArtwork'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { LocalMediaProvider } from '../state/localMedia'
import { NotificationProvider } from '../components/Notifications'
import { ToastProvider } from '../components/Toast'
import { Home } from '../screens/Home'
import { Movies } from '../screens/Movies'
import { SeriesBrowse } from '../screens/SeriesBrowse'
import { MovieDetail } from '../screens/MovieDetail'
import { SeriesDetail } from '../screens/SeriesDetail'
import { Search } from '../screens/Search'
import { Library } from '../screens/Library'
import { LiveTV } from '../screens/LiveTV'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'

function wrap(ui: React.ReactElement, initialEntry = '/') {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProfileProvider>
        <StoreProvider initialDemo>
          <LocalMediaProvider>
            <NotificationProvider>
              <ToastProvider>{ui}</ToastProvider>
            </NotificationProvider>
          </LocalMediaProvider>
        </StoreProvider>
      </ProfileProvider>
    </MemoryRouter>,
  )
}

describe('Unified Metadata Providers, Priority & Fallback', () => {
  beforeEach(() => {
    localStorage.clear()
    clearCustomArtworksForTesting()
    artworkEngine.setPlaybackActive(false)
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers TMDB, TVmaze, and TVDB with accurate credential requirements', () => {
    const tmdb = METADATA_PROVIDERS_REGISTRY.find((p) => p.id === 'tmdb')
    const tvmaze = METADATA_PROVIDERS_REGISTRY.find((p) => p.id === 'tvmaze')
    const tvdb = METADATA_PROVIDERS_REGISTRY.find((p) => p.id === 'tvdb')

    expect(tmdb?.capabilities.requiresCredentials).toBe(true)
    expect(tmdb?.capabilities.movies).toBe(true)
    expect(tmdb?.capabilities.backdrops).toBe(true)
    expect(tmdb?.capabilities.logos).toBe(true)

    expect(tvmaze?.capabilities.requiresCredentials).toBe(false)
    expect(tvmaze?.capabilities.credentialKind).toBe('none')
    expect(tvmaze?.capabilities.series).toBe(true)
    expect(tvmaze?.capabilities.episodeStills).toBe(true)

    expect(tvdb?.capabilities.requiresCredentials).toBe(true)
    expect(tvdb?.capabilities.credentialKind).toBe('api-key-and-pin')
  })

  it('handles TVDB authentication failure and empty key safely', async () => {
    const missing = await testProviderConnection('tvdb', '')
    expect(missing.ok).toBe(false)
    expect(missing.message).toContain('API key is missing')

    const postSpy = vi.spyOn(native, 'postMetadata').mockResolvedValueOnce(null)
    const refused = await testProviderConnection('tvdb', 'bad-key', 'bad-pin')
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('refused authentication')
    postSpy.mockRestore()
  })

  it('performs deterministic TMDB IMDb ID lookup with 1.0 confidence', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'test-tmdb-key',
    })

    const spy = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(
      JSON.stringify({
        movie_results: [
          {
            id: 10331,
            title: 'Night of the Living Dead',
            release_date: '1968-10-01',
            poster_path: '/notld-poster.jpg',
            backdrop_path: '/notld-backdrop.jpg',
            overview: 'Classic horror film.',
          },
        ],
        tv_results: [],
      }),
    )

    const results = await searchMovieMetadata('Night of the Living Dead', 1968, { imdbId: 'tt0063350' })
    expect(results).toHaveLength(2)
    expect(results.find((r) => r.artworkType === 'movie-poster')?.posterUrl).toBe('https://image.tmdb.org/t/p/w500/notld-poster.jpg')
    expect(results.find((r) => r.artworkType === 'movie-backdrop')?.backdropUrl).toBe('https://image.tmdb.org/t/p/w1280/notld-backdrop.jpg')
    expect(results[0]?.confidence).toBe(1.0)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('falls back from TMDB to TVmaze when TMDB returns no series match', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'test-tmdb-key',
      tvmazeEnabled: true,
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })

    const spy = vi.spyOn(native, 'fetchMetadata')
      // TMDB search/tv returns empty
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))
      // TVmaze search/shows returns match
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            score: 1.0,
            show: {
              id: 4378,
              name: 'Bonanza',
              premiered: '1959-09-12',
              image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/20/51664.jpg' },
              externals: { imdb: 'tt0052451' },
            },
          },
        ]),
      )
      // TVmaze /shows/4378/images returns landscape background
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            type: 'background',
            main: true,
            resolutions: {
              original: { url: 'https://static.tvmaze.com/uploads/images/original_untouched/328/821884.jpg' },
            },
          },
        ]),
      )

    const results = await searchSeriesMetadata('Bonanza', 1959)
    expect(results.some((r) => r.provider === 'tvmaze' && r.artworkType === 'series-poster')).toBe(true)
    expect(results.some((r) => r.provider === 'tvmaze' && r.artworkType === 'series-backdrop')).toBe(true)
    spy.mockRestore()
  })

  it('respects configured seriesProviderPriority (TVmaze before TMDB)', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'test-tmdb-key',
      tvmazeEnabled: true,
      seriesProviderPriority: ['tvmaze', 'tmdb', 'tvdb'],
    })

    const spy = vi.spyOn(native, 'fetchMetadata')
      // TVmaze lookup by IMDb
      .mockResolvedValueOnce(
        JSON.stringify({
          id: 4378,
          name: 'Bonanza',
          premiered: '1959-09-12',
          image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/20/51664.jpg' },
          externals: { imdb: 'tt0052451' },
        }),
      )
      // TVmaze /shows/4378/images
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            type: 'background',
            main: true,
            resolutions: {
              original: { url: 'https://static.tvmaze.com/uploads/images/original_untouched/328/821884.jpg' },
            },
          },
        ]),
      )

    const results = await searchSeriesMetadata('Bonanza', 1959, { imdbId: 'tt0052451' })
    expect(results[0]?.provider).toBe('tvmaze')
    expect(results).toHaveLength(2)
    // TMDB was never called because TVmaze satisfied both poster and backdrop
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('resolves rich series details including season posters and episode stills from TVmaze', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
    })

    const spy = vi.spyOn(native, 'fetchMetadata').mockImplementation(async (url) => {
      if (url.includes('/lookup/shows')) {
        return JSON.stringify({ id: 2139, name: 'The Beverly Hillbillies', premiered: '1962-09-26', externals:{imdb:'tt0055662'}, image: { original: 'https://static.tvmaze.com/poster.jpg' } })
      }
      if (url.includes('/shows/2139/images')) {
        return JSON.stringify([{ type: 'background', resolutions: { original: { url: 'https://static.tvmaze.com/bg.jpg' } } }])
      }
      if (url.includes('/shows/2139/seasons')) {
        return JSON.stringify([
          { number: 1, name: 'Season 1', episodeOrder: 36, image: { original: 'https://static.tvmaze.com/s1.jpg' } },
          { number: 2, name: 'Season 2', episodeOrder: 1, image: { original: 'https://static.tvmaze.com/s2.jpg' } },
        ])
      }
      if (url.includes('/shows/2139/episodes')) {
        return JSON.stringify([
          { id: 1001, season: 1, number: 1, name: 'The Clampetts Strike Oil', image: { original: 'https://static.tvmaze.com/ep1.jpg' } },
          { id: 2001, season: 2, number: 1, name: 'The Clampetts Return', image: { original: 'https://static.tvmaze.com/s2ep1.jpg' } },
        ])
      }
      if (url.includes('/shows/2139?embed=cast')) {
        return JSON.stringify({
          id: 2139,
          name: 'The Beverly Hillbillies',
          premiered: '1962-09-26',
          externals:{imdb:'tt0055662'},
          genres: ['Comedy'],
          network: { name: 'CBS' },
          image: { original: 'https://static.tvmaze.com/poster.jpg' },
          _embedded: { cast: [{ person: { name: 'Buddy Ebsen' } }] },
        })
      }
      return null
    })

    const details = await resolveRichSeriesDetails({ title: 'The Beverly Hillbillies', imdbId: 'tt0055662' })
    expect(details).not.toBeNull()
    expect(details?.backdropUrl).toBe('https://static.tvmaze.com/bg.jpg')
    expect(details?.seasons[0]?.posterUrl).toBe('https://static.tvmaze.com/s1.jpg')
    expect(details?.seasons[0]?.episodes[0]?.stillUrl).toBe('https://static.tvmaze.com/ep1.jpg')

    // Cache persistence into artworkEngine populates season & episode artwork automatically
    artworkEngine.setMetadataDetails('series:beverly-hillbillies', details!)
    const cached = artworkEngine.getMetadataDetails('series:beverly-hillbillies')
    expect(cached?.title).toBe('The Beverly Hillbillies')

    const seasonArt = resolveArtwork({
      contentId: 'series:beverly-hillbillies',
      title: 'The Beverly Hillbillies - Season 1',
      type: 'season-artwork',
      seasonNumber: 1,
    })
    expect(seasonArt.src).toBe('https://static.tvmaze.com/s1.jpg')
    const secondSeasonArt = resolveArtwork({
      contentId: 'series:beverly-hillbillies',
      title: 'The Beverly Hillbillies - Season 2',
      type: 'season-artwork',
      seasonNumber: 2,
    })
    expect(secondSeasonArt.src).toBe('https://static.tvmaze.com/s2.jpg')
    const missingSeasonArt = resolveArtwork({
      contentId: 'series:beverly-hillbillies',
      title: 'The Beverly Hillbillies - Season 3',
      type: 'season-artwork',
      seasonNumber: 3,
    })
    expect(missingSeasonArt).toMatchObject({ src: null, provider: 'fallback', isGenuine: false })

    const epArt = resolveArtwork({
      contentId: 'beverly-hillbillies',
      title: 'The Beverly Hillbillies S1E1',
      type: 'episode-still',
      seasonNumber: 1,
      episodeNumber: 1,
    })
    expect(epArt.src).toBe('https://static.tvmaze.com/ep1.jpg')
    const secondSeasonEpArt = resolveArtwork({
      contentId: 'series:beverly-hillbillies',
      title: 'The Beverly Hillbillies S2E1',
      type: 'episode-still',
      seasonNumber: 2,
      episodeNumber: 1,
    })
    expect(secondSeasonEpArt.src).toBe('https://static.tvmaze.com/s2ep1.jpg')
    const wrongSeriesEpArt = resolveArtwork({
      contentId: 'series:other-show',
      title: 'The Beverly Hillbillies S1E1',
      type: 'episode-still',
      seasonNumber: 1,
      episodeNumber: 1,
    })
    expect(wrongSeriesEpArt).toMatchObject({ src: null, provider: 'fallback', isGenuine: false })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: false })
    expect(resolveArtwork({ contentId: 'series:beverly-hillbillies', title: 'The Beverly Hillbillies - Season 1',
      type: 'season-artwork', seasonNumber: 1 })).toMatchObject({ src: null, provider: 'fallback', candidateSrcs: [] })
    expect(resolveArtwork({ contentId: 'series:beverly-hillbillies', title: 'The Beverly Hillbillies S1E1',
      type: 'episode-still', seasonNumber: 1, episodeNumber: 1 })).toMatchObject({ src: null, provider: 'fallback', candidateSrcs: [] })
    spy.mockRestore()
  })

  it('refuses cached artwork from disabled or uncredentialed providers before any image candidate is offered', async () => {
    const options = { contentId: 'movie:consent-test', title: 'Consent test artwork', type: 'movie-poster' as const,
      year: 2026, localArt: 'data:image/jpeg;base64,LOCAL', providerArt: 'https://provider.example/poster.jpg' }
    const record: ArtworkRecord = {
      id: 'movie-poster:movie:consent-test', contentId: options.contentId, artworkType: 'movie-poster',
      title: options.title, year: 2026, sourceUrl: 'https://image.tmdb.org/t/p/w500/consent-test.jpg',
      sourceProvider: 'tmdb', aspectRatio: '2:3', orientation: 'portrait', retrievalTime: Date.now(),
      verificationStatus: 'cached', confidence: 1, cacheKey: 'consent-test',
    }
    artworkEngine.registerArtwork(record)
    const assertNoExternal = () => {
      const exact = resolveArtwork(options)
      expect(exact.provider).toBe('local')
      expect(exact.candidateSrcs).not.toContain(record.sourceUrl)
      const byTitle = resolveArtwork({ ...options, contentId: undefined })
      expect(byTitle.candidateSrcs).not.toContain(record.sourceUrl)
    }
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, artworkSourcePreference: 'metadata-first' })
    assertNoExternal()
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, artworkSourcePreference: 'metadata-first' })
    assertNoExternal()
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-only', artworkSourcePreference: 'metadata-first' })
    expect(resolveArtwork(options)).toMatchObject({ src: record.sourceUrl, provider: 'metadata' })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbApiKey: 'fixture-only', artworkSourcePreference: 'metadata-first' })
    assertNoExternal()
    // Display admission does not erase evidence or force a fresh metadata lookup.
    expect(artworkEngine.getArtwork(options.contentId, 'movie-poster')).toEqual(record)
  })

  it('never borrows same-title artwork across independently imported owners', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-only', artworkSourcePreference: 'metadata-first' })
    const record: ArtworkRecord = {
      id: 'movie-poster:movie:xt:one:1', contentId: 'movie:xt:one:1', artworkType: 'movie-poster',
      title: 'Imported same name', year: 2026, sourceUrl: 'https://image.tmdb.org/t/p/w500/owner-one.jpg',
      sourceProvider: 'tmdb', aspectRatio: '2:3', orientation: 'portrait', retrievalTime: Date.now(),
      verificationStatus: 'verified', confidence: 1, cacheKey: 'owner-one',
      sourceIdentifier: 'tt1234567', identityBinding: { kind: 'imdb', ownerId: 'movie:xt:one:1', value: 'tt1234567' },
    }
    const options = { title: record.title, year: record.year, type: 'movie-poster' as const }
    artworkEngine.registerArtwork({ ...record, identityBinding: undefined })
    expect(resolveArtwork({ ...options, contentId: record.contentId }).src).toBeNull()
    artworkEngine.registerArtwork(record)
    expect(resolveArtwork({ ...options, contentId: record.contentId }).src).toBe(record.sourceUrl)
    expect(resolveArtwork({ ...options, contentId: record.contentId, imdbId: 'tt1234567' }).src).toBe(record.sourceUrl)
    expect(resolveArtwork({ ...options, contentId: record.contentId, imdbId: 'tt7654321' }).src).toBeNull()
    for (const contentId of ['movie:xt:two:1', 'movie:ms:one:1', 'local-movie:1', 'xt:two:1']) {
      const result = resolveArtwork({ ...options, contentId, providerArt: 'https://provider.example/own.jpg' })
      expect(result.src).toBe('https://provider.example/own.jpg')
      expect(result.candidateSrcs).not.toContain(record.sourceUrl)
    }
    // A historical raw Stalker identity cannot supply a provider URL or
    // borrow same-title metadata. Only a current typed receipt is admitted.
    expect(resolveArtwork({ ...options, contentId: 'movie:stalker:1',
      providerArt: 'https://provider.example/own.jpg' })).toMatchObject({src:null,candidateSrcs:[],provider:'fallback'})
    const ownerA='pl-artwork-import-owner-a',ownerB='pl-artwork-import-owner-b'
    const receipt=(owner:string,publication:number)=>native.parseOwnedStalkerSourceReceipt({
      source:{id:owner,name:owner,origin:'url',url:'https://'+owner+'.example.test/portal',label:'Stalker Portal',
        addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:[]},
      catalogue:{ownerId:owner,publication,name:owner,genres:[],channels:[],vod:['7','8'].map(id=>({
        id,name:record.title,year:'2026',categoryId:null,hasPoster:true,
      }))},
    },owner)
    const row=(owner:string,rawHex='37')=>loadStalkerVodItems().find(item=>item.id==='stalker-vod-'+owner+'.'+rawHex)!
    try {
      expect(publishOwnedStalkerVod(receipt(ownerA,1))).toBe(true)
      expect(publishOwnedStalkerVod(receipt(ownerB,1))).toBe(true)
      const a=row(ownerA),b=row(ownerB),wrongItem=row(ownerA,'38')
      const contentId='movie:stalker:'+a.id
      const exact=(providerArt:string)=>resolveArtwork({...options,contentId,providerArt})
      expect(a.poster).toBeTruthy()
      expect(b.poster).toBeTruthy()
      expect(a.poster).not.toBe(b.poster)
      expect(exact(a.poster!)).toMatchObject({src:a.poster,provider:'provider',isGenuine:true})
      expect(exact(a.poster!).candidateSrcs).not.toContain(record.sourceUrl)
      for(const rejected of [b.poster!,wrongItem.poster!,'https://provider.example/own.jpg']){
        expect(exact(rejected)).toMatchObject({src:null,candidateSrcs:[],provider:'fallback'})
      }
      expect(publishOwnedStalkerVod(receipt(ownerA,2))).toBe(true)
      const current=row(ownerA)
      expect(current.poster).not.toBe(a.poster)
      expect(exact(a.poster!)).toMatchObject({src:null,candidateSrcs:[]})
      expect(exact(current.poster!)).toMatchObject({src:current.poster,provider:'provider'})
      retireOwnedStalkerVod(ownerA)
      expect(exact(current.poster!)).toMatchObject({src:null,candidateSrcs:[]})
      expect(resolveArtwork({...options,contentId:'movie:stalker:'+b.id,providerArt:b.poster!})).toMatchObject({src:b.poster,provider:'provider'})
    } finally {
      retireOwnedStalkerVod(ownerA)
      retireOwnedStalkerVod(ownerB)
    }
  })

  it('refuses wrong-owner, wrong-coordinate and imported aliases while retaining exact season/episode metadata', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true, artworkSourcePreference: 'metadata-first' })
    const series = 'kinora-exact-metadata-owner'
    const seasonKey = `season-artwork:series:${series}:s1`
    const episodeKey = `episode:still:${series}:1:2`
    const common = {
      title: 'Owner fixture', sourceProvider: 'tvmaze' as const, retrievalTime: 1,
      verificationStatus: 'verified' as const, confidence: 1, seasonNumber: 1,
    }
    const season: ArtworkRecord = { ...common, id: seasonKey, contentId: `series:${series}`,
      artworkType: 'season-artwork', sourceUrl: 'https://static.tvmaze.com/season.jpg',
      aspectRatio: '2:3', orientation: 'portrait', cacheKey: seasonKey }
    const episode: ArtworkRecord = { ...common, id: episodeKey, contentId: episodeKey,
      artworkType: 'episode-still', episodeNumber: 2, sourceUrl: 'https://static.tvmaze.com/episode.jpg',
      aspectRatio: '16:9', orientation: 'landscape', cacheKey: episodeKey }
    const seasonOptions = { title: common.title, contentId: `series:${series}`, type: 'season-artwork' as const, seasonNumber: 1 }
    const episodeOptions = { title: common.title, contentId: `episode:${series}/episode-2`, type: 'episode-still' as const, seasonNumber: 1, episodeNumber: 2 }
    artworkEngine.registerArtwork(season); artworkEngine.registerArtwork(episode)
    expect(resolveArtwork(seasonOptions).src).toBe(season.sourceUrl)
    expect(resolveArtwork(episodeOptions).src).toBe(episode.sourceUrl)
    for (const bad of [{...season,contentId:'series:decoy'}, {...season,seasonNumber:2}]) {
      artworkEngine.registerArtwork(bad)
      expect(resolveArtwork(seasonOptions).candidateSrcs).not.toContain(season.sourceUrl)
    }
    for (const bad of [{...episode,contentId:'episode:decoy/episode-2'}, {...episode,seasonNumber:2}, {...episode,episodeNumber:3}]) {
      artworkEngine.registerArtwork(bad)
      expect(resolveArtwork(episodeOptions).candidateSrcs).not.toContain(episode.sourceUrl)
    }
    artworkEngine.registerArtwork({...episode,contentId:episodeOptions.contentId})
    expect(resolveArtwork(episodeOptions).src).toBe(episode.sourceUrl)
    const importedOwner = 'episode:xt:source:42/episode-2'
    const importedKey = 'episode:still:xt:source:42:1:2'
    artworkEngine.registerArtwork({...episode,id:importedKey,contentId:importedKey,cacheKey:importedKey})
    const imported = resolveArtwork({...episodeOptions,contentId:importedOwner,providerArt:'https://provider.example/exact-still.jpg'})
    expect(imported.src).toBe('https://provider.example/exact-still.jpg')
    expect(imported.candidateSrcs).not.toContain(episode.sourceUrl)
    const curatedKey='episode:still:ninth-ward:1:2'
    artworkEngine.registerArtwork({...episode,id:curatedKey,contentId:curatedKey,cacheKey:curatedKey})
    expect(resolveArtwork({...episodeOptions,contentId:'episode:ninth-ward/s1e1'}).candidateSrcs).not.toContain(episode.sourceUrl)
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:false})
    artworkEngine.registerArtwork(season);artworkEngine.registerArtwork(episode)
    expect(resolveArtwork(seasonOptions).src).toBeNull()
    expect(resolveArtwork(episodeOptions).src).toBeNull()
  })

  it('keeps exact embedded season and episode art below real configured source/local candidates for every preference', async () => {
    const title = 'Bundled priority fixture'
    const series = 'bundled-priority-fixture'
    const episodeRef = `episode:${series}/episode-1`
    const roles = [
      { type: 'season-artwork', contentId: `series:${series}`, id: `season-artwork:series:${series}:s1`,
        seasonNumber: 1, sourceUrl: '/art/bundled-priority-season.jpg', aspectRatio: '2:3', orientation: 'portrait' },
      { type: 'episode-still', contentId: episodeRef, id: `episode:still:${series}:1:1`,
        seasonNumber: 1, episodeNumber: 1, sourceUrl: '/art/bundled-priority-episode.jpg', aspectRatio: '16:9', orientation: 'landscape' },
    ] as const
    const localArt = 'data:image/jpeg;base64,LOCAL'
    const providerArt = 'https://provider.example/own-art.jpg'
    for (const role of roles) {
      artworkEngine.registerArtwork({ ...role, artworkType: role.type, title, sourceProvider: 'embedded',
        retrievalTime: Date.now(), verificationStatus: 'verified', confidence: 1, cacheKey: role.id })
      const options = { contentId: role.contentId, title, type: role.type, seasonNumber: role.seasonNumber,
        episodeNumber: 'episodeNumber' in role ? role.episodeNumber : undefined }
      for (const preference of ['local-first', 'metadata-first', 'provider-first'] as const) {
        await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, artworkSourcePreference: preference })
        const expected = preference === 'provider-first' ? [providerArt, localArt, role.sourceUrl] : [localArt, providerArt, role.sourceUrl]
        const resolved = resolveArtwork({ ...options, localArt, providerArt })
        expect(resolved.src).toBe(expected[0])
        expect(resolved.candidateSrcs).toEqual(expected)
        expect(resolveArtwork({ ...options, providerArt }).candidateSrcs).toEqual([providerArt, role.sourceUrl])
        expect(resolveArtwork(options)).toMatchObject({ src: role.sourceUrl, provider: 'bundled', candidateSrcs: [role.sourceUrl] })
      }
      expect(resolveArtwork({ ...options, seasonNumber: 2 })).toMatchObject({ src: null, provider: 'fallback' })
    }
    saveCustomArtwork({ contentId: episodeRef, title, artworkType: 'episode-still', aspectRatio: '16:9',
      dataUrl: 'data:image/png;base64,EPISODE_CUSTOM', fileName: 'custom.png', fileSize: 1024,
      width: 640, height: 360, mimeType: 'image/png' })
    for (const preference of ['local-first', 'metadata-first', 'provider-first'] as const) {
      await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, artworkSourcePreference: preference })
      const resolved = resolveArtwork({ contentId: episodeRef, title, type: 'episode-still',
        seasonNumber: 1, episodeNumber: 1, localArt, providerArt })
      expect(resolved).toMatchObject({ src: 'data:image/png;base64,EPISODE_CUSTOM', provider: 'custom' })
      expect(resolved.candidateSrcs?.at(-1)).toBe(roles[1].sourceUrl)
    }
  })

  it('requires verified/cached status and enabled provider credentials for registry display, keeping non-metadata sources separate', () => {
    const record: ArtworkRecord = {
      id: 'movie-poster:fixture', contentId: 'movie:fixture', artworkType: 'movie-poster', title: 'Fixture',
      sourceUrl: 'https://image.tmdb.org/t/p/w500/fixture.jpg', sourceProvider: 'tmdb', aspectRatio: '2:3',
      orientation: 'portrait', retrievalTime: Date.now(), verificationStatus: 'verified', confidence: 1, cacheKey: 'fixture',
    }
    const config = { ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture', tvmazeEnabled: true, tvdbEnabled: true, tvdbApiKey: 'fixture' }
    for (const sourceProvider of ['tmdb', 'tvmaze', 'tvdb'] as const) {
      expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider }, config)).toBe(true)
      expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider }, DEFAULT_METADATA_CONFIG)).toBe(false)
      for (const verificationStatus of ['pending', 'failed', 'unresolved', 'ambiguous'] as const) {
        expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider, verificationStatus }, config)).toBe(false)
      }
    }
    expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider: 'tvdb' }, { ...config, tvdbApiKey: '' })).toBe(false)
    expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider: 'fallback' }, config)).toBe(false)
    expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider: 'embedded', sourceUrl: '/art/local.jpg' }, DEFAULT_METADATA_CONFIG)).toBe(true)
    expect(isArtworkRecordDisplayEligible({ ...record, sourceProvider: 'xtream' }, DEFAULT_METADATA_CONFIG)).toBe(true)
  })

  it('defaults exact owned metadata ahead of source, tracks alternate provenance, rejects wrong-title and disabled registry records', () => {
    saveMetadataConfig({...DEFAULT_METADATA_CONFIG, tmdbEnabled:true, tmdbApiKey:'fixture-key'})
    const options={contentId:'local-movie:precedence-fixture',title:'Distinct Film',year:2024,type:'movie-poster' as const,localArt:'data:image/jpeg;base64,LOCAL',providerArt:'https://provider.example/owned.jpg'}
    const record={id:'movie-poster:'+options.contentId,contentId:options.contentId,artworkType:'movie-poster' as const,title:options.title,year:options.year,sourceUrl:'https://image.tmdb.org/t/p/w500/exact.jpg',sourceProvider:'tmdb' as const,aspectRatio:'2:3' as const,orientation:'portrait' as const,retrievalTime:Date.now(),verificationStatus:'verified' as const,confidence:0.95,cacheKey:'movie-poster:'+options.contentId,sourceIdentifier:'tt2345678', identityBinding:{kind:'imdb' as const,ownerId:options.contentId,value:'tt2345678'}}
    artworkEngine.registerArtwork(record)
    expect(resolveArtwork(options).candidateDetails?.map(({provider,src})=>[provider,src])).toEqual([['metadata',record.sourceUrl],['local',options.localArt],['provider',options.providerArt]])
    // Known edition year is mandatory without independently verified exact
    // IMDb binding, even if a stale registry entry reused the same owner ID.
    for(const year of [undefined,2023]){
      artworkEngine.registerArtwork({...record,year})
      expect(resolveArtwork(options).candidateSrcs).not.toContain(record.sourceUrl)
      expect(resolveArtwork({...options,imdbId:'tt2345678'}).candidateSrcs).toContain(record.sourceUrl)
      expect(resolveArtwork({...options,imdbId:'tt9999999'}).candidateSrcs).not.toContain(record.sourceUrl)
    }
    artworkEngine.registerArtwork(record)
    expect(resolveArtwork({...options,title:'Wrong title'}).candidateSrcs).not.toContain(record.sourceUrl)
    saveMetadataConfig({...DEFAULT_METADATA_CONFIG, tmdbEnabled:false,tmdbApiKey:'fixture-key'})
    expect(resolveArtwork(options).candidateSrcs).not.toContain(record.sourceUrl)
    artworkEngine.registerArtwork({...record,sourceProvider:'local',sourceUrl:'https://provider.example/stale.jpg'})
    expect(resolveArtwork(options).candidateSrcs).not.toContain('https://provider.example/stale.jpg')
  })

  it('enforces local-first, metadata-first, provider-first, and preserves custom user overrides', () => {
    // 1. Local artwork wins under explicit local-first
    saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, artworkSourcePreference: 'local-first' })
    const localRes = resolveArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      type: 'movie-poster',
      localArt: 'data:image/jpeg;base64,LOCAL',
      providerArt: 'https://provider.example/poster.jpg',
    })
    expect(localRes.provider).toBe('local')
    expect(localRes.src).toBe('data:image/jpeg;base64,LOCAL')

    // 2. Register external metadata artwork
    artworkEngine.registerArtwork({
      id: 'movie-poster:local-movie:1',
      contentId: 'local-movie:1',
      artworkType: 'movie-poster',
      title: 'My Home Film',
      sourceUrl: 'https://image.tmdb.org/t/p/w500/enriched.jpg',
      sourceProvider: 'tmdb',
      aspectRatio: '2:3',
      orientation: 'portrait',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 0.95,
      cacheKey: 'movie-poster:local-movie:1',
      sourceIdentifier: 'tt2345678', identityBinding: { kind: 'imdb', ownerId: 'local-movie:1', value: 'tt2345678' },
    })

    // Under local-first, local still beats external metadata
    const stillLocal = resolveArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      type: 'movie-poster',
      localArt: 'data:image/jpeg;base64,LOCAL',
    })
    expect(stillLocal.provider).toBe('local')

    // Under metadata-first, TMDB beats local & provider
    saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-key', artworkSourcePreference: 'metadata-first' })
    const metaFirst = resolveArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      type: 'movie-poster',
      localArt: 'data:image/jpeg;base64,LOCAL',
      providerArt: 'https://provider.example/poster.jpg',
    })
    expect(metaFirst.provider).toBe('metadata')
    expect(metaFirst.src).toBe('https://image.tmdb.org/t/p/w500/enriched.jpg')

    saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-key', artworkSourcePreference: 'provider-first' })
    const providerFirst = resolveArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      type: 'movie-poster',
      localArt: 'data:image/jpeg;base64,LOCAL',
      providerArt: 'https://provider.example/poster.jpg',
    })
    expect(providerFirst.provider).toBe('provider')
    expect(providerFirst.src).toBe('https://provider.example/poster.jpg')
    expect(providerFirst.candidateSrcs).toEqual([
      'https://provider.example/poster.jpg',
      'https://image.tmdb.org/t/p/w500/enriched.jpg',
      'data:image/jpeg;base64,LOCAL',
    ])

    // 3. User custom artwork ALWAYS wins regardless of preference
    saveCustomArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      artworkType: 'movie-poster',
      aspectRatio: '2:3',
      dataUrl: 'data:image/png;base64,USER_CUSTOM',
      fileName: 'custom.png',
      fileSize: 1024,
      width: 400,
      height: 600,
      mimeType: 'image/png',
    })
    const customWin = resolveArtwork({
      contentId: 'local-movie:1',
      title: 'My Home Film',
      type: 'movie-poster',
      localArt: 'data:image/jpeg;base64,LOCAL',
      providerArt: 'https://provider.example/poster.jpg',
    })
    expect(customWin.provider).toBe('custom')
    expect(customWin.src).toBe('data:image/png;base64,USER_CUSTOM')
  })

  it('verifies all Open Catalogue movies have genuine artwork URLs and IMDb IDs, and no copyrighted series are bundled', () => {
    expect(OPEN_MOVIES.length).toBeGreaterThanOrEqual(8)
    for (const m of OPEN_MOVIES) {
      expect(m.imdbId).toMatch(/^tt\d+$/)
      expect(m.posterUrl || m.art).toMatch(/^https:\/\//)
    }
    expect(OPEN_SERIES.length).toBe(0)
  })

  it('does not use custom poster art as a backdrop', () => {
    saveCustomArtwork({
      contentId: 'media:role-test',
      title: 'Role Test',
      artworkType: 'movie-poster',
      aspectRatio: '2:3',
      dataUrl: 'data:image/png;base64,POSTER_ONLY',
      fileName: 'poster.png',
      fileSize: 10,
      width: 400,
      height: 600,
      mimeType: 'image/png',
    })

    const backdrop = resolveArtwork({ contentId: 'media:role-test', title: 'Role Test', type: 'movie-backdrop' })
    expect(backdrop.provider).not.toBe('custom')
    expect(backdrop.src).not.toBe('data:image/png;base64,POSTER_ONLY')
  })

  it('does not use a custom assignment without an exact media identity', () => {
    saveCustomArtwork({
      contentId: 'movie:shared-id',
      title: 'Shared Title',
      artworkType: 'movie-poster',
      aspectRatio: '2:3',
      dataUrl: 'data:image/png;base64,MOVIE',
      fileName: 'movie.png',
      fileSize: 10,
      width: 400,
      height: 600,
      mimeType: 'image/png',
    })
    const wrongRole = resolveArtwork({ contentId: 'movie:shared-id', title: 'Shared Title', type: 'movie-backdrop' })
    const sameTitleDifferentIdentity = resolveArtwork({ contentId: 'series:shared-id', title: 'Shared Title', type: 'movie-poster' })
    expect(wrongRole.provider).not.toBe('custom')
    expect(sameTitleDifferentIdentity.provider).not.toBe('custom')
  })

  it('keeps bundled artwork role-specific and tied to the exact curated identity', () => {
    const curatedPoster = resolveArtwork({
      contentId: 'movie:northern-trace',
      title: 'Northern Trace',
      type: 'movie-poster',
    })
    const posterAsBackdrop = resolveArtwork({
      contentId: 'movie:northern-trace',
      title: 'Northern Trace',
      type: 'movie-backdrop',
    })
    const unrelatedSameTitle = resolveArtwork({
      contentId: 'movie:tmdb:999',
      title: 'Northern Trace',
      type: 'movie-poster',
    })

    expect(curatedPoster.provider).toBe('bundled')
    expect(posterAsBackdrop.provider).toBe('fallback')
    expect(unrelatedSameTitle.provider).toBe('fallback')
  })

  it('tracks playback yielding state in artworkEngine', () => {
    expect(artworkEngine.isPlaybackActive()).toBe(false)
    artworkEngine.setPlaybackActive(true)
    expect(artworkEngine.isPlaybackActive()).toBe(true)
    artworkEngine.setPlaybackActive(false)
    expect(artworkEngine.isPlaybackActive()).toBe(false)
  })

  it('rejects a correct numeric TVmaze detail ID for the wrong title or edition before rich art requests', async()=>{
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true})
    let detailTitle='Other Title',detailYear='2024-01-01'
    const spy=vi.spyOn(native,'fetchMetadata').mockImplementation(async url=>{
      if(url.includes('/search/shows'))return JSON.stringify([{score:1,show:{id:24681,name:'Exact title',premiered:'2024-01-01',image:{original:'https://static.tvmaze.com/owner.jpg'}}}])
      if(url.includes('/shows/24681?embed=cast'))return JSON.stringify({id:24681,name:detailTitle,premiered:detailYear,image:{original:'https://static.tvmaze.com/decoy.jpg'}})
      return JSON.stringify([])
    })
    try{
      expect(await resolveRichSeriesDetails({title:'Exact title',year:2024})).toBeNull()
      detailTitle='Exact title';detailYear='2025-01-01'
      expect(await resolveRichSeriesDetails({title:'Exact title',year:2024})).toBeNull()
      expect(spy.mock.calls.some(([url])=>url.includes('/episodes')||url.includes('/images')||url.includes('/seasons'))).toBe(false)
      expect(matchesRichMetadataOwner({title:'Exact title',imdbId:'tt123'},{title:'Exact title',imdbId:'tt456'})).toBe(false)
      expect(matchesRichMetadataOwner({title:'Exact title',year:2024},{title:'Exact title',year:2024})).toBe(true)
    }finally{spy.mockRestore()}
  })

  it('verifies tmdbProvider and tvdbProvider and tvmazeProvider stay quiet when disabled', async () => {
    saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG })
    expect(loadMetadataConfig().tvdbEnabled).toBe(false)
    expect(await tmdbProvider.findByExternalId('tt0063350')).toEqual([])
    expect(await tvmazeProvider.lookupByExternalId({ imdb: 'tt0055662' })).toEqual([])
    expect(await tvdbProvider.searchSeries('Bonanza')).toEqual([])
    expect(await tvdbProvider.searchMovie('Charade')).toEqual([])
    expect(await resolveRichMovieDetails({ title: 'Charade', year: 1963 })).toBeNull()
  })
})

describe('Artwork Screen Integration Across Application Routes', () => {
  beforeEach(() => {
    localStorage.clear()
    seedProfileRegistryFixture()
    clearCustomArtworksForTesting()
  })

  it('renders genuine artwork across Home, Movies, Series, Detail pages, Search, Library, and Live TV', () => {
    const homeHtml = wrap(<Home />, '/')
    expect(homeHtml).toContain('home-hero-art')
    expect(homeHtml).toContain('/art/')

    const moviesHtml = wrap(<Movies />, '/movies')
    expect(moviesHtml).toContain('streaming-hero')
    expect(moviesHtml).toContain('/art/')

    const seriesHtml = wrap(<SeriesBrowse />, '/series')
    expect(seriesHtml).toContain('streaming-hero')
    expect(seriesHtml).toContain('/art/')

    const movieDetailHtml = wrap(
      <Routes>
        <Route path="/movies/:id" element={<MovieDetail />} />
      </Routes>,
      '/movies/low-orbit',
    )
    expect(movieDetailHtml).toContain('detail-backdrop')
    expect(movieDetailHtml).toContain('/art/low-orbit.jpg')
    const movieDetailDoc = document.createElement('div')
    movieDetailDoc.innerHTML = movieDetailHtml
    expect(movieDetailDoc.querySelector('.detail-backdrop img')?.getAttribute('src')).toBe('/art/low-orbit.jpg')
    expect(movieDetailDoc.querySelector('.detail-hero-poster-wrap')).toBeNull()

    const seriesDetailHtml = wrap(
      <Routes>
        <Route path="/series/:id" element={<SeriesDetail />} />
      </Routes>,
      '/series/ninth-ward',
    )
    expect(seriesDetailHtml).toContain('detail-backdrop')
    expect(seriesDetailHtml).toContain('detail-hero-poster-wrap')
    // The built-in demo has episode stills, not independent season posters.
    expect(seriesDetailHtml).not.toContain('season-poster-strip')
    expect(seriesDetailHtml).toContain('episode-card-art')
    const seriesDetailDoc = document.createElement('div')
    seriesDetailDoc.innerHTML = seriesDetailHtml
    expect(seriesDetailDoc.querySelector('.detail-backdrop img')?.getAttribute('src')).toBe('/art/ninth-ward.jpg')
    expect(seriesDetailDoc.querySelector('.detail-hero-poster-wrap img')?.getAttribute('src')).toBe('/art/ninth-ward.jpg')

    const searchHtml = wrap(<Search />, '/search?q=Harbour')
    expect(searchHtml).toContain('Harbour Lights')
    expect(searchHtml).not.toContain('/art/harbour-lights.jpg')

    const libraryHtml = wrap(<Library />, '/library')
    expect(libraryHtml).toContain('Library')

    const liveHtml = wrap(<LiveTV />, '/live')
    expect(liveHtml).toContain('channel-mark')
  })
})
