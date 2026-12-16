// trakt.ts - Two-way Trakt.tv scrobbler and watch history synchronization engine for Kinora.
// Enables OAuth2 device code authorization, real-time playback scrobbling, and history sync.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { clearTraktCredentialsVault, fetchTrakt, isTauri, loadTraktCredentialsVault, saveTraktCredentialsVault, type TraktVaultCredentials } from './native'

export const TRAKT_STORAGE_KEY = 'kinora.trakt_config.v1'
const TRAKT_CONFIG_PREFIX = 'kinora.trakt_config.v2.'
export const DEFAULT_TRAKT_CLIENT_ID = ''
export type TraktCredentialStatus = 'not_configured' | 'encrypted' | 'session_only' | 'reconnection_required' | 'failed'

const traktCredentials = new Map<string, TraktVaultCredentials>()
const traktStatuses = new Map<string, TraktCredentialStatus>()
const hydratedProfiles = new Set<string>()

function configKey(profileId: string): string {
  return `${TRAKT_CONFIG_PREFIX}${profileId}`
}

export interface TraktUser {
  username: string
  name: string
  avatarUrl?: string
  vip?: boolean
}

export interface TraktConfig {
  enabled: boolean
  autoScrobble: boolean
  syncOnStartup: boolean
  clientId: string
  clientSecret?: string
  accessToken?: string
  refreshToken?: string
  expiresAt?: number
  user?: TraktUser | null
  lastSyncAt?: string
}

export interface TraktDeviceCode {
  deviceCode: string
  userCode: string
  verificationUrl: string
  expiresIn: number
  interval: number
}

export interface TraktScrobblePayload {
  movie?: {
    title: string
    year?: number
    ids?: { tmdb?: number; imdb?: string; trakt?: number }
  }
  show?: {
    title: string
    year?: number
    ids?: { tmdb?: number; imdb?: string; trakt?: number }
  }
  episode?: {
    season: number
    number: number
    title?: string
    ids?: { tmdb?: number; imdb?: string; trakt?: number }
  }
  progress: number
}

export interface TraktWatchedMovie {
  plays: number
  lastWatchedAt: string
  movie: {
    title: string
    year?: number
    ids: { trakt?: number; slug?: string; imdb?: string; tmdb?: number }
  }
}

export interface TraktWatchedEpisode {
  number: number
  plays: number
  lastWatchedAt: string
}

export interface TraktWatchedSeason {
  number: number
  episodes: TraktWatchedEpisode[]
}

export interface TraktWatchedShow {
  plays: number
  lastWatchedAt: string
  show: {
    title: string
    year?: number
    ids: { trakt?: number; slug?: string; imdb?: string; tmdb?: number }
  }
  seasons: TraktWatchedSeason[]
}

export function getDefaultTraktConfig(): TraktConfig {
  return {
    enabled: false,
    autoScrobble: true,
    syncOnStartup: false,
    clientId: DEFAULT_TRAKT_CLIENT_ID,
    clientSecret: '',
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    user: null,
    lastSyncAt: undefined,
  }
}

export function loadTraktConfig(profileId = 'default'): TraktConfig {
  if (typeof localStorage === 'undefined') return getDefaultTraktConfig()
  try {
    const raw = localStorage.getItem(configKey(profileId)) ?? (profileId === 'default' ? localStorage.getItem(TRAKT_STORAGE_KEY) : null)
    if (!raw) return { ...getDefaultTraktConfig(), ...traktCredentials.get(profileId) }
    const parsed = JSON.parse(raw) as Partial<TraktConfig>
    const { clientSecret: _clientSecret, accessToken: _accessToken, refreshToken: _refreshToken, expiresAt: _expiresAt, ...safe } = parsed
    return {
      ...getDefaultTraktConfig(),
      ...safe,
      ...traktCredentials.get(profileId),
      clientId: safe.clientId?.trim() || DEFAULT_TRAKT_CLIENT_ID,
    }
  } catch {
    return { ...getDefaultTraktConfig(), ...traktCredentials.get(profileId) }
  }
}

