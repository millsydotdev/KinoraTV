// trakt.ts - Two-way Trakt.tv scrobbler and watch history synchronization engine for Kinora.
// Enables OAuth2 device code authorization, real-time playback scrobbling, and history sync.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { clearTraktCredentialsVault, fetchTrakt, isTauri, loadTraktCredentialsVault, saveTraktCredentialsVault, type TraktVaultCredentials } from './native'

export const TRAKT_STORAGE_KEY = 'kinora.trakt_config.v1'
const TRAKT_CONFIG_PREFIX = 'kinora.trakt_config.v2.'
export const DEFAULT_TRAKT_CLIENT_ID = ''
export type TraktCredentialStatus = 'not_configured' | 'encrypted' | 'session_only' | 'reconnection_required' | 'failed'

const traktCredentials = new Map<string, TraktVaultCredentials>()
const traktStatuses = new Map<string, TraktCredentialStatus>()
const hydratedProfiles = new Set<string>()
const activeSyncProfiles = new Set<string>()
const credentialEpochs = new Map<string, number>()
// Per-profile single-flight native work. A disconnect waits for previously
// admitted writes, so a late migration cannot recreate a cleared vault.
const hydrationFlights = new Map<string, Promise<TraktConfig>>()
const credentialSaveFlights = new Map<string, Promise<boolean>>()
const disconnectFlights = new Map<string, Promise<TraktConfig>>()
const blockedDisconnects = new Set<string>()
const bumpCredentialEpoch = (profileId: string) => credentialEpochs.set(profileId, (credentialEpochs.get(profileId) ?? 0) + 1)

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
  lastSyncUnmatched?: { movies: number; episodes: number; local: number }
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

function hasDisconnectMarker(profileId: string): boolean {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(configKey(profileId))
    return raw !== null && JSON.parse(raw)?.disconnectPending === true
  } catch { return false }
}

function disconnectBlocked(profileId: string): boolean {
  return blockedDisconnects.has(profileId) || hasDisconnectMarker(profileId)
}

function withoutConnection(config: TraktConfig): TraktConfig {
  return { ...config, enabled: false, clientSecret: '', accessToken: '', refreshToken: '', expiresAt: 0,
    user: null, lastSyncAt: undefined, lastSyncUnmatched: undefined }
}

export function loadTraktConfig(profileId = 'default'): TraktConfig {
  const finish = (config: TraktConfig) => disconnectBlocked(profileId) ? withoutConnection(config) : config
  if (typeof localStorage === 'undefined') return finish(getDefaultTraktConfig())
  try {
    const raw = localStorage.getItem(configKey(profileId)) ?? (profileId === 'default' ? localStorage.getItem(TRAKT_STORAGE_KEY) : null)
    if (!raw) return finish({ ...getDefaultTraktConfig(), ...traktCredentials.get(profileId) })
    const parsed = JSON.parse(raw) as Partial<TraktConfig> & { disconnectPending?: boolean }
    const { clientSecret: _clientSecret, accessToken: _accessToken, refreshToken: _refreshToken, expiresAt: _expiresAt, disconnectPending: _disconnectPending, ...safe } = parsed
    return finish({
      ...getDefaultTraktConfig(),
      ...safe,
      ...traktCredentials.get(profileId),
      clientId: safe.clientId?.trim() || DEFAULT_TRAKT_CLIENT_ID,
    })
  } catch {
    return finish({ ...getDefaultTraktConfig(), ...traktCredentials.get(profileId) })
  }
}

export function saveTraktConfig(updates: Partial<TraktConfig>, profileId = 'default'): TraktConfig {
  const current = loadTraktConfig(profileId)
  if (disconnectBlocked(profileId)) { traktStatuses.set(profileId, 'failed'); return current }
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
  if (!persistTraktConfig(merged, profileId)) {
    traktStatuses.set(profileId, 'failed')
    return loadTraktConfig(profileId)
  }
  return merged
}

// A preference write must not change the independent credential-vault status.
export function saveTraktPlaybackPreference(
  name: 'autoScrobble' | 'syncOnStartup',
  value: boolean,
  profileId: string,
): boolean {
  return !disconnectBlocked(profileId) && persistTraktConfig({ ...loadTraktConfig(profileId), [name]: value }, profileId)
}

