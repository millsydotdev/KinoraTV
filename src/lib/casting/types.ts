/**
 * Shared types for receiver discovery and casting sessions.
 * Strictly adheres to typography standard: zero em-dashes.
 */

export type CastProtocol = 'chromecast' | 'airplay' | 'dlna' | 'kinora' | 'local'

export type CastDeviceStatus = 'available' | 'connecting' | 'connected' | 'busy'

export interface CastDevice {
  id: string
  name: string
  protocol: CastProtocol
  model?: string
  location?: string
  avTransportUrl?: string
  /** Exact native DLNA scan receipt, never a playback or pairing credential. */
  admissionId?: string
  renderingControlUrl?: string
  ip?: string
  port?: number
  status: CastDeviceStatus
  signalStrength?: number
}

/** Receiver ids are only unique within a discovery protocol. */
export function receiverKey(device: Pick<CastDevice, 'protocol' | 'id'>): string {
  return JSON.stringify([device.protocol, device.id])
}

/** A refreshed scan may issue a new admission receipt without replacing the device. */
export function sameReceiverIdentity(a: CastDevice, b: CastDevice): boolean {
  return receiverKey(a) === receiverKey(b) && a.location === b.location
    && a.avTransportUrl === b.avTransportUrl && a.renderingControlUrl === b.renderingControlUrl
    && a.ip === b.ip && a.port === b.port
}

export type CastSessionState = 'idle' | 'connecting' | 'connected' | 'playing' | 'paused' | 'buffering' | 'error'

export interface CastMedia {
  title: string
  subtitle?: string
  streamUrl: string
  artUrl?: string
  duration?: number
  position?: number
  live?: boolean
  receiverSource?: string
}

export interface CastSession {
  sessionId: string
  device: CastDevice
  state: CastSessionState
  media: CastMedia | null
  /** Null means the receiver has not reported this value. */
  volume: number | null
  isMuted: boolean | null
  currentTime: number | null
  duration: number | null
  lastAcknowledgedCommand?: string
  commandPending?: boolean
  error?: string
}