export function saveTraktConfig(updates: Partial<TraktConfig>, profileId = 'default'): TraktConfig {
  const current = loadTraktConfig(profileId)
  const { clientSecret, accessToken, refreshToken, expiresAt, ...safeUpdates } = updates
  if (clientSecret !== undefined || accessToken !== undefined || refreshToken !== undefined || expiresAt !== undefined) {
    traktCredentials.set(profileId, {
      clientSecret: clientSecret ?? current.clientSecret ?? '',
      accessToken: accessToken ?? current.accessToken ?? '',
      refreshToken: refreshToken ?? current.refreshToken ?? '',
      expiresAt: expiresAt ?? current.expiresAt ?? 0,
    })
  }
  const merged: TraktConfig = { ...current, ...safeUpdates, ...traktCredentials.get(profileId) }
  if (!persistTraktConfig(merged, profileId)) traktStatuses.set(profileId, 'failed')
  return merged
}

// A preference write must not change the independent credential-vault status.
export function saveTraktPlaybackPreference(
  name: 'autoScrobble' | 'syncOnStartup',
  value: boolean,
  profileId: string,
): boolean {
  return persistTraktConfig({ ...loadTraktConfig(profileId), [name]: value }, profileId)
}

function persistTraktConfig(config: TraktConfig, profileId: string): boolean {
  if (typeof localStorage === 'undefined') return true
  try {
    const { clientSecret: _clientSecret, accessToken: _accessToken, refreshToken: _refreshToken, expiresAt: _expiresAt, ...safe } = config
    localStorage.setItem(configKey(profileId), JSON.stringify(safe))
    return true
  } catch {
    return false
  }
}

export async function hydrateTraktConfig(profileId = 'default'): Promise<TraktConfig> {
  if (hydratedProfiles.has(profileId)) return loadTraktConfig(profileId)
  let legacy: Partial<TraktConfig> = {}
  let raw: string | null = null
  try {
    raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(configKey(profileId)) ?? (profileId === 'default' ? localStorage.getItem(TRAKT_STORAGE_KEY) : null)
    if (raw) legacy = JSON.parse(raw) as Partial<TraktConfig>
  } catch {
    traktStatuses.set(profileId, 'reconnection_required')
    return loadTraktConfig(profileId)
  }

  const legacyCredentials: TraktVaultCredentials = {
    clientSecret: typeof legacy.clientSecret === 'string' ? legacy.clientSecret : '',
    accessToken: typeof legacy.accessToken === 'string' ? legacy.accessToken : '',
    refreshToken: typeof legacy.refreshToken === 'string' ? legacy.refreshToken : '',
    expiresAt: typeof legacy.expiresAt === 'number' && Number.isSafeInteger(legacy.expiresAt) && legacy.expiresAt > 0 ? legacy.expiresAt : 0,
  }
  const hasLegacyCredentials = Boolean(legacyCredentials.clientSecret || legacyCredentials.accessToken || legacyCredentials.refreshToken)
  const native = isTauri()
  let stored: TraktVaultCredentials | null
  try {
    stored = await loadTraktCredentialsVault(profileId)
  } catch {
    traktStatuses.set(profileId, 'failed')
    return loadTraktConfig(profileId)
  }
  if (hasLegacyCredentials) {
    const migrated: TraktVaultCredentials = {
      clientSecret: stored?.clientSecret || legacyCredentials.clientSecret,
      accessToken: stored?.accessToken || legacyCredentials.accessToken,
      refreshToken: stored?.refreshToken || legacyCredentials.refreshToken,
      expiresAt: stored?.expiresAt || legacyCredentials.expiresAt,
    }
    if (native) {
      if (await saveTraktCredentialsVault(profileId, migrated)) stored = migrated
      else {
        traktCredentials.set(profileId, migrated)
        traktStatuses.set(profileId, 'failed')
        return loadTraktConfig(profileId)
      }
    } else {
      stored = migrated
      traktStatuses.set(profileId, 'failed')
    }
  }
  if (stored) {
    traktCredentials.set(profileId, stored)
    traktStatuses.set(profileId, native ? 'encrypted' : hasLegacyCredentials ? 'failed' : 'session_only')
  } else if (!traktStatuses.has(profileId)) {
    traktStatuses.set(profileId, legacy.enabled ? 'reconnection_required' : 'not_configured')
  }

  const safe = {
    enabled: Boolean(legacy.enabled),
    autoScrobble: legacy.autoScrobble !== false,
    syncOnStartup: legacy.syncOnStartup === true,
    clientId: typeof legacy.clientId === 'string' ? legacy.clientId.trim() : DEFAULT_TRAKT_CLIENT_ID,
    user: legacy.user && typeof legacy.user === 'object' ? legacy.user : null,
    lastSyncAt: typeof legacy.lastSyncAt === 'string' ? legacy.lastSyncAt : undefined,
  }
  const config = { ...getDefaultTraktConfig(), ...safe, ...traktCredentials.get(profileId) }
  if (native || !hasLegacyCredentials) {
    if (raw && !persistTraktConfig(config, profileId)) traktStatuses.set(profileId, 'failed')
    else if (typeof localStorage !== 'undefined' && profileId === 'default') {
      try { localStorage.removeItem(TRAKT_STORAGE_KEY) } catch { traktStatuses.set(profileId, 'failed') }
    }
  }
  if (stored || !native && !hasLegacyCredentials) hydratedProfiles.add(profileId)
  if (safe.enabled && !traktCredentials.get(profileId)?.accessToken && traktStatuses.get(profileId) === 'not_configured') {
    traktStatuses.set(profileId, 'reconnection_required')
  }
  return loadTraktConfig(profileId)
}