function persistTraktConfig(config: TraktConfig, profileId: string, disconnectPending = false): boolean {
  if (typeof localStorage === 'undefined') return true
  try {
    const { clientSecret: _clientSecret, accessToken: _accessToken, refreshToken: _refreshToken, expiresAt: _expiresAt, ...safe } = config
    localStorage.setItem(configKey(profileId), JSON.stringify(disconnectPending ? { ...safe, disconnectPending: true } : safe))
    return true
  } catch {
    return false
  }
}

export async function hydrateTraktConfig(profileId = 'default'): Promise<TraktConfig> {
  if (disconnectBlocked(profileId)) return loadTraktConfig(profileId)
  const saving = credentialSaveFlights.get(profileId)
  if (saving) { await saving; return loadTraktConfig(profileId) }
  const existing = hydrationFlights.get(profileId)
  if (existing) return existing
  if (hydratedProfiles.has(profileId)) return loadTraktConfig(profileId)
  const epoch = credentialEpochs.get(profileId) ?? 0
  const current = () => !disconnectBlocked(profileId) && (credentialEpochs.get(profileId) ?? 0) === epoch
  const flight = hydrateTraktConfigOwned(profileId, current)
  hydrationFlights.set(profileId, flight)
  try { return await flight } finally {
    if (hydrationFlights.get(profileId) === flight) hydrationFlights.delete(profileId)
  }
}

