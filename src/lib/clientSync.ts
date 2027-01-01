/**
 * Client Mode Synchronization Engine for Kinora.
 * Handles client-to-server connection, pairing, initial catalogue synchronization,
 * real-time SSE updates, and watch progress synchronization.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useEffect, useState } from 'react'
import { findPairedArtworkRow,type PairedArtworkIdentity } from './pairedXtreamArtwork'
import {
  clientServerRequest,
  connectClientServerSse,
  disconnectClientServerSse,
  fetchClientServerArtwork,
  inNativeShell,
  type RemoteChannelSummary,
  type RemoteEpgProgramme,
  type RemoteMediaItem,
  type RemoteSourceSummary,
  type RemoteLibrarySummary,
} from './native'

export interface RemoteMembershipBatchOutcome {
  accepted: string[]
  unchanged: string[]
  unconfirmed: string[]
  stale: boolean
}

export type ClientSyncStatus = 'disconnected' | 'connecting' | 'connected' | 'syncing' | 'error'

export interface ServerSyncInfo {
  appName: string
  version: string
  apiVersion?: string
  minCompatibleClientVersion?: string
  health?: string
  uptimeSecs?: number
  trustedDevicesCount?: number
  connectedClients?: number
  mode: string
  localIp: string
  port: number
  serverUrl: string
}

export interface ServerCompatibilityReport {
  status: 'compatible' | 'clientOutdated' | 'serverOutdated' | 'unknown'
  clientVersion: string
  serverVersion: string | null
  message: string
}

type Semver = { core: [number, number, number]; prerelease: string[] | null }

function parseSemver(v: string): Semver | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(v.trim())
  if (!match) return null
  const core = [match[1], match[2], match[3]].map(Number)
  if (core.some((part) => !Number.isSafeInteger(part))) return null
  const prerelease = match[4]?.split('.') ?? null
  if (prerelease?.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return null
  return { core: core as Semver['core'], prerelease }
}

function compareSemver(a: Semver, b: Semver): number {
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i]! - b.core[i]!
  }
  if (a.prerelease === null || b.prerelease === null) {
    return a.prerelease === b.prerelease ? 0 : a.prerelease === null ? 1 : -1
  }
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const left = a.prerelease[i]
    const right = b.prerelease[i]
    if (left === undefined || right === undefined) return left === right ? 0 : left === undefined ? -1 : 1
    if (left === right) continue
    const leftNumeric = /^\d+$/.test(left)
    const rightNumeric = /^\d+$/.test(right)
    if (leftNumeric && rightNumeric) {
      if (left.length !== right.length) return left.length - right.length
      return left < right ? -1 : 1
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    return left < right ? -1 : 1
  }
  return 0
}

/**
 * Evaluates compatibility between the local Kinora client version and a connected Kinora Server.
 */
export function evaluateServerCompatibility(
  clientVersion: string,
  serverInfo: ServerSyncInfo | null,
): ServerCompatibilityReport {
  if (!serverInfo?.version) {
    return {
      status: 'unknown',
      clientVersion,
      serverVersion: null,
      message: 'Not connected to a Kinora Server.',
    }
  }
  const c = parseSemver(clientVersion)
  const s = parseSemver(serverInfo.version)
  if (!c || !s) {
    return {
      status: 'unknown',
      clientVersion,
      serverVersion: serverInfo.version,
      message: `Connected to Kinora Server v${serverInfo.version}.`,
    }
  }

  if (serverInfo.minCompatibleClientVersion) {
    const minC = parseSemver(serverInfo.minCompatibleClientVersion)
    if (minC && compareSemver(c, minC) < 0) {
      return {
        status: 'clientOutdated',
        clientVersion,
        serverVersion: serverInfo.version,
        message: `Kinora Server v${serverInfo.version} requires client v${serverInfo.minCompatibleClientVersion} or newer (installed: v${clientVersion}). Update this client.`,
      }
    }
  }

  if (compareSemver(c, s) > 0) {
    return {
      status: 'serverOutdated',
      clientVersion,
      serverVersion: serverInfo.version,
      message: `Connected Kinora Server v${serverInfo.version} is older than client v${clientVersion}. Update Kinora Server for full feature compatibility.`,
    }
  }

  return {
    status: 'compatible',
    clientVersion,
    serverVersion: serverInfo.version,
    message: `Client v${clientVersion} is compatible with Kinora Server v${serverInfo.version}${serverInfo.apiVersion ? ` (API ${serverInfo.apiVersion})` : ''}.`,
  }
}

export interface ClientSyncState {
  status: ClientSyncStatus
  serverUrl: string | null
  authToken: string | null
  tlsFingerprint: string | null
  serverInfo: ServerSyncInfo | null
  lastSyncTime: number | null
  error: string | null
  sources: RemoteSourceSummary[]
  channels: RemoteChannelSummary[]
  epg: RemoteEpgProgramme[]
  media: RemoteMediaItem[]
  library: RemoteLibrarySummary | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

function isRemoteChannels(value: unknown): value is RemoteChannelSummary[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' &&
    (item.number === undefined || item.number === null || isFiniteNumber(item.number)) &&
    ['group', 'logo', 'currentProgramme', 'streamUrl'].every((key) => item[key] === undefined || item[key] === null || typeof item[key] === 'string'))
}

