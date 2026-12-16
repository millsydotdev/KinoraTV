/**
 * Unified Media Server Manager for Kinora.
 *
 * Orchestrates server configurations, connection pooling, and multi-server
 * library aggregation across Jellyfin, Emby, and Plex.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { JellyfinAdapter } from './jellyfin'
import { EmbyAdapter } from './emby'
import { PlexAdapter } from './plex'
import { MediaServerCatalogueAccessError } from './transport'
import { inNativeShell, loadMediaServerTokensVault, saveMediaServerTokensVault } from '../native'
import {
  transcodePresetToBitrate,
  type MediaServerConfig,
  type MediaServerConnectionTest,
  type MediaServerItem,
  type MediaServerLibrary,
  type MediaServerSyncResult,
  type MediaServerSyncSkipReason,
  type MediaServerSeason,
  type MediaServerEpisode,
  type MediaServerPlaybackSession,
  type PlaybackProgressUpdate,
  type PlaybackSessionOptions,
  type TranscodeQualityPreset,
} from './types'

export const MEDIA_SERVERS_STORAGE_KEY = 'kinora.media_servers.v1'
export const MEDIA_SERVER_ITEMS_STORAGE_KEY = 'kinora.media_server_items.v1'
const accessKey = (id: string) => 'kinora.media_server_catalogue_access.v1.' + encodeURIComponent(id)
export type MediaServerCatalogueAccessIssue = 401 | 403

export function describeMediaServerCatalogueAccess(status: MediaServerCatalogueAccessIssue): string {
  return status === 401
    ? 'Cached information only. Verify your media-server sign-in, then sync it in Sources before playing.'
    : 'Cached information only. Check permissions on your media server, then sync it in Sources before playing.'
}

/** Only movies and series can be imported into the current video catalogue. */
export function classifyMediaServerLibraries(libraries: readonly MediaServerLibrary[]) {
  const videoLibraries = libraries.filter((library) => library.kind === 'movies' || library.kind === 'series')
  const eligibleLibraries = videoLibraries.filter((library) => library.enabled !== false)
  const skipReason: MediaServerSyncSkipReason | undefined = eligibleLibraries.length > 0
    ? undefined
    : libraries.length === 0 ? 'no-libraries' : videoLibraries.length === 0 ? 'unsupported' : 'disabled'

  return {
    eligibleLibraries,
    skipReason,
    unsupportedLibraryCount: libraries.length - videoLibraries.length,
    disabledVideoLibraryCount: videoLibraries.length - eligibleLibraries.length,
  }
}

function sameCatalogueSource(a: MediaServerConfig, b: MediaServerConfig) {
  return a.id === b.id && a.serverType === b.serverType && a.url === b.url &&
    a.userId === b.userId && a.clientIdentifier === b.clientIdentifier
}

class CatalogueSourceChanged extends Error {}

export class MediaServerManager {
  private static instance: MediaServerManager
  private catalogueAccess = new Map<string, MediaServerCatalogueAccessIssue | null>()
  private credentialTokens = new Map<string, string>()
  private credentialsReady: Promise<void> | null = null
  private sessionOnlyCredentials = false

  static getInstance(): MediaServerManager {
    if (!this.instance) {
      this.instance = new MediaServerManager()
    }
    return this.instance
  }

  /**
   * Retrieves saved media server configurations from persistent storage.
   */
  loadServers(): MediaServerConfig[] {
    void this.ensureCredentials().catch(() => undefined)
    try {
      const raw = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const configs = parsed.filter((value): value is MediaServerConfig => Boolean(value && typeof value.id === 'string'))
      if (configs.some((config) => typeof config.authToken === 'string' && config.authToken)) {
        void this.ensureCredentials().catch(() => undefined)
      }
      return configs.map(({ authToken: _authToken, ...config }) => ({ ...config, authToken: '' }))
    } catch {
      return []
    }
  }

  getCatalogueAccessIssue(serverId: string): MediaServerCatalogueAccessIssue | null {
    if (this.catalogueAccess.has(serverId)) return this.catalogueAccess.get(serverId) ?? null
    try {
      const saved = localStorage.getItem(accessKey(serverId))
      return saved === '401' ? 401 : saved === '403' ? 403 : null
    } catch {
      return null
    }
  }