async function hydrateTraktConfigOwned(profileId: string, current: () => boolean): Promise<TraktConfig> {
  if (!current()) return loadTraktConfig(profileId)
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
    if (current()) traktStatuses.set(profileId, 'failed')
    return loadTraktConfig(profileId)
  }
  if (!current()) return loadTraktConfig(profileId)
  if (hasLegacyCredentials) {
    const migrated: TraktVaultCredentials = {
      clientSecret: stored?.clientSecret || legacyCredentials.clientSecret,
      accessToken: stored?.accessToken || legacyCredentials.accessToken,
      refreshToken: stored?.refreshToken || legacyCredentials.refreshToken,
      expiresAt: stored?.expiresAt || legacyCredentials.expiresAt,
    }
    if (native) {
      let saved = false
      try { saved = await saveTraktCredentialsVault(profileId, migrated) } catch {}
      if (!current()) return loadTraktConfig(profileId)
      if (saved) stored = migrated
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
    lastSyncUnmatched: legacy.lastSyncUnmatched && ['movies','episodes','local'].every(key => Number.isSafeInteger(legacy.lastSyncUnmatched?.[key as keyof NonNullable<TraktConfig['lastSyncUnmatched']>]) && legacy.lastSyncUnmatched![key as keyof NonNullable<TraktConfig['lastSyncUnmatched']>] >= 0) ? legacy.lastSyncUnmatched : undefined,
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
  if (disconnectBlocked(profileId) || credentialSaveFlights.has(profileId)) return false
  bumpCredentialEpoch(profileId)
  const epoch = credentialEpochs.get(profileId)
  const current = () => !disconnectBlocked(profileId) && credentialEpochs.get(profileId) === epoch
  const flight = (async () => {
    // A migration may already have entered the native vault write. Finish that
    // write before the new pairing, but never publish migration's stale result.
    const hydration = hydrationFlights.get(profileId)
    if (hydration) await hydration.catch(() => undefined)
    if (!current()) return false
    if (isTauri()) {
      let saved = false
      try { saved = await saveTraktCredentialsVault(profileId, credentials) } catch {}
      if (!current()) return false
      if (saved) traktCredentials.set(profileId, credentials)
      traktStatuses.set(profileId, saved ? 'encrypted' : 'failed')
      if (saved) hydratedProfiles.add(profileId)
      return saved
    }
    traktCredentials.set(profileId, credentials)
    traktStatuses.set(profileId, 'session_only')
    hydratedProfiles.add(profileId)
    return true
  })()
  credentialSaveFlights.set(profileId, flight)
  try { return await flight } finally {
    if (credentialSaveFlights.get(profileId) === flight) credentialSaveFlights.delete(profileId)
  }
}

export function getTraktCredentialStatus(profileId = 'default'): TraktCredentialStatus {
  return disconnectBlocked(profileId) ? 'failed' : traktStatuses.get(profileId) ?? 'not_configured'
}

export async function clearTraktTokens(profileId = 'default'): Promise<TraktConfig> {
  const existing = disconnectFlights.get(profileId)
  if (existing) return existing
  // Fence active and future sync immediately, even if the first durable step
  // fails. Keep the vault intact until legacy plaintext can no longer migrate.
  blockedDisconnects.add(profileId)
  bumpCredentialEpoch(profileId)
  traktCredentials.delete(profileId)
  hydratedProfiles.delete(profileId)
  traktStatuses.set(profileId, 'failed')
  const flight = (async () => {
    const cleared = withoutConnection(loadTraktConfig(profileId))
    if (typeof localStorage === 'undefined' || !persistTraktConfig(cleared, profileId, true)) {
      throw new Error('Trakt preferences could not be saved; credential removal was not attempted.')
    }
    if (profileId === 'default') {
      try {
        localStorage.removeItem(TRAKT_STORAGE_KEY)
        if (localStorage.getItem(TRAKT_STORAGE_KEY) !== null) throw new Error('Legacy credentials remain')
      } catch {
        throw new Error('Legacy Trakt credentials could not be removed; vault removal was not attempted.')
      }
    }
    // The disable marker is already durable if the process stops while an
    // admitted migration/save finishes. No new operation can enter this owner.
    await Promise.allSettled([hydrationFlights.get(profileId), credentialSaveFlights.get(profileId)])
    if (isTauri() && !await clearTraktCredentialsVault(profileId)) {
      throw new Error('Kinora could not remove the saved Trakt credentials.')
    }
    // The durable pending marker blocks hydration after an interrupted clear.
    // Remove it only once both storage and the credential vault are confirmed.
    if (!persistTraktConfig(cleared, profileId)) {
      throw new Error('Saved credentials were removed, but Trakt preferences could not be finalized.')
    }
    blockedDisconnects.delete(profileId)
    traktStatuses.set(profileId, 'not_configured')
    return loadTraktConfig(profileId)
  })()
  disconnectFlights.set(profileId, flight)
  try { return await flight } finally {
    if (disconnectFlights.get(profileId) === flight) disconnectFlights.delete(profileId)
  }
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
    'https://auth.trakt.tv/oauth/device/code',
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

  if (!parsed || typeof parsed.device_code !== 'string' || !parsed.device_code.trim()
    || typeof parsed.user_code !== 'string' || !parsed.user_code.trim()
    || !Number.isSafeInteger(parsed.expires_in) || parsed.expires_in <= 0
    || !Number.isSafeInteger(parsed.interval) || parsed.interval <= 0
    || !['https://auth.trakt.tv/activate', 'https://trakt.tv/activate'].includes(parsed.verification_url)) {
    throw new Error('Trakt returned an invalid device authorization response.')
  }
  return {
    deviceCode: parsed.device_code,
    userCode: parsed.user_code,
    verificationUrl: parsed.verification_url,
    expiresIn: parsed.expires_in,
    interval: parsed.interval,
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
 * Polls the Trakt token endpoint while user enters code at the verified Trakt activation URL.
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
      'https://auth.trakt.tv/oauth/device/token',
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

    if (typeof parsed?.access_token === 'string' && parsed.access_token.trim()
      && typeof parsed.expires_in === 'number' && Number.isSafeInteger(parsed.expires_in) && parsed.expires_in > 0) {
      const expiresAt = Date.now() + parsed.expires_in * 1000
      return {
        status: 'success',
        accessToken: parsed.access_token,
        refreshToken: parsed.refresh_token || '',
        expiresAt,
      }
    }
    return { status: 'error', message: 'Trakt returned an invalid token response.' }
  } catch (err: any) {
    const msg = String(err?.message || err)
    if (msg.includes('400')) return { status: 'pending' }
    if (msg.includes('404')) return { status: 'error', message: 'Invalid device code.' }
    if (msg.includes('409')) return { status: 'error', message: 'This device code has already been used. Start a new pairing.' }
    if (msg.includes('418')) return { status: 'denied' }
    if (msg.includes('410')) return { status: 'expired' }
    if (msg.includes('429')) return { status: 'slow_down' }
    return { status: 'error', message: 'Trakt authorization could not be confirmed.' }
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
    if (typeof data?.username !== 'string' || !data.username.trim()) return null
    return {
      username: data.username,
      name: data.name || data.username || 'Trakt User',
      avatarUrl: data.images?.avatar?.full || undefined,
      vip: Boolean(data.vip || data.vip_ep),
    }
  } catch {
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
  isCurrent?: () => boolean,
): Promise<boolean> {
  const epoch = credentialEpochs.get(profileId) ?? 0
  const config = await hydrateTraktConfig(profileId)
  if (getTraktCredentialStatus(profileId) === 'failed' || !config.enabled || !config.accessToken || !config.clientId || !config.autoScrobble || !Number.isFinite(payload.progress) || (config.expiresAt && config.expiresAt <= Date.now())) {
    return false
  }

  // Ensure progress is bounded [0, 100]
  const clampedProgress = Math.max(0, Math.min(100, Math.round(payload.progress * 10) / 10))
  const bodyPayload = {
    ...payload,
    progress: clampedProgress,
  }

  if (isCurrent?.() === false || (credentialEpochs.get(profileId) ?? 0) !== epoch) return false
  const identity = payload.movie?.ids || payload.show?.ids
  if (!identity || !(identity.imdb || identity.tmdb || identity.trakt) ||
      (!payload.movie && (!payload.episode || !payload.show))) return false
  try {
    const endpoint = `https://api.trakt.tv/scrobble/${action}`
    const result = await fetchTrakt(
      endpoint,
      'POST',
      config.clientId,
      config.accessToken,
      JSON.stringify(bodyPayload)
    )
    const receipt = JSON.parse(result)
    return Boolean(receipt && Number.isSafeInteger(receipt.id) && receipt.id > 0 &&
      (action === 'stop' ? ['scrobble','pause'].includes(receipt.action) : receipt.action === action))
  } catch {
    return false
  }
}

/**
 * Fetches user's full watched movies list from Trakt.
 */
export async function fetchWatchedMovies(accessToken?: string, clientId?: string, profileId = 'default', assertCurrent?: () => void): Promise<TraktWatchedMovie[]> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = clientId || config.clientId

  if (!token || !cId) throw new Error('Trakt credentials are unavailable.')
  assertCurrent?.()
  const raw = await fetchTrakt('https://api.trakt.tv/sync/watched/movies', 'GET', cId, token)
  const list: unknown = JSON.parse(raw)
  if (!Array.isArray(list)) throw new Error('Trakt returned invalid movie history.')
  return list.map((item) => ({
    plays: historyPlays(item?.plays),
    lastWatchedAt: historyTimestamp(item?.last_watched_at),
    movie: historyTitle(item?.movie),
  }))
}

function historyPlays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Trakt returned an invalid play count.')
  }
  return value
}

function historyTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
    throw new Error('Trakt returned an invalid history timestamp.')
  }
  return value
}

function historyNumber(value: unknown, minimum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error('Trakt returned an invalid episode number.')
  }
  return value
}

function historyTitle(value: any): TraktWatchedMovie['movie'] {
  if (typeof value?.title !== 'string' || !value.title.trim()) {
    throw new Error('Trakt returned a history entry without a title.')
  }
  const ids: TraktWatchedMovie['movie']['ids'] = {}
  for (const key of ['tmdb', 'trakt'] as const) {
    if (Number.isSafeInteger(value.ids?.[key]) && value.ids[key] > 0) ids[key] = value.ids[key]
  }
  for (const key of ['imdb', 'slug'] as const) {
    if (typeof value.ids?.[key] === 'string' && value.ids[key].trim()) ids[key] = value.ids[key]
  }
  return { title: value.title.trim(), year: Number.isSafeInteger(value.year) ? value.year : undefined, ids }
}

/**
 * Fetches user's full watched television shows and episodes from Trakt.
 */
export async function fetchWatchedShows(accessToken?: string, clientId?: string, profileId = 'default', assertCurrent?: () => void): Promise<TraktWatchedShow[]> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = clientId || config.clientId
  if (!token || !cId) throw new Error('Trakt credentials are unavailable.')
  assertCurrent?.()
  const raw = await fetchTrakt('https://api.trakt.tv/sync/watched/shows', 'GET', cId, token)
  const list: unknown = JSON.parse(raw)
  if (!Array.isArray(list)) throw new Error('Trakt returned invalid show history.')
  return list.map((item) => {
    if (!Array.isArray(item?.seasons)) throw new Error('Trakt returned invalid season history.')
    return {
      plays: historyPlays(item.plays),
      lastWatchedAt: historyTimestamp(item.last_watched_at),
      show: historyTitle(item.show),
      seasons: item.seasons.map((season: any) => {
        if (!Array.isArray(season?.episodes)) throw new Error('Trakt returned invalid episode history.')
        return {
          number: historyNumber(season.number, 0),
          episodes: season.episodes.map((episode: any) => ({
            number: historyNumber(episode?.number, 1),
            plays: historyPlays(episode?.plays),
            lastWatchedAt: historyTimestamp(episode?.last_watched_at),
          })),
        }
      }),
    }
  })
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
  showImdbId?: string
  showTmdbId?: number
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
  unmatchedMovies: number
  unmatchedEpisodes: number
  unmatchedLocal: number
}