export async function saveTraktCredentials(profileId: string, credentials: TraktVaultCredentials): Promise<boolean> {
  if (isTauri()) {
    const saved = await saveTraktCredentialsVault(profileId, credentials)
    if (saved) traktCredentials.set(profileId, credentials)
    traktStatuses.set(profileId, saved ? 'encrypted' : 'failed')
    if (saved) hydratedProfiles.add(profileId)
    return saved
  }
  traktCredentials.set(profileId, credentials)
  traktStatuses.set(profileId, 'session_only')
  hydratedProfiles.add(profileId)
  return true
}

export function getTraktCredentialStatus(profileId = 'default'): TraktCredentialStatus {
  return traktStatuses.get(profileId) ?? 'not_configured'
}

export async function clearTraktTokens(profileId = 'default'): Promise<TraktConfig> {
  if (isTauri() && !await clearTraktCredentialsVault(profileId)) {
    traktStatuses.set(profileId, 'failed')
    throw new Error('Kinora could not remove the saved Trakt credentials.')
  }
  traktCredentials.delete(profileId)
  traktStatuses.set(profileId, 'not_configured')
  hydratedProfiles.delete(profileId)
  return saveTraktConfig({
    enabled: false,
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    clientSecret: '',
    user: null,
  }, profileId)
}

/**
 * Initiates Trakt OAuth2 Device Code authorization flow.
 * Returns the 8-character user code and verification URL for phone/desktop pairing.
 */
export async function requestDeviceCode(clientIdOverride?: string, profileId = 'default'): Promise<TraktDeviceCode> {
  const clientId = (clientIdOverride || loadTraktConfig(profileId).clientId).trim()
  if (!clientId) {
    throw new Error('A Trakt API Client ID is required. Create an application at trakt.tv/oauth/applications and enter your Client ID in Advanced settings.')
  }
  const payload = JSON.stringify({ client_id: clientId })

  const raw = await fetchTrakt(
    'https://api.trakt.tv/oauth/device/code',
    'POST',
    clientId,
    null,
    payload
  )

  const parsed = JSON.parse(raw) as {
    device_code: string
    user_code: string
    verification_url: string
    expires_in: number
    interval: number
  }

  return {
    deviceCode: parsed.device_code,
    userCode: parsed.user_code,
    verificationUrl: parsed.verification_url || 'https://trakt.tv/activate',
    expiresIn: parsed.expires_in || 600,
    interval: parsed.interval || 5,
  }
}

export type PollResult =
  | { status: 'success'; accessToken: string; refreshToken: string; expiresAt: number }
  | { status: 'pending' }
  | { status: 'slow_down' }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'error'; message: string }

/**
 * Polls the Trakt token endpoint while user enters code at https://trakt.tv/activate.
 */
