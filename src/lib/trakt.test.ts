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
  fetchWatchedMovies,
  fetchWatchedShows,
  performTraktSync,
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

  it('requests device authorization code', async () => {
    vi.mocked(nativeModule.fetchTrakt).mockResolvedValue(
      JSON.stringify({
        device_code: 'dev-123',
        user_code: 'ABCD-1234',
        verification_url: 'https://trakt.tv/activate',
        expires_in: 600,
        interval: 5,
      })
    )

    const code = await requestDeviceCode('test-client-id')
    expect(code.deviceCode).toBe('dev-123')
    expect(code.userCode).toBe('ABCD-1234')
    expect(code.verificationUrl).toBe('https://trakt.tv/activate')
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

    // 3. Denied (409)
    vi.mocked(nativeModule.fetchTrakt).mockRejectedValueOnce(new Error('HTTP 409 Conflict'))
    const resDenied = await pollDeviceToken('dev-123', 'client-id')
    expect(resDenied.status).toBe('denied')
  })

  it('scrobbles media progress with bounded range', async () => {
    saveTraktConfig({
      enabled: true,
      autoScrobble: true,
      accessToken: 'valid-token',
    })

    vi.mocked(nativeModule.fetchTrakt).mockResolvedValue(JSON.stringify({ id: 100 }))

    const res = await scrobbleMedia('start', {
      movie: { title: 'Dune Part Two', year: 2024 },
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
    saveTraktConfig({
      enabled: true,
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
            show: { title: 'Slow Horses', year: 2022 },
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
    })

    expect(summary.moviesImported).toBe(1)
    expect(summary.episodesImported).toBe(1)
    expect(summary.moviesExported).toBe(0)
    expect(summary.episodesExported).toBe(0)
    expect(importedRefs).toContain('movie:tmdb:27205')
    expect(importedRefs).toContain('episode:slow horses:s1e1')
  })

  it('pushes missing local watched movies and episodes via POST /sync/history during two-way sync', async () => {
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
      { ref: 'movie:tmdb:550', kind: 'movie', tmdbId: 550, title: 'Fight Club', year: 1999 },
      { ref: 'episode:andor/s1e2', kind: 'episode', showTitle: 'Andor', season: 1, episode: 2 },
    ])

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