function isRemoteSources(value: unknown): value is RemoteSourceSummary[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.label === 'string' &&
    typeof item.origin === 'string' && typeof item.kind === 'string' && isFiniteNumber(item.channelCount) && item.channelCount >= 0)
}

function isRemoteLibrary(value: unknown): value is RemoteLibrarySummary {
  return isRecord(value) && isStringArray(value.favourites) && isStringArray(value.watchlist) && Array.isArray(value.watchProgress) &&
    value.watchProgress.every((item) => isRecord(item) && typeof item.itemRef === 'string' && typeof item.title === 'string' &&
      isFiniteNumber(item.position) && item.position >= 0 && isFiniteNumber(item.duration) && item.duration >= 0 && isFiniteNumber(item.updatedAt))
}

function isRemoteEpg(value: unknown): value is RemoteEpgProgramme[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.channelId === 'string' && typeof item.title === 'string' &&
    isFiniteNumber(item.start) && isFiniteNumber(item.stop) && item.stop > item.start)
}

function isRemoteMedia(value: unknown): value is RemoteMediaItem[] {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.kind === 'string' &&
    typeof item.title === 'string' && isStringArray(item.genres) &&
    (item.year === undefined || item.year === null || isFiniteNumber(item.year)) &&
    (item.rating === undefined || item.rating === null || isFiniteNumber(item.rating)) &&
    (item.durationSecs === undefined || item.durationSecs === null || isFiniteNumber(item.durationSecs)))
}

const SERVER_URL_KEY = 'kinora.platform.serverUrl.v1'
const AUTH_TOKEN_KEY = 'kinora.platform.authToken.v1'
const TLS_FINGERPRINT_KEY = 'kinora.platform.tlsFingerprint.v1'

class ClientSyncManager {
  private state: ClientSyncState = {
    status: 'disconnected',
    serverUrl: null,
    authToken: null,
    tlsFingerprint: null,
    serverInfo: null,
    lastSyncTime: null,
    error: null,
    sources: [],
    channels: [],
    epg: [],
    media: [],
    library: null,
  }

  private listeners = new Set<() => void>()
  private eventSource: EventSource | null = null
  private unlistenNativeSse: (() => void) | null = null
  private sseConnectionSeq = 0
  private connectionGeneration = 0
  private pendingStreamGeneration: number | null = null
  private syncSequence = 0
  private refreshingConnection = false
  private syncPlayOwnerRevision = 0
  private mediaArtworkRevision = 0
  private pendingMembershipRequests = new Map<string, object>()
  private pendingMembershipBatches = new Map<string, object>()
  private nativeSseQueue: Promise<void> = Promise.resolve()
  private syncPlayListeners = new Set<(event: Record<string, unknown>) => void>()

  private queueNativeSse(operation: () => Promise<unknown>): Promise<void> {
    const queued = this.nativeSseQueue.then(async () => { await operation() })
    this.nativeSseQueue = queued.catch(() => {})
    return queued
  }