export async function pollDeviceToken(
  deviceCode: string,
  clientIdOverride?: string,
  clientSecretOverride?: string,
  profileId = 'default',
): Promise<PollResult> {
  const config = loadTraktConfig(profileId)
  const clientId = (clientIdOverride || config.clientId).trim()
  const clientSecret = clientSecretOverride ?? config.clientSecret ?? ''

  const body: Record<string, string> = {
    code: deviceCode,
    client_id: clientId,
  }
  if (clientSecret.trim().length > 0) {
    body.client_secret = clientSecret.trim()
  }

  try {
    const raw = await fetchTrakt(
      'https://api.trakt.tv/oauth/device/token',
      'POST',
      clientId,
      null,
      JSON.stringify(body)
    )

    const parsed = JSON.parse(raw) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      created_at?: number
    }

    if (parsed.access_token) {
      const expiresAt = Date.now() + (parsed.expires_in ?? 7776000) * 1000
      return {
        status: 'success',
        accessToken: parsed.access_token,
        refreshToken: parsed.refresh_token || '',
        expiresAt,
      }
    }
    return { status: 'pending' }
  } catch (err: any) {
    const msg = String(err?.message || err)
    if (msg.includes('400')) return { status: 'pending' }
    if (msg.includes('404')) return { status: 'error', message: 'Invalid device code.' }
    if (msg.includes('409')) return { status: 'denied' }
    if (msg.includes('410')) return { status: 'expired' }
    if (msg.includes('429')) return { status: 'slow_down' }
    return { status: 'error', message: msg }
  }
}

/**
 * Fetches current authenticated Trakt user profile.
 */
export async function fetchUserProfile(accessToken: string, clientId?: string, profileId = 'default'): Promise<TraktUser | null> {
  const cId = (clientId || loadTraktConfig(profileId).clientId).trim()
  try {
    const raw = await fetchTrakt(
      'https://api.trakt.tv/users/me?extended=full',
      'GET',
      cId,
      accessToken
    )
    const data = JSON.parse(raw)
    return {
      username: data.username || 'Trakt User',
      name: data.name || data.username || 'Trakt User',
      avatarUrl: data.images?.avatar?.full || undefined,
      vip: Boolean(data.vip || data.vip_ep),
    }
  } catch (e) {
    console.error('Failed to fetch Trakt user profile:', e)
    return null
  }
}

/**
 * Sends a playback scrobble action (start, pause, stop) to Trakt.tv.
 */
export async function scrobbleMedia(
  action: 'start' | 'pause' | 'stop',
  payload: TraktScrobblePayload,
  profileId = 'default',
): Promise<boolean> {
  const config = await hydrateTraktConfig(profileId)
  if (!config.enabled || !config.accessToken || !config.autoScrobble) {
    return false
  }

  // Ensure progress is bounded [0, 100]
  const clampedProgress = Math.max(0, Math.min(100, Math.round(payload.progress * 10) / 10))
  const bodyPayload = {
    ...payload,
    progress: clampedProgress,
  }

  try {
    const endpoint = `https://api.trakt.tv/scrobble/${action}`
    await fetchTrakt(
      endpoint,
      'POST',
      config.clientId,
      config.accessToken,
      JSON.stringify(bodyPayload)
    )
    return true
  } catch (e) {
    console.error(`Trakt scrobble ${action} failed:`, e)
    return false
  }
}

/**
 * Fetches user's full watched movies list from Trakt.
 */
export async function fetchWatchedMovies(accessToken?: string, clientId?: string, profileId = 'default'): Promise<TraktWatchedMovie[]> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = clientId || config.clientId

  if (!token) return []

  try {
    const raw = await fetchTrakt(
      'https://api.trakt.tv/sync/watched/movies',
      'GET',
      cId,
      token
    )
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.map((item: any) => ({
      plays: item.plays || 1,
      lastWatchedAt: item.last_watched_at || new Date().toISOString(),
      movie: {
        title: item.movie?.title || 'Unknown Title',
        year: item.movie?.year,
        ids: item.movie?.ids || {},
      },
    }))
  } catch (e) {
    console.error('Failed to fetch Trakt watched movies:', e)
    return []
  }
}

/**
 * Fetches user's full watched television shows and episodes from Trakt.
 */
