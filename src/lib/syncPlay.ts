import { clientSyncManager } from './clientSync'

/**
 * SyncPlay Room-Based Co-Watching Controller for Kinora.
 * Manages synchronized group playback, clock drift calculation,
 * peer presence, and real-time state consensus.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

export interface SyncPeer {
  id: string
  name: string
  positionSec: number
  state: 'playing' | 'paused' | 'buffering'
  latencyMs: number | null
  lastHeartbeat: number
  isHost: boolean
}

export interface SyncRoom {
  id: string
  name: string
  hostId: string
  mediaRef: string
  mediaTitle: string
  playbackState: 'playing' | 'paused' | 'buffering'
  positionSec: number
  updatedAt: number
  peers: SyncPeer[]
}

export type SyncActionType =
  | 'JOIN'
  | 'LEAVE'
  | 'HEARTBEAT'
  | 'PLAY'
  | 'PAUSE'
  | 'SEEK'
  | 'STATE_SYNC'

export interface SyncAction {
  type: SyncActionType
  roomId: string
  peerId: string
  peerName: string
  positionSec: number
  playbackState: 'playing' | 'paused' | 'buffering'
  timestamp: number
  mediaRef?: string
  mediaTitle?: string
  replyTo?: string
}

export const DRIFT_TOLERANCE_SECS = 0.5 // 500 ms threshold

/**
 * Generates a memorable, human-friendly 6-character room code.
 */
export function generateRoomId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return `KIN-${code.slice(0, 3)}-${code.slice(3)}`
}

/**
 * Calculates drift between local playback position and the consensus room position.
 */
export function calculateClockDrift(
  localPosSec: number,
  roomPosSec: number,
  playbackState: 'playing' | 'paused' | 'buffering',
  lastUpdatedMs: number,
  nowMs = Date.now(),
  latencyMs = 0,
): { driftSec: number; needsSeek: boolean; targetSeekSec: number } {
  // If playing, advance room position by elapsed wall clock time
  let projectedRoomPos = roomPosSec
  if (playbackState === 'playing') {
    const elapsedSecs = Math.max(0, (nowMs - lastUpdatedMs) / 1000)
    projectedRoomPos += elapsedSecs
  }

  // Account for half round-trip latency
  const latencySecs = Math.max(0, latencyMs / 2000)
  const targetSeekSec = Number((projectedRoomPos + latencySecs).toFixed(2))

  const driftSec = Number((localPosSec - targetSeekSec).toFixed(3))
  const needsSeek = Math.abs(driftSec) > DRIFT_TOLERANCE_SECS

  return {
    driftSec,
    needsSeek,
    targetSeekSec,
  }
}

/**
 * Creates a new initialized SyncRoom instance.
 */
export function createSyncRoom(
  roomId: string,
  roomName: string,
  host: { id: string; name: string },
  media?: { ref: string; title: string },
): SyncRoom {
  const now = Date.now()
  const hostPeer: SyncPeer = {
    id: host.id,
    name: host.name,
    positionSec: 0,
    state: 'paused',
    latencyMs: null,
    lastHeartbeat: now,
    isHost: true,
  }

  return {
    id: roomId,
    name: roomName || `Watch Party ${roomId}`,
    hostId: host.id,
    mediaRef: media?.ref || '',
    mediaTitle: media?.title || 'Unknown Media',
    playbackState: 'paused',
    positionSec: 0,
    updatedAt: now,
    peers: [hostPeer],
  }
}

/**
 * Applies an incoming sync action immutably to a SyncRoom state.
 */
export function applySyncAction(room: SyncRoom, action: SyncAction): SyncRoom {
  if (action.roomId !== room.id) return room

  const now = Date.now()
  const peers = [...room.peers]
  const existingPeerIdx = peers.findIndex((p) => p.id === action.peerId)

  if (action.type === 'LEAVE') {
    return {
      ...room,
      peers: peers.filter((p) => p.id !== action.peerId),
    }
  }

  if (existingPeerIdx >= 0) {
    const p = peers[existingPeerIdx]!
    peers[existingPeerIdx] = {
      ...p,
      name: action.peerName || p.name,
      positionSec: action.positionSec,
      state: action.playbackState,
      lastHeartbeat: now,
    }
  } else if (action.type === 'JOIN' || action.type === 'HEARTBEAT') {
    peers.push({
      id: action.peerId,
      name: action.peerName || 'Viewer',
      positionSec: action.positionSec,
      state: action.playbackState,
      latencyMs: null,
      lastHeartbeat: now,
      isHost: action.peerId === room.hostId,
    })
  }

  // Update playback state if host initiated or state sync
  let nextState = room.playbackState
  let nextPos = room.positionSec
  let nextUpdatedAt = room.updatedAt
  let nextMediaRef = room.mediaRef
  let nextMediaTitle = room.mediaTitle

  const isHostAction = action.peerId === room.hostId

  if (isHostAction) {
    if (action.type === 'PLAY') {
      nextState = 'playing'
      nextPos = action.positionSec
      nextUpdatedAt = now
    } else if (action.type === 'PAUSE') {
      nextState = 'paused'
      nextPos = action.positionSec
      nextUpdatedAt = now
    } else if (action.type === 'SEEK') {
      nextPos = action.positionSec
      nextUpdatedAt = now
    } else if (action.type === 'STATE_SYNC') {
      nextState = action.playbackState
      nextPos = action.positionSec
      nextUpdatedAt = now
      if (action.mediaRef) nextMediaRef = action.mediaRef
      if (action.mediaTitle) nextMediaTitle = action.mediaTitle
    }
  }

  return {
    ...room,
    playbackState: nextState,
    positionSec: nextPos,
    updatedAt: nextUpdatedAt,
    mediaRef: nextMediaRef,
    mediaTitle: nextMediaTitle,
    peers,
  }
}

/**
 * Client controller managing SyncPlay broadcast channel and sync lifecycle.
 */
export class SyncPlayManager {
  private channel: BroadcastChannel | null = null
  private currentRoom: SyncRoom | null = null
  private localPeerId: string
  private localPeerName: string
  private listeners = new Set<(room: SyncRoom | null) => void>()
  private onSyncActionHandlers = new Set<(action: SyncAction) => void>()

