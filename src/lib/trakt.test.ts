// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  loadTraktConfig,
  hydrateTraktConfig,
  getTraktCredentialStatus,
  saveTraktConfig,
  saveTraktCredentials,
  clearTraktTokens,
  requestDeviceCode,
  pollDeviceToken,
  scrobbleMedia,
  canonicalTraktScrobble,
  fetchWatchedMovies,
  fetchWatchedShows,
  performTraktSync,
  collectTraktLocalWatched,
  TRAKT_STORAGE_KEY,
} from './trakt'
import * as nativeModule from './native'

vi.mock('./native', () => ({
  fetchTrakt: vi.fn(),
  isTauri: vi.fn(() => false),
  loadTraktCredentialsVault: vi.fn(async () => null),
  saveTraktCredentialsVault: vi.fn(async () => true),
  clearTraktCredentialsVault: vi.fn(async () => true),
}))

describe('trakt', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.mocked(nativeModule.isTauri).mockReturnValue(false)
    vi.mocked(nativeModule.loadTraktCredentialsVault).mockResolvedValue(null)
    vi.mocked(nativeModule.saveTraktCredentialsVault).mockResolvedValue(true)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValue(true)
  })

  it('loads default configuration when empty with no hardcoded client ID', () => {
    const config = loadTraktConfig()
    expect(config.enabled).toBe(false)
    expect(config.autoScrobble).toBe(true)
    expect(config.clientId).toBe('')
    expect(config.accessToken).toBe('')
  })

  it('rejects device authorization when no user-supplied client ID is configured', async () => {
    await expect(requestDeviceCode()).rejects.toThrow(/Client ID is required/i)
  })

  it('saves configuration in memory and clears credentials safely', async () => {
    saveTraktConfig({
      enabled: true,
      accessToken: 'test-token-123',
      user: { username: 'testuser', name: 'Test User' },
    })

    let current = loadTraktConfig()
    expect(current.enabled).toBe(true)
    expect(current.accessToken).toBe('test-token-123')
    expect(current.user?.username).toBe('testuser')

    await clearTraktTokens()
    current = loadTraktConfig()
    expect(current.enabled).toBe(false)
    expect(current.accessToken).toBe('')
    expect(current.user).toBeNull()
  })

  it('never serializes Trakt tokens or client secrets into localStorage', () => {
    saveTraktConfig({
      enabled: true,
      clientSecret: 'client-secret-value',
      accessToken: 'private-access-token',
      refreshToken: 'private-refresh-token',
    })

    const persisted = JSON.stringify(Object.fromEntries(Object.entries(localStorage)))
    expect(persisted).not.toContain('client-secret-value')
    expect(persisted).not.toContain('private-access-token')
    expect(persisted).not.toContain('private-refresh-token')
    expect(loadTraktConfig().accessToken).toBe('private-access-token')
  })

  it('keeps browser legacy credentials recoverable because no secure vault is available', async () => {
    localStorage.setItem(TRAKT_STORAGE_KEY, JSON.stringify({
      enabled: true,
      clientId: 'legacy-client',
      clientSecret: 'legacy-client-secret',
      accessToken: 'legacy-access-token',
      refreshToken: 'legacy-refresh-token',
      expiresAt: 10,
    }))

    const config = await hydrateTraktConfig('default')

    expect(config.accessToken).toBe('legacy-access-token')
    expect(getTraktCredentialStatus('default')).toBe('failed')
    expect(localStorage.getItem(TRAKT_STORAGE_KEY)).toContain('legacy-access-token')
  })

  it('keeps settings and tokens isolated per profile', () => {
    saveTraktConfig({ enabled: true, accessToken: 'profile-one-token' }, 'profile-1')
    saveTraktConfig({ enabled: false }, 'profile-2')

    expect(loadTraktConfig('profile-1').accessToken).toBe('profile-one-token')
    expect(loadTraktConfig('profile-2').accessToken).toBe('')
    expect(localStorage.getItem('kinora.trakt_config.v2.profile-1')).toContain('"enabled":true')
    expect(localStorage.getItem('kinora.trakt_config.v2.profile-1')).not.toContain('profile-one-token')
  })

  it('does not retain a newly paired token in memory when native vault persistence fails', async () => {
    await clearTraktTokens('default')
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    vi.mocked(nativeModule.saveTraktCredentialsVault).mockResolvedValue(false)

    const saved = await saveTraktCredentials('default', {
      clientSecret: '',
      accessToken: 'must-not-be-used',
      refreshToken: '',
      expiresAt: Date.now() + 60_000,
    })

    expect(saved).toBe(false)
    expect(loadTraktConfig().accessToken).toBe('')
    expect(getTraktCredentialStatus()).toBe('failed')
    expect(JSON.stringify(Object.fromEntries(Object.entries(localStorage)))).not.toContain('must-not-be-used')
  })

  it('preserves native legacy credentials on vault failure and safely retries migration', async () => {
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    vi.mocked(nativeModule.loadTraktCredentialsVault).mockResolvedValue(null)
    vi.mocked(nativeModule.saveTraktCredentialsVault).mockResolvedValueOnce(false).mockResolvedValue(true)
    localStorage.setItem('kinora.trakt_config.v2.migration-failure', JSON.stringify({
      enabled: true,
      clientId: 'legacy-client',
      accessToken: 'recoverable-access-token',
      refreshToken: 'recoverable-refresh-token',
      expiresAt: 10,
    }))

    await hydrateTraktConfig('migration-failure')
    expect(getTraktCredentialStatus('migration-failure')).toBe('failed')
    expect(localStorage.getItem('kinora.trakt_config.v2.migration-failure')).toContain('recoverable-access-token')

    vi.resetModules()
    const restartedNative = await import('./native')
    vi.mocked(restartedNative.isTauri).mockReturnValue(true)
    vi.mocked(restartedNative.loadTraktCredentialsVault).mockResolvedValue(null)
    vi.mocked(restartedNative.saveTraktCredentialsVault).mockResolvedValue(true)
    const restartedTrakt = await import('./trakt')
    await restartedTrakt.hydrateTraktConfig('migration-failure')
    expect(restartedTrakt.getTraktCredentialStatus('migration-failure')).toBe('encrypted')
    expect(localStorage.getItem('kinora.trakt_config.v2.migration-failure')).not.toContain('recoverable-access-token')
  })

  it('does not acknowledge saved config or disconnect when preference storage refuses', async () => {
    const profile = 'credential-refusal-owner'
    await saveTraktCredentials(profile,{clientSecret:'',accessToken:'valid',refreshToken:'',expiresAt:0})
    const original = localStorage.setItem.bind(localStorage)
    const key = 'kinora.trakt_config.v2.'+profile
    const write = vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{
      if(name===key) throw new Error('storage refused')
      original(name,value)
    })
    try {
      const refused = saveTraktConfig({enabled:true,clientId:'client'},profile)
      expect(refused.enabled).toBe(false)
      expect(getTraktCredentialStatus(profile)).toBe('failed')
    } finally {write.mockRestore()}
    await saveTraktCredentials(profile,{clientSecret:'',accessToken:'valid',refreshToken:'',expiresAt:0})
    saveTraktConfig({enabled:true,clientId:'client',lastSyncAt:'2026-11-20T12:00:00Z'},profile)
    const refuseDeletePrefs = vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{
      if(name===key) throw new Error('storage refused')
      original(name,value)
    })
    try {
      await expect(clearTraktTokens(profile)).rejects.toThrow(/preferences/)
      expect(loadTraktConfig(profile).accessToken).toBe('')
      expect(getTraktCredentialStatus(profile)).toBe('failed')
    } finally {refuseDeletePrefs.mockRestore()}
    await expect(clearTraktTokens(profile)).resolves.toMatchObject({enabled:false,accessToken:''})
    expect(loadTraktConfig(profile).lastSyncAt).toBeUndefined()
  })

  it('durably disables and removes default legacy plaintext before clearing the vault', async () => {
    await clearTraktTokens('default')
    // An older installation may only have the v1 key.
    localStorage.removeItem('kinora.trakt_config.v2.default')
    localStorage.setItem(TRAKT_STORAGE_KEY, JSON.stringify({ enabled: true, clientId: 'fixture-client',
      accessToken: 'fixture-legacy', refreshToken: 'fixture-legacy-refresh', autoScrobble: false }))
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockImplementationOnce(async profile => {
      expect(profile).toBe('default')
      expect(localStorage.getItem(TRAKT_STORAGE_KEY)).toBeNull()
      const recorded = JSON.parse(localStorage.getItem('kinora.trakt_config.v2.default')!)
      expect(recorded).toMatchObject({ enabled: false, disconnectPending: true, clientId: 'fixture-client', autoScrobble: false })
      expect(JSON.stringify(recorded)).not.toContain('fixture-legacy')
      return true
    })
    await expect(clearTraktTokens('default')).resolves.toMatchObject({ enabled: false, accessToken: '', autoScrobble: false })
    expect(localStorage.getItem(TRAKT_STORAGE_KEY)).toBeNull()
    expect(JSON.parse(localStorage.getItem('kinora.trakt_config.v2.default')!)).not.toHaveProperty('disconnectPending')
    vi.mocked(nativeModule.loadTraktCredentialsVault).mockResolvedValueOnce(null)
    await expect(hydrateTraktConfig('default')).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(nativeModule.saveTraktCredentialsVault).not.toHaveBeenCalled()
  })

  it('does not clear the vault when legacy removal or the disabled preference write is refused', async () => {
    await clearTraktTokens('default')
    const key = 'kinora.trakt_config.v2.default'
    localStorage.removeItem(key)
    localStorage.setItem(TRAKT_STORAGE_KEY, JSON.stringify({ enabled: true, clientId: 'fixture-client', accessToken: 'fixture-legacy' }))
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    const originalSet = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name === key) throw new Error('refused')
      originalSet(name, value)
    })
    try {
      await expect(clearTraktTokens('default')).rejects.toThrow(/preferences/)
      expect(nativeModule.clearTraktCredentialsVault).not.toHaveBeenCalled()
      expect(localStorage.getItem(TRAKT_STORAGE_KEY)).toContain('fixture-legacy')
      expect(loadTraktConfig('default')).toMatchObject({ enabled: false, accessToken: '' })
      expect(getTraktCredentialStatus('default')).toBe('failed')
    } finally { write.mockRestore() }
    const originalRemove = localStorage.removeItem.bind(localStorage)
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(name => {
      if (name === TRAKT_STORAGE_KEY) throw new Error('refused')
      originalRemove(name)
    })
    try {
      await expect(clearTraktTokens('default')).rejects.toThrow(/Legacy/)
      expect(nativeModule.clearTraktCredentialsVault).not.toHaveBeenCalled()
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ enabled: false, disconnectPending: true })
      expect(await saveTraktCredentials('default', { clientSecret: '', accessToken: 'refused', refreshToken: '', expiresAt: 0 })).toBe(false)
    } finally { remove.mockRestore() }
    await expect(clearTraktTokens('default')).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(nativeModule.clearTraktCredentialsVault).toHaveBeenCalledTimes(1)
  })

  it('persists a failed-clear fence across module restart and retries without rehydrating old tokens', async () => {
    const profile = 'disconnect-restart-owner'
    const key = 'kinora.trakt_config.v2.' + profile
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    await saveTraktCredentials(profile, { clientSecret: '', accessToken: 'fixture-owner', refreshToken: '', expiresAt: 0 })
    saveTraktConfig({ enabled: true, clientId: 'fixture-client' }, profile)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValueOnce(false)
    await expect(clearTraktTokens(profile)).rejects.toThrow(/saved Trakt credentials/)
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ enabled: false, disconnectPending: true })
    vi.resetModules()
    const restartedNative = await import('./native')
    const restartedTrakt = await import('./trakt')
    vi.mocked(restartedNative.isTauri).mockReturnValue(true)
    vi.mocked(restartedNative.loadTraktCredentialsVault).mockClear()
    vi.mocked(restartedNative.loadTraktCredentialsVault).mockResolvedValue({ clientSecret: '', accessToken: 'fixture-owner', refreshToken: '', expiresAt: 0 })
    vi.mocked(restartedNative.clearTraktCredentialsVault).mockResolvedValue(true)
    await expect(restartedTrakt.hydrateTraktConfig(profile)).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(restartedNative.loadTraktCredentialsVault).not.toHaveBeenCalled()
    expect(restartedTrakt.getTraktCredentialStatus(profile)).toBe('failed')
    await expect(restartedTrakt.clearTraktTokens(profile)).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(JSON.parse(localStorage.getItem(key)!)).not.toHaveProperty('disconnectPending')
  })

  it('waits for an admitted legacy migration and rejects a stale credential save before clearing', async () => {
    const profile = 'disconnect-race-owner'
    localStorage.setItem('kinora.trakt_config.v2.' + profile, JSON.stringify({ enabled: true,
      clientId: 'fixture-client', accessToken: 'fixture-legacy' }))
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    let finishMigration!: (saved: boolean) => void
    vi.mocked(nativeModule.saveTraktCredentialsVault).mockImplementationOnce(() => new Promise(resolve => { finishMigration = resolve }))
    const hydrate = hydrateTraktConfig(profile)
    await Promise.resolve()
    expect(nativeModule.saveTraktCredentialsVault).toHaveBeenCalledTimes(1)
    const clear = clearTraktTokens(profile)
    expect(loadTraktConfig(profile)).toMatchObject({ enabled: false, accessToken: '' })
    expect(await saveTraktCredentials(profile, { clientSecret: '', accessToken: 'must-not-save', refreshToken: '', expiresAt: 0 })).toBe(false)
    expect(nativeModule.clearTraktCredentialsVault).not.toHaveBeenCalled()
    finishMigration(true)
    await expect(hydrate).resolves.toMatchObject({ enabled: false, accessToken: '' })
    await expect(clear).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(nativeModule.clearTraktCredentialsVault).toHaveBeenCalledTimes(1)
    expect(vi.mocked(nativeModule.clearTraktCredentialsVault).mock.invocationCallOrder[0])
      .toBeGreaterThan(vi.mocked(nativeModule.saveTraktCredentialsVault).mock.invocationCallOrder[0]!)
    expect(loadTraktConfig(profile).accessToken).toBe('')
  })

  it('clears after a pending native credential save, without publishing that stale pairing', async () => {
    const profile = 'disconnect-save-owner'
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    let finishSave!: (saved: boolean) => void
    vi.mocked(nativeModule.saveTraktCredentialsVault).mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve }))
    const save = saveTraktCredentials(profile, { clientSecret: '', accessToken: 'fixture-owner', refreshToken: '', expiresAt: 0 })
    const firstClear = clearTraktTokens(profile)
    const duplicateClear = clearTraktTokens(profile)
    expect(nativeModule.clearTraktCredentialsVault).not.toHaveBeenCalled()
    finishSave(true)
    await expect(save).resolves.toBe(false)
    await expect(firstClear).resolves.toMatchObject({ enabled: false, accessToken: '' })
    await expect(duplicateClear).resolves.toMatchObject({ enabled: false, accessToken: '' })
    expect(nativeModule.clearTraktCredentialsVault).toHaveBeenCalledTimes(1)
    expect(getTraktCredentialStatus(profile)).toBe('not_configured')
  })

  it('requests device authorization code', async () => {
    vi.mocked(nativeModule.fetchTrakt).mockResolvedValue(
      JSON.stringify({
        device_code: 'dev-123',
        user_code: 'ABCD-1234',
        verification_url: 'https://auth.trakt.tv/activate',
        expires_in: 600,
        interval: 5,
      })
    )

    const code = await requestDeviceCode('test-client-id')
    expect(code.deviceCode).toBe('dev-123')
    expect(code.userCode).toBe('ABCD-1234')
    expect(code.verificationUrl).toBe('https://auth.trakt.tv/activate')
    expect(nativeModule.fetchTrakt).toHaveBeenCalledWith('https://auth.trakt.tv/oauth/device/code', 'POST', 'test-client-id', null, expect.any(String))
  })

  it('polls device token endpoint with success and pending cases', async () => {
    // 1. Success
    vi.mocked(nativeModule.fetchTrakt).mockResolvedValueOnce(
      JSON.stringify({
        access_token: 'acc-token-456',
        refresh_token: 'ref-token-789',
        expires_in: 7776000,
      })
    )

    const resSuccess = await pollDeviceToken('dev-123', 'client-id')
    expect(resSuccess.status).toBe('success')
    if (resSuccess.status === 'success') {
      expect(resSuccess.accessToken).toBe('acc-token-456')
    }

    // 2. Pending (400)
    vi.mocked(nativeModule.fetchTrakt).mockRejectedValueOnce(new Error('HTTP 400 Bad Request'))
    const resPending = await pollDeviceToken('dev-123', 'client-id')
    expect(resPending.status).toBe('pending')

    // 3. Already used (409), explicitly denied (418)
    vi.mocked(nativeModule.fetchTrakt).mockRejectedValueOnce(new Error('HTTP 409 Conflict'))
    expect((await pollDeviceToken('dev-123', 'client-id')).status).toBe('error')
    vi.mocked(nativeModule.fetchTrakt).mockRejectedValueOnce(new Error('HTTP 418'))
    expect((await pollDeviceToken('dev-123', 'client-id')).status).toBe('denied')
  })

  it('scrobbles media progress with bounded range', async () => {
    await saveTraktCredentials('default',{clientSecret:'',accessToken:'valid-token',refreshToken:'',expiresAt:0})
    saveTraktConfig({
      enabled: true,
      autoScrobble: true,
      clientId: 'fixture-client',
      accessToken: 'valid-token',
    })

    vi.mocked(nativeModule.fetchTrakt).mockResolvedValue(JSON.stringify({ id: 100, action:'start' }))

    const res = await scrobbleMedia('start', {
      movie: { title: 'Dune Part Two', year: 2024, ids:{imdb:'tt15239678'} },
      progress: 55.44,
    })

    expect(res).toBe(true)
    expect(nativeModule.fetchTrakt).toHaveBeenCalledWith(
      'https://api.trakt.tv/scrobble/start',
      'POST',
      expect.any(String),
      'valid-token',
      expect.stringContaining('"progress":55.4')
    )
  })

  it('rejects guessed or stale scrobble identity and unconfirmed receipts', async () => {
    const profile = 'scrobble-owner'
    saveTraktConfig({enabled:true,autoScrobble:true,clientId:'client',accessToken:'token'},profile)
    expect(canonicalTraktScrobble('movie:xt:source:123',50)).toBeNull()
    const canonical = canonicalTraktScrobble('movie:sintel',50)!
    expect(canonical.movie?.ids?.imdb).toBe('tt1727587')
    const request = vi.mocked(nativeModule.fetchTrakt).mockReset().mockResolvedValue('{}')
    expect(await scrobbleMedia('start',{movie:{title:'Sintel'},progress:50},profile)).toBe(false)
    expect(await scrobbleMedia('start',canonical,profile,()=>false)).toBe(false)
    expect(request).not.toHaveBeenCalled()
    expect(await scrobbleMedia('start',canonical,profile)).toBe(false)
  })

  it('does not mark a refused history sync complete or export after either read fails', async () => {
    const profile = 'history-refusal-owner'
    const prior = '2026-12-01T00:00:00.000Z'
    saveTraktConfig({ enabled: true, clientId: 'fixture-client', accessToken: 'fixture-token', lastSyncAt: prior }, profile)
    const read = vi.mocked(nativeModule.fetchTrakt).mockReset().mockImplementation(async (url) => {
      if (url.endsWith('/movies')) throw new Error('Authored provider refused')
      if (url.endsWith('/shows')) return '[]'
      return '{}'
    })
    const save = vi.fn()
    await expect(performTraktSync(save, [{ ref: 'movie:tmdb:12', kind: 'movie', tmdbId: 12, watchedAt:'2026-11-20T12:00:00Z' }], profile)).rejects.toThrow()
    expect(save).not.toHaveBeenCalled()
    expect(read.mock.calls.every(([url]) => url.includes('/sync/watched/'))).toBe(true)
    expect(loadTraktConfig(profile).lastSyncAt).toBe(prior)
  })

  it.each(['{}', '{"added":{"movies":0,"episodes":0}}', '{"added":{"movies":1,"episodes":0},"not_found":{"movies":[{}]}}'])('rejects incomplete provider write %s without importing or advancing timestamp', async (ack) => {
    const profile = 'write-' + ack
    const prior = '2026-12-01T00:00:00.000Z'
    saveTraktConfig({ enabled: true, clientId: 'client', accessToken: 'token', lastSyncAt: prior }, profile)
    vi.mocked(nativeModule.fetchTrakt).mockReset()
      .mockResolvedValueOnce('[]').mockResolvedValueOnce('[]').mockResolvedValueOnce(ack)
    const imports = vi.fn(() => true)
    await expect(performTraktSync(() => {}, [{ref:'movie:tmdb:12', kind:'movie',tmdbId:12,watchedAt:'2026-11-20T12:00:00Z'}], profile, {commitImports:imports})).rejects.toThrow()
    expect(imports).not.toHaveBeenCalled()
    expect(loadTraktConfig(profile).lastSyncAt).toBe(prior)
  })

  it('rejects malformed history instead of manufacturing titles, dates, or a successful empty result', async () => {
    vi.mocked(nativeModule.fetchTrakt).mockReset().mockResolvedValueOnce('{}')
      .mockResolvedValueOnce(JSON.stringify([{plays:1,movie:{title:'No timestamp'}}]))
      .mockResolvedValueOnce(JSON.stringify([{plays:1,last_watched_at:'2026-11-21T18:00:00Z',show:{title:'Broken'}}]))
    await expect(fetchWatchedMovies('token','client')).rejects.toThrow()
    await expect(fetchWatchedMovies('token','client')).rejects.toThrow()
    await expect(fetchWatchedShows('token','client')).rejects.toThrow()
  })

  it('does not advance timestamp if the local checked import refuses', async () => {
    const profile = 'refused-persistence'
    const prior = '2026-12-01T00:00:00.000Z'
    saveTraktConfig({ enabled:true,clientId:'client',accessToken:'token',lastSyncAt:prior },profile)
    vi.mocked(nativeModule.fetchTrakt).mockReset().mockResolvedValue('[]')
    await expect(performTraktSync(() => {}, [], profile, {commitImports: () => false})).rejects.toThrow()
    expect(loadTraktConfig(profile).lastSyncAt).toBe(prior)
  })

  it('rejects a stale profile after reads before export or import', async () => {
    const profile = 'stale-owner'
    const prior = '2026-12-01T00:00:00.000Z'
    saveTraktConfig({enabled:true,clientId:'client',accessToken:'token',lastSyncAt:prior},profile)
    let current = true
    const read = vi.mocked(nativeModule.fetchTrakt).mockReset().mockImplementation(async () => {current = false; return '[]'})
    const imports = vi.fn(() => true)
    await expect(performTraktSync(() => {}, [{ref:'movie:tmdb:12',kind:'movie',tmdbId:12,watchedAt:'2026-11-20T12:00:00Z'}],profile,{isCurrent:()=>current,commitImports:imports})).rejects.toThrow()
    expect(imports).not.toHaveBeenCalled()
    expect(read.mock.calls.every(([url]) => url.includes('/sync/watched/'))).toBe(true)
    expect(loadTraktConfig(profile).lastSyncAt).toBe(prior)
  })

  it('does not request expired credentials, but genuine empty history can complete', async () => {
    const profile = 'empty-owner'
    const prior = '2026-12-01T00:00:00.000Z'
    saveTraktConfig({enabled:true,clientId:'client',accessToken:'token',expiresAt:1,lastSyncAt:prior},profile)
    const read = vi.mocked(nativeModule.fetchTrakt).mockReset().mockResolvedValue('[]')
    await expect(performTraktSync(() => {}, [],profile)).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
    saveTraktConfig({expiresAt:0},profile)
    const commit = vi.fn(() => true)
    const result = await performTraktSync(() => {},[],profile,{commitImports:commit})
    expect(commit).toHaveBeenCalledWith([])
    expect(result).toMatchObject({moviesImported:0,episodesImported:0,moviesExported:0,episodesExported:0})
    expect(loadTraktConfig(profile).lastSyncAt).toBe(result.timestamp)
  })

  it('serializes per-profile sync and does not turn undated local membership into a new viewing event', async () => {
    const profile = 'single-flight'
    saveTraktConfig({enabled:true,clientId:'client',accessToken:'token'},profile)
    let release!: (value: string) => void
    const read = vi.mocked(nativeModule.fetchTrakt).mockReset()
      .mockImplementationOnce(() => new Promise(resolve => {release = resolve})).mockResolvedValue('[]')
    const first = performTraktSync(()=>{},[{ref:'movie:sintel',kind:'movie',imdbId:'tt1727587'}],profile)
    await expect(performTraktSync(()=>{},[],profile)).rejects.toThrow(/already running/)
    await vi.waitFor(()=>expect(release).toBeTypeOf('function'))
    release('[]')
    await expect(first).resolves.toMatchObject({moviesExported:0,unmatchedLocal:1})
    expect(read.mock.calls.every(call=>call[1]==='GET')).toBe(true)
  })

  it('rejects forged device responses and absent expiry', async () => {
    vi.mocked(nativeModule.fetchTrakt).mockReset()
      .mockResolvedValueOnce(JSON.stringify({device_code:'fixture',user_code:'CODE',verification_url:'https://evil.invalid/activate',expires_in:600,interval:5}))
      .mockResolvedValueOnce(JSON.stringify({access_token:'fixture'}))
    await expect(requestDeviceCode('client')).rejects.toThrow()
    await expect(pollDeviceToken('device','client')).resolves.toMatchObject({status:'error'})
  })

  it('matches actual catalogue identity instead of titles or synthetic refs, and keeps unmatched counts', async () => {
    const profile = 'catalogue-identity'
    saveTraktConfig({enabled:true,clientId:'client',accessToken:'token'},profile)
    const timestamp = '2026-11-21T18:00:00Z'
    vi.mocked(nativeModule.fetchTrakt).mockReset()
      .mockResolvedValueOnce(JSON.stringify([
        {plays:1,last_watched_at:timestamp,movie:{title:'Sintel',ids:{imdb:'tt1727587'}}},
        {plays:1,last_watched_at:timestamp,movie:{title:'Sintel',ids:{imdb:'tt9999999'}}},
      ]))
      .mockResolvedValueOnce(JSON.stringify([{plays:1,last_watched_at:timestamp,show:{title:'Unknown'},seasons:[{number:0,episodes:[{number:1,plays:1,last_watched_at:timestamp}]}]}]))
    const commit = vi.fn(() => true)
    const local = collectTraktLocalWatched(['movie:sintel','movie:tmdb:9999'],[{ref:'movie:sintel',at:Date.parse(timestamp)}])
    expect(local).toMatchObject({unmatchedLocal:1,items:[{ref:'movie:sintel',imdbId:'tt1727587',watchedAt:timestamp.replace('Z','.000Z')}]})
    const result = await performTraktSync(()=>{},local.items,profile,{unmatchedLocal:local.unmatchedLocal,commitImports:commit})
    expect(commit).toHaveBeenCalledWith([{ref:'movie:sintel',title:'Sintel',timestamp:Date.parse(timestamp)}])
    expect(result).toMatchObject({moviesImported:1,episodesImported:0,unmatchedMovies:1,unmatchedEpisodes:1,unmatchedLocal:1,moviesExported:0})
    expect(loadTraktConfig(profile).lastSyncUnmatched).toEqual({movies:1,episodes:1,local:1})
  })

  it('fetches watched movies and television shows', async () => {
    vi.mocked(nativeModule.fetchTrakt)
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            plays: 2,
            last_watched_at: '2026-11-20T12:00:00Z',
            movie: { title: 'Oppenheimer', year: 2023, ids: { tmdb: 872585 } },
          },
        ])
      )
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            plays: 1,
            last_watched_at: '2026-11-21T18:00:00Z',
            show: { title: 'Severance', year: 2022 },
            seasons: [
              {
                number: 1,
                episodes: [{ number: 1, plays: 1, last_watched_at: '2026-11-21T18:00:00Z' }],
              },
            ],
          },
        ])
      )

    const movies = await fetchWatchedMovies('token', 'client')
    expect(movies.length).toBe(1)
    expect(movies[0]?.movie.title).toBe('Oppenheimer')

    const shows = await fetchWatchedShows('token', 'client')
    expect(shows.length).toBe(1)
    expect(shows[0]?.seasons[0]?.episodes.length).toBe(1)
  })

  it('performs full two-way synchronization and notifies import callback', async () => {
    await saveTraktCredentials('default', {clientSecret:'',accessToken:'valid-token',refreshToken:'',expiresAt:0})
    saveTraktConfig({
      enabled: true,
      clientId: 'fixture-client',
      accessToken: 'valid-token',
    })

    vi.mocked(nativeModule.fetchTrakt)
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            plays: 1,
            last_watched_at: '2026-11-20T12:00:00Z',
            movie: { title: 'Inception', year: 2010, ids: { tmdb: 27205 } },
          },
        ])
      )
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            plays: 1,
            last_watched_at: '2026-11-21T18:00:00Z',
            show: { title: 'Slow Horses', year: 2022, ids:{imdb:'tt5875444'} },
            seasons: [
              {
                number: 1,
                episodes: [{ number: 1, plays: 1, last_watched_at: '2026-11-21T18:00:00Z' }],
              },
            ],
          },
        ])
      )

    const importedRefs: string[] = []
    const summary = await performTraktSync((ref) => {
      importedRefs.push(ref)
    }, [], 'default', {identities:[
      {ref:'movie:fixture-inception',kind:'movie',tmdbId:27205},
      {ref:'episode:fixture-series/fixture-1',kind:'episode',showImdbId:'tt5875444',season:1,episode:1},
    ]})

    expect(summary.moviesImported).toBe(1)
    expect(summary.episodesImported).toBe(1)
    expect(summary.moviesExported).toBe(0)
    expect(summary.episodesExported).toBe(0)
    expect(importedRefs).toContain('movie:fixture-inception')
    expect(importedRefs).toContain('episode:fixture-series/fixture-1')
  })

  it('pushes missing local watched movies and episodes via POST /sync/history during two-way sync', async () => {
    await saveTraktCredentials('default', {clientSecret:'',accessToken:'valid-token',refreshToken:'',expiresAt:0})
    saveTraktConfig({
      enabled: true,
      clientId: 'client-123',
      accessToken: 'valid-token',
    })

    vi.mocked(nativeModule.fetchTrakt)
      .mockResolvedValueOnce(
        JSON.stringify([
          {
            plays: 1,
            last_watched_at: '2026-11-20T12:00:00Z',
            movie: { title: 'Inception', year: 2010, ids: { tmdb: 27205 } },
          },
        ]),
      )
      .mockResolvedValueOnce(JSON.stringify([]))
      .mockResolvedValueOnce(JSON.stringify({ added: { movies: 1, episodes: 1 } }))

    const summary = await performTraktSync(() => {}, [
      { ref: 'movie:tmdb:27205', kind: 'movie', tmdbId: 27205, title: 'Inception' }, // already on Trakt
      { ref: 'movie:tmdb:550', kind: 'movie', tmdbId: 550, title: 'Fight Club', year: 1999, watchedAt:'2026-11-20T12:00:00Z' },
      { ref: 'episode:andor/s1e2', kind: 'episode', showTitle: 'Andor', showImdbId:'tt9253284', season: 1, episode: 2, watchedAt:'2026-11-20T12:00:00Z' },
    ], 'default', {identities:[{ref:'movie:fixture-inception',kind:'movie',tmdbId:27205}]})

    expect(summary.moviesImported).toBe(1)
    expect(summary.moviesExported).toBe(1)
    expect(summary.episodesExported).toBe(1)
    const postCall = vi.mocked(nativeModule.fetchTrakt).mock.calls.find(
      (call) => call[0] === 'https://api.trakt.tv/sync/history' && call[1] === 'POST',
    )
    expect(postCall).toBeDefined()
    const payload = JSON.parse(String(postCall?.[4] ?? '{}'))
    expect(payload.movies).toHaveLength(1)
    expect(payload.movies[0]?.ids?.tmdb).toBe(550)
    expect(payload.shows?.[0]?.title).toBe('Andor')
  })
})