/** Only catalogue identities explicitly bound to provider IDs are eligible.
 * Source/title-only rows remain unmatched until their identity is verified.
 */
export function traktCatalogueIdentities(): TraktLocalWatchedItem[] {
  return [
    ...OPEN_MOVIES.filter(movie => movie.imdbId).map(movie => ({
      ref: `movie:${movie.id}`, kind: 'movie' as const, title: movie.title, year: movie.year, imdbId: movie.imdbId,
    })),
    ...OPEN_SERIES.filter(series => series.imdbId).flatMap(series => series.seasons.flatMap(season => season.map(episode => ({
      ref: `episode:${series.id}/${episode.id}`, kind: 'episode' as const, showTitle: series.title,
      showImdbId: series.imdbId, season: episode.season, episode: episode.number,
    })))),
  ]
}

export function canonicalTraktScrobble(ref: string | undefined, progress: number): TraktScrobblePayload | null {
  const item = traktCatalogueIdentities().find(candidate => candidate.ref === ref)
  if (!item || !Number.isFinite(progress)) return null
  if (item.kind === 'movie' && item.title && (item.imdbId || item.tmdbId)) {
    return { movie:{title:item.title,year:item.year,ids:{imdb:item.imdbId,tmdb:item.tmdbId}}, progress }
  }
  if (item.kind === 'episode' && item.showTitle && (item.showImdbId || item.showTmdbId)
    && item.season !== undefined && item.episode !== undefined) {
    return {show:{title:item.showTitle,ids:{imdb:item.showImdbId,tmdb:item.showTmdbId}},episode:{season:item.season,number:item.episode},progress}
  }
  return null
}

export function collectTraktLocalWatched(
  watched: readonly string[],
  history: readonly { ref: string; at: number }[],
): { items: TraktLocalWatchedItem[]; unmatchedLocal: number } {
  const identities = new Map(traktCatalogueIdentities().map(item => [item.ref, item]))
  const items: TraktLocalWatchedItem[] = []
  let unmatchedLocal = 0
  for (const ref of new Set(watched)) {
    const item = identities.get(ref)
    if (item) {
      const at = history.find(entry => entry.ref === ref)?.at
      items.push({ ...item, ...(typeof at === 'number' && Number.isFinite(new Date(at).getTime()) ? { watchedAt: new Date(at).toISOString() } : {}) })
    } else if (/^(movie|episode|local-movie|local-episode):/.test(ref)) unmatchedLocal++
  }
  return { items, unmatchedLocal }
}

function identifiersMatch(local: { imdbId?: string; tmdbId?: number }, remote: TraktWatchedMovie['movie']['ids']): boolean {
  const imdb = Boolean(local.imdbId && remote.imdb === local.imdbId)
  const tmdb = Boolean(local.tmdbId && remote.tmdb === local.tmdbId)
  if (local.imdbId && remote.imdb && !imdb) return false
  if (local.tmdbId && remote.tmdb && !tmdb) return false
  return imdb || tmdb
}

/**
 * Pushes locally watched movies and episodes to Trakt.tv via POST /sync/history.
 */
