/**
 * Client Mode Synchronization Engine for Kinora.
 * Handles client-to-server connection, pairing, initial catalogue synchronization,
 * real-time SSE updates, and watch progress synchronization.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useEffect, useState } from 'react'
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
  private nativeSseQueue: Promise<void> = Promise.resolve()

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
    if (inNativeShell()) {
      const nativeRes = await clientServerRequest(
        cleanUrl,
        fingerprint,
        method,
        path,
        authToken ?? null,
        body !== undefined ? JSON.stringify(body) : null
      )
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

      // 2. Perform initial synchronization
      await this.syncAll()
      if (generation !== this.connectionGeneration) return false
      if (this.getState().status === 'error') return false

      // 3. Connect real-time SSE stream
      this.connectEventStream()

      this.state.status = 'connected'
      this.notify()
      return true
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

  public async syncAll(): Promise<boolean> {
    const generation = this.connectionGeneration
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return false

    const wasConnected = this.state.status === 'connected'
    this.state.status = 'syncing'
    this.state.error = null
    this.notify()

    try {
      // Fetch channels, sources, library, EPG, and media catalogue in parallel
      const [channelsRes, sourcesRes, libraryRes, epgRes, mediaRes] = await Promise.all([
        this.lanRequest(serverUrl, 'GET', '/api/channels', authToken),
        this.lanRequest(serverUrl, 'GET', '/api/sources', authToken),
        this.lanRequest(serverUrl, 'GET', '/api/library', authToken),
        this.lanRequest(serverUrl, 'GET', '/api/epg', authToken).catch(() => null),
        this.lanRequest(serverUrl, 'GET', '/api/media', authToken).catch(() => null),
      ])
      if (generation !== this.connectionGeneration || serverUrl !== this.state.serverUrl || authToken !== this.state.authToken) return false

      const [channels, sources, library, epg, media] = await Promise.all([
        channelsRes.ok ? channelsRes.json<unknown>() : undefined,
        sourcesRes.ok ? sourcesRes.json<unknown>() : undefined,
        libraryRes.ok ? libraryRes.json<unknown>() : undefined,
        epgRes?.ok ? epgRes.json<unknown>() : undefined,
        mediaRes?.ok ? mediaRes.json<unknown>() : undefined,
      ])
      if (generation !== this.connectionGeneration || serverUrl !== this.state.serverUrl || authToken !== this.state.authToken) return false
      const channelsValid = channelsRes.ok && isRemoteChannels(channels)
      const sourcesValid = sourcesRes.ok && isRemoteSources(sources)
      const libraryValid = libraryRes.ok && isRemoteLibrary(library)
      const epgValid = Boolean(epgRes?.ok && isRemoteEpg(epg))
      const mediaValid = Boolean(mediaRes?.ok && isRemoteMedia(media))
      const failed = !channelsValid || !sourcesValid || !libraryValid || !epgValid || !mediaValid
      if (channelsValid) this.state.channels = channels
      if (sourcesValid) this.state.sources = sources
      if (libraryValid) this.state.library = library
      if (epgRes?.ok && isRemoteEpg(epg)) this.state.epg = epg
      if (mediaRes?.ok && isRemoteMedia(media)) this.state.media = media

      if (failed) {
        this.state.error = 'Server synchronization was incomplete. Check the connection and retry.'
        this.state.status = wasConnected ? 'connected' : 'error'
      } else {
        this.state.lastSyncTime = Math.floor(Date.now() / 1000)
        this.state.status = 'connected'
      }
      this.notify()
      return !failed
    } catch {
      if (generation !== this.connectionGeneration) return false
      this.state.error = 'Server synchronization failed. Existing data has been retained.'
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
      const res = await this.lanRequest(serverUrl, 'POST', '/api/sync/progress', authToken, {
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
      const res = await this.lanRequest(serverUrl, 'POST', '/api/sync/progress', authToken, {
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
      const res = await this.lanRequest(serverUrl, 'POST', '/api/sync/library', authToken, {
        action,
        id,
      })
      return res.ok
    } catch {
      return false
    }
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
    const cleanUrl = targetUrl.replace(/\/+$/, '')
    if (!cleanUrl.startsWith('https://')) return false
    const effectiveToken = token || this.state.authToken

    try {
      const res = await this.lanRequest(cleanUrl, 'POST', '/api/cast', effectiveToken, media)
      return res.ok
    } catch {
      return false
    }
  }

  private handleSsePayload(payload: unknown): void {
    if (!payload || typeof payload !== 'object') return
    const record = payload as { type?: string; data?: Record<string, unknown> }
    if (record.type === 'sync_progress' && record.data) {
      const raw = record.data as unknown as RemoteLibrarySummary['watchProgress'][number] & { remove?: boolean }
      if (this.state.library) {
        const list = [...this.state.library.watchProgress]
        const idx = list.findIndex((p) => p.itemRef === raw.itemRef)
        if (raw.remove) {
          if (idx >= 0) list.splice(idx, 1)
        } else if (idx >= 0) {
          const existing = list[idx]
          const existingTs = existing?.updatedAt ?? 0
          const incomingTs = raw.updatedAt ?? 0
          if (incomingTs === 0 || incomingTs >= existingTs) {
            list[idx] = raw
          }
        } else {
          list.push(raw)
        }
        this.state.library = { ...this.state.library, watchProgress: list }
        this.notify()
      }
    } else if (record.type === 'sync_library' && record.data) {
      if (this.state.library) {
        this.state.library = {
          ...this.state.library,
          ...(Array.isArray(record.data.favourites) ? { favourites: record.data.favourites as string[] } : {}),
          ...(Array.isArray(record.data.watchlist) ? { watchlist: record.data.watchlist as string[] } : {}),
        }
        this.notify()
      }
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

    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken) return

    if (inNativeShell()) {
      void (async () => {
        try {
          const { listen } = await import('@tauri-apps/api/event')
          const unlisten = await listen<unknown>('kinora:client_sync_event', (ev) => {
            this.handleSsePayload(ev.payload)
          })
          if (this.sseConnectionSeq !== seq) {
            unlisten()
            return
          }
          this.unlistenNativeSse = unlisten
          await this.queueNativeSse(async () => {
            if (this.sseConnectionSeq !== seq) return
            await disconnectClientServerSse()
            if (this.sseConnectionSeq !== seq) return
            await connectClientServerSse(serverUrl, this.state.tlsFingerprint ?? '', authToken)
          })
        } catch {
          if (this.sseConnectionSeq === seq) {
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
    this.eventSource = new EventSource(sseUrl)

    this.eventSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data)
        this.handleSsePayload(payload)
      } catch {
        console.debug('Received SSE message:', event.data)
      }
    }

    this.eventSource.onerror = () => {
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

  public async fetchServerArtwork(artworkKey: string): Promise<string | null> {
    const { serverUrl, authToken } = this.state
    if (!serverUrl || !authToken || !artworkKey.trim()) return null

    if (inNativeShell()) {
      return fetchClientServerArtwork(serverUrl, this.state.tlsFingerprint ?? '', authToken, artworkKey)
    }

    return `${serverUrl}/api/artwork?key=${encodeURIComponent(artworkKey)}&token=${encodeURIComponent(authToken)}`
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