  constructor(peerName = 'Kinora Viewer') {
    this.localPeerId = `peer-${Math.random().toString(36).slice(2, 9)}`
    this.localPeerName = peerName

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.channel = new BroadcastChannel('kinora.syncplay.v1')
        this.channel.onmessage = (event) => {
          this.handleChannelMessage(event.data)
        }
      } catch {
        // Fallback for environments without BroadcastChannel support
      }
    }
  }

  public hasLocalChannel(): boolean { return this.channel !== null }

  public getRoom(): SyncRoom | null {
    return this.currentRoom
  }

  public getPeerId(): string {
    return this.localPeerId
  }

  public getPeerName(): string {
    return this.localPeerName
  }

  public setPeerName(name: string): void {
    this.localPeerName = name
  }

  public createRoom(
    roomName: string,
    media?: { ref: string; title: string },
  ): SyncRoom {
    const id = generateRoomId()
    const room = createSyncRoom(
      id,
      roomName,
      { id: this.localPeerId, name: this.localPeerName },
      media,
    )
    this.currentRoom = room
    this.notify()
    return room
  }

  public joinRoom(
    roomId: string,
    media?: { ref: string; title: string },
  ): SyncRoom {
    // A room code is not a host acknowledgement. Use a fresh recipient
    // for every attempt so an old reply cannot revive a cancelled join.
    this.localPeerId = 'peer-' + crypto.randomUUID()
    const room: SyncRoom = {
      id: roomId, name: `Room ${roomId}`, hostId: '', peers: [],
      mediaRef: media?.ref ?? '', mediaTitle: media?.title ?? '',
      playbackState: 'paused', positionSec: 0, updatedAt: Date.now(),
    }
    this.currentRoom = room
    this.broadcast({
      type: 'JOIN', roomId, mediaRef: room.mediaRef, peerId: this.localPeerId,
      peerName: this.localPeerName, positionSec: 0, playbackState: 'paused', timestamp: Date.now(),
    })
    this.notify()
    return room
  }

  public leaveRoom(): void {
    if (!this.currentRoom) return
    this.broadcast({
      type: 'LEAVE',
      roomId: this.currentRoom.id,
      mediaRef: this.currentRoom.mediaRef,
      peerId: this.localPeerId,
      peerName: this.localPeerName,
      positionSec: 0,
      playbackState: 'paused',
      timestamp: Date.now(),
    })
    this.currentRoom = null
    this.notify()
  }

  public sendAction(
    type: SyncActionType,
    positionSec: number,
    playbackState: 'playing' | 'paused' | 'buffering',
  ): void {
    if (!this.currentRoom || this.currentRoom.hostId !== this.localPeerId) return
    const action: SyncAction = {
      type,
      roomId: this.currentRoom.id,
      mediaRef: this.currentRoom.mediaRef,
      peerId: this.localPeerId,
      peerName: this.localPeerName,
      positionSec,
      playbackState,
      timestamp: Date.now(),
    }
    this.currentRoom = applySyncAction(this.currentRoom, action)
    this.broadcast(action)
    this.notify()
  }

  public subscribe(listener: (room: SyncRoom | null) => void): () => void {
    this.listeners.add(listener)
    listener(this.currentRoom)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public onAction(handler: (action: SyncAction) => void): () => void {
    this.onSyncActionHandlers.add(handler)
    return () => {
      this.onSyncActionHandlers.delete(handler)
    }
  }

  private handleChannelMessage(action: SyncAction): void {
    const room = this.currentRoom
    if (!room || !action || room.id !== action.roomId || !room.mediaRef || room.mediaRef !== action.mediaRef ||
        typeof action.peerId !== 'string' || !action.peerId || action.peerId === this.localPeerId ||
        typeof action.peerName !== 'string' || !Number.isFinite(action.timestamp) ||
        !Number.isFinite(action.positionSec) || action.positionSec < 0 ||
        !['playing', 'paused', 'buffering'].includes(action.playbackState)) return

    if (action.type === 'JOIN') {
      if (room.hostId !== this.localPeerId) return
      this.currentRoom = applySyncAction(room, action)
      this.broadcast({
        type: 'STATE_SYNC', roomId: room.id, mediaRef: room.mediaRef, replyTo: action.peerId,
        peerId: this.localPeerId, peerName: this.localPeerName, positionSec: room.positionSec,
        playbackState: room.playbackState, timestamp: Date.now(),
      })
      this.notify()
      return
    }
    if (action.type === 'STATE_SYNC') {
      if (room.hostId || action.replyTo !== this.localPeerId) return
      const joined = createSyncRoom(room.id, room.name, { id: action.peerId, name: action.peerName },
        { ref: room.mediaRef, title: room.mediaTitle })
      this.currentRoom = applySyncAction(applySyncAction(joined, { ...action, mediaTitle: room.mediaTitle }), {
        ...action, type: 'JOIN', peerId: this.localPeerId, peerName: this.localPeerName,
      })
      this.notify()
      return
    }
    if (action.type === 'LEAVE') {
      this.currentRoom = action.peerId === room.hostId ? null : applySyncAction(room, action)
      this.notify()
      return
    }
    if (!room.hostId || action.peerId !== room.hostId || !['PLAY', 'PAUSE', 'SEEK'].includes(action.type)) return
    this.currentRoom = applySyncAction(room, action)
    for (const handler of this.onSyncActionHandlers) {
      try {
        handler(action)
      } catch {
        // Safe handler execution
      }
    }
    this.notify()
  }

  private broadcast(action: SyncAction): void {
    if (this.channel) {
      try {
        this.channel.postMessage(action)
      } catch {
        // Channel post fallback
      }
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.currentRoom)
    }
  }

  public destroy(): void {
    if (this.channel) {
      try {
        this.channel.close()
      } catch {
        // Channel close fallback
      }
      this.channel = null
    }
    this.listeners.clear()
    this.onSyncActionHandlers.clear()
  }
}

export const syncPlayManager = new SyncPlayManager()