  private setCatalogueAccessIssue(serverId: string, issue: MediaServerCatalogueAccessIssue | null): void {
    try {
      if (issue === null) localStorage.removeItem(accessKey(serverId))
      else localStorage.setItem(accessKey(serverId), String(issue))
      this.catalogueAccess.delete(serverId)
    } catch {
      // Denial still takes effect in this running session if the device cache is not writable.
      this.catalogueAccess.set(serverId, issue)
    }
  }

  hydrateCredentials(): Promise<void> {
    return this.ensureCredentials()
  }

  credentialsAreSessionOnly(): boolean {
    return this.sessionOnlyCredentials
  }

  /**
   * Saves or updates a media server configuration.
   */
  async saveServer(config: MediaServerConfig): Promise<void> {
    await this.ensureCredentials()
    const token = config.authToken || this.credentialTokens.get(config.id) || ''
    const nextTokens = new Map(this.credentialTokens)
    if (token) nextTokens.set(config.id, token)
    await this.persistTokens(nextTokens)
    const servers = this.loadServers()
    const { authToken: _authToken, ...safeConfig } = config
    const idx = servers.findIndex((s) => s.id === config.id)
    if (idx >= 0) {
      servers[idx] = { ...safeConfig, authToken: '' }
    } else {
      servers.push({ ...safeConfig, authToken: '' })
    }
    try {
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify(servers))
    } catch {
      throw new Error('Could not save media server configuration. Check available device storage and try again.')
    }
  }

  /**
   * Removes a media server configuration and purges its cached items.
   */
  async removeServer(serverId: string): Promise<void> {
    await this.ensureCredentials()
    const servers = this.loadServers().filter((s) => s.id !== serverId)
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify(servers))
    const nextTokens = new Map(this.credentialTokens)
    nextTokens.delete(serverId)
    await this.persistTokens(nextTokens)
    this.setCatalogueAccessIssue(serverId, null)
    try {
      this.clearServerItemsCache(serverId)
    } catch {
      // Storage safety
    }
  }

  /**
   * Instantiates the appropriate adapter for a media server configuration.
   */
  getAdapter(config: MediaServerConfig): JellyfinAdapter | EmbyAdapter | PlexAdapter {
    switch (config.serverType) {
      case 'jellyfin':
        return new JellyfinAdapter({
          url: config.url,
          authToken: config.authToken,
          userId: config.userId,
        })
      case 'emby':
        return new EmbyAdapter({
          url: config.url,
          authToken: config.authToken,
          userId: config.userId,
        })
      case 'plex':
        return new PlexAdapter({
          url: config.url,
          authToken: config.authToken,
          clientIdentifier: config.clientIdentifier,
        })
      default:
        throw new Error(`Unsupported media server type: ${config.serverType}`)
    }
  }

  /**
   * Tests connection to a server with supplied parameters.
   */
  async testConnection(
    serverType: MediaServerConfig['serverType'],
    url: string,
    authToken?: string,
    username?: string,
    password?: string,
  ): Promise<MediaServerConnectionTest> {
    const mockConfig: MediaServerConfig = {
      id: 'test',
      serverType,
      name: 'Test Server',
      url,
      authToken: authToken || '',
    }
    const adapter = this.getAdapter(mockConfig)
    if (serverType === 'jellyfin') {
      return (adapter as JellyfinAdapter).testConnection(username, password)
    } else if (serverType === 'emby') {
      return (adapter as EmbyAdapter).testConnection(username, password)
    } else {
      return (adapter as PlexAdapter).testConnection()
    }
  }

  /**
   * Discovers libraries for a saved server.
   */
  async discoverLibraries(serverId: string): Promise<MediaServerLibrary[]> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)

    const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
    const libs = await adapter.getLibraries()

    if (!this.writeCatalogueMetadata(server, { libraries: libs })) throw new CatalogueSourceChanged()
    return libs
  }

  /**
   * Syncs enabled video libraries, or reports why no import was attempted.
   */
  async syncServer(serverId: string): Promise<MediaServerSyncResult> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)

    const knownScope = server.libraries && classifyMediaServerLibraries(server.libraries)
    // Allow retrying library discovery after the user adds their first video library.
    const retired = (): MediaServerSyncResult => ({
      status: 'skipped', reason: 'source-changed', unsupportedLibraryCount: 0, disabledVideoLibraryCount: 0,
    })
    const ownsCatalogue = () => this.loadServers().some((saved) => sameCatalogueSource(saved, server))
    let scope
    try {
      scope = !knownScope || knownScope.skipReason === 'no-libraries' || knownScope.skipReason === 'unsupported'
        ? classifyMediaServerLibraries(await this.discoverLibraries(serverId))
        : knownScope
    } catch (error) {
      if (error instanceof CatalogueSourceChanged || !ownsCatalogue()) return retired()
      if (error instanceof MediaServerCatalogueAccessError) this.setCatalogueAccessIssue(serverId, error.status)
      throw error
    }
    if (!ownsCatalogue()) return retired()
    const { eligibleLibraries, skipReason, unsupportedLibraryCount, disabledVideoLibraryCount } = scope
    const counts = { unsupportedLibraryCount, disabledVideoLibraryCount }
    if (skipReason) {
      // Explicitly disabled libraries must no longer contribute to the cache.
      if (skipReason === 'disabled') this.cacheServerItems(serverId, [])
      return { status: 'skipped', reason: skipReason, ...counts }
    }

    const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
    const allItems: MediaServerItem[] = []
    const failedLibraryIds = new Set<string>()
    let accessError: MediaServerCatalogueAccessError | undefined
    let rejectedLibraries = 0
    for (const lib of eligibleLibraries) {
      if (!ownsCatalogue()) return retired()
      try {
        const items = adapter instanceof PlexAdapter
          ? await adapter.getItems(lib.id, server.id)
          : await adapter.getItems(lib.id, server.id, ownsCatalogue)
        allItems.push(...items)
      } catch (error) {
        if (error instanceof MediaServerCatalogueAccessError) {
          accessError ??= error
          rejectedLibraries++
        }
        failedLibraryIds.add(lib.id)
      }
    }

    // Removal or replacing the connection retires outstanding item results, even on a successful response.
    if (!ownsCatalogue()) return retired()
    if (failedLibraryIds.size === eligibleLibraries.length) {
      if (accessError && rejectedLibraries === eligibleLibraries.length) this.setCatalogueAccessIssue(serverId, accessError.status)
      throw accessError ?? new Error('Could not sync any media libraries. Cached items were kept.')
    }

    const retainedItems = this.getCachedItems(serverId).filter((item) => failedLibraryIds.has(item.libraryId))
    const syncedItems = [...allItems, ...retainedItems]
    this.cacheServerItems(serverId, syncedItems)
    if (failedLibraryIds.size > 0) {
      const recovery = accessError ? accessError.status === 401 ? ' Sign in again on your media server.' : ' Check permissions on your media server.' : ''
      throw new Error(`Could not sync ${failedLibraryIds.size} of ${eligibleLibraries.length} media libraries. Previous items for those libraries were kept.${recovery}`)
    }
    if (!this.writeCatalogueMetadata(server, { lastConnected: new Date().toISOString() })) return retired()
    this.setCatalogueAccessIssue(serverId, null)

    return { status: 'synced', items: syncedItems, syncedLibraryCount: eligibleLibraries.length, ...counts }
  }

  /**
   * Retrieves cached items for all servers or a specific server.
   */
  getCachedItems(serverId?: string): MediaServerItem[] {
    void this.ensureCredentials().catch(() => undefined)
    try {
      const raw = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
      if (!raw) return []
      const map: Record<string, MediaServerItem[]> = JSON.parse(raw)
      const active = this.loadServers()
      return active.filter((server) => serverId === undefined || server.id === serverId)
        .flatMap((server) => {
          // A disabled library stops contributing immediately, even when a previous sync's cache remains.
          const disabledLibraries = new Set(Array.isArray(server.libraries) ? server.libraries.flatMap((library) =>
            library?.enabled === false && typeof library.id === 'string' ? [library.id] : []) : [])
          return (map[server.id] || []).filter((item) => item.serverId === server.id && !disabledLibraries.has(item.libraryId))
        })
        .map((item) => this.restoreItemCredentials(item))
    } catch {
      return []
    }
  }

  /** Sync changes catalogue metadata only; don't reopen the credentials save path after a request. */
  private writeCatalogueMetadata(
    owner: MediaServerConfig,
    patch: Pick<Partial<MediaServerConfig>, 'libraries' | 'lastConnected'>,
  ): boolean {
    const servers = this.loadServers()
    const idx = servers.findIndex((saved) => sameCatalogueSource(saved, owner))
    if (idx < 0) return false
    servers[idx] = { ...servers[idx]!, ...patch }
    try {
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify(servers))
    } catch {
      throw new Error('Could not save updated media server catalogue details. Try again.')
    }
    return true
  }

  private cacheServerItems(serverId: string, items: MediaServerItem[]): void {
    try {
      const raw = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
      const map: Record<string, MediaServerItem[]> = raw ? JSON.parse(raw) : {}
      map[serverId] = items.map((item) => this.scrubItemCredentials(item))
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify(map))
    } catch {
      // Callers must not stamp a new successful sync before the catalogue is durable.
      throw new Error('Could not save the refreshed media catalogue. The previous catalogue was not changed. Check storage and try again.')
    }
  }

  private clearServerItemsCache(serverId: string): void {
    try {
      const raw = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
      if (!raw) return
      const map: Record<string, MediaServerItem[]> = JSON.parse(raw)
      delete map[serverId]
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify(map))
    } catch {
      // Storage safety
    }
  }

  /**
   * Retrieves seasons for a TV series on a media server.
   */
  async getSeasons(serverId: string, seriesId: string): Promise<MediaServerSeason[]> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw new Error(describeMediaServerCatalogueAccess(accessIssue))
    const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
    return adapter.getSeasons(seriesId)
  }

  /**
   * Retrieves episodes for a TV series and season on a media server.
   */
  async getEpisodes(serverId: string, seriesId: string, seasonId: string): Promise<MediaServerEpisode[]> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw new Error(describeMediaServerCatalogueAccess(accessIssue))
    const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
    return adapter.getEpisodes(seriesId, seasonId)
  }

  /**
   * Updates transcoding quality preference or library toggle flags for a saved server.
   */
  async updateServerSettings(
    serverId: string,
    patch: { transcodeQuality?: TranscodeQualityPreset; libraries?: MediaServerLibrary[] },
  ): Promise<MediaServerConfig | null> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) return null
    const updated: MediaServerConfig = {
      ...server,
      ...patch,
    }
    await this.saveServer(updated)
    return updated
  }

  /**
   * Negotiates and starts a Direct Play or server-side HLS Transcoding session.
   */
  async startPlaybackSession(
    serverId: string,
    itemId: string,
    opts: PlaybackSessionOptions = {},
  ): Promise<MediaServerPlaybackSession> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw new Error(describeMediaServerCatalogueAccess(accessIssue))

    const effectiveOpts: PlaybackSessionOptions = {
      ...opts,
      maxBitrate: opts.maxBitrate ?? transcodePresetToBitrate(server.transcodeQuality),
      preferHlsTranscode:
        opts.preferHlsTranscode ??
        (server.transcodeQuality !== undefined && server.transcodeQuality !== 'original'),
    }

    const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
    if (server.serverType === 'plex') {
      const cached = this.getCachedItems(serverId).find((it) => it.id === itemId)
      return (adapter as PlexAdapter).startPlaybackSession(
        serverId,
        itemId,
        effectiveOpts,
        cached?.streamUrl,
      )
    }
    return (adapter as JellyfinAdapter | EmbyAdapter).startPlaybackSession(
      serverId,
      itemId,
      effectiveOpts,
    )
  }

  /**
   * Reports playback stop and terminates active server-side transcoding jobs.
   */
  async stopPlaybackSession(
    session: MediaServerPlaybackSession,
    positionMs = 0,
  ): Promise<void> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === session.serverId)
    if (!server) return
    try {
      const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(session.serverId) || '' })
      await adapter.stopPlaybackSession(session, positionMs)
    } catch {
      // Non-fatal
    }
  }

  /**
   * Reports playback progress back to the upstream media server.
   */
  async reportProgress(serverId: string, update: PlaybackProgressUpdate): Promise<void> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) return
    try {
      const adapter = this.getAdapter({ ...server, authToken: this.credentialTokens.get(serverId) || '' })
      await adapter.reportProgress(update)
    } catch {
      // Non-fatal
    }
  }

  private ensureCredentials(): Promise<void> {
    if (this.credentialsReady) return this.credentialsReady
    this.credentialsReady = (async () => {
      const rawServers = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
      const parsed: unknown = rawServers ? JSON.parse(rawServers) : []
      const servers = Array.isArray(parsed) ? parsed : []
      const legacyTokens = new Map<string, string>()
      for (const server of servers) {
        if (server && typeof server.id === 'string' && typeof server.authToken === 'string' && server.authToken) {
          legacyTokens.set(server.id, server.authToken)
        }
      }
      this.credentialTokens = new Map(legacyTokens)
      if (inNativeShell()) {
        const saved = await loadMediaServerTokensVault()
        if (!saved) {
          if (!legacyTokens.size) throw new Error('Could not load encrypted media-server credentials.')
          this.sessionOnlyCredentials = true
        } else {
          this.credentialTokens = new Map(Object.entries(saved))
          for (const [id, token] of legacyTokens) this.credentialTokens.set(id, token)
          if (legacyTokens.size && !(await saveMediaServerTokensVault(Object.fromEntries(this.credentialTokens)))) {
            this.sessionOnlyCredentials = true
          }
        }
      } else {
        this.credentialTokens = new Map(legacyTokens)
      }
      if (legacyTokens.size) {
        localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify(servers.map(({ authToken: _token, ...server }) => server)))
      }
      const rawItems = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
      if (rawItems) {
        const itemMap = JSON.parse(rawItems) as Record<string, MediaServerItem[]>
        const scrubbed = Object.fromEntries(Object.entries(itemMap).map(([id, items]) => [id, items.map((item) => this.scrubItemCredentials(item))]))
        localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify(scrubbed))
      }
    })().catch((error) => {
      this.credentialsReady = null
      throw error
    })
    return this.credentialsReady
  }

  private async persistTokens(tokens: Map<string, string>): Promise<void> {
    if (inNativeShell() && !(await saveMediaServerTokensVault(Object.fromEntries(tokens)))) {
      this.sessionOnlyCredentials = true
      this.credentialTokens = tokens
      return
    }
    this.credentialTokens = tokens
    this.sessionOnlyCredentials = false
  }

  private scrubUrl(url: string | null | undefined): string | null | undefined {
    if (!url) return url
    try {
      const parsed = new URL(url)
      for (const key of [...parsed.searchParams.keys()]) {
        if (/^(api_?key|token|access_token|x-plex-token|authorization)$/i.test(key)) parsed.searchParams.delete(key)
      }
      return parsed.toString()
    } catch {
      return url
    }
  }

  private scrubItemCredentials(item: MediaServerItem): MediaServerItem {
    return { ...item, streamUrl: this.scrubUrl(item.streamUrl) || '', posterUrl: this.scrubUrl(item.posterUrl), backdropUrl: this.scrubUrl(item.backdropUrl) }
  }

  private restoreItemCredentials(item: MediaServerItem): MediaServerItem {
    const token = this.credentialTokens.get(item.serverId)
    if (!token) return item
    const addToken = (url: string | null | undefined) => {
      if (!url) return url
      try {
        const parsed = new URL(url)
        parsed.searchParams.set(item.serverType === 'plex' ? 'X-Plex-Token' : 'api_key', token)
        return parsed.toString()
      } catch {
        return url
      }
    }
    return {
      ...item,
      streamUrl: addToken(item.streamUrl) || '',
      ...(item.posterUrl ? { posterUrl: addToken(item.posterUrl) } : {}),
      ...(item.backdropUrl ? { backdropUrl: addToken(item.backdropUrl) } : {}),
    }
  }
}

export const mediaServerManager = MediaServerManager.getInstance()
