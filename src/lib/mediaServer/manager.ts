/**
 * Unified Media Server Manager for Kinora.
 *
 * Orchestrates server configurations, connection pooling, and multi-server
 * library aggregation across Jellyfin, Emby, and Plex.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { sharedPlaybackEndpoint } from '../pairedDecoder'
import { JellyfinAdapter } from './jellyfin'
import { EmbyAdapter } from './emby'
import { PlexAdapter, plexClientIdentifier } from './plex'
import { MediaServerCatalogueAccessError } from './transport'
import {musicCatalogueId,type MediaServerMusicCatalogue} from './musicCatalogue'
import { inNativeShell, loadMediaServerTokensVault, saveMediaServerTokensVault } from '../native'
import {
  transcodePresetToBitrate,
  admitPlaybackStopPosition,
  qualifiedMediaServerUrl,
  hasMediaServerCredentialMaterial,
  MediaServerPartialSyncError,
  makeMediaServerSyncOwner,
  sameMediaServerSyncOwner,
  type MediaServerSyncOwner,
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
const usableToken = (token: unknown): token is string => typeof token === 'string' && Boolean(token.trim()) && token.trim() !== '[PROTECTED]'
const sameTokenMap = (actual: Record<string, string> | null, expected: Record<string, string>) => actual !== null && Object.keys(actual).length === Object.keys(expected).length && Object.entries(expected).every(([id, token]) => actual[id] === token)
const accessKey = (id: string) => 'kinora.media_server_catalogue_access.v1.' + encodeURIComponent(id)
const catalogueFenceKey = (id: string) => 'kinora.media_server_catalogue_fence.v1.' + encodeURIComponent(id)
const validGeneration = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
type CatalogueFence = { generation: string; cache: string | null }
type CatalogueAdmission = { status: 'legacy' } | { status: 'bound'; fence: CatalogueFence } | { status: 'blocked' }
function readCatalogueAdmission(owner: MediaServerConfig): CatalogueAdmission {
  try {
    const raw=localStorage.getItem(catalogueFenceKey(owner.id))
    if (raw === null) return owner.catalogueGeneration === undefined ? {status:'legacy'} : {status:'blocked'}
    const value: unknown=JSON.parse(raw)
    if (!value || typeof value !== 'object' || !('generation' in value) || !('cache' in value) ||
        !validGeneration(value.generation) || value.generation !== owner.catalogueGeneration ||
        !(value.cache === null || value.cache === value.generation)) return {status:'blocked'}
    return {status:'bound',fence:{generation:value.generation,cache:value.cache===null?null:value.generation}}
  } catch { return {status:'blocked'} }
}
function saveCatalogueFence(id: string, fence: CatalogueFence): void {
  const key=catalogueFenceKey(id),raw=JSON.stringify(fence)
  try {
    localStorage.setItem(key,raw)
    if(localStorage.getItem(key)!==raw)throw new Error('Unconfirmed catalogue ownership')
  }catch{throw new Error('Could not save media-server catalogue ownership. Reconnect the server before syncing.')}
}
function hasAdmittedCatalogue(owner: MediaServerConfig): boolean {
  const admission=readCatalogueAdmission(owner)
  return admission.status==='legacy'||(admission.status==='bound'&&admission.fence.cache===admission.fence.generation)
}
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
    a.userId === b.userId && a.clientIdentifier === b.clientIdentifier && a.catalogueGeneration === b.catalogueGeneration
}

// Only fields that affect catalogue admission; display name and playback quality
// are deliberately excluded so unrelated edits survive an in-flight sync.
function sameCatalogueScope(a: MediaServerConfig, b: MediaServerConfig) {
  const libraries = (row: MediaServerConfig) => row.libraries?.map(({id, kind, enabled}) => [id, kind, enabled !== false])
  return sameCatalogueSource(a,b) && JSON.stringify(libraries(a)) === JSON.stringify(libraries(b))
}

class CatalogueSourceChanged extends Error {}
// The public route/ref contains source, kind and raw ID, but not library ID.
// A tuple avoids separator aliases while keeping movie and series distinct.
function typedCatalogueIdentity(item: MediaServerItem): string | null {
  if (!item || (item.kind !== 'movie' && item.kind !== 'series') ||
      typeof item.id !== 'string' || !item.id.trim()) return null
  return JSON.stringify([item.kind,item.id])
}
function ambiguousCatalogueIdentities(items: readonly MediaServerItem[]): Set<string> {
  const seen=new Set<string>(),duplicates=new Set<string>()
  for(const item of items){
    const key=typedCatalogueIdentity(item)
    if(key===null)continue
    if(seen.has(key))duplicates.add(key)
    else seen.add(key)
  }
  return duplicates
}
function unambiguousCatalogueItems(items: readonly MediaServerItem[]): MediaServerItem[] {
  const duplicates=ambiguousCatalogueIdentities(items)
  return items.filter(item=>{
    const key=typedCatalogueIdentity(item)
    return key!==null&&!duplicates.has(key)
  })
}
const ambiguousCatalogueMessage='The media server returned ambiguous title identities. Previous cached items were kept. Check the overlapping libraries, then sync again.'

class UnreadableMediaServerCache extends Error {
  constructor(readonly serverId?: string) {
    super('Unreadable media catalogue cache. Stored entries were left unchanged.')
    this.name = 'UnreadableMediaServerCache'
  }
}

export class MediaServerManager {
  private static instance: MediaServerManager
  private unreadableCatalogueOwners = new Set<string>()
  private unreadableCatalogueMap = false
  private catalogueAccess = new Map<string, MediaServerCatalogueAccessIssue | null>()
  private credentialTokens = new Map<string, string>()
  private credentialsReady: Promise<void> | null = null
  private sessionOnlyCredentials = false
  private mutationQueue: Promise<void> = Promise.resolve()
  private episodeGenerations = new Map<string, object>()
  private catalogueOperations = new Map<string, symbol>()
  private syncOwnerOccurrences = new Map<string, symbol>()
  private catalogueMutations = new Set<string>()
  private musicPlaybackOwners = new Map<string, symbol>()
  private musicCatalogueOperations = new Map<string,Map<string,symbol>>()
  private musicCatalogueOwners = new WeakMap<MediaServerMusicCatalogue,{owner:MediaServerConfig;token:string;operation:symbol}>()
  private playbackSessionOwners = new WeakMap<MediaServerPlaybackSession,{
    adapter: JellyfinAdapter | EmbyAdapter | PlexAdapter
    receipt: MediaServerPlaybackSession
    sourceCurrent: () => boolean
    timeline?: {key: string; occurrence: symbol}
  }>()
  // Keyed by the exact evidence object published by the current decoder.
  // Local connection IDs and credential-bearing transport URLs cannot identify
  // the same edition on another device.
  private pairedEditions = new WeakMap<NonNullable<MediaServerPlaybackSession['sourceEvidence']>, {
    identity: string; current: () => boolean
  }>()

  pairedEdition(evidence: MediaServerPlaybackSession['sourceEvidence']) {
    if (!evidence) return null
    const edition = this.pairedEditions.get(evidence)
    return edition?.current() ? edition : null
  }

  private playbackIntents = new Map<string,symbol>()
  private playbackTimelineOwners = new Map<string,symbol>()
  private playbackTimelineQueue = new Map<string,Promise<unknown>>()

  private async serializePlaybackTimeline<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.playbackTimelineQueue.get(key) ?? Promise.resolve()
    const current = previous.catch(()=>undefined).then(work)
    this.playbackTimelineQueue.set(key,current)
    try { return await current } finally {
      if (this.playbackTimelineQueue.get(key) === current) this.playbackTimelineQueue.delete(key)
    }
  }

  private beginCatalogueOperation(id: string): symbol {
    this.episodeGenerations.set(id, {})
    const operation = Symbol()
    this.catalogueOperations.set(id, operation)
    return operation
  }

  private retireMusicAuthority(id: string): void {
    this.musicCatalogueOperations.delete(id)
    this.musicPlaybackOwners.delete(id)
  }

  private retireCatalogueOperation(id: string): void {
    // A scope/connection mutation retires queued intents too, including A→B→A.
    // Discovery and successful publication do not retire this occurrence.
    this.syncOwnerOccurrences.delete(id)
    this.episodeGenerations.set(id, {})
    this.catalogueOperations.delete(id)
    this.retireMusicAuthority(id)
  }

  /** Called at the point a saved/displayed source becomes a sync intent. */
  captureSyncOwner(config: MediaServerConfig): MediaServerSyncOwner {
    let occurrence = this.syncOwnerOccurrences.get(config.id)
    if (!occurrence) {
      occurrence = Symbol()
      this.syncOwnerOccurrences.set(config.id,occurrence)
    }
    return makeMediaServerSyncOwner(config,occurrence)
  }

  private finishCatalogueOperation(id: string, operation: symbol): void {
    if (this.catalogueOperations.get(id) === operation) this.catalogueOperations.delete(id)
  }

  private ownsCatalogueOperation(owner: MediaServerConfig, token: string, operation: symbol): boolean {
    if (this.catalogueMutations.has(owner.id) || this.catalogueOperations.get(owner.id) !== operation ||
        (this.credentialTokens.get(owner.id) || '') !== token) return false
    try {
      const current = this.readServersStrict().find(saved => saved.id === owner.id)
      return Boolean(current && !this.isGuarded(current) && sameCatalogueScope(current, owner))
    } catch { return false }
  }

  private mutateServers<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation)
    this.mutationQueue = next.then(() => undefined, () => undefined)
    return next
  }

  private isGuarded(row: MediaServerConfig): boolean {
    return Boolean(readCatalogueAdmission(row).status==='blocked' || row.requiresReauthentication || (row.sessionOnlyConnection && !this.credentialTokens.has(row.id)))
  }

  private readServersStrict(): MediaServerConfig[] {
    const raw = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
    if (raw === null) return []
    const rows = JSON.parse(raw)
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== 'string' || !row.id)) {
      throw new Error('Saved media server configurations could not be read safely.')
    }
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Saved media server identities are ambiguous.')
    return rows
  }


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
      const configs = parsed.filter((value): value is MediaServerConfig => Boolean(value && typeof value.id === 'string' && value.id.trim()))
      const idCounts=new Map<string,number>()
      for(const config of configs)idCounts.set(config.id,(idCounts.get(config.id)??0)+1)
      // Do not select a winner for duplicate saved source IDs. Independent
      // uniquely identified sources remain readable; writes still fail strict.
      const unique=configs.filter(config=>idCounts.get(config.id)===1)
      if (configs.some((config) => typeof config.authToken === 'string' && config.authToken)) {
        void this.ensureCredentials().catch(() => undefined)
      }
      return unique.map((row) => {
        const { authToken: _authToken, ...config } = row
        return { ...config, authToken: '', ...(this.isGuarded(row) ? { requiresReauthentication: true } : {}) }
      })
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
    return this.mutateServers(() => this.saveServerUnlocked(config))
  }

  private async saveServerUnlocked(config: MediaServerConfig): Promise<void> {
    await this.ensureCredentials()
    const servers = this.loadServers()
    const idx = servers.findIndex((s) => s.id === config.id)
    const guarded = config.requiresReauthentication || (idx >= 0 && servers[idx]?.requiresReauthentication)
    // Callers cannot supply a catalogue generation. Preserve only the manager's
    // current exact generation, or create a checked new one before changing credentials.
    const { authToken: _authToken, catalogueGeneration: _incomingGeneration, ...safeConfig } = config
    const previous = idx >= 0 ? servers[idx] : undefined
    const previousToken = previous ? this.credentialTokens.get(config.id) || '' : ''
    const token = usableToken(config.authToken) ? config.authToken : previousToken
    let toSave: MediaServerConfig = { ...safeConfig, authToken: '', catalogueGeneration:previous?.catalogueGeneration,
      ...(guarded ? { requiresReauthentication: true } : {}) }
    const changesConnection = Boolean(previous && (!sameCatalogueSource(previous,toSave) ||
      Boolean(previous.requiresReauthentication)!==Boolean(toSave.requiresReauthentication) ||
      Boolean(previous.sessionOnlyConnection)!==Boolean(toSave.sessionOnlyConnection) || (!guarded&&token!==previousToken)))
    // Legacy rows for an absent ID must not become attached through re-add.
    // A new direct API ID with no prior state remains compatible with legacy
    // callers; the production saveNewServer path always writes a bound owner.
    const rawCache=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
    const cache:unknown=rawCache===null?{}:JSON.parse(rawCache)
    if(!cache||typeof cache!=='object'||Array.isArray(cache))throw new Error('Media-server cache identities could not be read safely.')
    const orphan = !previous&&(Object.hasOwn(cache,config.id)||localStorage.getItem(catalogueFenceKey(config.id))!==null)
    const requiresFence = changesConnection||orphan
    const changesCatalogue = !previous || !sameCatalogueScope(previous, toSave) || changesConnection
    if (changesCatalogue) {
      this.catalogueMutations.add(config.id)
      this.retireCatalogueOperation(config.id)
    }
    try {
      if (requiresFence) {
        const generation=crypto.randomUUID()
        saveCatalogueFence(config.id,{generation,cache:null})
        toSave={...toSave,catalogueGeneration:generation,lastConnected:undefined,libraries:undefined}
      }
      if (!guarded) {
        const nextTokens = new Map(this.credentialTokens)
        if (usableToken(token)) nextTokens.set(config.id, token)
        else nextTokens.delete(config.id)
        await this.persistTokens(nextTokens)
        if(requiresFence&&inNativeShell()){
          const actual=await loadMediaServerTokensVault()
          if(this.sessionOnlyCredentials||!sameTokenMap(actual,Object.fromEntries(nextTokens)))
            throw new Error('Changed media-server credentials were not securely confirmed. Reconnect before syncing.')
        }else if(requiresFence&&!inNativeShell()&&usableToken(token)){
          // Changed browser credentials have no durable vault. A cold
          // process must not attach its catalogue to a missing/other token.
          toSave={...toSave,sessionOnlyConnection:true}
        }
      }
      // Catalogue operations on unrelated sources may finish during the vault
      // await. Re-read instead of overwriting their checked metadata.
      const latest = this.readServersStrict()
      const currentIndex = latest.findIndex(saved => saved.id === config.id)
      if ((idx >= 0) !== (currentIndex >= 0)) throw new CatalogueSourceChanged()
      if (currentIndex >= 0) {
        const current = latest[currentIndex]!
        if (previous && !sameCatalogueSource(current, previous)) throw new CatalogueSourceChanged()
        latest[currentIndex] = changesCatalogue ? toSave : {
          ...toSave, libraries: current.libraries, lastConnected: current.lastConnected,
        }
      } else latest.push(toSave)
      try {
        const raw=JSON.stringify(latest)
        localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,raw)
        if(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!==raw)throw new Error('Unconfirmed server configuration')
        if(requiresFence)this.setCatalogueAccessIssue(config.id,null)
      } catch {
        throw new Error('Could not save media server configuration. Check available device storage and try again.')
      }
    } finally {
      if (changesCatalogue) this.catalogueMutations.delete(config.id)
    }
  }

  /**
   * Creates a new authenticated connection without inheriting a historical ID or
   * its credentials, catalogue, access marker, or playback state.
   */
  async saveNewServer(
    input: Pick<MediaServerConfig, 'serverType' | 'name' | 'url' | 'authToken' | 'userId' | 'username' | 'transcodeQuality'>,
    restored?: Pick<MediaServerConfig, 'id' | 'serverType' | 'url'>,
  ): Promise<{ id: string; credentialPersistence: 'secure' | 'session-only'; retiredRestoredAddress: boolean; syncOwner: MediaServerSyncOwner }> {
    return this.mutateServers(async () => {
      await this.ensureCredentials()
      if (!usableToken(input.authToken) || (input.serverType !== 'plex' && !input.userId?.trim())) {
        throw new Error('Fresh, verified media-server credentials are required.')
      }
      const native = inNativeShell()
      const previousVault = native ? await loadMediaServerTokensVault() : null
      if (native && previousVault === null) throw new Error('Encrypted media-server credentials are unavailable.')
      const matchesRestored = (row: MediaServerConfig) => Boolean(restored && row.id === restored.id &&
        row.serverType === restored.serverType && row.url === restored.url && this.isGuarded(row))
      const checkRestored = (rows: MediaServerConfig[]) => {
        if (restored && (input.serverType !== restored.serverType || input.url !== restored.url || !rows.some(matchesRestored))) {
          throw new Error('The restored media server changed. Reconnect it again from Sources.')
        }
      }
      const available = (id: string) => {
        const rows = this.readServersStrict()
        checkRestored(rows)
        const rawCache = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
        const cache: unknown = rawCache === null ? {} : JSON.parse(rawCache)
        if (!cache || typeof cache !== 'object' || Array.isArray(cache)) throw new Error('Media-server cache identities could not be read safely.')
        return !rows.some(row => row.id === id) && !this.credentialTokens.has(id) &&
          !Object.hasOwn(previousVault ?? {}, id) && !Object.hasOwn(cache, id) &&
          !this.catalogueAccess.has(id) && localStorage.getItem(accessKey(id)) === null && localStorage.getItem(catalogueFenceKey(id)) === null
      }
      let id: string | undefined
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = `srv-${input.serverType}-${crypto.randomUUID()}`
        if (available(candidate)) { id = candidate; break }
      }
      if (!id) throw new Error('Could not allocate a fresh media-server identity.')
      let vaultAttempted = false
      let secure = false
      try {
        if (native && previousVault !== null) {
          vaultAttempted = true
          const expectedVault = { ...previousVault, [id]: input.authToken }
          secure = await saveMediaServerTokensVault(expectedVault)
          const actualVault = await loadMediaServerTokensVault()
          if (!secure || !sameTokenMap(actualVault, expectedVault)) throw new Error('Encrypted media-server credentials could not be saved.')
        }
        if (!available(id)) throw new Error('Media-server identity changed during saving.')
        const latest = this.readServersStrict()
        checkRestored(latest)
        const generation=id.slice(`srv-${input.serverType}-`.length)
        if(!validGeneration(generation))throw new Error('Invalid media-server generation')
        saveCatalogueFence(id,{generation,cache:null})
        const row: MediaServerConfig = {
          id, catalogueGeneration:generation, serverType: input.serverType, name: input.name, url: input.url,
          authToken: '', userId: input.userId, username: input.username, transcodeQuality: input.transcodeQuality,
          ...(!secure ? { sessionOnlyConnection: true } : {}),
        }
        const retiredRestoredAddress = secure && Boolean(restored)
        const next = retiredRestoredAddress ? latest.map(saved => matchesRestored(saved) ? row : saved) : [...latest, row]
        if (retiredRestoredAddress && restored) this.retireCatalogueOperation(restored.id)
        const raw=JSON.stringify(next)
        localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,raw)
        if(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!==raw)throw new Error('Unconfirmed server configuration')
        this.credentialTokens = new Map(this.credentialTokens).set(id, input.authToken)
        this.sessionOnlyCredentials = this.sessionOnlyCredentials || !secure
        return { id, credentialPersistence: secure ? 'secure' : 'session-only', retiredRestoredAddress, syncOwner:this.captureSyncOwner(row) }
      } catch {
        if (vaultAttempted && previousVault !== null) {
          let rolledBack = false
          try { rolledBack = await saveMediaServerTokensVault(previousVault) && sameTokenMap(await loadMediaServerTokensVault(), previousVault) } catch { /* no verified receipt */ }
          if (!rolledBack) throw new Error('Could not save media server configuration; credential rollback could not be verified. No new server was configured.')
        }
        throw new Error('Could not save media server configuration. Check available storage and credentials, then try again.')
      }
    })
  }

  /**
   * Removes a media server configuration and purges its cached items.
   */
  async removeServer(serverId: string): Promise<void> {
    return this.mutateServers(() => this.removeServerUnlocked(serverId))
  }

  private async removeServerUnlocked(serverId: string): Promise<void> {
    await this.ensureCredentials()
    this.catalogueMutations.add(serverId)
    this.retireCatalogueOperation(serverId)
    try {
      const current = this.loadServers()
      const existing=current.find(s=>s.id===serverId)
      if(!existing)return
      const guarded=existing.requiresReauthentication
      saveCatalogueFence(serverId,{generation:crypto.randomUUID(),cache:null})
      const servers = current.filter((s) => s.id !== serverId)
      const raw=JSON.stringify(servers)
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,raw)
      if(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!==raw)throw new Error('Unconfirmed server removal')
      // A restored address never owned a token or catalogue, including orphaned ID state.
      if (guarded) return
      const nextTokens = new Map(this.credentialTokens)
      nextTokens.delete(serverId)
      await this.persistTokens(nextTokens)
      this.setCatalogueAccessIssue(serverId, null)
      this.clearServerItemsCache(serverId)
    } finally {
      this.catalogueMutations.delete(serverId)
    }
  }

  /**
   * Instantiates the appropriate adapter for a media server configuration.
   */
  getAdapter(config: MediaServerConfig): JellyfinAdapter | EmbyAdapter | PlexAdapter {
    if (config.requiresReauthentication) throw new Error('Restored media server requires a fresh sign-in. Connect again in Sources before syncing or playback.')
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
    const token = usableToken(authToken) ? authToken.trim() : ''
    if ((username && token) || (!username && password) || (authToken && !token) || (serverType === 'plex' && (username || password))) {
      return { success: false, authenticated: false, serverName: 'Server', version: 'Unknown', message: 'Use either a username and password or an access token.' }
    }
    const mockConfig: MediaServerConfig = {
      id: 'test', serverType, name: 'Test Server', url, authToken: token,
    }
    try {
      const adapter = this.getAdapter(mockConfig)
      const result = adapter instanceof PlexAdapter
        ? await adapter.testConnection()
        : await adapter.testConnection(username, password)
      if (!result.success) return { ...result, authenticated: false }
      if (!token && !username) return {
        ...result, authenticated: false, accessToken: undefined, userId: undefined,
        message: 'Server found. Enter credentials and test again before saving.',
      }
      const verifiedToken = username ? result.accessToken : token
      if (!usableToken(verifiedToken)) throw new Error('Media server did not return a usable access token.')
      let userId = result.userId
      if (!(adapter instanceof PlexAdapter)) {
        if (!username) userId = await adapter.getCurrentUser()
        if (typeof userId !== 'string' || !userId.trim()) throw new Error('Media server did not return an authenticated user.')
      }
      const verifiedAdapter = this.getAdapter({ ...mockConfig, authToken: verifiedToken, userId })
      await verifiedAdapter.getLibraries()
      return { ...result, authenticated: true, accessToken: verifiedToken, userId, message: `Authenticated to ${result.serverName} (${result.version}).` }
    } catch {
      return { success: false, authenticated: false, serverName: 'Server', version: 'Unknown', message: 'Could not verify media-server credentials and library access.' }
    }
  }

  /**
   * Discovers libraries for a saved server.
   */
  async discoverLibraries(serverId: string): Promise<MediaServerLibrary[]> {
    await this.ensureCredentials()
    const server = this.loadServers().find((s) => s.id === serverId)
    if (!server) throw new Error(`Server ${serverId} not found.`)

    const token = this.credentialTokens.get(serverId) || ''
    const adapter = this.getAdapter({ ...server, authToken: token })
    const operation = this.beginCatalogueOperation(serverId)
    const owns = () => this.ownsCatalogueOperation(server, token, operation)
    try {
      if (!owns()) throw new CatalogueSourceChanged()
      const libs = await adapter.getLibraries()
      if (!owns() || !this.writeCatalogueMetadata(server, { libraries: libs })) throw new CatalogueSourceChanged()
      return libs
    } catch(error) {
      if(owns()&&error instanceof MediaServerCatalogueAccessError&&error.status===401)this.retireMusicAuthority(serverId)
      throw error
    } finally {
      this.finishCatalogueOperation(serverId, operation)
    }
  }

  /** Read one explicitly enabled music library under the saved source owner.
   * This is session metadata only. Do not put it into the video cache, update
   * a video sync timestamp, persist transport URLs, or infer playback support.
   */
  async readMusicLibraryCatalogue(serverId:string,libraryId:string):Promise<MediaServerMusicCatalogue>{
    await this.ensureCredentials()
    if(!musicCatalogueId(serverId)||!musicCatalogueId(libraryId))throw Error('Invalid music catalogue source identity.')
    const owner=this.readServersStrict().find(row=>row.id===serverId)
    const token=this.credentialTokens.get(serverId)||''
    if(!owner||this.isGuarded(owner)||!usableToken(token)||!this.hasMusicLibrary(owner,libraryId))
      throw Error('Connect and enable the exact music library in Sources before reading its catalogue.')
    let operations=this.musicCatalogueOperations.get(serverId)
    if(!operations){operations=new Map();this.musicCatalogueOperations.set(serverId,operations)}
    const operation=Symbol()
    operations.set(libraryId,operation)
    const owns=()=>this.ownsMusicCatalogue(owner,libraryId,token,operation)
    try{
      if(!owns())throw new CatalogueSourceChanged()
      const tracks=await this.getAdapter({...owner,authToken:token}).getMusicTracks(libraryId,serverId,owns)
      if(!owns())throw new CatalogueSourceChanged()
      if(tracks.some(track=>track.serverId!==serverId||track.serverType!==owner.serverType||track.libraryId!==libraryId||!musicCatalogueId(track.id))||
         new Set(tracks.map(track=>track.id)).size!==tracks.length)throw Error('Unowned music catalogue result.')
      const catalogue:MediaServerMusicCatalogue=Object.freeze({
        serverId,serverType:owner.serverType,libraryId,catalogueGeneration:owner.catalogueGeneration??null,tracks,
      })
      this.musicCatalogueOwners.set(catalogue,{owner,token,operation})
      return catalogue
    }catch(error){
      const retired=!owns()
      // Authentication refusal is source-wide; a library permission refusal
      // retires only this requested library. Neither changes the video marker.
      if(!retired&&error instanceof MediaServerCatalogueAccessError&&error.status===401)this.retireMusicAuthority(serverId)
      if(this.musicCatalogueOperations.get(serverId)?.get(libraryId)===operation){
        operations.delete(libraryId)
        if(!operations.size)this.musicCatalogueOperations.delete(serverId)
      }
      if(error instanceof CatalogueSourceChanged||retired)throw Error('Music source changed before its catalogue finished.')
      throw error
    }
  }

  /** An older/forged catalogue is not authority for a subsequent action. */
  isMusicCatalogueCurrent(catalogue:MediaServerMusicCatalogue):boolean{
    const receipt=this.musicCatalogueOwners.get(catalogue)
    return Boolean(receipt&&this.ownsMusicCatalogue(receipt.owner,catalogue.libraryId,receipt.token,receipt.operation))
  }

  /** Resolves an authenticated direct audio stream URL for an enabled music library track. */
  async resolveMusicTrackStream(serverId: string, libraryId: string, trackId: string): Promise<{ streamUrl: string; direct: true }> {
    await this.ensureCredentials()
    if (!musicCatalogueId(serverId) || !musicCatalogueId(libraryId) || !musicCatalogueId(trackId)) {
      throw Error('Invalid media-server music track identity.')
    }
    const owner = this.readServersStrict().find(row => row.id === serverId)
    const token = this.credentialTokens.get(serverId) || ''
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw Error(describeMediaServerCatalogueAccess(accessIssue))
    if (!owner || this.isGuarded(owner) || !usableToken(token) || !this.hasMusicLibrary(owner, libraryId) || this.catalogueMutations.has(serverId)) {
      throw Error('Connect and enable the exact music library in Sources before playing.')
    }
    // Restoring the same library and token must not revive an earlier
    // authenticated stream lookup. Parallel tracks in one current scope share it.
    const playbackOwner = this.musicPlaybackOwners.get(serverId) ?? Symbol()
    this.musicPlaybackOwners.set(serverId, playbackOwner)
    const owns = () => {
      if (this.musicPlaybackOwners.get(serverId) !== playbackOwner || this.catalogueMutations.has(serverId) ||
          (this.credentialTokens.get(serverId) || '') !== token || this.getCatalogueAccessIssue(serverId)) {
        return false
      }
      try {
        const current = this.readServersStrict().find(row => row.id === serverId)
        return Boolean(current && !this.isGuarded(current) && sameCatalogueScope(current, owner) && this.hasMusicLibrary(current, libraryId))
      } catch {
        return false
      }
    }
    try {
      if (!owns()) throw new CatalogueSourceChanged()
      const resolved = await this.getAdapter({ ...owner, authToken: token }).resolveMusicStream(trackId, owns)
      if (!owns()) throw new CatalogueSourceChanged()
      return { streamUrl: resolved.streamUrl, direct: true }
    } catch (error) {
      const retired = !owns()
      if (!retired && error instanceof MediaServerCatalogueAccessError && error.status === 401) {
        this.retireMusicAuthority(serverId)
      }
      if (error instanceof CatalogueSourceChanged || retired) {
        throw Error('Music source changed before playback was ready.')
      }
      throw error
    }
  }

  private hasMusicLibrary(owner:MediaServerConfig,libraryId:string):boolean{
    const libraries=owner.libraries
    if(!Array.isArray(libraries)||libraries.some(library=>!library||!musicCatalogueId(library.id))||
       new Set(libraries.map(library=>library.id)).size!==libraries.length)return false
    return libraries.some(library=>library.id===libraryId&&library.kind==='music'&&library.enabled!==false)
  }

  private ownsMusicCatalogue(owner:MediaServerConfig,libraryId:string,token:string,operation:symbol):boolean{
    if(this.catalogueMutations.has(owner.id)||this.musicCatalogueOperations.get(owner.id)?.get(libraryId)!==operation||
       this.credentialTokens.get(owner.id)!==token)return false
    try{
      const current=this.readServersStrict().find(row=>row.id===owner.id)
      return Boolean(current&&!this.isGuarded(current)&&sameCatalogueScope(current,owner)&&this.hasMusicLibrary(current,libraryId))
    }catch{return false}
  }

  /**
   * Syncs enabled video libraries, or reports why no import was attempted.
   */
  async syncServer(
    serverId: string,
    expectedOwner?: MediaServerSyncOwner,
    onSettledOwner?: (owner: MediaServerSyncOwner) => void,
  ): Promise<MediaServerSyncResult> {
    // Capture before the first await (or accept the exact already-displayed/saved
    // receipt). A later row with the same ID is not the original sync intent.
    const retired = (): MediaServerSyncResult => ({
      status: 'skipped', reason: 'source-changed', unsupportedLibraryCount: 0, disabledVideoLibraryCount: 0,
    })
    const requested = this.loadServers().find(s => s.id === serverId)
    if (!requested) {
      if (expectedOwner) return retired()
      throw new Error(`Server ${serverId} not found.`)
    }
    const intent = expectedOwner ? Object.freeze({...expectedOwner}) : this.captureSyncOwner(requested)
    if (!sameMediaServerSyncOwner(intent,this.captureSyncOwner(requested))) return retired()
    const reportSettledOwner = (owner: MediaServerSyncOwner) => {
      try { onSettledOwner?.(owner) }
      catch { /* Feedback observation cannot change the manager's result. */ }
    }
    const currentIntent = () => {
      const current = this.loadServers().find(s => s.id === serverId)
      return current && !this.catalogueMutations.has(serverId) &&
        sameMediaServerSyncOwner(intent,this.captureSyncOwner(current)) ? current : null
    }
    try { await this.ensureCredentials() }
    catch (error) {
      const current = currentIntent()
      if (!current) return retired()
      if (!this.catalogueOperations.has(serverId)) reportSettledOwner(this.captureSyncOwner(current))
      throw error
    }
    const initial = currentIntent()
    if (!initial) return retired()
    let server = initial
    const token = this.credentialTokens.get(serverId) || ''
    let adapter: ReturnType<MediaServerManager['getAdapter']>
    try { adapter = this.getAdapter({ ...server, authToken: token }) }
    catch (error) {
      const current = currentIntent()
      if (!current) return retired()
      if (!this.catalogueOperations.has(serverId)) reportSettledOwner(this.captureSyncOwner(current))
      throw error
    }
    const operation = this.beginCatalogueOperation(serverId)
    try {
      if(server.libraries!==undefined&&(!Array.isArray(server.libraries)||new Set(server.libraries.map(library=>library?.id)).size!==server.libraries.length)){
        throw new Error('Saved media-server library identities are ambiguous. Previous cached items were kept. Reconnect the source.')
      }
      const knownScope = server.libraries && classifyMediaServerLibraries(server.libraries)
      // Allow retrying library discovery after the user adds their first video library.
      const ownsCatalogue = () => this.ownsCatalogueOperation(server, token, operation)
      let scope
      try {
        if (!ownsCatalogue()) return retired()
        if (!knownScope || knownScope.skipReason === 'no-libraries' || knownScope.skipReason === 'unsupported') {
          const libraries = await adapter.getLibraries()
          if (!ownsCatalogue() || !this.writeCatalogueMetadata(server, { libraries })) return retired()
          server = { ...server, libraries }
          scope = classifyMediaServerLibraries(libraries)
        } else scope = knownScope
      } catch (error) {
        if (error instanceof CatalogueSourceChanged || !ownsCatalogue()) return retired()
        if (error instanceof MediaServerCatalogueAccessError) {
          if(error.status===401)this.retireMusicAuthority(serverId)
          this.setCatalogueAccessIssue(serverId, error.status)
        }
        throw error
      }
      if (!ownsCatalogue()) return retired()
      const { eligibleLibraries, skipReason, unsupportedLibraryCount, disabledVideoLibraryCount } = scope
      const counts = { unsupportedLibraryCount, disabledVideoLibraryCount }
      if (skipReason) {
        // Current membership already withholds disabled/removed/unsupported
        // rows. A skipped operation is not authority to erase prior bytes.
        return { status: 'skipped', reason: skipReason, ...counts }
      }

      const allItems: MediaServerItem[] = []
      const failedLibraryIds = new Set<string>()
      let accessError: MediaServerCatalogueAccessError | undefined
      let rejectedLibraries = 0
      for (const lib of eligibleLibraries) {
        if (!ownsCatalogue()) return retired()
        try {
          const items = await adapter.getItems(lib.id, server.id, ownsCatalogue)
          if(items.some(item=>item.serverId!==server.id||item.serverType!==server.serverType||item.libraryId!==lib.id||typedCatalogueIdentity(item)===null)){
            throw new Error('Media server returned an unowned catalogue item.')
          }
          allItems.push(...items)
        } catch (error) {
          if (error instanceof MediaServerCatalogueAccessError) {
            if(error.status===401&&ownsCatalogue())this.retireMusicAuthority(serverId)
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

      // Do not use the public filtered projection here: quarantined legacy
      // duplicates in unavailable libraries must not disappear on partial sync.
      const retainedItems = failedLibraryIds.size>0
        ? this.readOwnedCachedRows(server).filter(item=>failedLibraryIds.has(item.libraryId)) : []
      const syncedItems = [...allItems, ...retainedItems]
      if(ambiguousCatalogueIdentities(syncedItems).size>0)throw new Error(ambiguousCatalogueMessage)
      this.cacheServerItems(server, syncedItems)
      if (failedLibraryIds.size > 0) {
        const recovery = accessError ? accessError.status === 401 ? 'signin' : 'permissions' : 'retry'
        throw new MediaServerPartialSyncError(failedLibraryIds.size, eligibleLibraries.length, recovery)
      }
      if (!this.writeCatalogueMetadata(server, { lastConnected: new Date().toISOString() })) return retired()
      this.setCatalogueAccessIssue(serverId, null)

      const receipt = this.catalogueUrlOwner(server)
      if (!receipt || !ownsCatalogue()) return retired()
      return { status: 'synced', items: syncedItems.map(item => this.restoreItemCredentials(item, server, receipt.token)), syncedLibraryCount: eligibleLibraries.length, ...counts }
    } finally {
      // Discovery may legitimately establish a new library scope. Hand local
      // feedback the actual still-owned settlement scope while the manager's
      // operation/token fence is live, never a re-acquired same-ID source.
      if (onSettledOwner && this.ownsCatalogueOperation(server,token,operation)) {
        reportSettledOwner(this.captureSyncOwner(server))
      }
      this.finishCatalogueOperation(serverId, operation)
    }
  }

  /**
   * Retrieves cached items for all servers or a specific server.
   */
  getCachedItems(serverId?: string): MediaServerItem[] {
    void this.ensureCredentials().catch(() => undefined)
    this.unreadableCatalogueOwners.clear()
    this.unreadableCatalogueMap = false
    let map: Record<string, unknown>
    try {
      map=this.readCachedMap()
    } catch (error) {
      if (error instanceof UnreadableMediaServerCache) this.unreadableCatalogueMap = true
      return []
    }
    const result: MediaServerItem[] = []
    const active = this.loadServers()
    for (const server of active.filter((row) => !row.requiresReauthentication && hasAdmittedCatalogue(row) && (serverId === undefined || row.id === serverId))) {
      try {
          const rows=unambiguousCatalogueItems(this.readOwnedCachedRows(server,map))
          const receipt=this.catalogueUrlOwner(server)
          if (receipt) result.push(...rows.map(item=>this.restoreItemCredentials(item,server,receipt.token)))
      } catch (error) {
        if (error instanceof UnreadableMediaServerCache) this.unreadableCatalogueOwners.add(server.id)
      }
    }
    return result
  }

  getCatalogueCacheReadIssue(serverId: string): string | null {
    return this.unreadableCatalogueMap || this.unreadableCatalogueOwners.has(serverId)
      ? 'Cached catalogue unavailable. Stored data was left unchanged; restore readable storage before retrying.'
      : null
  }

  private readCachedMap():Record<string,unknown>{
    const raw=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
    if(!raw)return {}
    let map: unknown
    try { map=JSON.parse(raw) } catch { throw new UnreadableMediaServerCache() }
    if(!map||typeof map!=='object'||Array.isArray(map))throw new UnreadableMediaServerCache()
    return map as Record<string,unknown>
  }

  /** Raw owner rows for retained failed-library reconciliation, not for rendering. */
  private readOwnedCachedRows(server:MediaServerConfig,map?:Record<string,unknown>):MediaServerItem[] {
    if(!hasAdmittedCatalogue(server)||server.requiresReauthentication)return []
    const rows=(map??this.readCachedMap())[server.id]
    if(rows===undefined)return []
    if(!Array.isArray(rows)||rows.some(item=>!item||typeof item!=='object'))throw new UnreadableMediaServerCache(server.id)
    // An absent legacy list is unknown, not a checked empty set. Once
    // discovery establishes a list, only exact current enabled video library
    // members may contribute. Removed/unsupported/ambiguous rows stay on disk.
    if(server.libraries!==undefined&&!Array.isArray(server.libraries))return []
    const libraryCounts=new Map<string,number>()
    for(const library of server.libraries??[]){
      if(typeof library?.id==='string'&&library.id.trim())libraryCounts.set(library.id,(libraryCounts.get(library.id)??0)+1)
    }
    const eligible=server.libraries===undefined?null:new Set(server.libraries.filter(library=>
      library&&libraryCounts.get(library.id)===1&&library.enabled!==false&&(library.kind==='movies'||library.kind==='series')).map(library=>library.id))
    return (rows as MediaServerItem[]).filter(item=>item.serverId===server.id&&item.serverType===server.serverType&&(eligible===null||eligible.has(item.libraryId)))
  }

  /** Refuse raw calls for a quarantined typed identity as well as hiding its cards. */
  private requireUnambiguousCatalogueIdentity(server:MediaServerConfig,id:string,kind?:'movie'|'series'):void {
    const duplicate=ambiguousCatalogueIdentities(this.readOwnedCachedRows(server))
    if((kind?[kind]:['movie','series']).some(type=>duplicate.has(JSON.stringify([type,id])))){
      throw new Error('This media title has an ambiguous source identity. Check the overlapping libraries and sync again in Sources.')
    }
  }

  /** Sync changes catalogue metadata only; don't reopen the credentials save path after a request. */
  private writeCatalogueMetadata(
    owner: MediaServerConfig,
    patch: Pick<Partial<MediaServerConfig>, 'libraries' | 'lastConnected'>,
  ): boolean {
    if(patch.libraries&&new Set(patch.libraries.map(library=>library.id)).size!==patch.libraries.length){
      throw new Error('The media server returned ambiguous library identities. Previous cached items were kept.')
    }
    const servers = this.readServersStrict()
    const idx = servers.findIndex((saved) => !this.isGuarded(saved) && sameCatalogueSource(saved, owner))
    if (idx < 0) return false
    const previous=servers[idx]!, next={...previous,...patch}
    // Library discovery is a publication path too. Retire the independent
    // music owner before a changed scope can be written, even if the old
    // membership reappears later (or the storage write is refused).
    let musicScopeChanged=true
    try{musicScopeChanged=!sameCatalogueScope(previous,next)}catch{/* invalid previous scope cannot retain a receipt */}
    if(musicScopeChanged){this.retireMusicAuthority(owner.id);this.episodeGenerations.set(owner.id,{})}
    servers[idx]=next
    try {
      const raw=JSON.stringify(servers)
      localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,raw)
      if(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!==raw)throw Error('Unconfirmed catalogue metadata')
    } catch {
      this.retireMusicAuthority(owner.id)
      this.episodeGenerations.set(owner.id,{})
      throw new Error('Could not save updated media server catalogue details. Try again.')
    }
    return true
  }

  private cacheServerItems(owner: MediaServerConfig, items: MediaServerItem[]): void {
    const admission=readCatalogueAdmission(owner)
    if(admission.status==='blocked')throw new CatalogueSourceChanged()
    if(items.some(item=>item.serverId!==owner.id||item.serverType!==owner.serverType||typedCatalogueIdentity(item)===null)||ambiguousCatalogueIdentities(items).size>0)throw new Error(ambiguousCatalogueMessage)
    const before=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
    let written:string|undefined
    try {
      const existing:unknown=before===null?{}:JSON.parse(before)
      if(!existing||typeof existing!=='object'||Array.isArray(existing))throw new Error('Unreadable cache')
      const map=existing as Record<string,MediaServerItem[]>
      map[owner.id]=items.map(item=>this.scrubItemCredentials(item,owner,this.credentialTokens.get(owner.id)))
      written=JSON.stringify(map)
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,written)
      if(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)!==written)throw new Error('Unconfirmed catalogue')
      if(admission.status==='bound'&&admission.fence.cache!==admission.fence.generation){
        saveCatalogueFence(owner.id,{generation:admission.fence.generation,cache:admission.fence.generation})
      }
    } catch {
      // The prior exact bytes are restored only if our attempted cache write
      // is still current. If restoration fails, the unadmitted fence remains
      // closed; never reinterpret the orphan as this connection's catalogue.
      try{
        if(written!==undefined&&localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)===written){
          // A fence write can have taken effect before its readback failed.
          // Reclose the new owner's cache admission *before* restoring bytes
          // that may still belong to the old owner. If that cannot be proven,
          // leave only the newly checked rows, never resurrect old bytes.
          if(admission.status==='bound'&&admission.fence.cache===null){
            saveCatalogueFence(owner.id,{generation:admission.fence.generation,cache:null})
          }
          if(before===null)localStorage.removeItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
          else localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,before)
        }
      }catch{}
      throw new Error('Could not save the refreshed media catalogue. Its storage receipt was not confirmed. Check storage and try again.')
    }
  }

  private clearServerItemsCache(serverId: string): void {
    this.retireCatalogueOperation(serverId)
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
    const { adapter, current } = await this.admitSeriesRead(serverId, seriesId)
    try {
      if (!current()) throw new CatalogueSourceChanged()
      const seasons = await adapter.getSeasons(seriesId)
      if (!current()) throw new CatalogueSourceChanged()
      return this.validateSeriesSeasons(seasons, seriesId)
    } catch (error) {
      if (!current() || error instanceof CatalogueSourceChanged) throw Error('Media server source changed before series details finished.')
      throw Error('Could not verify media server seasons.')
    }
  }

  private validateSeriesSeasons(seasons: MediaServerSeason[], seriesId: string): MediaServerSeason[] {
    if (seasons.some(row => row.seriesId !== seriesId || !musicCatalogueId(row.id)) ||
        new Set(seasons.map(row => row.id)).size !== seasons.length) throw Error('Invalid media server season ownership.')
    return seasons
  }

  private async admitSeriesRead(serverId: string, seriesId: string) {
    try { await this.ensureCredentials() } catch { throw Error('Media server credentials could not be verified.') }
    if (!musicCatalogueId(seriesId)) throw Error('Invalid media server series identity.')
    let owner: MediaServerConfig | undefined
    try { owner = this.readServersStrict().find(row => row.id === serverId) } catch { throw Error('Media server source ownership could not be verified.') }
    const token = this.credentialTokens.get(serverId) || ''
    if (!owner || this.isGuarded(owner) || !hasAdmittedCatalogue(owner))
      throw Error('The current media-server catalogue has not been verified. Sync it in Sources before playing.')
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw Error(describeMediaServerCatalogueAccess(accessIssue))
    if (!usableToken(token)) throw Error('Connect the current media server before reading series details.')
    // Unknown or unreadable access state is not an admission.
    const accessCurrent = () => !this.catalogueAccess.has(serverId) && localStorage.getItem(accessKey(serverId)) === null
    const readSeries = (server: MediaServerConfig) => {
      const rows = this.readOwnedCachedRows(server).filter(row => row.id === seriesId && row.kind === 'series')
      if (rows.length !== 1 || rows[0]!.serverType !== server.serverType) return null
      return JSON.stringify(rows[0])
    }
    let series: string | null
    try { series = readSeries(owner); if (!series || !accessCurrent()) throw Error() } catch { throw Error('Series catalogue ownership could not be verified.') }
    const generation = this.episodeGenerations.get(serverId)
    const current = () => {
      try {
        const live = this.readServersStrict().find(row => row.id === serverId)
        return Boolean(live && !this.isGuarded(live) && sameCatalogueScope(live, owner) &&
          hasAdmittedCatalogue(live) && readSeries(live) === series && accessCurrent() &&
          !this.catalogueMutations.has(serverId) && !this.catalogueOperations.has(serverId) &&
          this.episodeGenerations.get(serverId) === generation && this.credentialTokens.get(serverId) === token)
      } catch { return false }
    }
    if (!current()) throw Error('Media server source changed before series details finished.')
    return {adapter: this.getAdapter({...owner, authToken:token}), current}
  }

  /**
   * Fresh parent membership is required before calling the season endpoint.
   * No caller-supplied or cross-generation season ID can authorize a request.
   */
  async getEpisodes(serverId: string, seriesId: string, seasonId: string): Promise<MediaServerEpisode[]> {
    if (!musicCatalogueId(seasonId)) throw Error('Invalid media server season identity.')
    const { adapter, current } = await this.admitSeriesRead(serverId, seriesId)
    try {
      if (!current()) throw new CatalogueSourceChanged()
      const seasons = this.validateSeriesSeasons(await adapter.getSeasons(seriesId), seriesId)
      if (!current()) throw new CatalogueSourceChanged()
      const season = seasons.find(row => row.id === seasonId)
      if (!season) throw Error('Season is not owned by the requested series.')
      const episodes = await adapter.getEpisodes(seriesId, seasonId)
      if (!current()) throw new CatalogueSourceChanged()
      if (episodes.some(row => row.seriesId !== seriesId || row.seasonId !== seasonId || !musicCatalogueId(row.id)) ||
          new Set(episodes.map(row => row.id)).size !== episodes.length) throw Error('Invalid episode ownership.')
      return episodes
    } catch (error) {
      if (!current() || error instanceof CatalogueSourceChanged) throw Error('Media server source changed before series details finished.')
      throw Error('Could not verify media server episode ownership.')
    }
  }

  /**
   * Updates transcoding quality preference or library toggle flags for a saved server.
   */
  async updateServerSettings(
    serverId: string,
    patch: { transcodeQuality?: TranscodeQualityPreset; libraries?: MediaServerLibrary[] },
  ): Promise<MediaServerConfig | null> {
    return this.mutateServers(async () => {
      await this.ensureCredentials()
      const server = this.loadServers().find((s) => s.id === serverId)
      if (!server) return null
      const updated: MediaServerConfig = { ...server, ...patch }
      await this.saveServerUnlocked(updated)
      return updated
    })
  }

  /**
   * Negotiates and starts a Direct Play or server-side HLS Transcoding session.
   */
  async startPlaybackSession(
    serverId: string,
    itemId: string,
    opts: PlaybackSessionOptions = {},
  ): Promise<MediaServerPlaybackSession> {
    const requested = this.loadServers().find(s => s.id === serverId)
    if (!requested) throw new Error(`Server ${serverId} not found.`)
    // Request order decides the current negotiation for a device/endpoint.
    // Plex's explicit client identifier defines its shared timeline; distinct
    // clients on the same endpoint remain independent.
    const endpoint = new URL(requested.url)
    const key = JSON.stringify([requested.serverType,endpoint.origin,endpoint.pathname.replace(/\/+$/, ''),
      ...(requested.serverType === 'plex' ? [plexClientIdentifier(requested.clientIdentifier)] : [])])
    const occurrence = Symbol()
    this.playbackIntents.set(key,occurrence)
    const current = () => this.playbackIntents.get(key)===occurrence
    try { return await this.negotiatePlaybackSession(requested,itemId,opts,current) }
    finally { if (current()) this.playbackIntents.delete(key) }
  }

  private async negotiatePlaybackSession(
    requested: MediaServerConfig, itemId: string, opts: PlaybackSessionOptions, isCurrentIntent: () => boolean,
  ): Promise<MediaServerPlaybackSession> {
    const serverId = requested.id
    const intent = this.captureSyncOwner(requested)
    const changed = () => new Error('Media-server source changed before playback was ready. Select the current source again.')
    await this.ensureCredentials()
    const server = this.loadServers().find(s => s.id === serverId)
    if (!isCurrentIntent() || !server || !sameMediaServerSyncOwner(intent,this.captureSyncOwner(server)) || this.catalogueMutations.has(serverId)) throw changed()
    if(!hasAdmittedCatalogue(server))throw new Error('The current media-server catalogue has not been verified. Sync it in Sources before playing.')
    const accessIssue = this.getCatalogueAccessIssue(serverId)
    if (accessIssue) throw new Error(describeMediaServerCatalogueAccess(accessIssue))
    this.requireUnambiguousCatalogueIdentity(server,itemId)
    const token = this.credentialTokens.get(serverId) || ''
    const sourceCurrent = () => {
      const current = this.loadServers().find(s=>s.id===serverId)
      if (!current || !sameMediaServerSyncOwner(intent,this.captureSyncOwner(current)) || this.catalogueMutations.has(serverId) ||
          (this.credentialTokens.get(serverId) || '') !== token || !hasAdmittedCatalogue(current) || this.getCatalogueAccessIssue(serverId)) return false
      try { this.requireUnambiguousCatalogueIdentity(current,itemId); return true }
      catch { return false }
    }
    const ownsPlaybackSource = () => isCurrentIntent() && sourceCurrent()

    const effectiveOpts: PlaybackSessionOptions = {
      ...opts,
      maxBitrate: opts.maxBitrate ?? transcodePresetToBitrate(server.transcodeQuality),
      preferHlsTranscode:
        opts.preferHlsTranscode ??
        (server.transcodeQuality !== undefined && server.transcodeQuality !== 'original'),
    }

    const adapter = this.getAdapter({ ...server, authToken: token })
    if (!ownsPlaybackSource()) throw changed()
    let timeline: {key: string; occurrence: symbol} | undefined
    const notify = async (sessionId: string, action: () => Promise<void>): Promise<boolean> => {
      if (!ownsPlaybackSource()) return false
      // A local server ID or credential replacement must not make a shared
      // provider timeline unique. Plex's callback supplies its exact client ID;
      // Jellyfin/Emby supply their server-issued playback session ID.
      const endpoint = new URL(server.url)
      const key = JSON.stringify([server.serverType,endpoint.origin,endpoint.pathname.replace(/\/+$/, ''),
        server.serverType === 'plex' ? sessionId : sessionId.toLowerCase()])
      return this.serializePlaybackTimeline(key, async () => {
        if (!ownsPlaybackSource()) return false
        const occurrence = Symbol()
        this.playbackTimelineOwners.set(key,occurrence)
        timeline = {key,occurrence}
        await action()
        return true
      })
    }
    const started = server.serverType === 'plex'
      ? await (adapter as PlexAdapter).startPlaybackSession(serverId,itemId,effectiveOpts,
          this.getCachedItems(serverId).find(it=>it.id===itemId&&it.kind==='movie')?.streamUrl,notify)
      : await (adapter as JellyfinAdapter | EmbyAdapter).startPlaybackSession(serverId,itemId,effectiveOpts,notify)
    const identityMatches = started.serverId===serverId && started.serverType===server.serverType && started.itemId===itemId
    const timelineOwned = () => timeline && this.playbackTimelineOwners.get(timeline.key)===timeline.occurrence
    if (!identityMatches || !ownsPlaybackSource() || (timeline && !timelineOwned())) {
      // Negotiation alone is not evidence of an active playback timeline.
      if (identityMatches && (timelineOwned() || (server.serverType==='plex' && timeline))) {
        await this.stopAdmittedPlayback({adapter,receipt:started,timeline},null)
      }
      throw changed()
    }
    this.playbackSessionOwners.set(started,{adapter,receipt:{...started},timeline,sourceCurrent})
    const evidence = started.sourceEvidence
    if (evidence && started.mediaSourceId === evidence.mediaSourceId && server.serverType !== 'plex') {
      const base = sharedPlaybackEndpoint(server.url)
      if (base && !base.search && !base.hash) {
        const identity = JSON.stringify([server.serverType, base.origin, base.pathname.replace(/\/+$/, ''), itemId, evidence.mediaSourceId])
        const current = () => this.playbackSessionOwners.has(started) && sourceCurrent() && (!timeline || !!timelineOwned())
        this.pairedEditions.set(evidence, Object.freeze({ identity, current }))
      }
    }
    return started
  }

  private async stopAdmittedPlayback(
    admitted: {adapter: JellyfinAdapter | EmbyAdapter | PlexAdapter; receipt: MediaServerPlaybackSession; timeline?: {key: string; occurrence: symbol}},
    positionMs: number | null,
  ): Promise<void> {
    if (!admitted.timeline) return
    const {key,occurrence}=admitted.timeline
    await this.serializePlaybackTimeline(key, async () => {
      const current = () => this.playbackTimelineOwners.get(key)===occurrence
      // Plex may still own a unique retired transcode nonce, but only the
      // current client timeline may emit a shared stopped state.
      if (!current() && admitted.receipt.serverType!=='plex') return
      try {
        await admitted.adapter.stopPlaybackSession(admitted.receipt,positionMs,current)
      } catch { /* best-effort original session cleanup */ }
      finally { if (current()) this.playbackTimelineOwners.delete(key) }
    })
  }

  /** Stops only the exact manager-admitted session, using its original adapter. */
  async stopPlaybackSession(
    session: MediaServerPlaybackSession,
    positionMs: number | null = null,
  ): Promise<void> {
    const admitted = this.playbackSessionOwners.get(session)
    if (!admitted) return
    this.playbackSessionOwners.delete(session)
    await this.stopAdmittedPlayback(admitted,admitPlaybackStopPosition(positionMs))
  }

  /** Reports progress only through the exact admitted playback receipt. */
  async reportProgress(
    session: MediaServerPlaybackSession,
    update: Omit<PlaybackProgressUpdate,'itemId'|'playSessionId'|'mediaSourceId'>,
  ): Promise<void> {
    const admitted=this.playbackSessionOwners.get(session)
    if (!admitted || !admitted.sourceCurrent() || !Number.isSafeInteger(update.positionMs) ||
        !Number.isSafeInteger(update.durationMs) || update.positionMs<0 || update.durationMs<=0 ||
        update.positionMs>update.durationMs || update.positionMs>Math.floor(Number.MAX_SAFE_INTEGER/10000)) return
    const receipt=admitted.receipt
    const evidence:PlaybackProgressUpdate={
      itemId:receipt.itemId,playSessionId:receipt.playSessionId,mediaSourceId:receipt.mediaSourceId,
      positionMs:update.positionMs,durationMs:update.durationMs,isPaused:update.isPaused===true,
      isCompleted:update.isCompleted===true && update.positionMs/update.durationMs>=0.9,
    }
    const publish=async()=> {
      if (!admitted.sourceCurrent()) return
      try { await admitted.adapter.reportProgress(evidence) } catch { /* non-fatal original owner report */ }
    }
    if (!admitted.timeline) return
    const {key,occurrence}=admitted.timeline
    await this.serializePlaybackTimeline(key,async()=>{
      if(this.playbackTimelineOwners.get(key)!==occurrence) return
      await publish()
    })
  }

  private ensureCredentials(): Promise<void> {
    if (this.credentialsReady) return this.credentialsReady
    this.credentialsReady = (async () => {
      const rawServers = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
      const parsed: unknown = rawServers ? JSON.parse(rawServers) : []
      const servers = Array.isArray(parsed) ? parsed : []
      const legacyTokens = new Map<string, string>()
      const guardedIds = new Set(servers.filter(server => server?.requiresReauthentication && typeof server.id === 'string').map(server => server.id))
      const seenIds=new Set<string>()
      for(const server of servers){
        if(typeof server?.id!=='string')continue
        if(seenIds.has(server.id))guardedIds.add(server.id)
        seenIds.add(server.id)
      }
      for (const server of servers) {
        if (server && typeof server.id === 'string' && !guardedIds.has(server.id) && usableToken(server.authToken)) {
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
          this.credentialTokens = new Map(Object.entries(saved).filter(([, token]) => usableToken(token)))
          for (const [id, token] of legacyTokens) this.credentialTokens.set(id, token)
          if (legacyTokens.size && !(await saveMediaServerTokensVault(Object.fromEntries(this.credentialTokens)))) {
            this.sessionOnlyCredentials = true
          }
        }
      } else {
        this.credentialTokens = new Map(legacyTokens)
      }
      if (legacyTokens.size || servers.some(server => server && typeof server.authToken === 'string' && Boolean(server.authToken))) {
        localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify(servers.map(({ authToken: _token, ...server }) => server)))
      }
      const rawItems = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
      if (rawItems) {
        const itemMap = JSON.parse(rawItems) as Record<string, MediaServerItem[]>
        const scrubbed = Object.fromEntries(Object.entries(itemMap).map(([id, items]) => {
          const matches = servers.filter(row => row?.id === id) as MediaServerConfig[]
          const owner = matches.length === 1 ? matches[0] : undefined
          return [id,items.map(item=>this.migrateItemCredentials(item,
            owner && item.serverId===owner.id && item.serverType===owner.serverType ? owner : undefined,
            this.credentialTokens.get(id)))]
        }))
        // Do not rewrite unchanged legacy bytes merely because a cold read
        // quarantines ambiguous identities. Credential scrubbing is unchanged.
        if(JSON.stringify(scrubbed)!==JSON.stringify(itemMap))localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify(scrubbed))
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

  private migrateItemCredentials(item: MediaServerItem, owner?: MediaServerConfig, token?: string): MediaServerItem {
    const migrate=(url:string|null|undefined,role:'stream'|'artwork')=>{
      if (!hasMediaServerCredentialMaterial(url,token)) return url
      return owner ? qualifiedMediaServerUrl(url,owner.url,role,token,owner.serverType) : null
    }
    return {...item,streamUrl:migrate(item.streamUrl,'stream')||'',posterUrl:migrate(item.posterUrl,'artwork'),backdropUrl:migrate(item.backdropUrl,'artwork')}
  }

  private scrubItemCredentials(item: MediaServerItem, owner?: MediaServerConfig, token?: string): MediaServerItem {
    const scrub=(url:string|null|undefined,role:'stream'|'artwork')=>
      url===undefined||url===null||url==='' ? url :
        owner ? qualifiedMediaServerUrl(url,owner.url,role,token,owner.serverType) : null
    return {...item,streamUrl:scrub(item.streamUrl,'stream')||'',posterUrl:scrub(item.posterUrl,'artwork'),backdropUrl:scrub(item.backdropUrl,'artwork')}
  }

  // Qualify once per server batch, not once per title. Subsequent URL
  // mapping is synchronous and performs no credential or storage reads.
  private catalogueUrlOwner(owner: MediaServerConfig): {token: string | undefined} | null {
    const token = this.credentialTokens.get(owner.id)
    try {
      const raw = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
      const rows: unknown = raw === null ? [] : JSON.parse(raw)
      if (!Array.isArray(rows)) return null
      const matches = rows.filter(row => row && typeof row === 'object' && row.id === owner.id) as MediaServerConfig[]
      const current = matches.length === 1 ? matches[0] : undefined
      if (!current || !sameCatalogueScope(current,owner) || this.isGuarded(current) ||
          !hasAdmittedCatalogue(current) || this.catalogueMutations.has(owner.id) ||
          this.credentialTokens.get(owner.id) !== token) return null
      return {token}
    } catch { return null }
  }

  private restoreItemCredentials(item: MediaServerItem, owner: MediaServerConfig, token: string | undefined): MediaServerItem {
    if (item.serverId !== owner.id || item.serverType !== owner.serverType ||
        !['plex','jellyfin','emby'].includes(owner.serverType)) {
      return {...item,streamUrl:'',posterUrl:null,backdropUrl:null}
    }
    const currentToken=usableToken(token)?token:undefined
    const project=(url:string|null|undefined,role:'stream'|'artwork')=>
      url===undefined||url===null||url==='' ? url : qualifiedMediaServerUrl(url,owner.url,role,currentToken,owner.serverType,true)
    return {...item,streamUrl:project(item.streamUrl,'stream')||'',posterUrl:project(item.posterUrl,'artwork'),backdropUrl:project(item.backdropUrl,'artwork')}
  }

}

export const mediaServerManager = MediaServerManager.getInstance()