export type RemoteSyncPlayState = 'unsupported' | 'ready' | 'joined' | 'leaving' | 'error' | 'disposed'
export type RemoteSyncPlayCommand = { action: 'play' | 'pause' } | { action: 'seek'; positionMs: number }
export interface RemoteSyncPlayPosition {
  positionMs: number
  playing: boolean
}

export interface RemoteSyncPlayOptions {
  mediaId: string
  readDecoder: () => RemoteSyncPlayPosition | null
  isCurrent?: () => boolean
}

export interface RemoteSyncPlayPeer {
  deviceId: string
  role: 'host' | 'member'
}

export interface RemoteSyncPlayTimeline extends RemoteSyncPlayPosition {
  mediaId: string
  sampledAtMs: number
  commandId: string | null
  commandSequence: number | null
}

export interface RemoteSyncPlayAcknowledgement extends RemoteSyncPlayPosition {
  roomId: string
  generation: number
  mediaId: string
  deviceId: string
  commandId: string
  sequence: number
  applied: boolean
  sampledAtMs: number
}

const MAX_POSITION_MS = 604_800_000
// An unmounted player can receive a late join reply after another mount
// has acquired the same room. Never compensate by leaving that membership.
const activeMediaRooms = new Map<string, symbol>()

function position(value: unknown): RemoteSyncPlayPosition | null {
  if (!value || typeof value !== 'object') return null
  const { positionMs, playing } = value as Record<string, unknown>
  if (typeof positionMs !== 'number' || !Number.isSafeInteger(positionMs) || positionMs < 0 ||
      positionMs > MAX_POSITION_MS || typeof playing !== 'boolean') return null
  return { positionMs, playing }
}

function sampleTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function readTimeline(value: unknown, mediaId: string, generation: number, sequence: number): RemoteSyncPlayTimeline | null {
  const playback = position(value)
  if (!playback) return null
  const { mediaId: id, sampledAtMs, commandId, commandSequence } = value as Record<string, unknown>
  if (id !== mediaId || !sampleTime(sampledAtMs)) return null
  if (commandId === null && commandSequence === null) return { ...playback, mediaId, sampledAtMs, commandId, commandSequence }
  if (!sampleTime(commandSequence) || commandSequence < 1 || commandSequence > sequence ||
      typeof commandId !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(commandId) ||
      !commandId.startsWith(`${generation}.${commandSequence}.`)) return null
  return { ...playback, mediaId, sampledAtMs, commandId, commandSequence }
}

function readAcknowledgement(value: unknown, room: RemoteSyncPlaySnapshot, timeline: RemoteSyncPlayTimeline): RemoteSyncPlayAcknowledgement | null {
  const playback = position(value)
  if (!playback || !timeline.commandId || timeline.commandSequence === null) return null
  const { roomId, generation, mediaId, deviceId, commandId, sequence, applied, sampledAtMs } = value as Record<string, unknown>
  if (roomId !== room.roomId || generation !== room.generation || mediaId !== timeline.mediaId ||
      commandId !== timeline.commandId || sequence !== timeline.commandSequence ||
      !validRemoteRoomId(deviceId) || !room.peers?.some(peer => peer.deviceId === deviceId) ||
      typeof applied !== 'boolean' || !sampleTime(sampledAtMs)) return null
  return { ...playback, roomId, generation, mediaId, deviceId, commandId, sequence, applied, sampledAtMs }
}

function readMediaSnapshot(response: Record<string, unknown>, room: RemoteSyncPlaySnapshot, mediaId: string): RemoteSyncPlaySnapshot | null {
  const { peers, acknowledgements, selfDeviceId } = response
  const timeline = readTimeline(response.timeline, mediaId, room.generation, room.sequence)
  if (!timeline || !Array.isArray(peers) || peers.length > 8 || peers.length !== room.memberCount ||
      !Array.isArray(acknowledgements) || acknowledgements.length > peers.length || !validRemoteRoomId(selfDeviceId)) return null
  const roster: RemoteSyncPlayPeer[] = []
  for (const peer of peers) {
    if (!peer || !validRemoteRoomId(peer.deviceId) || !['host', 'member'].includes(peer.role) ||
        roster.some(item => item.deviceId === peer.deviceId)) return null
    roster.push({ deviceId: peer.deviceId, role: peer.role })
  }
  if (roster.filter(peer => peer.role === 'host').length !== 1 ||
      roster.find(peer => peer.deviceId === selfDeviceId)?.role !== room.role) return null
  const receipts: RemoteSyncPlayAcknowledgement[] = []
  const snapshot = { ...room, selfDeviceId, peers: roster, timeline, acknowledgements: receipts }
  for (const entry of acknowledgements) {
    const ack = readAcknowledgement(entry, snapshot, timeline)
    if (!ack || ack.sampledAtMs > timeline.sampledAtMs || receipts.some(item => item.deviceId === ack.deviceId)) return null
    receipts.push(ack)
  }
  return snapshot
}

export interface RemoteSyncPlaySnapshot {
  roomId: string
  generation: number
  sequence: number
  role: 'host' | 'member'
  memberCount: number
  selfDeviceId?: string
  peers?: RemoteSyncPlayPeer[]
  timeline?: RemoteSyncPlayTimeline
  acknowledgements?: RemoteSyncPlayAcknowledgement[]
  roundTripMs?: number
}

/** Paired, authenticated server transport. Local BroadcastChannel rooms stay independent. */
export class RemoteSyncPlaySession {
  private state: RemoteSyncPlayState = 'unsupported'
  private room: RemoteSyncPlaySnapshot | null = null
  private roleUnconfirmed = false
  private unsubscribe: (() => void) | null = null
  private unsubscribeConnection: (() => void) | null = null
  private pendingLocalSequences = new Set<string>()
  private handledCommandSequences = new Set<string>()
  private disposed = false
  private operationEpoch = 0
  private ownerRevision = clientSyncManager.getSyncPlayOwnerRevision()
  private applyQueue: Promise<void> = Promise.resolve()
  private applyAbort = new AbortController()
  private resumeFlight: { key: string; promise: Promise<RemoteSyncPlaySnapshot | null> } | null = null
  private lastConnectionStatus = clientSyncManager.getState().status
  private commandQueue: Promise<void> = Promise.resolve()
  private applyCommand: ((command: RemoteSyncPlayCommand, signal: AbortSignal, target?: RemoteSyncPlayPosition) => Promise<boolean>) | null = null
  private onCommandStatus: ((status: 'accepted' | 'applied' | 'not_applied' | 'unknown', sequence: number) => void) | null = null