  private async lanRequest(
    serverUrl: string,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    authToken?: string | null,
    body?: unknown,
    fingerprint = this.state.tlsFingerprint ?? ''
  ): Promise<{ ok: boolean; status: number; json: <T = unknown>() => Promise<T> }> {
    const cleanUrl = serverUrl.replace(/\/+$/, '')
    const generation = this.connectionGeneration
    const checkPairing = (status: number) => {
      // 401 rejects this pairing. A 403 can deny only a particular operation.
      if (status === 401 && authToken && generation === this.connectionGeneration &&
          authToken === this.state.authToken && cleanUrl === this.state.serverUrl &&
          fingerprint === (this.state.tlsFingerprint ?? '')) this.retireProfileSession('revoked')
    }
    if (inNativeShell()) {
      const nativeRes = await clientServerRequest(
        cleanUrl,
        fingerprint,
        method,
        path,
        authToken ?? null,
        body !== undefined ? JSON.stringify(body) : null
      )
      checkPairing(nativeRes.status)
      return {
        ok: nativeRes.ok,
        status: nativeRes.status,
        json: async <T = unknown>() => JSON.parse(nativeRes.body) as T,
      }
    }

    const headers: Record<string, string> = {}
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`
    }

    const hasHeaders = Object.keys(headers).length > 0
    const init: RequestInit | undefined =
      method === 'GET' && !hasHeaders && body === undefined
        ? undefined
        : {
            ...(method !== 'GET' ? { method } : {}),
            ...(hasHeaders ? { headers } : {}),
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          }

    const res = init ? await fetch(`${cleanUrl}${path}`, init) : await fetch(`${cleanUrl}${path}`)
    checkPairing(res.status)
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 500),
      json: async <T = unknown>() => (await res.json()) as T,
    }
  }

  constructor() {
    try {
      if (typeof localStorage === 'undefined') return
      const savedUrl = localStorage.getItem(SERVER_URL_KEY)
      const savedFingerprint = localStorage.getItem(TLS_FINGERPRINT_KEY)
      // Remove credentials written by older builds; browser storage is not a credential vault.
      localStorage.removeItem(AUTH_TOKEN_KEY)
      if (savedUrl && savedFingerprint && inNativeShell()) {
        this.state.serverUrl = savedUrl
        this.state.tlsFingerprint = savedFingerprint
      }
    } catch {
      // Pairing remains available in memory when browser storage is blocked.
    }
  }

  public getState(): ClientSyncState {
    return { ...this.state }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public subscribeSyncPlayEvents(listener: (event: Record<string, unknown>) => void): () => void {
    this.syncPlayListeners.add(listener)
    return () => this.syncPlayListeners.delete(listener)
  }

  public getSyncPlayOwnerRevision(): number { return this.syncPlayOwnerRevision }

  public async requestSyncPlay(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const { serverUrl, authToken, tlsFingerprint } = this.state
    if (this.state.status !== 'connected' || !serverUrl || !authToken) return null
    const generation = this.connectionGeneration
    const ownerRevision = this.syncPlayOwnerRevision
    try {
      const res = await this.lanRequest(serverUrl, 'POST', '/api/syncplay/room', authToken, body, tlsFingerprint ?? '')
      if (generation !== this.connectionGeneration || ownerRevision !== this.syncPlayOwnerRevision || this.state.status !== 'connected' ||
          serverUrl !== this.state.serverUrl || authToken !== this.state.authToken) return null
      const payload = await res.json<unknown>()
      if (generation !== this.connectionGeneration || ownerRevision !== this.syncPlayOwnerRevision || this.state.status !== 'connected' || !isRecord(payload)) return null
      return { ...payload, _httpStatus: res.status, _httpOk: res.ok }
    } catch {
      return null
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (e) {
        console.error('Error in ClientSync listener:', e)
      }
    }
  }

  public setServerConfig(serverUrl: string, authToken: string, tlsFingerprint: string): boolean {
    const cleanUrl = serverUrl.replace(/\/+$/, '')
    if (cleanUrl !== this.state.serverUrl || authToken !== this.state.authToken || tlsFingerprint !== this.state.tlsFingerprint) {
      this.syncPlayOwnerRevision += 1
      this.disconnect()
      this.state.serverInfo = null
      this.state.lastSyncTime = null
      this.state.library = null
      this.state.sources = []
      this.state.channels = []
      this.state.epg = []
      this.state.media = []
    }
    this.state.serverUrl = cleanUrl
    this.state.authToken = authToken
    this.state.tlsFingerprint = tlsFingerprint
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SERVER_URL_KEY, this.state.serverUrl)
        localStorage.setItem(TLS_FINGERPRINT_KEY, tlsFingerprint)
      }
    } catch {
      this.notify()
      return false
    }
    this.notify()
    return true
  }

  public clearServerConfig(): void {
    this.syncPlayOwnerRevision++
    this.disconnect()
    this.state.serverUrl = null
    this.state.authToken = null
    this.state.tlsFingerprint = null
    this.state.serverInfo = null
    this.state.library = null
    this.state.sources = []
    this.state.channels = []
    this.state.epg = []
    this.state.media = []
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SERVER_URL_KEY)
        localStorage.removeItem(AUTH_TOKEN_KEY)
        localStorage.removeItem(TLS_FINGERPRINT_KEY)
      }
    } catch {
      // Clear the in-memory pairing even when browser storage cannot be changed.
    }
    this.notify()
  }

  public async pairWithServer(
    serverUrl: string,
    pin: string,
    fingerprint: string,
    deviceName = 'Kinora Client',
    deviceType = 'desktopclient'
  ): Promise<boolean> {
    const cleanUrl = serverUrl.replace(/\/+$/, '')
    if (!inNativeShell()) {
      this.state.status = 'error'
      this.state.error = 'Pairing is available only in the Kinora app, which verifies the server certificate.'
      this.notify()
      return false
    }
    const generation = ++this.connectionGeneration
    this.state.status = 'connecting'
    this.state.error = null
    this.notify()

    const normalizedFingerprint = fingerprint.replace(/:/g, '').trim().toUpperCase()
    if (!cleanUrl.startsWith('https://') || !/^[A-F0-9]{64}$/.test(normalizedFingerprint)) {
      this.state.status = 'error'
      this.state.error = 'Enter an HTTPS server address and verify its 64-digit SHA-256 certificate fingerprint.'
      this.notify()
      return false
    }

    try {
      const res = await this.lanRequest(cleanUrl, 'POST', '/pair', null, {
        pin: pin.trim(),
        deviceName,
        deviceType,
      }, normalizedFingerprint)
      if (generation !== this.connectionGeneration) return false

      const data = await res.json<{ ok?: boolean; token?: string; error?: string }>()
      if (generation !== this.connectionGeneration) return false
      if (res.ok && data.ok && data.token) {
        const persisted = this.setServerConfig(cleanUrl, data.token, normalizedFingerprint)
        const connected = await this.connect()
        if (connected && !persisted) {
          this.state.error = 'Connection is active for this session only because browser storage is unavailable.'
          this.notify()
        }
        return connected
      } else {
        this.state.status = 'error'
        this.state.error = data.error || 'Pairing rejected by server'
        this.notify()
        return false
      }
    } catch (e) {
      if (generation !== this.connectionGeneration) return false
      this.state.status = 'error'
      this.state.error = e instanceof Error ? e.message : 'Failed to reach Kinora server'
      this.notify()
      return false
    }
  }

  public async connect(): Promise<boolean> {
    const generation = ++this.connectionGeneration
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) {
      this.state.status = 'disconnected'
      this.notify()
      return false
    }

    this.state.status = 'connecting'
    this.state.error = null
    this.notify()

    try {
      // 1. Verify server info
      const infoRes = await this.lanRequest(serverUrl, 'GET', '/api/info')
      if (generation !== this.connectionGeneration) return false
      if (!infoRes.ok) throw new Error('Server info unreachable')
      const info = await infoRes.json<ServerSyncInfo>()
      if (generation !== this.connectionGeneration) return false
      this.state.serverInfo = info

      // A newer refresh can supersede this one. Only the winning, complete
      // synchronization may publish connected status and start events.
      this.pendingStreamGeneration = generation
      const synced = await this.syncAll()
      return synced && generation === this.connectionGeneration && this.getState().status === 'connected'
    } catch (e) {
      if (generation !== this.connectionGeneration) return false
      this.state.status = 'error'
      this.state.error = e instanceof Error ? e.message : 'Connection failed'
      this.notify()
      return false
    }
  }

  public disconnect(): void {
    this.connectionGeneration++
    this.pendingStreamGeneration = null
    this.pendingMembershipRequests.clear()
    this.pendingMembershipBatches.clear()
    this.sseConnectionSeq += 1
    if (this.eventSource) {
      this.eventSource.close()
      this.eventSource = null
    }
    if (this.unlistenNativeSse) {
      this.unlistenNativeSse()
      this.unlistenNativeSse = null
    }
    if (inNativeShell()) {
      void this.queueNativeSse(() => disconnectClientServerSse())
    }
    this.state.status = 'disconnected'
    this.notify()
  }

  // Server identity and certificate hints can be reused; the in-memory
  // pairing and all principal data belong to one admitted local viewer.
  public retireProfileSession(reason: 'profile' | 'revoked' | 'unbound'): void {
    if (reason === 'profile' && !this.state.authToken && this.state.status !== 'connecting') return
    this.syncPlayOwnerRevision++
    this.mediaArtworkRevision++
    // A newly paired device can still need owner approval on the server.
    // Keep its session credential only for that same viewer's explicit retry.
    if (reason !== 'unbound') this.state.authToken = null
    this.state.library = null
    this.state.media = []
    this.state.sources = []
    this.state.channels = []
    this.state.epg = []
    this.state.lastSyncTime = null
    this.state.serverInfo = null
    this.state.error = null
    this.disconnect()
    if (reason !== 'profile') {
      this.state.status = 'error'
      this.state.error = reason === 'revoked'
        ? 'The server refused this pairing. Pair this device again.'
        : 'The server could not confirm this profile. Ask the server owner to check the device binding, then retry.'
      this.notify()
    }
  }

  private async personalRequest(
    serverUrl: string, authToken: string, path: '/api/library' | '/api/sync/library' | '/api/sync/progress',
    body?: unknown,
  ) {
    if (path !== '/api/library' && (this.state.status !== 'connected' || !this.state.library)) {
      throw new Error('No confirmed paired library.')
    }
    const generation = this.connectionGeneration
    const response = await this.lanRequest(serverUrl, path === '/api/library' ? 'GET' : 'POST', path, authToken, body)
    if (generation !== this.connectionGeneration) throw new Error('Paired session changed.')
    if (response.status === 403) this.retireProfileSession('unbound')
    return response
  }

  public async syncAll(): Promise<boolean> {
    const generation = this.connectionGeneration
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return false

    const sequence = ++this.syncSequence
    const current = () => sequence === this.syncSequence && generation === this.connectionGeneration &&
      serverUrl === this.state.serverUrl && authToken === this.state.authToken
    if (this.state.status !== 'syncing') this.refreshingConnection = this.state.status === 'connected'
    const wasConnected = this.refreshingConnection
    this.state.status = 'syncing'
    this.state.error = null
    this.notify()

    try {
      // Fetch channels, sources, library, EPG, and media catalogue in parallel
      const [channelsRes, sourcesRes, libraryRes, epgRes, mediaRes] = await Promise.all([
        this.lanRequest(serverUrl, 'GET', '/api/channels', authToken),
        this.lanRequest(serverUrl, 'GET', '/api/sources', authToken),
        this.personalRequest(serverUrl, authToken, '/api/library'),
        this.lanRequest(serverUrl, 'GET', '/api/epg', authToken).catch(() => null),
        this.lanRequest(serverUrl, 'GET', '/api/media', authToken).catch(() => null),
      ])
      if (!current()) return false

      const [channels, sources, library, epg, media] = await Promise.all([
        channelsRes.ok ? channelsRes.json<unknown>() : undefined,
        sourcesRes.ok ? sourcesRes.json<unknown>() : undefined,
        libraryRes.ok ? libraryRes.json<unknown>() : undefined,
        epgRes?.ok ? epgRes.json<unknown>() : undefined,
        mediaRes?.ok ? mediaRes.json<unknown>() : undefined,
      ])
      if (!current()) return false
      const channelsValid = channelsRes.ok && isRemoteChannels(channels)
      const sourcesValid = sourcesRes.ok && isRemoteSources(sources)
      const libraryValid = libraryRes.ok && isRemoteLibrary(library)
      const epgValid = Boolean(epgRes?.ok && isRemoteEpg(epg))
      const mediaValid = Boolean(mediaRes?.ok && isRemoteMedia(media))
      const failed = !channelsValid || !sourcesValid || !libraryValid || !epgValid || !mediaValid
      if (channelsValid) this.state.channels = channels
      if (sourcesValid) this.state.sources = sources
      this.state.library = libraryValid ? library : null
      if (epgRes?.ok && isRemoteEpg(epg)) this.state.epg = epg
      if (mediaRes?.ok && isRemoteMedia(media)) { this.state.media = media; this.mediaArtworkRevision++ }

      if (failed) {
        this.state.error = 'Server synchronization was incomplete. Check the connection and retry.'
        this.state.status = wasConnected ? 'connected' : 'error'
      } else {
        if (this.pendingStreamGeneration === generation) {
          this.pendingStreamGeneration = null
          this.connectEventStream()
        }
        this.state.lastSyncTime = Math.floor(Date.now() / 1000)
        this.state.status = 'connected'
      }
      this.notify()
      return !failed
    } catch {
      if (!current()) return false
      this.state.library = null
      this.state.error = 'Server synchronization failed. Remote library unavailable. Check the connection and retry.'
      this.state.status = wasConnected ? 'connected' : 'error'
      this.notify()
      return false
    }
  }

  public async syncWatchProgress(
    itemRef: string,
    title: string,
    position: number,
    duration: number
  ): Promise<boolean> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return false

    try {
      const res = await this.personalRequest(serverUrl, authToken, '/api/sync/progress', {
        itemRef,
        title,
        position,
        duration,
        updatedAt: Math.floor(Date.now() / 1000),
      })
      return res.ok
    } catch {
      return false
    }
  }

  public async removeWatchProgress(itemRef: string): Promise<boolean> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return false

    try {
      const res = await this.personalRequest(serverUrl, authToken, '/api/sync/progress', {
        itemRef,
        remove: true,
      })
      return res.ok
    } catch {
      return false
    }
  }

  public async toggleLibraryItem(
    action: 'toggle_favourite' | 'toggle_watchlist' | 'add_favourite' | 'remove_favourite' | 'add_watchlist' | 'remove_watchlist' | 'mark_watched',
    id: string
  ): Promise<boolean> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return false

    try {
      const res = await this.personalRequest(serverUrl, authToken, '/api/sync/library', {
        action,
        id,
      })
      return res.ok
    } catch {
      return false
    }
  }

  public isMembershipRequestPending(list: 'favourites' | 'watchlist', id: string): boolean {
    return this.pendingMembershipBatches.has(JSON.stringify([this.connectionGeneration, list])) ||
      this.pendingMembershipRequests.has(JSON.stringify([this.connectionGeneration, list, id]))
  }
  public isMembershipBatchPending(list: 'favourites' | 'watchlist'): boolean {
    const key = JSON.stringify([this.connectionGeneration, list])
    return this.pendingMembershipBatches.has(key) ||
      [...this.pendingMembershipRequests.keys()].some(request => request.startsWith(key.slice(0,-1) + ','))
  }

  /** Request an explicit server-owned membership change. An HTTP receipt is not durable-save proof. */
  public async requestLibraryMembership(
    list: 'favourites' | 'watchlist', id: string, include: boolean, batchToken?: object,
  ): Promise<'accepted' | 'failed' | 'stale' | 'unchanged' | 'busy'> {
    const { status, serverUrl, authToken, tlsFingerprint, library } = this.state
    if (status !== 'connected' || !serverUrl || !authToken || !library || !isStringArray(library[list])) return 'failed'
    const generation = this.connectionGeneration
    const batch = this.pendingMembershipBatches.get(JSON.stringify([generation, list]))
    if (batch && batch !== batchToken) return 'busy'
    const key = JSON.stringify([generation, list, id])
    if (this.pendingMembershipRequests.has(key)) return 'busy'
    if (library[list].includes(id) === include) return 'unchanged'
    const pending = {}
    this.pendingMembershipRequests.set(key, pending)
    const action = list === 'favourites'
      ? include ? 'add_favourite' : 'remove_favourite'
      : include ? 'add_watchlist' : 'remove_watchlist'
    try {
      const accepted = await this.toggleLibraryItem(action, id)
      if (generation !== this.connectionGeneration || serverUrl !== this.state.serverUrl ||
        authToken !== this.state.authToken || tlsFingerprint !== this.state.tlsFingerprint) return 'stale'
      return accepted ? 'accepted' : 'failed'
    } finally {
      if (this.pendingMembershipRequests.get(key) === pending) this.pendingMembershipRequests.delete(key)
    }
  }

  /** One bounded sequential server-owned batch. Stop when either owner changes. */
  public async requestLibraryMembershipBatch(
    list: 'watchlist' | 'favourites', refs: readonly string[], include: boolean,
    ownerCurrent: () => boolean,
  ): Promise<RemoteMembershipBatchOutcome> {
    const ids = [...new Set(refs)]
    const result: RemoteMembershipBatchOutcome = { accepted: [], unchanged: [], unconfirmed: [], stale: false }
    const { serverUrl, authToken, tlsFingerprint } = this.state
    const generation = this.connectionGeneration
    if (ids.length > 100 || this.isMembershipBatchPending(list)) {
      result.unconfirmed = ids
      return result
    }
    const current = () => ownerCurrent() && generation === this.connectionGeneration &&
      serverUrl === this.state.serverUrl && authToken === this.state.authToken && tlsFingerprint === this.state.tlsFingerprint
    const key = JSON.stringify([generation, list]), token = {}
    this.pendingMembershipBatches.set(key, token)
    try {
      for (const [i, id] of ids.entries()) {
        if (!current()) {
          result.stale = true
          result.unconfirmed.push(...ids.slice(i))
          break
        }
        const receipt = await this.requestLibraryMembership(list, id, include, token)
        if (!current() || receipt === 'stale') {
          result.stale = true
          result.unconfirmed.push(...ids.slice(i))
          break
        }
        if (receipt === 'accepted') result.accepted.push(id)
        else if (receipt === 'unchanged') result.unchanged.push(id)
        else result.unconfirmed.push(id)
      }
      return result
    } finally {
      if (this.pendingMembershipBatches.get(key) === token) this.pendingMembershipBatches.delete(key)
    }
  }

  /** Opaque connection generation, without exposing a token or fingerprint. */
  public getCastPairingRevision(): number { return this.connectionGeneration }

  /** SyncPlay additionally requires a confirmed library scope on this connection. */
  public canUsePairedSyncPlay(): boolean {
    const { serverUrl, library } = this.state
    return !!serverUrl && !!library && this.canCastTo(serverUrl)
  }

  /** Outbound casting reuses only the already admitted native client
   * pairing. Inbound trusted-device names are not outbound credentials. */
  public canCastTo(targetUrl: string): boolean {
    const canonicalOrigin = (value: string | null): string | null => {
      if (!value || value !== value.trim()) return null
      try {
        const parsed = new URL(value)
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
            parsed.pathname !== '/' || parsed.search || parsed.hash) return null
        return parsed.origin
      } catch { return null }
    }
    const target = canonicalOrigin(targetUrl)
    const configured = canonicalOrigin(this.state.serverUrl)
    return inNativeShell() && this.state.status === 'connected' && Boolean(target && target === configured &&
      this.state.authToken && /^[A-Fa-f0-9]{64}$/.test(this.state.tlsFingerprint ?? ''))
  }

  public async castMedia(
    targetUrl: string,
    media: {
      title: string
      streamUrl: string
      subtitle?: string
      position?: number
      isLive?: boolean
      artUrl?: string
    },
    token?: string
  ): Promise<boolean> {
    if (!this.canCastTo(targetUrl)) return false
    const { serverUrl, authToken, tlsFingerprint } = this.state
    if (!serverUrl || !authToken || !tlsFingerprint || (token !== undefined && token !== authToken)) return false
    const generation = this.connectionGeneration
    const current = () => generation === this.connectionGeneration && serverUrl === this.state.serverUrl &&
      authToken === this.state.authToken && tlsFingerprint === this.state.tlsFingerprint && this.canCastTo(targetUrl)

    try {
      // Use the configured URL, pinned certificate and exact admitted token.
      // A valid HTTP response is not playback proof; require the typed
      // dispatch receipt and recheck the connection owner after every await.
      const res = await this.lanRequest(serverUrl, 'POST', '/api/cast', authToken, media, tlsFingerprint)
      if (!current() || !res.ok) return false
      const body = await res.json<{ ok?: unknown }>()
      return current() && body?.ok === true
    } catch {
      return false
    }
  }

  private handleSsePayload(payload: unknown): void {
    if (!isRecord(payload) || !isRecord(payload.data)) return
    if (payload.type === 'syncplay_room') {
      for (const listener of this.syncPlayListeners) {
        try { listener(payload.data) } catch { /* transport listeners are isolated */ }
      }
      return
    }
    if (!this.state.library) return
    const data = payload.data
    const library = this.state.library
    if (payload.type === 'sync_progress') {
      if (typeof data.itemRef !== 'string' || !data.itemRef.trim() ||
          typeof data.title !== 'string' || !isFiniteNumber(data.position) || data.position < 0 ||
          !isFiniteNumber(data.duration) || data.duration < 0 ||
          !isFiniteNumber(data.updatedAt) || data.updatedAt < 0 ||
          (data.remove !== undefined && typeof data.remove !== 'boolean')) return
      const list = [...library.watchProgress]
      const idx = list.findIndex((p) => p.itemRef === data.itemRef)
      if (data.remove === true) {
        if (idx < 0) return
        list.splice(idx, 1)
      } else {
        const progress = {
          itemRef: data.itemRef, title: data.title, position: data.position,
          duration: data.duration, updatedAt: data.updatedAt,
        }
        if (idx >= 0) {
          if (progress.updatedAt < list[idx]!.updatedAt) return
          list[idx] = progress
        } else {
          list.push(progress)
        }
      }
      this.state.library = { ...library, watchProgress: list }
      this.notify()
    } else if (payload.type === 'sync_library') {
      // The server broadcasts both full membership arrays. Reject the entire
      // snapshot when either field is missing or malformed; no partial overwrite.
      if (!isStringArray(data.favourites) || !isStringArray(data.watchlist)) return
      this.state.library = { ...library, favourites: [...data.favourites], watchlist: [...data.watchlist] }
      this.notify()
    }
  }

  private connectEventStream(): void {
    const seq = ++this.sseConnectionSeq
    if (this.eventSource) {
      this.eventSource.close()
      this.eventSource = null
    }
    if (this.unlistenNativeSse) {
      this.unlistenNativeSse()
      this.unlistenNativeSse = null
    }

    const { serverUrl, authToken, tlsFingerprint } = this.state
    if (!serverUrl || !authToken) return
    const generation = this.connectionGeneration
    const current = () => seq === this.sseConnectionSeq && generation === this.connectionGeneration &&
      serverUrl === this.state.serverUrl && authToken === this.state.authToken &&
      tlsFingerprint === this.state.tlsFingerprint

    if (inNativeShell()) {
      void (async () => {
        try {
          const streamId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
          const { listen } = await import('@tauri-apps/api/event')
          const unlisten = await listen<unknown>('kinora:client_sync_event', (ev) => {
            // Native events share an application-wide bus. Only the bridge
            // instance for this connection may publish to its library.
            if (current() && isRecord(ev.payload) && ev.payload.streamId === streamId) {
              this.handleSsePayload(ev.payload.payload)
            }
          })
          if (!current()) {
            unlisten()
            return
          }
          this.unlistenNativeSse = unlisten
          await this.queueNativeSse(async () => {
            if (!current()) return
            await disconnectClientServerSse()
            if (!current()) return
            if (!await connectClientServerSse(serverUrl, tlsFingerprint ?? '', authToken, streamId)) throw new Error('SSE connection refused')
          })
        } catch {
          if (current()) {
            this.unlistenNativeSse?.()
            this.unlistenNativeSse = null
            this.state.error = 'Could not connect the native server event stream.'
            this.notify()
          }
        }
      })()
      return
    }

    if (typeof EventSource === 'undefined') return

    const sseUrl = `${serverUrl}/api/events?token=${encodeURIComponent(authToken)}`
    const stream = new EventSource(sseUrl)
    this.eventSource = stream

    stream.onmessage = (event) => {
      if (!current() || this.eventSource !== stream) return
      try {
        const payload = JSON.parse(event.data)
        this.handleSsePayload(payload)
      } catch {
        // Malformed transport events are ignored without logging source data.
      }
    }

    stream.onerror = () => {
      // EventSource reconnects automatically on network hiccups
    }
  }

  public async openServerStream(channelId: string): Promise<{
    streamUrl: string
    sessionKey: string
    proxyPath: string
    format: 'hls' | 'direct'
  } | null> {
    return this.openServerTarget({ channelId })
  }

  public async openServerMediaStream(mediaId: string): Promise<{
    streamUrl: string
    sessionKey: string
    proxyPath: string
    format: 'hls' | 'direct'
  } | null> {
    return this.openServerTarget({ mediaId })
  }

  private async openServerTarget(payload: { channelId?: string; mediaId?: string }): Promise<{
    streamUrl: string
    sessionKey: string
    proxyPath: string
    format: 'hls' | 'direct'
  } | null> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return null

    try {
      const res = await this.lanRequest(serverUrl, 'POST', '/api/stream/open', authToken, payload)
      if (!res.ok) return null
      const data = await res.json<{
        ok?: boolean
        streamUrl?: string
        sessionKey?: string
        proxyPath?: string
        format?: string
      }>()
      if (data.ok && typeof data.streamUrl === 'string' && typeof data.sessionKey === 'string') {
        return {
          streamUrl: data.streamUrl,
          sessionKey: data.sessionKey,
          proxyPath: typeof data.proxyPath === 'string' ? data.proxyPath : '',
          format: data.format === 'direct' ? 'direct' : 'hls',
        }
      }
      return null
    } catch {
      return null
    }
  }

  /** Opaque revision to invalidate image components on reconnect and catalogue replacement. */
  public getPairedArtworkRevision(): string {
    return `${this.connectionGeneration}:${this.mediaArtworkRevision}:${this.state.status}`
  }

  public async fetchPairedMediaArtwork(identity:PairedArtworkIdentity,artworkKey:string):Promise<string|null>{
    const {serverUrl,authToken,tlsFingerprint,status,media}=this.state
    if(status!=='connected'||!serverUrl||!authToken||!inNativeShell())return null
    const row=findPairedArtworkRow(media,identity,artworkKey)
    if(!row)return null
    const revision=this.getPairedArtworkRevision()
    const image=await fetchClientServerArtwork(serverUrl,tlsFingerprint??'',authToken,artworkKey)
    // A completed IPC from a replaced server or media snapshot is not current art.
    return revision===this.getPairedArtworkRevision() && findPairedArtworkRow(this.state.media,identity,artworkKey)===row?image:null
  }

  /** Legacy generic native client helper. Browser URLs must never embed the bearer token. */
  public async fetchServerArtwork(artworkKey: string): Promise<string | null> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken || !artworkKey.trim() || !inNativeShell()) return null
    return fetchClientServerArtwork(serverUrl,this.state.tlsFingerprint??'',authToken,artworkKey)
  }

  public async closeServerStream(sessionKey: string): Promise<void> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken || !sessionKey) return
    try {
      await this.lanRequest(serverUrl, 'POST', '/api/stream/close', authToken, { sessionKey })
    } catch {
      // Best-effort close on disconnect or channel switch
    }
  }

  public async resolveStreamUrl(channelId: string): Promise<string | null> {
    const opened = await this.openServerStream(channelId)
    return opened ? opened.streamUrl : null
  }
}

export const clientSyncManager = new ClientSyncManager()

export function retireClientProfileSession(): void {
  clientSyncManager.retireProfileSession('profile')
}

export interface LocalLibraryShape {
  favourites: string[]
  watchlist: string[]
  progress: Record<string, { pos: number; dur: number; at: number }>
}

/**
 * Merges a paired Kinora Server's shared library snapshot (favourites, watchlist, watchProgress)
 * over local library state while in connected Client mode, without mutating either input.
 */
export function mergeRemoteLibraryIntoLocal<T extends LocalLibraryShape>(
  local: T,
  remote: RemoteLibrarySummary | null,
  connected: boolean
): T {
  if (!connected || !remote) return local

  const nextProgress: Record<string, { pos: number; dur: number; at: number }> = { ...local.progress }
  if (Array.isArray(remote.watchProgress)) {
    for (const entry of remote.watchProgress) {
      if (!entry || typeof entry.itemRef !== 'string' || !entry.itemRef) continue
      const existing = nextProgress[entry.itemRef]
      const rawAt = Number(entry.updatedAt) || 0
      const remoteAtMs = rawAt >= 1e9 && rawAt < 1e12 ? rawAt * 1000 : rawAt
      if (!existing || remoteAtMs >= existing.at) {
        nextProgress[entry.itemRef] = {
          pos: Math.max(0, Number(entry.position) || 0),
          dur: Math.max(0, Number(entry.duration) || 0),
          at: remoteAtMs || Date.now(),
        }
      }
    }
  }

  return {
    ...local,
    favourites: Array.isArray(remote.favourites) ? [...remote.favourites] : local.favourites,
    watchlist: Array.isArray(remote.watchlist) ? [...remote.watchlist] : local.watchlist,
    progress: nextProgress,
  }
}

export function useClientSync(): ClientSyncState & {
  pairWithServer: (serverUrl: string, pin: string, fingerprint: string, deviceName?: string, deviceType?: string) => Promise<boolean>
  connect: () => Promise<boolean>
  disconnect: () => void
  syncAll: () => Promise<boolean>
  syncWatchProgress: (itemRef: string, title: string, position: number, duration: number) => Promise<boolean>
  removeWatchProgress: (itemRef: string) => Promise<boolean>
  toggleLibraryItem: (action: 'toggle_favourite' | 'toggle_watchlist' | 'add_favourite' | 'remove_favourite' | 'add_watchlist' | 'remove_watchlist' | 'mark_watched', id: string) => Promise<boolean>
  castMedia: (targetUrl: string, media: { title: string; streamUrl: string; subtitle?: string; position?: number; isLive?: boolean; artUrl?: string }) => Promise<boolean>
  resolveStreamUrl: (channelId: string) => Promise<string | null>
  openServerMediaStream: (mediaId: string) => Promise<{ streamUrl: string; sessionKey: string; proxyPath: string; format: 'hls' | 'direct' } | null>
  fetchServerArtwork: (artworkKey: string) => Promise<string | null>
} {
  const [state, setState] = useState(() => clientSyncManager.getState())

  useEffect(() => {
    return clientSyncManager.subscribe(() => {
      setState(clientSyncManager.getState())
    })
  }, [])

  return {
    ...state,
    pairWithServer: (url, pin, fingerprint, name, type) => clientSyncManager.pairWithServer(url, pin, fingerprint, name, type),
    connect: () => clientSyncManager.connect(),
    disconnect: () => clientSyncManager.disconnect(),
    syncAll: () => clientSyncManager.syncAll(),
    syncWatchProgress: (ref, title, pos, dur) => clientSyncManager.syncWatchProgress(ref, title, pos, dur),
    removeWatchProgress: (ref) => clientSyncManager.removeWatchProgress(ref),
    toggleLibraryItem: (action, id) => clientSyncManager.toggleLibraryItem(action, id),
    castMedia: (url, media) => clientSyncManager.castMedia(url, media),
    resolveStreamUrl: (channelId) => clientSyncManager.resolveStreamUrl(channelId),
    openServerMediaStream: (mediaId) => clientSyncManager.openServerMediaStream(mediaId),
    fetchServerArtwork: (artworkKey) => clientSyncManager.fetchServerArtwork(artworkKey),
  }
}