export async function fetchWatchedShows(accessToken?: string, clientId?: string, profileId = 'default'): Promise<TraktWatchedShow[]> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = clientId || config.clientId

  if (!token) return []

  try {
    const raw = await fetchTrakt(
      'https://api.trakt.tv/sync/watched/shows',
      'GET',
      cId,
      token
    )
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.map((item: any) => ({
      plays: item.plays || 1,
      lastWatchedAt: item.last_watched_at || new Date().toISOString(),
      show: {
        title: item.show?.title || 'Unknown Show',
        year: item.show?.year,
        ids: item.show?.ids || {},
      },
      seasons: Array.isArray(item.seasons)
        ? item.seasons.map((s: any) => ({
            number: s.number,
            episodes: Array.isArray(s.episodes)
              ? s.episodes.map((ep: any) => ({
                  number: ep.number,
                  plays: ep.plays || 1,
                  lastWatchedAt: ep.last_watched_at || new Date().toISOString(),
                }))
              : [],
          }))
        : [],
    }))
  } catch (e) {
    console.error('Failed to fetch Trakt watched shows:', e)
    return []
  }
}

/**
 * Local watched item descriptor for two-way Trakt history push.
 */
export interface TraktLocalWatchedItem {
  ref: string
  kind: 'movie' | 'episode'
  title?: string
  year?: number
  tmdbId?: number
  imdbId?: string
  showTitle?: string
  season?: number
  episode?: number
  watchedAt?: string
}

/**
 * Result summary from a two-way synchronization operation.
 */
export interface TraktSyncSummary {
  moviesImported: number
  episodesImported: number
  moviesExported: number
  episodesExported: number
  timestamp: string
}

/**
 * Pushes locally watched movies and episodes to Trakt.tv via POST /sync/history.
 */
export async function pushWatchedHistory(
  items: TraktLocalWatchedItem[],
  accessToken?: string,
  clientId?: string,
  profileId = 'default',
): Promise<{ moviesExported: number; episodesExported: number }> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = (clientId || config.clientId).trim()
  if (!token || !cId || items.length === 0) {
    return { moviesExported: 0, episodesExported: 0 }
  }

  const moviesPayload: Array<Record<string, unknown>> = []
  const showsMap = new Map<string, { title: string; year?: number; seasons: Map<number, Array<{ number: number; watched_at?: string }>> }>()

  for (const item of items) {
    if (item.kind === 'movie') {
      const ids: Record<string, string | number> = {}
      if (item.tmdbId) ids.tmdb = item.tmdbId
      if (item.imdbId) ids.imdb = item.imdbId
      if (Object.keys(ids).length === 0 && !item.title?.trim()) continue
      moviesPayload.push({
        ...(item.title?.trim() ? { title: item.title.trim() } : {}),
        ...(item.year ? { year: item.year } : {}),
        ...(Object.keys(ids).length > 0 ? { ids } : {}),
        ...(item.watchedAt ? { watched_at: item.watchedAt } : {}),
      })
    } else if (item.kind === 'episode' && item.showTitle?.trim() && item.season && item.episode) {
      const key = item.showTitle.trim().toLowerCase()
      let entry = showsMap.get(key)
      if (!entry) {
        entry = { title: item.showTitle.trim(), year: item.year, seasons: new Map() }
        showsMap.set(key, entry)
      }
      const epList = entry.seasons.get(item.season) ?? []
      if (!epList.some((e) => e.number === item.episode)) {
        epList.push({
          number: item.episode,
          ...(item.watchedAt ? { watched_at: item.watchedAt } : {}),
        })
      }
      entry.seasons.set(item.season, epList)
    }
  }

  const showsPayload = Array.from(showsMap.values()).map((show) => ({
    title: show.title,
    ...(show.year ? { year: show.year } : {}),
    seasons: Array.from(show.seasons.entries()).map(([number, episodes]) => ({
      number,
      episodes,
    })),
  }))

  if (moviesPayload.length === 0 && showsPayload.length === 0) {
    return { moviesExported: 0, episodesExported: 0 }
  }

  const body: Record<string, unknown> = {}
  if (moviesPayload.length > 0) body.movies = moviesPayload
  if (showsPayload.length > 0) body.shows = showsPayload

  try {
    const raw = await fetchTrakt(
      'https://api.trakt.tv/sync/history',
      'POST',
      cId,
      token,
      JSON.stringify(body),
    )
    const parsed = JSON.parse(raw) as { added?: { movies?: number; episodes?: number } }
    return {
      moviesExported: typeof parsed?.added?.movies === 'number' ? parsed.added.movies : moviesPayload.length,
      episodesExported: typeof parsed?.added?.episodes === 'number'
        ? parsed.added.episodes
        : showsPayload.reduce((acc, s) => acc + s.seasons.reduce((n, sn) => n + sn.episodes.length, 0), 0),
    }
  } catch (e) {
    console.error('Failed to push Trakt watched history:', e)
    return { moviesExported: 0, episodesExported: 0 }
  }
}