  private readonly media?: RemoteSyncPlayOptions
  private readonly listeners = new Set<() => void>()
  private sampledAtLocalMs = 0
  private pendingHostTransfer = false
  private readonly claim = Symbol('paired membership')

  private roomKey(room: RemoteSyncPlaySnapshot, owner: number): string {
    return `${owner}:${this.media?.mediaId}:${room.roomId}:${room.generation}`
  }

  private releaseClaim(): void {
    if (!this.media || !this.room) return
    const key = this.roomKey(this.room, this.ownerRevision)
    if (activeMediaRooms.get(key) === this.claim) activeMediaRooms.delete(key)
  }

  private mediaReceipt(response: Record<string, unknown>, room: RemoteSyncPlaySnapshot): boolean {
    return !this.media || (response.ok === true && validRemoteRoomId(response.selfDeviceId) &&
      (!room.selfDeviceId || room.selfDeviceId === response.selfDeviceId) &&
      !!readTimeline(response.timeline, this.media.mediaId, room.generation, room.sequence))
  }

  public constructor(options?: RemoteSyncPlayOptions) {
    if (options) this.media = { ...options }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(): void {
    for (const listener of this.listeners) listener()
  }

  private admitted(): boolean {
    return !this.media || (/^[a-f0-9]{64}$/.test(this.media.mediaId) &&
      clientSyncManager.canUsePairedSyncPlay() && (this.media.isCurrent?.() ?? true))
  }

  private readPosition(): RemoteSyncPlayPosition | null {
    try { return position(this.media?.readDecoder()) } catch { return null }
  }

  private request(body: Record<string, unknown>) {
    return clientSyncManager.requestSyncPlay(this.media ? { ...body, mediaId: this.media.mediaId } : body)
  }

  private projected(timeline: RemoteSyncPlayTimeline): RemoteSyncPlayPosition {
    // The server timestamp is room-relative. Compare only local monotonic
    // intervals, never a device wall clock against the server clock.
    const elapsedMs = timeline.playing ? Math.max(0, performance.now() - this.sampledAtLocalMs) : 0
    return { playing: timeline.playing, positionMs: Math.min(MAX_POSITION_MS, timeline.positionMs + Math.round(elapsedMs)) }
  }

  public getDriftMs(): number | null {
    const room = this.room
    if (!room?.timeline || this.roleUnconfirmed || !this.isCurrent(this.operationEpoch, this.ownerRevision, room)) return null
    const local = this.readPosition()
    return local ? local.positionMs - this.projected(room.timeline).positionMs : null
  }

  public getState(): RemoteSyncPlayState { return this.state }
  public getSnapshot(): RemoteSyncPlaySnapshot | null {
    const room = this.room
    if (!room || !room.timeline) return room ? { ...room } : null
    return { ...room, timeline: { ...room.timeline }, peers: room.peers?.map(peer => ({ ...peer })),
      acknowledgements: room.acknowledgements?.map(ack => ({ ...ack })) }
  }

  public async negotiate(): Promise<boolean> {
    if (this.disposed || this.state === 'leaving' || !this.admitted()) return false
    const epoch = this.operationEpoch
    const owner = clientSyncManager.getSyncPlayOwnerRevision()
    const response = await clientSyncManager.requestSyncPlay({ action: 'capabilities' })
    if (this.disposed || epoch !== this.operationEpoch || owner !== clientSyncManager.getSyncPlayOwnerRevision()) return false
    const caps = response?.capabilities
    const supported = response?._httpOk === true && typeof caps === 'object' && caps !== null &&
      (caps as Record<string, unknown>).syncPlayRooms === true &&
      (caps as Record<string, unknown>).protocolVersion === 1 && this.admitted() &&
      (!this.media || (caps as Record<string, unknown>).mediaProtocolVersion === 2)
    if (!supported) {
      this.retireRoom('unsupported')
      return false
    }
    if (this.ownerRevision !== owner) this.retireRoom('unsupported')
    this.ownerRevision = owner
    this.state = this.room ? 'joined' : 'ready'
    this.publish()
    return true
  }

  public setLocalApplyHandler(
    // The callback must stop work when signal aborts. New room commands wait for any already-running apply to settle.
    apply: (command: RemoteSyncPlayCommand, signal: AbortSignal, target?: RemoteSyncPlayPosition) => Promise<boolean>,
    report?: (status: 'accepted' | 'applied' | 'not_applied' | 'unknown', sequence: number) => void,
  ): void {
    this.applyCommand = apply
    this.onCommandStatus = report ?? null
  }

  public async create(): Promise<RemoteSyncPlaySnapshot | null> {
    if ((this.state !== 'ready' && this.state !== 'joined') || this.disposed) return null
    if (this.media && this.room && !this.isCurrent(this.operationEpoch, this.ownerRevision, this.room)) return null
    if (this.ownerRevision !== clientSyncManager.getSyncPlayOwnerRevision()) {
      this.retireRoom('unsupported')
      return null
    }
    const { epoch, owner, previous } = this.beginRoomSwitch()
    if (previous && !await this.confirmLeave(previous, epoch, owner)) return null
    if (!this.isCurrent(epoch, owner)) return null
    const initial = this.media ? this.readPosition() : null
    if (this.media && !initial) return null
    const response = await this.request({ action: 'create', ...initial })
    const room = this.readRoom(response?.room)
    if (!this.isCurrent(epoch, owner)) {
      if (response?._httpOk === true && room?.role === 'host') await this.cleanupOrphanRoom(room, owner)
      return null
    }
    if (room?.role !== 'host' || response?._httpOk !== true) return null
    if (!this.mediaReceipt(response, room)) {
      await this.cleanupOrphanRoom(room, owner)
      return null
    }
    if (this.media && validRemoteRoomId(response.selfDeviceId)) room.selfDeviceId = response.selfDeviceId
    this.activate(room, owner)
    return this.media ? this.resumeFor(epoch, owner) : this.getSnapshot()
  }

  public async join(roomId: string, generation: number): Promise<RemoteSyncPlaySnapshot | null> {
    if ((this.state !== 'ready' && this.state !== 'joined') || this.disposed || !validRemoteRoomId(roomId) || !Number.isSafeInteger(generation) || generation <= 0) return null
    if (this.media && this.room && !this.isCurrent(this.operationEpoch, this.ownerRevision, this.room)) return null
    if (this.ownerRevision !== clientSyncManager.getSyncPlayOwnerRevision()) {
      this.retireRoom('unsupported')
      return null
    }
    const { epoch, owner, previous } = this.beginRoomSwitch()
    if (previous && !await this.confirmLeave(previous, epoch, owner)) return null
    if (!this.isCurrent(epoch, owner)) return null
    const response = await this.request({ action: 'join', roomId, generation })
    const room = this.readRoom(response?.room)
    // Neither resume nor compensating leave may target an unrelated receipt.
    if (response?._httpOk !== true || room?.role !== 'member' || room.roomId !== roomId || room.generation !== generation) return null
    if (!this.isCurrent(epoch, owner) || !this.mediaReceipt(response, room)) {
      await this.cleanupOrphanRoom(room, owner)
      return null
    }
    if (this.media && validRemoteRoomId(response.selfDeviceId)) room.selfDeviceId = response.selfDeviceId
    this.activate(room, owner)
    return this.resumeFor(epoch, owner)
  }

  public async resume(): Promise<RemoteSyncPlaySnapshot | null> {
    const room = this.room
    if (!room || this.disposed || this.pendingHostTransfer || (this.media && this.pendingLocalSequences.size > 0)) return null
    return this.resumeFor(this.operationEpoch, this.ownerRevision)
  }

  private resumeFor(epoch: number, owner: number): Promise<RemoteSyncPlaySnapshot | null> {
    const room = this.room
    if (!room || !this.isCurrent(epoch, owner)) return Promise.resolve(null)
    const key = `${epoch}:${owner}:${room.roomId}:${room.generation}`
    if (this.resumeFlight?.key === key) return this.resumeFlight.promise
    const promise = this.fetchResume(room, epoch, owner).finally(() => {
      if (this.resumeFlight?.key === key) this.resumeFlight = null
    })
    this.resumeFlight = { key, promise }
    return promise
  }

  private async fetchResume(room: RemoteSyncPlaySnapshot, epoch: number, owner: number): Promise<RemoteSyncPlaySnapshot | null> {
    const started = performance.now()
    const response = await this.request({ action: 'resume', roomId: room.roomId, generation: room.generation })
    if (!this.isCurrent(epoch, owner, room)) return null
    const currentRoom = this.room
    if (!currentRoom || currentRoom.roomId !== room.roomId || currentRoom.generation !== room.generation) return null
    if (this.media && !response && currentRoom.timeline) {
      // A lost response is not a membership denial. Suspend commands until
      // a later poll or reconnect verifies this room again.
      this.invalidatePending()
      this.room = { ...currentRoom, role: 'member' }
      this.roleUnconfirmed = true
      this.onCommandStatus?.('unknown', currentRoom.sequence)
      this.publish()
      return null
    }
    const snapshot = this.readRoom(response?.snapshot)
    if (!snapshot || response?._httpOk !== true || (this.media && response.ok !== true) || snapshot.roomId !== room.roomId || snapshot.generation !== room.generation) {
      if (this.isCurrent(epoch, owner, room)) this.retireRoom('error')
      return null
    }
    // A later presence/command event can arrive before the snapshot. A
    // transfer starts a new epoch, so a same-epoch reply can still confirm
    // our role without rolling back the roster or command sequence.
    if (snapshot.sequence < room.sequence) {
      this.retireRoom('error')
      return null
    }
    if (this.media) {
      const sample = readMediaSnapshot(response, snapshot, this.media.mediaId)
      const now = performance.now()
      if (!sample?.timeline || (currentRoom.selfDeviceId && currentRoom.selfDeviceId !== sample.selfDeviceId) ||
          now < started || !Number.isFinite(now - started)) {
        this.retireRoom('error')
        return null
      }
      if (snapshot.sequence < currentRoom.sequence ||
          (currentRoom.timeline && sample.timeline.sampledAtMs < currentRoom.timeline.sampledAtMs)) return null
      this.sampledAtLocalMs = (started + now) / 2
      const updated = { ...sample, roundTripMs: now - started }
      this.room = updated
      this.roleUnconfirmed = false
      this.state = 'joined'
      this.publish()
      await this.reconcileMedia(updated, epoch, owner)
      return this.isCurrent(epoch, owner, room) ? this.getSnapshot() : null
    }
    this.room = snapshot.sequence < currentRoom.sequence
      ? { ...currentRoom, role: snapshot.role }
      : snapshot
    this.roleUnconfirmed = false
    this.state = 'joined'
    return this.getSnapshot()
  }

  /** Transfer requires a fresh server snapshot naming the requested new host. */
  public async handoff(targetDeviceId: string): Promise<boolean> {
    const room = this.room
    const owner = this.ownerRevision
    if (!this.media || !room?.timeline || room.role !== 'host' || this.pendingHostTransfer ||
        !this.isCurrent(this.operationEpoch, owner, room) ||
        !room.peers?.some(peer => peer.role === 'member' && peer.deviceId === targetDeviceId)) return false
    // Revoke local host controls before the request leaves the process.
    this.invalidatePending()
    const epoch = this.operationEpoch
    this.roleUnconfirmed = true
    this.pendingHostTransfer = true
    this.room = { ...room, role: 'member' }
    this.publish()
    try {
      if (!this.isCurrent(epoch, owner, room)) return false
      const reply = await this.request({ action: 'handoff', roomId: room.roomId, generation: room.generation, targetDeviceId })
      if (!this.isCurrent(epoch, owner, room)) return false
      const receipt = this.readRoom(reply?.room)
      const accepted = reply?._httpOk === true && reply.ok === true && receipt?.role === 'member' &&
        receipt.roomId === room.roomId && receipt.generation === room.generation && receipt.sequence > room.sequence &&
        this.mediaReceipt(reply, { ...receipt, selfDeviceId: room.selfDeviceId })
      // Once the POST has settled, a later event must supersede even an
      // in-flight confirmation of this particular transfer.
      this.pendingHostTransfer = false
      const confirmed = await this.resumeFor(epoch, owner)
      return accepted && !!confirmed && confirmed.sequence >= receipt.sequence && confirmed.role === 'member' &&
        confirmed.peers?.find(peer => peer.role === 'host')?.deviceId === targetDeviceId
    } finally {
      if (epoch === this.operationEpoch) this.pendingHostTransfer = false
    }
  }

  private reconcileMedia(room: RemoteSyncPlaySnapshot, epoch: number, owner: number, command?: RemoteSyncPlayCommand): Promise<void> {
    const timeline = room.timeline
    if (!timeline) return Promise.resolve()
    const current = () => this.isCurrent(epoch, owner, room) && this.room?.timeline === timeline && !this.roleUnconfirmed
    const queued = this.applyQueue.then(async () => {
      if (!current()) return
      const target = this.projected(timeline)
      const matches = (local: RemoteSyncPlayPosition | null, desired: RemoteSyncPlayPosition) =>
        !!local && local.playing === desired.playing && Math.abs(local.positionMs - desired.positionMs) <= DRIFT_TOLERANCE_SECS * 1000
      const previous = room.acknowledgements?.find(ack => ack.deviceId === room.selfDeviceId)
      const needsAck = timeline.commandId !== null && !previous?.applied
      const sequence = timeline.commandSequence ?? room.sequence
      let local = this.readPosition()
      if (!needsAck && matches(local, target)) return
      if (timeline.commandId && !previous) this.onCommandStatus?.('accepted', sequence)
      let verified = false
      const correction: RemoteSyncPlayCommand = command ?? { action: 'seek', positionMs: target.positionMs }
      try {
        if (this.applyCommand && current()) verified = await this.applyCommand(correction, this.applyAbort.signal, target)
      } catch { /* A refused decoder action is not an acknowledgement of playback. */ }
      if (!current()) return
      local = this.readPosition()
      const applied = verified && matches(local, this.projected(timeline))
      if (!needsAck || !local || (previous && !applied)) {
        this.onCommandStatus?.(applied ? 'applied' : 'not_applied', sequence)
        return
      }
      const reply = await this.request({ action: 'ack', roomId: room.roomId, generation: room.generation,
        commandId: timeline.commandId, sequence, ...local, applied })
      if (!current()) return
      const ack = readAcknowledgement(reply?.acknowledgement, room, timeline)
      if (reply?._httpOk !== true || reply.ok !== true || reply.selfDeviceId !== room.selfDeviceId || !ack || ack.deviceId !== room.selfDeviceId || ack.applied !== applied ||
          ack.positionMs !== local.positionMs || ack.playing !== local.playing || ack.sampledAtMs < timeline.sampledAtMs) {
        this.onCommandStatus?.('unknown', sequence)
        return
      }
      // A receipt for an individual member never stands for the entire group.
      const acknowledgements = [...(room.acknowledgements ?? []).filter(entry => entry.deviceId !== ack.deviceId), ack]
      this.room = { ...room, acknowledgements }
      this.onCommandStatus?.(applied ? 'applied' : 'not_applied', sequence)
      this.publish()
    })
    this.applyQueue = queued.catch(() => {})
    return queued
  }

  public command(command: RemoteSyncPlayCommand): Promise<boolean> {
    if (!isRemoteSyncPlayCommand(command) || (command.action === 'seek' && command.positionMs > MAX_POSITION_MS) ||
        (this.media && (!this.room?.timeline || this.pendingHostTransfer || this.roleUnconfirmed))) return Promise.resolve(false)
    const intendedRoom = this.room
    const intendedEpoch = this.operationEpoch
    const intendedOwner = this.ownerRevision
    if (!intendedRoom || intendedRoom.role !== 'host' || !this.isCurrent(intendedEpoch, intendedOwner, intendedRoom)) return Promise.resolve(false)
    const run = async (): Promise<boolean> => {
      const epoch = intendedEpoch
      const owner = intendedOwner
      if (!this.isCurrent(epoch, owner, intendedRoom)) return false
      const room = this.room
      if (!room || room.roomId !== intendedRoom.roomId || room.generation !== intendedRoom.generation || room.role !== 'host') return false
      const sequence = room.sequence + 1
      const commandKey = this.commandKey(epoch, room, sequence)
      const id = `${room.generation}.${sequence}.${crypto.randomUUID()}`.slice(0, 64)
      this.pendingLocalSequences.add(commandKey)
      const request = {
        action: 'command', roomId: room.roomId, generation: room.generation,
        sequence, commandId: id,
        command: command.action === 'seek' ? { action: 'seek', positionMs: command.positionMs } : { action: command.action },
      }
      let started = performance.now()
      let response = await this.request(request)
      if (!response && this.isCurrent(epoch, owner, room)) {
        started = performance.now()
        response = await this.request(request)
      }
      if (!response && this.isCurrent(epoch, owner, room)) {
        this.pendingLocalSequences.delete(commandKey)
        this.rememberHandledCommand(commandKey)
        this.onCommandStatus?.('unknown', sequence)
        void this.resumeFor(epoch, owner)
        return false
      }
      if (!response || response._httpOk !== true || !this.isCurrent(epoch, owner, room)) {
        this.pendingLocalSequences.delete(commandKey)
        if (this.media && this.isCurrent(epoch, owner, room)) {
          this.onCommandStatus?.('unknown', sequence)
          await this.resumeFor(epoch, owner)
        }
        return false
      }
      const receipt = response.command as Record<string, unknown> | undefined
      if (receipt?.accepted !== true || receipt.sequence !== sequence ||
          receipt.roomId !== room.roomId || receipt.generation !== room.generation) {
        this.pendingLocalSequences.delete(commandKey)
        this.onCommandStatus?.('unknown', sequence)
        if (this.media) await this.resumeFor(epoch, owner)
        return false
      }
      const currentRoom = this.room
      if (!currentRoom || currentRoom.roomId !== room.roomId || currentRoom.generation !== room.generation) return false
      if (this.media) {
        this.pendingLocalSequences.delete(commandKey)
        const timeline = readTimeline(response.timeline, this.media.mediaId, room.generation, sequence)
        const now = performance.now()
        if (response.ok !== true || response.selfDeviceId !== room.selfDeviceId || timeline?.commandId !== id || timeline.commandSequence !== sequence || currentRoom.sequence > sequence ||
            !currentRoom.timeline || timeline.sampledAtMs < currentRoom.timeline.sampledAtMs ||
            (command.action !== 'seek' && timeline.playing !== (command.action === 'play'))) {
          this.onCommandStatus?.('unknown', sequence)
          void this.resumeFor(epoch, owner)
          return false
        }
        this.sampledAtLocalMs = (started + now) / 2
        const updated = { ...currentRoom, sequence, timeline, acknowledgements: [], roundTripMs: now - started }
        this.room = updated
        this.publish()
        await this.reconcileMedia(updated, epoch, owner, command)
        return this.isCurrent(epoch, owner, room)
      }
      this.room = { ...currentRoom, sequence: Math.max(currentRoom.sequence, sequence) }
      this.pendingLocalSequences.delete(commandKey)
      this.rememberHandledCommand(commandKey)
      this.onCommandStatus?.('accepted', sequence)
      await this.applyInOrder(command, sequence, epoch, owner, room)
      return true
    }
    const result = this.commandQueue.then(run)
    this.commandQueue = result.then(() => {}, () => {})
    return result
  }

  private activate(room: RemoteSyncPlaySnapshot, owner: number): void {
    this.unsubscribe?.()
    this.unsubscribeConnection?.()
    this.handledCommandSequences.clear()
    this.room = room
    if (this.media) activeMediaRooms.set(this.roomKey(room, owner), this.claim)
    this.roleUnconfirmed = false
    this.ownerRevision = owner
    this.state = 'joined'
    this.lastConnectionStatus = clientSyncManager.getState().status
    this.unsubscribe = clientSyncManager.subscribeSyncPlayEvents((event) => {
      const activeEpoch = this.operationEpoch
      if (!this.isCurrent(activeEpoch, owner)) return
      const current = this.room
      if (!current || this.disposed || event.roomId !== current.roomId || event.generation !== current.generation ||
          !Number.isSafeInteger(event.sequence) ||
          !['room_created', 'member_joined', 'member_left', 'room_closed', 'host_transferred', 'command'].includes(String(event.kind))) return
      const sequence = event.sequence as number
      if (sequence <= current.sequence) return
      if (this.media) {
        if (event.mediaId !== this.media.mediaId) return
        if (event.kind === 'room_closed') {
          this.retireRoom('error')
          return
        }
        if (this.pendingHostTransfer || (event.kind === 'command' && this.pendingLocalSequences.has(this.commandKey(activeEpoch, current, sequence)))) return
        // An event is only a hint. Never drive the decoder from an SSE payload.
        // Supersede an older resume so a gap cannot conceal an authority change.
        this.invalidatePending()
        this.roleUnconfirmed = true
        this.room = { ...current, role: 'member', sequence }
        this.publish()
        void this.resumeFor(this.operationEpoch, owner)
        return
      }
      if (event.kind === 'host_transferred' || sequence !== current.sequence + 1) {
        // A gap may itself conceal a transfer. Revoke local command authority
        // before resuming, even when another snapshot is already in flight.
        this.invalidatePending()
        this.roleUnconfirmed = true
        this.room = { ...current, sequence, role: 'member' }
        void this.resumeFor(this.operationEpoch, owner)
        if (sequence !== current.sequence + 1) this.onCommandStatus?.('unknown', current.sequence + 1)
        return
      }
      const memberCount = Number.isSafeInteger(event.memberCount) ? event.memberCount as number : current.memberCount
      this.room = { ...current, sequence, memberCount }
      if (event.kind === 'command' && isRemoteSyncPlayCommand(event.command)) {
        const commandKey = this.commandKey(activeEpoch, current, sequence)
        if (this.pendingLocalSequences.has(commandKey) || this.handledCommandSequences.has(commandKey)) return
        this.rememberHandledCommand(commandKey)
        this.onCommandStatus?.('accepted', sequence)
        void this.applyInOrder(event.command, sequence, activeEpoch, owner, current)
      } else if (event.kind === 'room_closed') {
        this.retireRoom('error')
      }
    })
    this.unsubscribeConnection = clientSyncManager.subscribe(() => {
      const state = clientSyncManager.getState()
      const ownerNow = clientSyncManager.getSyncPlayOwnerRevision()
      if (ownerNow !== owner) {
        this.retireRoom('error')
        return
      }
      if (state.status !== this.lastConnectionStatus) {
        if (state.status !== 'connected') {
          this.invalidatePending()
          // Host membership may change while offline.
          this.roleUnconfirmed = true
          if (this.room) this.room = { ...this.room, role: 'member' }
          this.publish()
        }
        const becameConnected = state.status === 'connected'
        this.lastConnectionStatus = state.status
        if (becameConnected && !this.disposed) void this.resume()
      }
    })
  }

  private rememberHandledCommand(key: string): void {
    this.handledCommandSequences.add(key)
    if (this.handledCommandSequences.size > 128) {
      const oldest = this.handledCommandSequences.values().next().value
      if (oldest) this.handledCommandSequences.delete(oldest)
    }
  }

  private readRoom(value: unknown): RemoteSyncPlaySnapshot | null {
    if (typeof value !== 'object' || value === null) return null
    const room = value as Record<string, unknown>
    return validRemoteRoomId(room.roomId) && (room.roomClosed === undefined || room.roomClosed === false) && Number.isSafeInteger(room.generation) && (room.generation as number) > 0 &&
      Number.isSafeInteger(room.sequence) && (room.sequence as number) > 0 &&
      (room.role === 'host' || room.role === 'member') && Number.isSafeInteger(room.memberCount) && (room.memberCount as number) > 0
      ? { roomId: room.roomId, generation: room.generation as number, sequence: room.sequence as number,
          role: room.role, memberCount: room.memberCount as number } : null
  }

  private commandKey(epoch: number, room: RemoteSyncPlaySnapshot, sequence: number): string {
    return `${epoch}:${this.ownerRevision}:${room.roomId}:${room.generation}:${sequence}`
  }

  private isCurrent(epoch: number, owner: number, room?: RemoteSyncPlaySnapshot): boolean {
    if (this.disposed || !this.admitted() || epoch !== this.operationEpoch || owner !== this.ownerRevision ||
        owner !== clientSyncManager.getSyncPlayOwnerRevision() || clientSyncManager.getState().status !== 'connected') return false
    if (!room) return true
    if (this.media && activeMediaRooms.get(this.roomKey(room, owner)) !== this.claim) return false
    const currentRoom = this.room
    return currentRoom !== null && currentRoom.roomId === room.roomId && currentRoom.generation === room.generation
  }

  private invalidatePending(): void {
    this.operationEpoch += 1
    this.pendingHostTransfer = false
    this.applyAbort.abort()
    this.applyAbort = new AbortController()
    this.pendingLocalSequences.clear()
    this.handledCommandSequences.clear()
  }

  private beginRoomSwitch(): { epoch: number; owner: number; previous: RemoteSyncPlaySnapshot | null } {
    const previous = this.room
    this.releaseClaim()
    this.invalidatePending()
    const epoch = this.operationEpoch
    const owner = clientSyncManager.getSyncPlayOwnerRevision()
    this.ownerRevision = owner
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeConnection?.()
    this.unsubscribeConnection = null
    this.room = null
    // Only first-time requests can supersede one another. While leaving a
    // previous room, renegotiating must not bypass its pending receipt.
    this.state = previous ? 'leaving' : 'ready'
    return { epoch, owner, previous }
  }

  private retireRoom(nextState: RemoteSyncPlayState): void {
    this.releaseClaim()
    this.invalidatePending()
    this.room = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeConnection?.()
    this.unsubscribeConnection = null
    this.state = nextState
    this.publish()
  }

  private async cleanupOrphanRoom(room: RemoteSyncPlaySnapshot, owner: number): Promise<void> {
    if (owner !== clientSyncManager.getSyncPlayOwnerRevision() || clientSyncManager.getState().status !== 'connected') return
    if (this.media && activeMediaRooms.has(this.roomKey(room, owner))) return
    const active = this.room
    if (active && active.roomId === room.roomId && active.generation === room.generation) return
    await this.request({ action: 'leave', roomId: room.roomId, generation: room.generation })
  }

  private applyInOrder(
    command: RemoteSyncPlayCommand,
    sequence: number,
    epoch: number,
    owner: number,
    room: RemoteSyncPlaySnapshot,
  ): Promise<void> {
    const queued = this.applyQueue.then(async () => {
      if (!this.isCurrent(epoch, owner, room) || !this.applyCommand) return
      let applied = false
      try { applied = await this.applyCommand(command, this.applyAbort.signal) } catch { applied = false }
      if (this.isCurrent(epoch, owner, room)) this.onCommandStatus?.(applied ? 'applied' : 'not_applied', sequence)
    })
    this.applyQueue = queued.catch(() => {})
    return queued
  }

  public async leave(): Promise<boolean> {
    const room = this.room
    if (!room || this.disposed) return false
    const owner = this.ownerRevision
    if (owner !== clientSyncManager.getSyncPlayOwnerRevision() || clientSyncManager.getState().status !== 'connected' ||
        (this.media && activeMediaRooms.get(this.roomKey(room, owner)) !== this.claim)) {
      this.retireRoom('error')
      return false
    }
    const { epoch } = this.beginRoomSwitch()
    return this.confirmLeave(room, epoch, owner)
  }

  private async confirmLeave(room: RemoteSyncPlaySnapshot, epoch: number, owner: number): Promise<boolean> {
    const response = await this.request({ action: 'leave', roomId: room.roomId, generation: room.generation })
    if (this.disposed || this.operationEpoch !== epoch) return false
    // A host closes the room. A member leaves the remaining roster open.
    // Either path must carry the server's own next membership receipt.
    const receipt = response?.room as Record<string, unknown> | undefined
    const confirmed = this.isCurrent(epoch, owner) && response?._httpOk === true && response.ok === true &&
      receipt?.roomId === room.roomId && receipt.generation === room.generation &&
      (receipt.role === 'host' || receipt.role === 'member') &&
      (this.roleUnconfirmed || receipt.role === room.role) && receipt.roomClosed === (receipt.role === 'host') &&
      Number.isSafeInteger(receipt.sequence) && (receipt.sequence as number) > room.sequence &&
      Number.isSafeInteger(receipt.memberCount) && (receipt.memberCount as number) > 0 &&
      this.mediaReceipt(response, { ...room, sequence: receipt.sequence as number })
    this.state = confirmed ? 'ready' : 'error'
    this.publish()
    return confirmed
  }

  public dispose(): void {
    const room = this.room
    const owner = this.ownerRevision
    if (room && owner === clientSyncManager.getSyncPlayOwnerRevision() && clientSyncManager.getState().status === 'connected' &&
        (!this.media || activeMediaRooms.get(this.roomKey(room, owner)) === this.claim)) {
      void this.request({ action: 'leave', roomId: room.roomId, generation: room.generation })
    }
    this.releaseClaim()
    this.disposed = true
    this.operationEpoch += 1
    this.pendingHostTransfer = false
    this.applyAbort.abort()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeConnection?.()
    this.unsubscribeConnection = null
    this.pendingLocalSequences.clear()
    this.handledCommandSequences.clear()
    this.room = null
    this.state = 'disposed'
    this.listeners.clear()
    this.applyCommand = null
    this.onCommandStatus = null
  }
}

function validRemoteRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(value)
}

function isRemoteSyncPlayCommand(value: unknown): value is RemoteSyncPlayCommand {
  if (typeof value !== 'object' || value === null) return false
  const command = value as Record<string, unknown>
  return command.action === 'play' || command.action === 'pause' ||
    (command.action === 'seek' && Number.isSafeInteger(command.positionMs) && (command.positionMs as number) >= 0)
}