export async function pushWatchedHistory(
  items: TraktLocalWatchedItem[],
  accessToken?: string,
  clientId?: string,
  profileId = 'default',
  assertCurrent?: () => void,
): Promise<{ moviesExported: number; episodesExported: number }> {
  const config = await hydrateTraktConfig(profileId)
  const token = accessToken || config.accessToken
  const cId = (clientId || config.clientId).trim()
  if (items.length === 0) {
    return { moviesExported: 0, episodesExported: 0 }
  }

  if (!token || !cId) throw new Error('Trakt credentials are unavailable.')

  const moviesPayload: Array<Record<string, unknown>> = []
  const showsMap = new Map<string, { title?: string; year?: number; ids: Record<string, string | number>; seasons: Map<number, Array<{ number: number; watched_at?: string }>> }>()

  for (const item of items) {
    if (item.kind === 'movie') {
      const ids: Record<string, string | number> = {}
      if (item.tmdbId) ids.tmdb = item.tmdbId
      if (item.imdbId) ids.imdb = item.imdbId
      if (Object.keys(ids).length === 0) continue
      moviesPayload.push({
        ...(item.title?.trim() ? { title: item.title.trim() } : {}),
        ...(item.year ? { year: item.year } : {}),
        ...(Object.keys(ids).length > 0 ? { ids } : {}),
        ...(item.watchedAt ? { watched_at: item.watchedAt } : {}),
      })
    } else if (item.kind === 'episode' && (item.showImdbId || item.showTmdbId)
      && typeof item.season === 'number' && Number.isSafeInteger(item.season) && item.season >= 0
      && typeof item.episode === 'number' && Number.isSafeInteger(item.episode) && item.episode > 0) {
      const key = item.showImdbId ? `imdb:${item.showImdbId}` : `tmdb:${item.showTmdbId}`
      let entry = showsMap.get(key)
      if (!entry) {
        entry = { title: item.showTitle?.trim(), year: item.year, ids: { ...(item.showImdbId ? { imdb: item.showImdbId } : {}), ...(item.showTmdbId ? { tmdb: item.showTmdbId } : {}) }, seasons: new Map() }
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
    ...(show.title ? { title: show.title } : {}),
    ids: show.ids,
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

  assertCurrent?.()
  const raw = await fetchTrakt(
    'https://api.trakt.tv/sync/history', 'POST', cId, token, JSON.stringify(body),
  )
  const parsed = JSON.parse(raw) as {
    added?: { movies?: number; episodes?: number }
    not_found?: { movies?: unknown[]; shows?: unknown[]; episodes?: unknown[] }
  }
  const moviesExported = parsed?.added?.movies
  const episodesExported = parsed?.added?.episodes
  const episodeCount = showsPayload.reduce((acc, show) => acc + show.seasons.reduce((n, season) => n + season.episodes.length, 0), 0)
  if (typeof moviesExported !== 'number' || typeof episodesExported !== 'number'
    || !Number.isSafeInteger(moviesExported) || !Number.isSafeInteger(episodesExported)
    || moviesExported < 0 || episodesExported < 0
    || moviesExported !== moviesPayload.length || episodesExported !== episodeCount
    || Object.values(parsed.not_found ?? {}).some((value) => !Array.isArray(value) || value.length > 0)) {
    throw new Error('Trakt did not confirm all requested history exports.')
  }
  return { moviesExported, episodesExported }
}

/**
 * Performs a two-way synchronization between Trakt.tv and Kinora viewing history.
 */
export async function performTraktSync(
  onImportWatchedRef: (ref: string, title: string, timestamp: number) => void,
  localWatchedItems: TraktLocalWatchedItem[] = [],
  profileId = 'default',
  options: { isCurrent?: () => boolean; identities?: readonly TraktLocalWatchedItem[]; unmatchedLocal?: number; commitImports?: (rows: readonly { ref: string; title: string; timestamp: number }[]) => boolean | Promise<boolean> } = {},
): Promise<TraktSyncSummary> {
  if (activeSyncProfiles.has(profileId)) throw new Error('A Trakt sync is already running for this profile.')
  activeSyncProfiles.add(profileId)
  const epoch = credentialEpochs.get(profileId) ?? 0
  try {
    const config = await hydrateTraktConfig(profileId)
    if (getTraktCredentialStatus(profileId) === 'failed' || !config.enabled || !config.accessToken || !config.clientId || (config.expiresAt && config.expiresAt <= Date.now())) {
      throw new Error('Trakt account is not connected or has expired.')
    }
    const assertCurrent = () => {
      const latest = loadTraktConfig(profileId)
      if (options.isCurrent?.() === false || (credentialEpochs.get(profileId) ?? 0) !== epoch || !latest.enabled || latest.accessToken !== config.accessToken || latest.clientId !== config.clientId) {
        throw new Error('The Trakt sync owner changed.')
      }
    }
    assertCurrent()

    const [movies, shows] = await Promise.all([
      fetchWatchedMovies(config.accessToken, config.clientId, profileId, assertCurrent),
      fetchWatchedShows(config.accessToken, config.clientId, profileId, assertCurrent),
    ])

    assertCurrent()
    const imports: { ref: string; title: string; timestamp: number }[] = []
    let unmatchedMovies = 0
    let unmatchedEpisodes = 0
    let unmatchedLocal = options.unmatchedLocal ?? 0
    const identities = options.identities ?? traktCatalogueIdentities()
    const matched = new Map<string, { ref: string; title: string; timestamp: number; kind: 'movie' | 'episode' }>()
    const recordMatch = (candidates: TraktLocalWatchedItem[], title: string, timestamp: number, kind: 'movie' | 'episode') => {
      if (candidates.length !== 1) {
        if (kind === 'movie') unmatchedMovies++
        else unmatchedEpisodes++
        return
      }
      const ref = candidates[0]!.ref
      if (!matched.has(ref) || matched.get(ref)!.timestamp < timestamp) matched.set(ref, {ref, title, timestamp, kind})
    }

    for (const movie of movies) {
      recordMatch(identities.filter(item => item.kind === 'movie' && identifiersMatch(item, movie.movie.ids)),
        movie.movie.title, Date.parse(movie.lastWatchedAt), 'movie')
    }
    for (const show of shows) {
      for (const season of show.seasons) {
        for (const episode of season.episodes) {
          recordMatch(identities.filter(item => item.kind === 'episode' && item.season === season.number && item.episode === episode.number
            && identifiersMatch({imdbId:item.showImdbId,tmdbId:item.showTmdbId}, show.show.ids)),
            `${show.show.title} S${season.number}E${episode.number}`, Date.parse(episode.lastWatchedAt), 'episode')
        }
      }
    }
    const moviesImported = [...matched.values()].filter(item => item.kind === 'movie').length
    const episodesImported = matched.size - moviesImported
    for (const {kind: _kind, ...row} of matched.values()) imports.push(row)

    // Export only stable external identities. Titles are display information, never join keys.
    const toExport = localWatchedItems.filter(item => {
      if (item.kind === 'movie' && (item.tmdbId || item.imdbId)) {
        if (movies.some(remote => identifiersMatch(item, remote.movie.ids))) return false
        if (item.watchedAt && Number.isFinite(Date.parse(item.watchedAt))) return true
        unmatchedLocal++
        return false
      }
      if (item.kind === 'episode' && (item.showTmdbId || item.showImdbId)
        && typeof item.season === 'number' && Number.isSafeInteger(item.season) && item.season >= 0
        && typeof item.episode === 'number' && Number.isSafeInteger(item.episode) && item.episode > 0) {
        if (shows.some(show => identifiersMatch({imdbId:item.showImdbId,tmdbId:item.showTmdbId}, show.show.ids)
          && show.seasons.some(season => season.number === item.season && season.episodes.some(ep => ep.number === item.episode)))) return false
        if (item.watchedAt && Number.isFinite(Date.parse(item.watchedAt))) return true
        unmatchedLocal++
        return false
      }
      unmatchedLocal++
      return false
    })

    assertCurrent()
    const { moviesExported, episodesExported } = await pushWatchedHistory(
      toExport,
      config.accessToken,
      config.clientId,
      profileId,
      assertCurrent,
    )

    assertCurrent()
    if (options.commitImports) {
      if (!await options.commitImports(imports)) throw new Error('Kinora could not save imported history.')
    } else {
      for (const item of imports) onImportWatchedRef(item.ref, item.title, item.timestamp)
    }
    assertCurrent()
    const now = new Date().toISOString()
    if (!persistTraktConfig({ ...loadTraktConfig(profileId), lastSyncAt: now, lastSyncUnmatched: {movies:unmatchedMovies,episodes:unmatchedEpisodes,local:unmatchedLocal} }, profileId)) {
      throw new Error('Kinora could not save the sync timestamp.')
    }

    return {
      moviesImported,
      episodesImported,
      moviesExported,
      episodesExported,
      timestamp: now,
      unmatchedMovies, unmatchedEpisodes, unmatchedLocal,
    }
  } finally {
    activeSyncProfiles.delete(profileId)
  }
}
