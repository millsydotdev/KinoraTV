// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, vi } from 'vitest'
import {
  DEFAULT_METADATA_CONFIG,
  MetadataSeriesSearchError,
  MetadataProviderRequestError,
  RichSeriesResolutionError,
  TvmazeSeriesSearchError,
  admitMetadataPersonPortraitUrl,
  METADATA_ATTRIBUTIONS,
  clearMetadataCredentials,
  getMetadataCredentialSaveStatus,
  getProviderHealth,
  isCurrentNativePersonPortrait,
  currentNativeCreditPublication,
  currentNativePersonPortraitForCredit,
  hydrateMetadataCredentialsFromVault,
  loadMetadataConfig,
  saveMetadataConfig,
  saveMetadataPublicPreference,
  searchEpisodeStill,
  searchMovieMetadata,
  searchExactArtworkMetadata,
  searchSeriesMetadata,
  searchSeriesMetadataWithTvmazeStatus,
  resolveRichSeriesDetails,
  resolveRichSeriesDetailsWithOutcome,
  testProviderConnection,
  tmdbProvider,
  tvdbProvider,
  tvmazeProvider,
} from './metadataProviders'
import * as native from '../lib/native'

describe('Metadata Providers & Privacy Guards', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    localStorage.clear()
    await clearMetadataCredentials()
  })

  it('defaults to all providers disabled with zero credentials stored', () => {
    const config = loadMetadataConfig()
    expect(config.tmdbEnabled).toBe(false)
    expect(config.tvmazeEnabled).toBe(false)
    expect(config.tmdbApiKey).toBe('')
    expect(config.autoEnrichEpg).toBe(false)
    expect(config.artworkSourcePreference).toBe('metadata-first')
  })

  it('preserves explicit source precedence and never treats retained credentials or malformed flags as consent', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, artworkSourcePreference: 'provider-first', tmdbApiKey: 'fixture-key' })
    const { artworkSourcePreference: _omitted, ...other } = loadMetadataConfig()
    await saveMetadataConfig(other)
    expect(loadMetadataConfig().artworkSourcePreference).toBe('provider-first')
    const fetcher=vi.spyOn(native,'fetchMetadata')
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tmdbEnabled:'false',tvmazeEnabled:'false',tvdbEnabled:'false',artworkSourcePreference:'unknown'}))
    expect(loadMetadataConfig()).toMatchObject({tmdbEnabled:false,tvmazeEnabled:false,tvdbEnabled:false,artworkSourcePreference:'metadata-first'})
    expect(await searchMovieMetadata('No consent',2026)).toEqual([])
    localStorage.removeItem('kinora.metadataConfig.v1')
    expect(loadMetadataConfig().tmdbEnabled).toBe(false)
    expect(await searchMovieMetadata('No consent',2026)).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('admits only current native title/person/role annotation and retires it on opt-out',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'saveMetadataCredentialsVault').mockResolvedValue(true)
    vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tmdbEnabled:true,tmdbApiKey:'fixture-key'})
    const binding={artworkKey:'person-art-v1:'+'a'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:55,personId:12,role:'Cast',portraitUrl:'https://image.tmdb.org/t/p/w185/person.jpg'} as const
    const credits={cast:[{id:12,name:'Exact',profile_path:'/person.jpg'},{id:13,name:'Wrong',profile_path:'/wrong.jpg'}]}
    vi.spyOn(native,'fetchMetadata').mockResolvedValue(JSON.stringify({id:55,title:'Exact',credits,kinoraPersonPortraits:[binding,{...binding,personId:13}]}))
    const result=await tmdbProvider.getMovieDetails(55)
    expect(result?.people?.[0]?.portraitOwner).toEqual(binding)
    expect(result?.people?.[1]?.portraitOwner).toBeUndefined()
    expect(isCurrentNativePersonPortrait(binding)).toBe(true)
    expect(saveMetadataPublicPreference('tmdbEnabled',false)).toBe(true)
    expect(isCurrentNativePersonPortrait(binding)).toBe(false)
    expect(await tmdbProvider.getMovieDetails(55)).toBeNull()
  })

  it('initializes exact native title consent before detail, shares same-title work, and does not retire it on deferred startup hydration',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const vault=vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValue({tmdbApiKey:'',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
    const calls:string[]=[]
    const consent=vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>{calls.push('consent:'+tvmazeEnabled);return {tmdbEnabled,tvmazeEnabled}})
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tvmazeEnabled:true}))
    const url='https://static.tvmaze.com/uploads/images/original_untouched/1/2.png'
    const owner={artworkKey:'person-art-v1:'+'a'.repeat(32),provider:'tvmaze',titleKind:'series',titleId:81,personId:9,role:'Cast',portraitUrl:url} as const
    const result=(annotations:unknown[],cast:unknown[],year=2024)=>JSON.stringify({id:81,name:'Exact Show',premiered:year+'-01-01',_embedded:{cast},kinoraPersonPortraits:annotations})
    const cast=[{person:{id:9,name:'Exact',image:{original:url}}},{person:{id:10,name:'Removed'}}]
    const fetcher=vi.spyOn(native,'fetchMetadata').mockImplementation(async()=>{calls.push('detail');return result([owner],cast)})
    const [a,b]=await Promise.all([tvmazeProvider.getSeriesDetails(81),tvmazeProvider.getSeriesDetails(81)])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['consent:false','consent:true','detail'])
    expect(a).not.toBe(b);expect(a?.people).toBe(b?.people)
    expect(a?.people?.[0]?.portraitOwner).toEqual(owner)
    expect(isCurrentNativePersonPortrait(owner)).toBe(true)
    await hydrateMetadataCredentialsFromVault()
    expect(vault).toHaveBeenCalledTimes(1);expect(consent).toHaveBeenCalledTimes(2)
    expect(isCurrentNativePersonPortrait(owner)).toBe(true)
    const next={...owner,artworkKey:'person-art-v1:'+'b'.repeat(32)}
    fetcher.mockResolvedValueOnce(result([next],[cast[0]]))
    await tvmazeProvider.getSeriesDetails(81)
    expect(isCurrentNativePersonPortrait(owner)).toBe(false)
    expect(currentNativePersonPortraitForCredit(a!.people![0]!,'series',81)).toEqual(next)
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',81)?.people.map(p=>p.personId)).toEqual([9])
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',82)).toBeUndefined()
    expect(currentNativeCreditPublication(structuredClone(a!.people),'tvmaze','series',81)).toBeUndefined()
    const changedUrl='https://static.tvmaze.com/uploads/images/original_untouched/1/3.png',changed={...next,artworkKey:'person-art-v1:'+'c'.repeat(32),portraitUrl:changedUrl}
    fetcher.mockResolvedValueOnce(result([changed],[{person:{id:9,name:'Exact',image:{original:changedUrl}}}]))
    await tvmazeProvider.getSeriesDetails(81)
    expect(currentNativePersonPortraitForCredit(a!.people![0]!,'series',81)).toBeUndefined()
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',81)?.people[0]?.portraitOwner).toEqual(changed)
    fetcher.mockResolvedValueOnce(result([],[]))
    await tvmazeProvider.getSeriesDetails(81)
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',81)).toMatchObject({people:[],legacy:[]})
    expect(isCurrentNativePersonPortrait(changed)).toBe(false)
    fetcher.mockResolvedValueOnce(result([owner],cast,2023))
    await tvmazeProvider.getSeriesDetails(81)
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',81)).toBeUndefined()
    expect(currentNativePersonPortraitForCredit(a!.people![0]!,'series',81)).toBeUndefined()
    expect(saveMetadataPublicPreference('tvmazeEnabled',false)).toBe(true)
    expect(isCurrentNativePersonPortrait(owner)).toBe(false)
    expect(currentNativeCreditPublication(a!.people,'tvmaze','series',81)).toBeUndefined()
  })

  it('refuses old generation detail completion after revoke/re-enable while newer exact publication remains current',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValue({tmdbApiKey:'',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
    vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tvmazeEnabled:true}))
    const url='https://static.tvmaze.com/uploads/images/original_untouched/2/3.png'
    const first={artworkKey:'person-art-v1:'+'d'.repeat(32),provider:'tvmaze',titleKind:'series',titleId:82,personId:19,role:'Cast',portraitUrl:url} as const
    const current={...first,artworkKey:'person-art-v1:'+'e'.repeat(32)}
    const payload=(binding:typeof first|typeof current)=>JSON.stringify({id:82,name:'Exact Other Show',premiered:'2024-01-01',_embedded:{cast:[{person:{id:19,name:'Exact',image:{original:url}}}]},kinoraPersonPortraits:[binding]})
    let release!:(value:string)=>void
    const fetcher=vi.spyOn(native,'fetchMetadata').mockImplementationOnce(()=>new Promise(resolve=>{release=resolve})).mockResolvedValueOnce(payload(current))
    const held=tvmazeProvider.getSeriesDetails(82)
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    expect(saveMetadataPublicPreference('tvmazeEnabled',false)).toBe(true)
    expect(saveMetadataPublicPreference('tvmazeEnabled',true)).toBe(true)
    const newest=await tvmazeProvider.getSeriesDetails(82)
    expect(newest?.people?.[0]?.portraitOwner).toEqual(current)
    release(payload(first))
    const older=await held
    expect(older?.people?.[0]?.portraitOwner).toBeUndefined()
    expect(isCurrentNativePersonPortrait(first)).toBe(false)
    expect(isCurrentNativePersonPortrait(current)).toBe(true)
    expect(currentNativeCreditPublication(older?.people,'tvmaze','series',82)).toBeUndefined()
  })

  it('allows explicit checked hydration retry after failed vault without repeatedly revoking working keyless consent',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const vault=vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValueOnce(null)
      .mockResolvedValue({tmdbApiKey:'checked-key',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
    const consent=vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tvmazeEnabled:true,tmdbEnabled:false}))
    await hydrateMetadataCredentialsFromVault()
    expect(getMetadataCredentialSaveStatus()).toBe('failed')
    expect(consent).toHaveBeenLastCalledWith(false,true)
    await hydrateMetadataCredentialsFromVault()
    expect(vault).toHaveBeenCalledTimes(1);expect(consent).toHaveBeenCalledTimes(2)
    expect(saveMetadataPublicPreference('tvmazeEnabled',true)).toBe(true)
    expect(consent).toHaveBeenCalledTimes(2) // unchanged setting, no revoke.
    expect(saveMetadataPublicPreference('tmdbEnabled',true)).toBe(true)
    await hydrateMetadataCredentialsFromVault(true)
    expect(vault).toHaveBeenCalledTimes(2);expect(getMetadataCredentialSaveStatus()).toBe('encrypted')
    expect(loadMetadataConfig().tmdbApiKey).toBe('checked-key')
    expect(consent).toHaveBeenLastCalledWith(true,true)
  })

  it('retries a missing checked native consent receipt explicitly, with no repeated automatic startup reset before backoff',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const vault=vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValue({tmdbApiKey:'',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
    const consent=vi.spyOn(native,'setNativeMetadataPortraitConsent').mockResolvedValueOnce({tmdbEnabled:false,tvmazeEnabled:false}).mockResolvedValueOnce(null)
      .mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tvmazeEnabled:true}))
    await hydrateMetadataCredentialsFromVault();await hydrateMetadataCredentialsFromVault()
    expect(vault).toHaveBeenCalledTimes(1);expect(consent).toHaveBeenCalledTimes(2)
    await hydrateMetadataCredentialsFromVault(true)
    expect(vault).toHaveBeenCalledTimes(2);expect(consent).toHaveBeenLastCalledWith(false,true)
  })

  it('does not coalesce a changed TMDB content language with an in-flight previous localized title detail',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValue({tmdbApiKey:'checked-key',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
    vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
    localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({tmdbEnabled:true,language:'en-US'}))
    const old={artworkKey:'person-art-v1:'+'3'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:83,personId:1,role:'Cast',portraitUrl:'https://image.tmdb.org/t/p/w185/exact.jpg'} as const
    const fresh={...old,artworkKey:'person-art-v1:'+'4'.repeat(32)}
    const body=(owner:typeof old|typeof fresh,title:string)=>JSON.stringify({id:83,title,release_date:'2024-01-01',external_ids:{imdb_id:'tt12345'},credits:{cast:[{id:1,name:'Exact',profile_path:'/exact.jpg'}]},kinoraPersonPortraits:[owner]})
    let release!:(value:string)=>void
    const fetcher=vi.spyOn(native,'fetchMetadata').mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}))
      .mockResolvedValueOnce(body(fresh,'Titre'))
    const held=tmdbProvider.getMovieDetails(83)
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    expect(saveMetadataPublicPreference('language','fr-FR')).toBe(true)
    const latest=await tmdbProvider.getMovieDetails(83)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(new URL(fetcher.mock.calls[0]![0]).searchParams.get('language')).toBe('en-US')
    expect(new URL(fetcher.mock.calls[1]![0]).searchParams.get('language')).toBe('fr-FR')
    expect(latest?.title).toBe('Titre')
    expect(isCurrentNativePersonPortrait(fresh)).toBe(true)
    release(body(old,'Old title'))
    expect(await held).toBeNull()
    expect(isCurrentNativePersonPortrait(old)).toBe(false)
    expect(isCurrentNativePersonPortrait(fresh)).toBe(true)
  })

  it('emits zero network calls and returns empty results when providers are disabled', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: false,
      tvmazeEnabled: false,
    })

    const movies = await searchMovieMetadata('Dune', 2021)
    expect(movies).toEqual([])

    const series = await searchSeriesMetadata('Doctor Who', 2005)
    expect(series).toEqual([])

    const still = await searchEpisodeStill('Doctor Who', 1, 1)
    expect(still).toBeNull()
  })

  it('persists and loads metadata configuration correctly', () => {
    saveMetadataConfig({
      tmdbEnabled: true,
      tmdbApiKey: 'test-api-key-12345',
      tvmazeEnabled: true,
      autoEnrichEpg: true,
      preferHighResPosters: true,
    })

    const loaded = loadMetadataConfig()
    expect(loaded.tmdbEnabled).toBe(true)
    expect(loaded.tmdbApiKey).toBe('test-api-key-12345')
    expect(loaded.tvmazeEnabled).toBe(true)
    expect(loaded.autoEnrichEpg).toBe(true)
    expect(localStorage.getItem('kinora.metadataConfig.v1')).not.toContain('test-api-key-12345')
  })

  it('revokes credentials and clears keys on demand', async () => {
    saveMetadataConfig({
      tmdbEnabled: true,
      tmdbApiKey: 'confidential-token-999',
      tvmazeEnabled: true,
      autoEnrichEpg: false,
      preferHighResPosters: true,
    })

    await clearMetadataCredentials()

    const loaded = loadMetadataConfig()
    expect(loaded.tmdbApiKey).toBe('')
    expect(loaded.tmdbEnabled).toBe(false)
    expect(loaded.tvmazeEnabled).toBe(true) // TVmaze requires no credentials
  })

  it('keeps credentials available in memory and reports a failed native vault write', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'saveMetadataCredentialsVault').mockResolvedValue(false)
    const config = { ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'session-key' }

    await expect(saveMetadataConfig(config)).resolves.toBe('failed')

    expect(getMetadataCredentialSaveStatus()).toBe('failed')
    expect(loadMetadataConfig().tmdbApiKey).toBe('session-key')
    expect(localStorage.getItem('kinora.metadataConfig.v1')).not.toContain('session-key')
  })

  it('reports a local preference write failure instead of claiming the metadata config was saved', async () => {
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('storage unavailable') })
    try {
      await expect(saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, autoEnrichEpg: true })).resolves.toBe('failed')
    } finally {
      write.mockRestore()
    }
  })

  it('commits only the requested public preference, with no vault calls or false event on failure', async () => {
    const key = 'kinora.metadataConfig.v1'
    const original = { tvmazeEnabled: true, language: 'en-GB', preferHighResPosters: false }
    localStorage.setItem(key, JSON.stringify(original))
    const listener = vi.fn()
    window.addEventListener('kinora:metadata-config-changed', listener)
    const vault = vi.spyOn(native, 'saveMetadataCredentialsVault').mockResolvedValue(true)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Unavailable') })
    try {
      expect(saveMetadataPublicPreference('tvmazeEnabled', false)).toBe(false)
      expect(localStorage.getItem(key)).toBe(JSON.stringify(original))
      expect(loadMetadataConfig().tvmazeEnabled).toBe(true)
      expect(listener).not.toHaveBeenCalled()
    } finally { write.mockRestore() }
    try {
      expect(saveMetadataPublicPreference('tvmazeEnabled', false)).toBe(true)
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...original, tvmazeEnabled: false })
      expect(listener).toHaveBeenCalledTimes(1)
      expect(vault).not.toHaveBeenCalled()
      expect(saveMetadataPublicPreference('language', 'fr-FR')).toBe(true)
      expect(saveMetadataPublicPreference('language', 'not a locale')).toBe(false)
      expect(saveMetadataPublicPreference('artworkSourcePreference', 'metadata-first')).toBe(true)
      const unmigrated = JSON.stringify({ ...original, tmdbApiKey: 'authored-legacy-fixture' })
      localStorage.setItem(key, unmigrated)
      expect(saveMetadataPublicPreference('tvmazeEnabled', false)).toBe(false)
      expect(localStorage.getItem(key)).toBe(unmigrated)
      expect(vault).not.toHaveBeenCalled()
    } finally { window.removeEventListener('kinora:metadata-config-changed', listener) }
  })

  it('serializes concurrent vault writes and leaves the latest credentials active', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const saved: string[] = []
    vi.spyOn(native, 'saveMetadataCredentialsVault').mockImplementation(async (credentials) => {
      saved.push(credentials.tmdbApiKey)
      return true
    })
    const first = saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbApiKey: 'older-key' })
    const latest = saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbApiKey: 'latest-key' })

    await Promise.all([first, latest])

    expect(saved).toEqual(['older-key', 'latest-key'])
    expect(getMetadataCredentialSaveStatus()).toBe('encrypted')
    expect(loadMetadataConfig().tmdbApiKey).toBe('latest-key')
  })

  it('provides mandatory attribution and licensing notices for both providers', () => {
    expect(METADATA_ATTRIBUTIONS.tmdb.attributionText).toContain('This product uses the TMDB API')
    expect(METADATA_ATTRIBUTIONS.tmdb.privacyNote).toContain('Kinora never shares playlist streams')

    expect(METADATA_ATTRIBUTIONS.tvmaze.attributionText).toContain('CC BY-SA 4.0')
    expect(METADATA_ATTRIBUTIONS.tvmaze.licensing).toContain('Creative Commons')
  })

  it('fails TMDB connection test safely when API key is empty', async () => {
    const report = await testProviderConnection('tmdb', '')
    expect(report.ok).toBe(false)
    expect(report.message).toContain('TMDB API key is missing')
  })

  it('refuses movie, series, and season detail lookups when providers are disabled', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: false,
      tvmazeEnabled: false,
    })

    const movieDetails = await tmdbProvider.getMovieDetails(550)
    expect(movieDetails).toBeNull()

    const seriesDetails = await tmdbProvider.getSeriesDetails(1399)
    expect(seriesDetails).toBeNull()

    const seasonDetails = await tmdbProvider.getSeasonDetails(1399, 1)
    expect(seasonDetails).toBeNull()

    const tvmazeShow = await tvmazeProvider.getSeriesDetails(82)
    expect(tvmazeShow).toBeNull()

    const tvmazeEpisodes = await tvmazeProvider.getSeriesEpisodes(82)
    expect(tvmazeEpisodes).toEqual([])
  })

  it('refuses missing or multiple exact IMDb matches without falling through to title search', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-key' })
    const fetch = vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(JSON.stringify({ movie_results: [] }))
      .mockResolvedValueOnce(JSON.stringify({ movie_results: [{id:1,title:'Wrong one'}, {id:2,title:'Wrong two'}] }))
      .mockResolvedValueOnce(JSON.stringify({ movie_results: [{id:3,title:'Exact',poster_path:'/exact.jpg',backdrop_path:'/exact-wide.jpg'}] }))
    expect(await searchExactArtworkMetadata('movie','bad-id')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(await searchExactArtworkMetadata('movie','tt1234567')).toEqual([])
    expect(await searchExactArtworkMetadata('movie','tt1234567')).toEqual([])
    const valid = await searchExactArtworkMetadata('movie','tt1234567')
    expect(valid.map(result=>result.artworkType)).toEqual(['movie-poster','movie-backdrop'])
    expect(valid.every(result=>result.imdbId==='tt1234567' && result.numericId===3)).toBe(true)
    expect(fetch.mock.calls).toHaveLength(3)
    expect(fetch.mock.calls.every(([url])=>url.includes('/find/tt1234567'))).toBe(true)
  })

  it('does not dispatch a queued TMDB identifier lookup after opt-out', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-key' })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    const queued = searchExactArtworkMetadata('movie', 'tt1234567')
    await saveMetadataConfig({ ...loadMetadataConfig(), tmdbEnabled: false })
    expect(await queued).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('retires a TVmaze exact match before image lookup across disabled and re-enabled consent', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    let release!: (raw: string) => void
    const held = new Promise<string>(resolve => { release = resolve })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null).mockReturnValueOnce(held)
    const lookup = searchExactArtworkMetadata('series', 'tt1234567')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await saveMetadataConfig({ ...loadMetadataConfig(), tvmazeEnabled: false })
    await saveMetadataConfig({ ...loadMetadataConfig(), tvmazeEnabled: true })
    release(JSON.stringify({ id: 3, name: 'Fixture', externals: { imdb: 'tt1234567' }, image: { original: 'https://static.tvmaze.com/fixture.jpg' } }))
    expect(await lookup).toEqual([])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps TVDB login tests separate and retires movie authorization when a same-length subscriber PIN changes', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: true, tvdbApiKey: 'fixture-tvdb', tvdbPin: '1111' })
    const post = vi.spyOn(native, 'postMetadata')
      .mockResolvedValueOnce('{"data":{"token":"first-fixture"}}')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('{"data":{"token":"second-fixture"}}')
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValue('{"data":[]}')
    await tvdbProvider.searchMovie('Fixture Movie')
    await tvdbProvider.searchMovie('Fixture Movie')
    expect(post).toHaveBeenCalledOnce()
    expect((await tvdbProvider.testConnection('fixture-tvdb', '2222')).ok).toBe(false)
    await saveMetadataConfig({ ...loadMetadataConfig(), tvdbPin: '3333' })
    await tvdbProvider.searchMovie('Fixture Movie')
    expect(post).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls.map(([, authorization]) => authorization)).toEqual([
      'Bearer first-fixture', 'Bearer first-fixture', 'Bearer second-fixture',
    ])
  })

  it('does not publish a held episode still after provider opt-out', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    let release!: (raw: string) => void
    const held = new Promise<string>(resolve => { release = resolve })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockReturnValueOnce(held)
    const still = searchEpisodeStill('Fixture Series', 1, 2)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await saveMetadataConfig({ ...loadMetadataConfig(), tvmazeEnabled: false })
    release(JSON.stringify({ _embedded: { episodes: [{ season: 1, number: 2, image: { original: 'https://static.tvmaze.com/episode.jpg' } }] } }))
    expect(await still).toBeNull()
  })

  it('rejects a TVmaze external result with a different IMDb identity without image requests', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValue(JSON.stringify({ id:3,name:'Wrong',externals:{imdb:'tt7654321'} }))
    expect(await searchExactArtworkMetadata('series','tt1234567')).toEqual([])
    expect(fetch.mock.calls).toHaveLength(1)
    expect(fetch.mock.calls[0]?.[0]).toContain('/lookup/shows?imdb=')
  })

  it('keeps TVmaze successful empty results distinct from request and payload failures', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: false })
    const fetch = vi.spyOn(native, 'fetchMetadata')
    await expect(tvmazeProvider.searchSeries('Fixture Show')).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()

    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    // Fake only the wait, not Date.now: the module-level limiter stores a
    // wall-clock timestamp that must remain comparable after real timers return.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const runSearch = async (assertion: (pending: ReturnType<typeof tvmazeProvider.searchSeries>) => Promise<unknown>) => {
      const pending = tvmazeProvider.searchSeries('Fixture Show')
      // Attach the resolves/rejects matcher before timer advancement can settle
      // the provider promise, so failed fixtures never become unhandled.
      const checked = assertion(pending)
      await vi.advanceTimersByTimeAsync(500)
      await checked
    }
    try {
      fetch.mockResolvedValueOnce('[]')
      await runSearch(pending => expect(pending).resolves.toEqual([]))
      expect(getProviderHealth('tvmaze').lastOk).toBe(true)

      fetch.mockResolvedValueOnce(null)
      await runSearch(pending => expect(pending).rejects.toMatchObject({
        name: 'MetadataProviderRequestError', provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed',
      }))
      expect(getProviderHealth('tvmaze').lastError).toBe('TVmaze series search request failed.')

      fetch.mockResolvedValueOnce('{"not":"a result list"}')
      await runSearch(pending => expect(pending).rejects.toMatchObject({
        name: 'MetadataProviderRequestError', provider: 'tvmaze', operation: 'searchSeries', code: 'invalid_response',
      }))
      fetch.mockResolvedValueOnce('{"upstream secret":"must not escape"')
      let error: unknown
      await runSearch(pending => pending.catch(value => {
        error = value
      }))
      expect(error).toBeInstanceOf(MetadataProviderRequestError)
      expect(error).toMatchObject({ code: 'invalid_response' })
      expect(String(error)).not.toContain('upstream secret')
      expect(String(error)).not.toContain('api.tvmaze.com')

      for (const malformed of [
        [{ show: { id: 0, name: 'Fixture Show' } }],
        [{ show: { id: -2, name: 'Fixture Show' } }],
        [{ show: { id: 1.5, name: 'Fixture Show' } }],
        [{ show: { id: Number.MAX_SAFE_INTEGER + 1, name: 'Fixture Show' } }],
        [{ show: { id: 4, name: 'Fixture Show', premiered: 2020 } }],
        [{ show: { id: 4, name: 'Fixture Show', summary: { secret: 'private' } } }],
        [{ show: { id: 4, name: 'Fixture Show', image: { original: 17 } } }],
        [{ show: { id: 4, name: 'Fixture Show', externals: { thetvdb: 0 } } }],
        [{ show: { id: 4, name: 'Fixture Show', externals: { thetvdb: -1 } } }],
        [{ show: { id: 4, name: 'Fixture Show', externals: { thetvdb: 1.5 } } }],
        [{ show: { id: 4, name: 'Fixture Show', externals: { thetvdb: Number.MAX_SAFE_INTEGER + 1 } } }],
      ]) {
        fetch.mockResolvedValueOnce(JSON.stringify(malformed))
        await runSearch(pending => expect(pending).rejects.toMatchObject({ code: 'invalid_response' }))
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('normalizes a nullable TVmaze medium image at the series result boundary', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    const original = 'https://static.tvmaze.com/fixture-series-original.jpg'
    vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(JSON.stringify([{
      show: {
        id: 44,
        name: 'Fixture Show',
        premiered: '2020-01-01',
        image: { medium: null, original },
      },
    }]))

    const results = await tvmazeProvider.searchSeries('Fixture Show', 2020)
    expect(results).toHaveLength(1)
    expect(results[0]?.cardPosterUrl).toBe(original)
  })

  it('does not publish a late TVmaze failure after provider opt-out', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce('[]')
    await expect(tvmazeProvider.searchSeries('Fixture Show')).resolves.toEqual([])
    let rejectRequest!: (error: Error) => void
    fetch.mockImplementation(() => new Promise((_resolve, reject) => { rejectRequest = reject }))
    const priorCalls = fetch.mock.calls.length
    const pending = tvmazeProvider.searchSeries('Fixture Show')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(priorCalls + 1))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: false })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    rejectRequest(new Error('private URL and response detail'))
    await expect(pending).resolves.toEqual([])
    expect(getProviderHealth('tvmaze').lastError).toBeUndefined()
  })

  it('keeps the rich-series resolver null-returning when TVmaze search fails', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      seriesProviderPriority: ['tvmaze'],
    })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    await expect(resolveRichSeriesDetails({ title: 'Fixture Show' })).resolves.toBeNull()
  })

  it('surfaces TMDB/TVDB series request failures as typed outcomes while preserving legacy arrays', async () => {
    await saveMetadataConfig(DEFAULT_METADATA_CONFIG)
    await expect(tmdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toEqual({ status: 'disabled', results: [] })
    await expect(tvdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toEqual({ status: 'disabled', results: [] })

    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-only-tmdb-key' })
    const tmdbFetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(null)
    const tmdbOutcome = await tmdbProvider.searchSeriesWithOutcome('Fixture Series')
    expect(tmdbOutcome).toMatchObject({ status: 'failed', failure: { provider: 'tmdb', operation: 'searchSeries', code: 'request_failed' } })
    tmdbFetch.mockResolvedValueOnce('{"results":[]}')
    await expect(tmdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toEqual({ status: 'empty', results: [] })
    tmdbFetch.mockResolvedValueOnce('{"results":{}}')
    await expect(tmdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toMatchObject({
      status: 'failed', failure: { provider: 'tmdb', operation: 'searchSeries', code: 'invalid_response' },
    })
    tmdbFetch.mockResolvedValueOnce(null)
    await expect(tmdbProvider.searchSeries('Fixture Series')).resolves.toEqual([])

    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: true, tvdbApiKey: 'fixture-only-tvdb-series-key' })
    vi.spyOn(native, 'postMetadata').mockResolvedValue('{"data":{"token":"fixture-only-series-token"}}')
    const tvdbFetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(null)
    const tvdbOutcome = await tvdbProvider.searchSeriesWithOutcome('Fixture Series')
    expect(tvdbOutcome).toMatchObject({ status: 'failed', failure: { provider: 'tvdb', operation: 'searchSeries', code: 'request_failed' } })
    tvdbFetch.mockResolvedValueOnce('{"data":[]}')
    await expect(tvdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toEqual({ status: 'empty', results: [] })
    tvdbFetch.mockResolvedValueOnce('{"data":{}}')
    await expect(tvdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toMatchObject({
      status: 'failed', failure: { provider: 'tvdb', operation: 'searchSeries', code: 'invalid_response' },
    })
    for (const tvdbId of ['0', '-7', '7junk', '9007199254740992']) {
      tvdbFetch.mockResolvedValueOnce(JSON.stringify({ data: [{ tvdb_id: tvdbId, name: 'Fixture Series', image_url: 'https://example.invalid/f.jpg' }] }))
      await expect(tvdbProvider.searchSeriesWithOutcome('Fixture Series')).resolves.toMatchObject({
        status: 'failed', failure: { provider: 'tvdb', operation: 'searchSeries', code: 'invalid_response' },
      })
    }
    tvdbFetch.mockResolvedValueOnce(null)
    await expect(tvdbProvider.searchSeries('Fixture Series')).resolves.toEqual([])
    let resolveTvdb!: (value: string) => void
    tvdbFetch.mockImplementation(() => new Promise(resolve => { resolveTvdb = resolve }))
    const priorCalls = tvdbFetch.mock.calls.length
    const pendingTvdb = tvdbProvider.searchSeriesWithOutcome('Fixture Series')
    await vi.waitFor(() => expect(tvdbFetch).toHaveBeenCalledTimes(priorCalls + 1))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: false, tvdbApiKey: 'fixture-only-tvdb-series-key' })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: true, tvdbApiKey: 'fixture-only-tvdb-series-key' })
    resolveTvdb('{"data":[]}')
    await expect(pendingTvdb).resolves.toEqual({ status: 'retired', results: [] })
  })

  it('preserves rich-series fallback details and provider failure attribution', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      tvmazeEnabled: true,
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockImplementation(async url => {
      if (url.includes('/search/tv?')) return null
      if (url.includes('/search/shows?')) return JSON.stringify([{ score: 1, show: {
        id: 2139, name: 'Fixture Series', premiered: '2020-01-01', image: { original: 'https://static.tvmaze.com/fixture.jpg' },
      } }])
      if (url.includes('/shows/2139?embed=cast')) return JSON.stringify({
        id: 2139, name: 'Fixture Series', premiered: '2020-01-01', image: { original: 'https://static.tvmaze.com/fixture.jpg' },
        genres: [], _embedded: { cast: [] },
      })
      if (url.includes('/shows/2139/images')) return '[]'
      if (url.includes('/shows/2139/seasons')) return '[]'
      if (url.includes('/shows/2139/episodes')) return '[]'
      return null
    })
    const result = await resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series', year: 2020 })
    expect(result.status).toBe('resolved')
    expect(result.details?.title).toBe('Fixture Series')
    expect(result.providerFailures).toEqual([{ provider: 'tmdb', operation: 'searchSeries', code: 'request_failed' }])
    expect(fetch).toHaveBeenCalled()
  })

  it('surfaces rich-series failures and keeps the legacy null contract', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    await expect(resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series' })).rejects.toBeInstanceOf(RichSeriesResolutionError)
    await expect(resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series' })).rejects.toMatchObject({
      providerFailures: [{ provider: 'tmdb', operation: 'searchSeries', code: 'request_failed' }],
    })
    await expect(resolveRichSeriesDetails({ title: 'Fixture Series' })).resolves.toBeNull()
  })

  it('keeps an ordinary empty provider response as no-match rather than failure', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce('{"results":[]}')
    await expect(resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series' })).resolves.toMatchObject({
      status: 'no-match', details: null, providerFailures: [],
    })
  })

  it('retires TMDB rich-series results after config ABA and supports caller cancellation', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-old-series-key',
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    let resolveRequest!: (value: string) => void
    const fetch = vi.spyOn(native, 'fetchMetadata').mockImplementation(() => new Promise(resolve => { resolveRequest = resolve }))
    const pending = resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series', year: 2020 })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-new-series-key', seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'] })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-old-series-key', seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'] })
    resolveRequest(JSON.stringify({ results: [{
      id: 99,
      name: 'Fixture Series',
      first_air_date: '2020-01-01',
      poster_path: '/retired-series.jpg',
      backdrop_path: '/retired-series-wide.jpg',
    }] }))
    await expect(pending).resolves.toMatchObject({ status: 'retired', details: null, providerFailures: [] })

    const controller = new AbortController()
    controller.abort()
    fetch.mockClear()
    await expect(resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series' }, { signal: controller.signal }))
      .resolves.toMatchObject({ status: 'cancelled', details: null, providerFailures: [] })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns a cancelled rich-series outcome without dispatching provider requests', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    const fetch = vi.spyOn(native, 'fetchMetadata')
    const controller = new AbortController()
    controller.abort()
    await expect(resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series' }, { signal: controller.signal }))
      .resolves.toEqual({ status: 'cancelled', details: null, providerFailures: [] })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('drops a provider result when the caller aborts while the request is pending', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tmdb', 'tvmaze', 'tvdb'],
    })
    let resolveRequest!: (value: string) => void
    const fetch = vi.spyOn(native, 'fetchMetadata').mockImplementation(() => new Promise(resolve => { resolveRequest = resolve }))
    const controller = new AbortController()
    const pending = resolveRichSeriesDetailsWithOutcome({ title: 'Fixture Series', year: 2020 }, { signal: controller.signal })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    controller.abort()
    resolveRequest(JSON.stringify({ results: [{
      id: 99,
      name: 'Fixture Series',
      first_air_date: '2020-01-01',
      poster_path: '/cancelled-series.jpg',
      backdrop_path: '/cancelled-series-wide.jpg',
    }] }))
    await expect(pending).resolves.toMatchObject({ status: 'cancelled', details: null, providerFailures: [] })
  })

  it('retires a rich-series response after TVmaze is disabled and re-enabled', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true, seriesProviderPriority: ['tvmaze'] })
    let resolveRequest!: (value: string) => void
    const fetch = vi.spyOn(native, 'fetchMetadata').mockImplementation(() => new Promise(resolve => { resolveRequest = resolve }))
    const pending = resolveRichSeriesDetails({ title: 'Fixture Show', year: 2020 })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: false, seriesProviderPriority: ['tvmaze'] })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true, seriesProviderPriority: ['tvmaze'] })
    resolveRequest(JSON.stringify([{ show: {
      id: 77,
      name: 'Fixture Show',
      premiered: '2020-01-01',
      image: { original: 'https://static.tvmaze.com/fixture.jpg' },
    } }]))
    await expect(pending).resolves.toBeNull()
  })

  it('surfaces a current TVmaze series failure only when no fallback returns a result', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      seriesProviderPriority: ['tvmaze'],
    })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(null)
    const failure = await searchSeriesMetadataWithTvmazeStatus('Fixture Show').catch((value: unknown) => value)
    expect(failure).toBeInstanceOf(TvmazeSeriesSearchError)
    expect(failure).toMatchObject({ tvmazeFailure: { provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed' } })
    expect(String(failure)).not.toContain('api.tvmaze.com')

    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true, seriesProviderPriority: ['tvmaze'] })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce('[]')
    await expect(searchSeriesMetadataWithTvmazeStatus('Fixture Show')).resolves.toEqual({ results: [], tvmazeFailure: null, retired: false })

    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tvmaze', 'tmdb', 'tvdb'],
    })
    vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('{"results":[]}')
    await expect(searchSeriesMetadataWithTvmazeStatus('Fixture Show')).rejects.toMatchObject({
      tvmazeFailure: { provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed' },
    })

    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, seriesProviderPriority: ['tvmaze'] })
    await expect(searchSeriesMetadataWithTvmazeStatus('Fixture Show')).resolves.toEqual({ results: [], tvmazeFailure: null, retired: false })
  })

  it('keeps TVDB-only aggregate failure distinct from successful empty and retired results', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvdbEnabled: true,
      tvdbApiKey: 'fixture-only-tvdb-series-key',
      seriesProviderPriority: ['tvdb'],
    })
    vi.spyOn(native, 'postMetadata').mockResolvedValue('{"data":{"token":"fixture-only-series-token"}}')
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(null)
    const failure = await searchSeriesMetadataWithTvmazeStatus('Fixture Series').catch((value: unknown) => value)
    expect(failure).toBeInstanceOf(MetadataSeriesSearchError)
    expect(failure).toMatchObject({
      providerFailures: [{ provider: 'tvdb', operation: 'searchSeries', code: 'request_failed' }],
    })
    expect(String(failure)).not.toContain('fixture-only-series-token')
    expect(String(failure)).not.toContain('thetvdb.com')

    fetch.mockResolvedValueOnce('{"data":[]}')
    await expect(searchSeriesMetadataWithTvmazeStatus('Fixture Series'))
      .resolves.toEqual({ results: [], tvmazeFailure: null, retired: false })

    let resolveRequest!: (value: string | null) => void
    fetch.mockImplementationOnce(() => new Promise(resolve => { resolveRequest = resolve }))
    const pending = searchSeriesMetadataWithTvmazeStatus('Fixture Series')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: false, seriesProviderPriority: ['tvdb'] })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvdbEnabled: true,
      tvdbApiKey: 'fixture-only-tvdb-series-key', seriesProviderPriority: ['tvdb'] })
    resolveRequest(null)
    await expect(pending).resolves.toEqual({ results: [], tvmazeFailure: null, retired: true })
  })

  it('retains both current TVmaze and TVDB failures when neither provider finds a result', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      tvdbEnabled: true,
      tvdbApiKey: 'fixture-only-tvdb-series-key',
      seriesProviderPriority: ['tvmaze', 'tvdb'],
    })
    vi.spyOn(native, 'postMetadata').mockResolvedValue('{"data":{"token":"fixture-only-series-token"}}')
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    const failure = await searchSeriesMetadataWithTvmazeStatus('Fixture Series').catch((value: unknown) => value)
    expect(failure).toBeInstanceOf(TvmazeSeriesSearchError)
    expect(failure).toMatchObject({
      tvmazeFailure: { provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed' },
      providerFailures: [
        { provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed' },
        { provider: 'tvdb', operation: 'searchSeries', code: 'request_failed' },
      ],
    })
  })

  it('returns successful series fallback results with partial TVmaze failure details', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tvmaze', 'tmdb', 'tvdb'],
    })
    vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify({ results: [{
        id: 21,
        name: 'Fixture Series',
        first_air_date: '2020-01-01',
        poster_path: '/fixture-poster.jpg',
        backdrop_path: '/fixture-backdrop.jpg',
      }] }))

    const outcome = await searchSeriesMetadataWithTvmazeStatus('Fixture Series', 2020)
    expect(outcome.results.some(result => result.provider === 'tmdb')).toBe(true)
    expect(outcome.tvmazeFailure).toEqual({ provider: 'tvmaze', operation: 'searchSeries', code: 'request_failed' })
  })

  it('retires TVmaze failure and fallback results after provider configuration changes', async () => {
    const config = {
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      seriesProviderPriority: ['tvmaze', 'tmdb', 'tvdb'] as Array<'tvmaze' | 'tmdb' | 'tvdb'>,
    }
    await saveMetadataConfig(config)
    let resolveTmdb!: (value: string) => void
    const fetch = vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(() => new Promise(resolve => { resolveTmdb = resolve }))
    const pending = searchSeriesMetadataWithTvmazeStatus('Fixture Show')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    await saveMetadataConfig({ ...config, tvmazeEnabled: false })
    await saveMetadataConfig(config)
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    resolveTmdb(JSON.stringify({ results: [{
      id: 23,
      name: 'Fixture Show',
      first_air_date: '2020-01-01',
      poster_path: '/stale-poster.jpg',
      backdrop_path: '/stale-backdrop.jpg',
    }] }))
    await expect(pending).resolves.toEqual({ results: [], tvmazeFailure: null, retired: true })
  })

  it('keeps existing series metadata callers on the legacy array contract after total failure', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true, seriesProviderPriority: ['tvmaze'] })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    await expect(searchSeriesMetadata('Fixture Show')).resolves.toEqual([])
  })

  it('keeps TMDB successful empty results distinct from request and payload failures', async () => {
    const fixtureKey = 'fixture-only-tmdb-key'
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: fixtureKey })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce('{"results":[]}')
    await expect(tmdbProvider.searchMovie('Fixture Film')).resolves.toEqual([])
    expect(getProviderHealth('tmdb').lastOk).toBe(true)

    fetch.mockResolvedValueOnce(null)
    const requestFailure = await tmdbProvider.searchMovie('Fixture Film').catch((value: unknown) => value)
    expect(requestFailure).toBeInstanceOf(MetadataProviderRequestError)
    expect(requestFailure).toMatchObject({
      provider: 'tmdb', operation: 'searchMovie', code: 'request_failed',
    })
    expect(String(requestFailure)).not.toContain(fixtureKey)
    expect(String(requestFailure)).not.toContain('api.themoviedb.org')

    for (const malformed of [
      '{"results":{}}',
      JSON.stringify({ results: [{ id: 0, title: 'Fixture Film' }] }),
      JSON.stringify({ results: [{ id: 7, title: 'Fixture Film', release_date: 2020 }] }),
      JSON.stringify({ results: [{ id: 7, title: 'Fixture Film', poster_path: { private: true } }] }),
    ]) {
      fetch.mockResolvedValueOnce(malformed)
      await expect(tmdbProvider.searchMovie('Fixture Film')).rejects.toMatchObject({
        provider: 'tmdb', operation: 'searchMovie', code: 'invalid_response',
      })
    }
  })

  it('keeps the movie metadata array contract when TMDB search fails', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-only-tmdb-key' })
    vi.spyOn(native, 'fetchMetadata').mockResolvedValue(null)
    await expect(searchMovieMetadata('Fixture Film')).resolves.toEqual([])
  })

  it('does not continue a retired movie query into a newly configured fallback after a typed failure', async () => {
    const config = {
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true, tmdbApiKey: 'fixture-tmdb',
      tvdbEnabled: true, tvdbApiKey: 'fixture-tvdb',
    }
    await saveMetadataConfig(config)
    const fallback = vi.spyOn(tvdbProvider, 'searchMovie').mockResolvedValueOnce([])
    let fail!: (error: Error) => void
    vi.spyOn(tmdbProvider, 'searchMovie').mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const held = searchMovieMetadata('Fixture')
    await saveMetadataConfig({ ...config, tvdbApiKey: 'fixture-new' })
    fail(new MetadataProviderRequestError('request_failed', { provider: 'tmdb', operation: 'searchMovie' }))
    await expect(held).resolves.toEqual([])
    expect(fallback).not.toHaveBeenCalled()
  })

  it('continues to an enabled TVDB provider when TMDB search fails', async () => {
    await saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'fixture-only-tmdb-key',
      tvdbEnabled: true,
      tvdbApiKey: 'fixture-only-tvdb-key',
      movieProviderPriority: ['tmdb', 'tvdb'],
    })
    vi.spyOn(native, 'postMetadata').mockResolvedValue('{"data":{"token":"fixture-only-token"}}')
    const fetch = vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify({ data: [{
        tvdb_id: '7', name: 'Fixture Film', year: '2020', image_url: 'https://example.invalid/fixture.jpg',
      }] }))

    const results = await searchMovieMetadata('Fixture Film', 2020)
    expect(results.map(result => result.provider)).toEqual(['tvdb'])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not publish a late TMDB failure after key retirement', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-old-key' })
    const fetch = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce('{"results":[]}')
    await expect(tmdbProvider.searchMovie('Fixture Film')).resolves.toEqual([])
    let rejectRequest!: (error: Error) => void
    fetch.mockImplementation(() => new Promise((_resolve, reject) => { rejectRequest = reject }))
    const priorCalls = fetch.mock.calls.length
    const pending = tmdbProvider.searchMovie('Fixture Film')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(priorCalls + 1))
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-new-key' })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-old-key' })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-old-key', language: 'fr-FR' })
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'fixture-old-key', preferHighResPosters: false })
    rejectRequest(new Error('fixture URL and response detail'))
    await expect(pending).resolves.toEqual([])
    expect(getProviderHealth('tmdb').lastError).toBeUndefined()
  })

  it('keeps provider person identity, same-name alternatives and legacy names without fabricated portrait URLs', async () => {
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tmdbEnabled:true,tmdbApiKey:'fixture-key'})
    const credits = {
      cast: [
        {id:1,name:'Same Name',profile_path:'/first.jpg'},
        {id:2,name:'Same Name',profile_path:'/second.png'},
        {id:3,name:'No portrait',profile_path:'//other.invalid/third.jpg'},
        {id:4,name:'Invalid query',profile_path:'/photo.jpg?redirect=x'},
        {name:'Legacy name',profile_path:'/unowned.jpg'},
      ],
      crew:[{id:5,name:'Director',job:'Director',profile_path:'/director.jpg'},
        {id:6,name:'Unrelated crew',job:'Producer',profile_path:'/producer.jpg'}],
    }
    const fetch=vi.spyOn(native,'fetchMetadata').mockResolvedValueOnce(JSON.stringify({id:55,title:'Owned Film',credits}))
      .mockResolvedValueOnce(JSON.stringify({id:56,name:'Owned Series',credits}))
      .mockResolvedValueOnce(JSON.stringify({id:99,title:'Wrong response',credits}))
    const movie=await tmdbProvider.getMovieDetails(55)
    const series=await tmdbProvider.getSeriesDetails(56)
    expect(movie?.cast).toEqual(['Same Name','Same Name','No portrait','Invalid query','Legacy name'])
    const people=[
      {provider:'tmdb',personId:5,name:'Director',role:'Director',portraitUrl:'https://image.tmdb.org/t/p/w185/director.jpg'},
      {provider:'tmdb',personId:1,name:'Same Name',role:'Cast',portraitUrl:'https://image.tmdb.org/t/p/w185/first.jpg'},
      {provider:'tmdb',personId:2,name:'Same Name',role:'Cast',portraitUrl:'https://image.tmdb.org/t/p/w185/second.png'},
      {provider:'tmdb',personId:3,name:'No portrait',role:'Cast'},
      {provider:'tmdb',personId:4,name:'Invalid query',role:'Cast'},
    ]
    expect(movie?.people).toEqual(people)
    expect(series?.people).toEqual(people)
    expect(await tmdbProvider.getMovieDetails(5)).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('uses only a TVmaze person image, validates exact hosts/paths and never substitutes character images', async () => {
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true})
    const medium='https://static.tvmaze.com/uploads/images/medium_portrait/2/20.jpg'
    const original='https://static.tvmaze.com/uploads/images/original_untouched/2/21.png'
    const cast=[
      {person:{id:10,name:'First Person',image:{original}},character:{image:{original:medium}}},
      {person:{id:11,name:'Second Person',image:{original:'https://other.invalid/portrait.png',medium}},character:{image:{original}}},
      {person:{id:12,name:'No Image'},character:{image:{original}}},
      {person:{name:'Legacy credit',image:{original}}},
    ]
    const fetch=vi.spyOn(native,'fetchMetadata').mockResolvedValueOnce(JSON.stringify({id:7,name:'Owned Series',_embedded:{cast}}))
      .mockResolvedValueOnce(JSON.stringify({id:8,name:'Wrong response',_embedded:{cast}}))
    const series=await tvmazeProvider.getSeriesDetails(7)
    expect(series?.cast).toEqual(['First Person','Second Person','No Image','Legacy credit'])
    expect(series?.people).toEqual([
      {provider:'tvmaze',personId:10,name:'First Person',role:'Cast',portraitUrl:original},
      {provider:'tvmaze',personId:11,name:'Second Person',role:'Cast',portraitUrl:medium},
      {provider:'tvmaze',personId:12,name:'No Image',role:'Cast'},
    ])
    expect(await tvmazeProvider.getSeriesDetails(9)).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    'http://image.tmdb.org/t/p/w185/photo.jpg',
    'https://image.tmdb.org.example/t/p/w185/photo.jpg',
    'https://image.tmdb.org:8443/t/p/w185/photo.jpg',
    'https://image.tmdb.org/t/p/w185/photo.jpg?x=1',
    'https://image.tmdb.org/t/p/w185/../photo.jpg',
    'https://image.tmdb.org/t/p/w185/photo.svg',
    'https://image.tmdb.org/t/p/w185/photo.jpg\n',
    'https://static.tvmaze.com/uploads/images/medium_portrait/2/20.jpg',
  ])('refuses a noncanonical or cross-provider cached TMDB portrait: %s', url => {
    expect(admitMetadataPersonPortraitUrl('tmdb', url)).toBeUndefined()
  })

  it('parses full movie details from TMDB payload when enabled', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tmdbEnabled: true,
      tmdbApiKey: 'valid-test-key-123',
    })

    const mockTmdbMovie = {
      id: 550,
      title: 'Fight Club',
      original_title: 'Fight Club',
      release_date: '1999-10-15',
      runtime: 139,
      overview: 'A ticking-time-bomb insomniac and a slippery soap salesman...',
      genres: [{ id: 18, name: 'Drama' }, { id: 53, name: 'Thriller' }],
      vote_average: 8.4,
      poster_path: '/poster.jpg',
      backdrop_path: '/backdrop.jpg',
      status: 'Released',
      credits: {
        cast: [{ name: 'Brad Pitt' }, { name: 'Edward Norton' }],
        crew: [{ job: 'Director', name: 'David Fincher' }],
      },
      external_ids: {
        imdb_id: 'tt0137523',
      },
    }

    const spy = vi.spyOn(native, 'fetchMetadata').mockResolvedValueOnce(JSON.stringify(mockTmdbMovie))

    const details = await tmdbProvider.getMovieDetails(550)
    expect(details).not.toBeNull()
    expect(details?.title).toBe('Fight Club')
    expect(details?.originalTitle).toBe('Fight Club')
    expect(details?.year).toBe(1999)
    expect(details?.runtime).toBe(139)
    expect(details?.director).toBe('David Fincher')
    expect(details?.genres).toEqual(['Drama', 'Thriller'])
    expect(details?.cast).toEqual(['Brad Pitt', 'Edward Norton'])
    expect(details?.imdbId).toBe('tt0137523')
    expect(details?.posterUrl).toBe('https://image.tmdb.org/t/p/w500/poster.jpg')
    expect(details?.backdropUrl).toBe('https://image.tmdb.org/t/p/w1280/backdrop.jpg')

    spy.mockRestore()
  })

  it('parses TV series details and episodes from TVmaze when enabled', async () => {
    saveMetadataConfig({
      ...DEFAULT_METADATA_CONFIG,
      tvmazeEnabled: true,
    })

    const mockShow = {
      id: 82,
      name: 'Game of Thrones',
      premiered: '2011-04-17',
      summary: '<p>Seven noble families fight for control of the mythical land of Westeros.</p>',
      genres: ['Drama', 'Adventure', 'Fantasy'],
      rating: { average: 9.3 },
      network: { name: 'HBO' },
      image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/1/498.jpg' },
      externals: { imdb: 'tt0944947', thetvdb: 121361 },
      _embedded: {
        cast: [{ person: { name: 'Peter Dinklage' } }, { person: { name: 'Emilia Clarke' } }],
      },
    }

    const mockEpisodes = [
      {
        id: 4952,
        season: 1,
        number: 1,
        name: 'Winter Is Coming',
        airdate: '2011-04-17',
        runtime: 62,
        summary: '<p>Lord Eddard Stark is asked by King Robert Baratheon...</p>',
        image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/1/499.jpg' },
      },
    ]

    const spy = vi.spyOn(native, 'fetchMetadata')
      .mockResolvedValueOnce(JSON.stringify(mockShow))
      .mockResolvedValueOnce(JSON.stringify(mockEpisodes))

    const showDetails = await tvmazeProvider.getSeriesDetails(82)
    expect(showDetails).not.toBeNull()
    expect(showDetails?.title).toBe('Game of Thrones')
    expect(showDetails?.year).toBe(2011)
    expect(showDetails?.network).toBe('HBO')
    expect(showDetails?.overview).toContain('Seven noble families fight')
    expect(showDetails?.cast).toEqual(['Peter Dinklage', 'Emilia Clarke'])
    expect(showDetails?.imdbId).toBe('tt0944947')

    const episodes = await tvmazeProvider.getSeriesEpisodes(82)
    expect(episodes).toHaveLength(1)
    expect(episodes[0]?.title).toBe('Winter Is Coming')
    expect(episodes[0]?.seasonNumber).toBe(1)
    expect(episodes[0]?.episodeNumber).toBe(1)
    expect(episodes[0]?.runtime).toBe(62)
    expect(episodes[0]?.stillUrl).toBe('https://static.tvmaze.com/uploads/images/original_untouched/1/499.jpg')

    spy.mockRestore()
  })

  it('keeps browser credentials in memory and clears them on reload', async () => {
    saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tmdbEnabled: true, tmdbApiKey: 'browser-only-key' })
    expect(localStorage.getItem('kinora.metadataConfig.v1')).not.toContain('browser-only-key')
    expect(loadMetadataConfig().tmdbApiKey).toBe('browser-only-key')
    await clearMetadataCredentials()
    expect(loadMetadataConfig().tmdbApiKey).toBe('')
  })

  it('keeps browser legacy credentials for recovery and removes unknown stored fields', async () => {
    localStorage.setItem('kinora.metadataConfig.v1', JSON.stringify({
      tmdbEnabled: true,
      tmdbApiKey: 'legacy-browser-key',
      tvmazeEnabled: true,
      unexpectedCredential: 'also-sensitive',
    }))
    await hydrateMetadataCredentialsFromVault()
    const config = loadMetadataConfig()
    expect(config.tmdbApiKey).toBe('legacy-browser-key')
    expect(config.tmdbEnabled).toBe(true)
    const stored = localStorage.getItem('kinora.metadataConfig.v1') || ''
    expect(stored).toContain('legacy-browser-key')
    expect(stored).not.toContain('unexpectedCredential')
    expect(getMetadataCredentialSaveStatus()).toBe('failed')
  })

  it('removes unknown legacy fields when no known provider key is present', async () => {
    localStorage.setItem('kinora.metadataConfig.v1', JSON.stringify({
      tvmazeEnabled: true,
      unexpectedCredential: 'unknown-secret',
    }))

    await hydrateMetadataCredentialsFromVault()

    const stored = localStorage.getItem('kinora.metadataConfig.v1') || ''
    expect(stored).toContain('"tvmazeEnabled":true')
    expect(stored).not.toContain('unknown-secret')
    expect(stored).not.toContain('unexpectedCredential')
  })

  it('keeps legacy credentials intact and reports failure when native vault migration fails', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMetadataCredentialsVault').mockResolvedValue(null)
    vi.spyOn(native, 'saveMetadataCredentialsVault').mockResolvedValue(false)
    localStorage.setItem('kinora.metadataConfig.v1', JSON.stringify({
      tmdbEnabled: true,
      tmdbApiKey: 'legacy-key',
      tvdbEnabled: true,
      tvdbApiKey: 'legacy-tvdb-key',
      tvdbPin: 'legacy-pin',
      unexpectedCredential: 'unknown-secret',
    }))

    await hydrateMetadataCredentialsFromVault()

    const stored = localStorage.getItem('kinora.metadataConfig.v1') || ''
    expect(stored).toContain('legacy-key')
    expect(stored).toContain('legacy-tvdb-key')
    expect(stored).toContain('legacy-pin')
    expect(stored).toContain('unknown-secret')
    expect(getMetadataCredentialSaveStatus()).toBe('failed')
    expect(loadMetadataConfig()).toMatchObject({
      tmdbApiKey: 'legacy-key',
      tvdbApiKey: 'legacy-tvdb-key',
      tvdbPin: 'legacy-pin',
    })
    vi.restoreAllMocks()
  })

  it('scrubs metadata secrets only after the native vault write succeeds', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMetadataCredentialsVault').mockResolvedValue(null)
    vi.spyOn(native, 'saveMetadataCredentialsVault').mockResolvedValue(true)
    localStorage.setItem('kinora.metadataConfig.v1', JSON.stringify({ tmdbEnabled: true, tmdbApiKey: 'migrated-key' }))

    await hydrateMetadataCredentialsFromVault()

    expect(getMetadataCredentialSaveStatus()).toBe('encrypted')
    expect(loadMetadataConfig().tmdbApiKey).toBe('migrated-key')
    expect(localStorage.getItem('kinora.metadataConfig.v1')).not.toContain('migrated-key')
  })

  it('does not scrub metadata secrets when verified native vault persistence fails', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMetadataCredentialsVault').mockResolvedValue(null)
    vi.spyOn(native, 'saveMetadataCredentialsVault').mockResolvedValue(false)
    const legacy = JSON.stringify({ tmdbEnabled: true, tmdbApiKey: 'still-recoverable-key' })
    localStorage.setItem('kinora.metadataConfig.v1', legacy)

    await hydrateMetadataCredentialsFromVault()

    expect(localStorage.getItem('kinora.metadataConfig.v1')).toBe(legacy)
    expect(getMetadataCredentialSaveStatus()).toBe('failed')
    expect(loadMetadataConfig().tmdbApiKey).toBe('still-recoverable-key')

    vi.resetModules()
    const restartedNative = await import('../lib/native')
    vi.spyOn(restartedNative, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(restartedNative, 'loadMetadataCredentialsVault').mockResolvedValue({
      tmdbApiKey: '', tvdbApiKey: '', tvdbPin: '', opensubtitlesApiKey: '', traktProfiles: {},
    })
    vi.spyOn(restartedNative, 'saveMetadataCredentialsVault').mockResolvedValue(true)
    const restartedProviders = await import('./metadataProviders')
    await restartedProviders.hydrateMetadataCredentialsFromVault()
    expect(restartedProviders.getMetadataCredentialSaveStatus()).toBe('encrypted')
    expect(localStorage.getItem('kinora.metadataConfig.v1')).not.toContain('still-recoverable-key')
  })
})