/**
 * Performs a two-way synchronization between Trakt.tv and Kinora viewing history.
 */
export async function performTraktSync(
  onImportWatchedRef: (ref: string, title: string, timestamp: number) => void,
  localWatchedItems: TraktLocalWatchedItem[] = [],
  profileId = 'default',
): Promise<TraktSyncSummary> {
  const config = await hydrateTraktConfig(profileId)
  if (!config.enabled || !config.accessToken) {
    throw new Error('Trakt account is not connected.')
  }

  const [movies, shows] = await Promise.all([
    fetchWatchedMovies(config.accessToken, config.clientId, profileId),
    fetchWatchedShows(config.accessToken, config.clientId, profileId),
  ])

  let moviesImported = 0
  let episodesImported = 0
  const remoteMovieKeys = new Set<string>()
  const remoteEpisodeKeys = new Set<string>()

  // 1. Process remote watched movies
  for (const m of movies) {
    const title = m.movie.title
    const tmdbId = m.movie.ids?.tmdb
    const imdbId = m.movie.ids?.imdb
    const ref = tmdbId ? `movie:tmdb:${tmdbId}` : imdbId ? `movie:imdb:${imdbId}` : `movie:name:${title.toLowerCase()}`
    if (tmdbId) remoteMovieKeys.add(`tmdb:${tmdbId}`)
    if (imdbId) remoteMovieKeys.add(`imdb:${imdbId}`)
    remoteMovieKeys.add(`title:${title.toLowerCase()}`)
    const time = new Date(m.lastWatchedAt).getTime() || Date.now()
    onImportWatchedRef(ref, title, time)
    moviesImported++
  }

  // 2. Process remote watched series and episodes
  for (const s of shows) {
    const showTitle = s.show.title
    for (const season of s.seasons) {
      for (const ep of season.episodes) {
        const epRef = `episode:${showTitle.toLowerCase()}:s${season.number}e${ep.number}`
        remoteEpisodeKeys.add(`${showTitle.toLowerCase()}:s${season.number}e${ep.number}`)
        const time = new Date(ep.lastWatchedAt).getTime() || Date.now()
        onImportWatchedRef(epRef, `${showTitle} S${season.number}E${ep.number}`, time)
        episodesImported++
      }
    }
  }

  // 3. Push local watched items missing from Trakt
  const toExport = localWatchedItems.filter((item) => {
    if (item.kind === 'movie') {
      if (item.tmdbId && remoteMovieKeys.has(`tmdb:${item.tmdbId}`)) return false
      if (item.imdbId && remoteMovieKeys.has(`imdb:${item.imdbId}`)) return false
      if (item.title && remoteMovieKeys.has(`title:${item.title.trim().toLowerCase()}`)) return false
      return Boolean(item.tmdbId || item.imdbId || item.title?.trim())
    }
    if (item.kind === 'episode' && item.showTitle && item.season && item.episode) {
      return !remoteEpisodeKeys.has(`${item.showTitle.trim().toLowerCase()}:s${item.season}e${item.episode}`)
    }
    return false
  })

  const { moviesExported, episodesExported } = await pushWatchedHistory(
    toExport,
    config.accessToken,
    config.clientId,
    profileId,
  )

  const now = new Date().toISOString()
  saveTraktConfig({ lastSyncAt: now }, profileId)

  return {
    moviesImported,
    episodesImported,
    moviesExported,
    episodesExported,
    timestamp: now,
  }
}
