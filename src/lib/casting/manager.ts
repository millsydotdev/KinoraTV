/**
 * Casting Manager for Kinora.
 * Handles device discovery, connection lifecycle, and media handoff across
 * Google Cast, DLNA / UPnP, and Kinora receivers.
 * Strictly adheres to typography standard: zero em-dashes.
 */

import { useState, useEffect } from 'react'
import type { CastDevice, CastMedia, CastSession } from './types'
import {
  isTauri,
  discoverDlnaRenderers,
  castDlnaMedia,
  controlDlnaPlayback,
  discoverGoogleCast,
  startGoogleCast,
  controlGoogleCast,
  type GoogleCastAction,
  type GoogleCastStatus,
  discoverKinoraServers,
  getTrustedDevices,
} from '../native'
import { clientSyncManager } from '../clientSync'

function resolveAvTransportUrl(device: CastDevice): string {
  if (device.avTransportUrl) return device.avTransportUrl
  if (device.location && !device.location.includes('RenderingControl')) return device.location
  if (device.ip && device.port) return `http://${device.ip}:${device.port}/upnp/control/AVTransport`
  return device.location || ''
}

function resolveRenderingControlUrl(device: CastDevice): string {
  if (device.renderingControlUrl) return device.renderingControlUrl
  if (device.location && device.location.includes('RenderingControl')) return device.location
  if (device.ip && device.port) return `http://${device.ip}:${device.port}/upnp/control/RenderingControl`
  return ''
}

function isDirectHttpUrl(url?: string | null): boolean {
  return Boolean(url && (url.startsWith('http://') || url.startsWith('https://')))
}

class CastingManager {
  private devices: CastDevice[] = []
  private session: CastSession | null = null
  private listeners = new Set<() => void>()
  private isScanning = false
  private lastError: string | null = null
  private preMuteVolume = 80
  private castRequests = 0
  private pendingCastVolume: number | undefined
  private pendingCastAction: GoogleCastAction | undefined
  private castTimer: ReturnType<typeof setInterval> | undefined

  public getDevices(): CastDevice[] {
    return [...this.devices]
  }

  public setDevices(devices: CastDevice[]): void {
    this.devices = [...devices]
    this.notify()
  }

  public registerDevice(device: CastDevice): void {
    if (!this.devices.some((d) => d.id === device.id)) {
      this.devices.push(device)
      this.notify()
    }
  }

  public getSession(): CastSession | null {
    return this.session
  }

  public getIsScanning(): boolean {
    return this.isScanning
  }

  public getError(): string | null {
    return this.lastError
  }

  public clearError(): void {
    if (this.lastError !== null) {
      this.lastError = null
      this.notify()
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify() {
    for (const listener of this.listeners) {
      listener()
    }
  }

  public async startDiscovery(): Promise<void> {
    if (this.isScanning) return
    this.isScanning = true
    this.lastError = null
    this.notify()

    try {
      if (isTauri()) {
        const [discoveredDlna, discoveredKinora, trustedDevs, discoveredCast] = await Promise.all([
          discoverDlnaRenderers().catch(() => []),
          discoverKinoraServers(1).catch(() => []),
          getTrustedDevices().catch(() => []),
          discoverGoogleCast().catch(() => {
            this.lastError = 'Google Cast discovery could not run on this network.'
            return []
          }),
        ])

        const dlnaDevices: CastDevice[] = discoveredDlna.map((d) => ({
          id: d.id,
          name: d.name,
          protocol: 'dlna' as const,
          model: `${d.manufacturer} ${d.model}`.trim(),
          location: d.location || d.avTransportUrl || undefined,
          avTransportUrl: d.avTransportUrl ?? undefined,
          renderingControlUrl: d.renderingControlUrl ?? undefined,
          ip: d.ip,
          port: d.port,
          status: 'available' as const,
          signalStrength: 95,
        }))

        const kinoraDevices: CastDevice[] = discoveredKinora.map((s) => ({
          id: `kinora-${s.ip}:${s.port}`,
          name: `${s.name} (Kinora TV)`,
          protocol: 'kinora' as const,
          model: `Kinora v${s.version} (${s.mode})`,
          location: `http://${s.ip}:${s.port}`,
          ip: s.ip,
          port: s.port,
          status: 'available' as const,
          signalStrength: 100,
        }))

        for (const td of trustedDevs) {
          if (!td.revoked && td.capabilities.some((c) => c.toLowerCase().includes('cast'))) {
            if (!kinoraDevices.some((kd) => kd.name.includes(td.name))) {
              kinoraDevices.push({
                id: td.id,
                name: `${td.name} (Trusted)`,
                protocol: 'kinora' as const,
                model: `Paired ${td.deviceType}`,
                status: 'available' as const,
                signalStrength: 90,
              })
            }
          }
        }

        const castDevices: CastDevice[] = discoveredCast.map((device) => ({
          ...device,
          model: device.model ?? undefined,
          port: 8009,
          protocol: 'chromecast',
          status: 'available',
        }))
        this.devices = [...kinoraDevices, ...dlnaDevices, ...castDevices]
        this.isScanning = false
        this.notify()
        return
      }
    } catch {
      this.lastError = 'Network device discovery failed.'
    }

    // Outside native Tauri shell or when native discovery throws, stop scanning cleanly without inventing receivers.
    setTimeout(() => {
      this.isScanning = false
      this.devices = []
      this.notify()
    }, 300)
  }

  public async connect(device: CastDevice, media?: CastMedia): Promise<boolean> {
    if (this.castRequests) return false
    this.lastError = null
    if (!media) {
      this.lastError = 'Start playback in Kinora before casting to another device.'
      this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
      this.notify()
      return false
    }
    this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'connecting' } : d))
    this.notify()

    let nextState: CastSession['state'] = 'connected'
    let remoteStatus: GoogleCastStatus | null = null

    if (this.session?.device.protocol === 'chromecast') await this.stopGoogleCast()

    if (device.protocol === 'chromecast') {
      if (!media?.receiverSource) {
        this.lastError = 'Start HLS video in Kinora, then choose a Google Cast receiver.'
      } else {
        this.castRequests++
        try {
          remoteStatus = await startGoogleCast({
            deviceId: device.id,
            source: media.receiverSource,
            live: !!media.live,
            position: media.position,
          })
        } catch (err) {
          this.lastError = typeof err === 'string' ? err : 'The Google Cast receiver could not start playback.'
        } finally {
          this.castRequests--
        }
      }
      if (!remoteStatus) {
        this.lastError ??= 'Google Cast needs the Kinora desktop app.'
        this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
        this.notify()
        return false
      }
      nextState = remoteStatus.state
    } else if (device.protocol === 'kinora' && media) {
      const targetUrl = device.location || (device.ip && device.port ? `https://${device.ip}:${device.port}` : '')
      if (!targetUrl) {
        this.lastError = `Receiver "${device.name}" has no reachable Kinora Server address.`
        this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
        this.notify()
        return false
      }
      try {
        await clientSyncManager.castMedia(targetUrl, {
          title: media.title,
          streamUrl: media.streamUrl,
          subtitle: media.subtitle,
          position: media.position,
          isLive: media.live,
          artUrl: media.artUrl,
        })
        nextState = 'playing'
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : `Could not hand off playback to ${device.name}.`
        this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
        this.notify()
        return false
      }
    } else if (device.protocol === 'dlna' && media) {
      if (!isDirectHttpUrl(media.streamUrl)) {
        this.lastError = 'External DLNA receivers require a direct HTTP(S) stream URL. Proxied or local desktop streams can only hand off to another Kinora TV receiver.'
        this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
        this.notify()
        return false
      }
      if (isTauri()) {
        const controlUrl = resolveAvTransportUrl(device)
        if (!controlUrl) {
          this.lastError = `Receiver "${device.name}" does not advertise an AVTransport control endpoint.`
          this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
          this.notify()
          return false
        }
        try {
          await castDlnaMedia(controlUrl, media.streamUrl, media.title)
          nextState = 'playing'
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : `Failed to start DLNA playback on ${device.name}.`
          this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
          this.notify()
          return false
        }
      } else {
        this.lastError = 'DLNA casting requires the Kinora desktop app.'
        this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
        this.notify()
        return false
      }
    } else if (device.protocol === 'airplay') {
      this.lastError = 'AirPlay casting is not supported in this build.'
      this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'available' } : d))
      this.notify()
      return false
    } else {
      await new Promise((r) => setTimeout(r, 150))
    }

    this.session = {
      sessionId: `cast-sess-${Date.now()}`,
      device: { ...device, status: 'connected' },
      state: nextState,
      media: remoteStatus && media ? { title: media.title, streamUrl: '', live: media.live } : media ?? null,
      volume: remoteStatus?.volume ?? 80,
      isMuted: remoteStatus?.muted ?? false,
      currentTime: remoteStatus?.position ?? media?.position ?? 0,
      duration: remoteStatus?.duration ?? media?.duration ?? 0,
    }

    if (remoteStatus) this.castTimer = setInterval(() => void this.sendGoogleCast({ kind: 'status' }), 2000)
    this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'connected' } : d))
    this.notify()
    return true
  }

  public disconnect(): void {
    if (!this.session) return
    if (this.session.device.protocol === 'chromecast') {
      void this.stopGoogleCast()
      return
    }
    const devId = this.session.device.id
    if (isTauri() && this.session.device.protocol === 'dlna') {
      const controlUrl = resolveAvTransportUrl(this.session.device)
      if (controlUrl) void controlDlnaPlayback(controlUrl, 'stop').catch(() => {})
    }
    this.devices = this.devices.map((d) => (d.id === devId ? { ...d, status: 'available' } : d))
    this.session = null
    this.notify()
  }

  public play(): void {
    if (this.session) {
      if (this.session.device.protocol === 'chromecast') {
        void this.sendGoogleCast({ kind: 'play' })
        return
      }
      this.session.state = 'playing'
      if (isTauri() && this.session.device.protocol === 'dlna') {
        const controlUrl = resolveAvTransportUrl(this.session.device)
        if (controlUrl) void controlDlnaPlayback(controlUrl, 'play').catch(() => {})
      }
      this.notify()
    }
  }

  public pause(): void {
    if (this.session) {
      if (this.session.device.protocol === 'chromecast') {
        void this.sendGoogleCast({ kind: 'pause' })
        return
      }
      this.session.state = 'paused'
      if (isTauri() && this.session.device.protocol === 'dlna') {
        const controlUrl = resolveAvTransportUrl(this.session.device)
        if (controlUrl) void controlDlnaPlayback(controlUrl, 'pause').catch(() => {})
      }
      this.notify()
    }
  }

  public setVolume(vol: number): void {
    if (this.session) {
      const clamped = Math.max(0, Math.min(100, Math.round(vol)))
      if (this.session.device.protocol === 'chromecast') {
        void this.sendGoogleCast({ kind: 'volume', value: clamped })
        return
      }
      if (clamped > 0) this.preMuteVolume = clamped
      this.session.volume = clamped
      this.session.isMuted = clamped === 0
      if (isTauri() && this.session.device.protocol === 'dlna') {
        const controlUrl = resolveRenderingControlUrl(this.session.device)
        if (controlUrl) void controlDlnaPlayback(controlUrl, 'volume', clamped).catch(() => {})
      }
      this.notify()
    }
  }

  public toggleMute(): void {
    if (!this.session) return
    const nextMuted = !this.session.isMuted
    if (this.session.device.protocol === 'chromecast') {
      void this.sendGoogleCast({ kind: 'mute', value: nextMuted })
      return
    }
    if (nextMuted) {
      if (this.session.volume > 0) this.preMuteVolume = this.session.volume
      this.session.isMuted = true
      this.session.volume = 0
      if (isTauri() && this.session.device.protocol === 'dlna') {
        const controlUrl = resolveRenderingControlUrl(this.session.device)
        if (controlUrl) void controlDlnaPlayback(controlUrl, 'volume', 0).catch(() => {})
      }
    } else {
      const restored = this.preMuteVolume > 0 ? this.preMuteVolume : 80
      this.session.isMuted = false
      this.session.volume = restored
      if (isTauri() && this.session.device.protocol === 'dlna') {
        const controlUrl = resolveRenderingControlUrl(this.session.device)
        if (controlUrl) void controlDlnaPlayback(controlUrl, 'volume', restored).catch(() => {})
      }
    }
    this.notify()
  }

  public seek(seconds: number): void {
    if (this.session) {
      if (this.session.device.protocol === 'chromecast') {
        void this.sendGoogleCast({ kind: 'seek', value: seconds })
        return
      }
      this.session.currentTime = Math.max(0, Math.min(this.session.duration, seconds))
      this.notify()
    }
  }

  private clearGoogleCast(): void {
    clearInterval(this.castTimer)
    this.castTimer = undefined
    this.pendingCastVolume = undefined
    this.pendingCastAction = undefined
    const id = this.session?.device.id
    this.session = null
    this.devices = this.devices.map((device) => device.id === id ? { ...device, status: 'available' } : device)
    this.notify()
  }

  private async stopGoogleCast(): Promise<void> {
    this.castRequests++
    this.clearGoogleCast()
    try {
      await controlGoogleCast({ kind: 'stop' })
    } catch {
      this.lastError = 'Could not confirm that the Google Cast receiver stopped.'
      this.notify()
    } finally {
      this.castRequests--
    }
  }

  private async sendGoogleCast(action: GoogleCastAction): Promise<void> {
    const session = this.session
    if (!session || session.device.protocol !== 'chromecast') return
    if (this.castRequests) {
      if (action.kind === 'volume') this.pendingCastVolume = action.value
      else if (action.kind !== 'status') this.pendingCastAction = action
      return
    }
    this.castRequests++
    try {
      const status = await controlGoogleCast(action)
      if (this.session !== session) return
      if (!status || status.state === 'idle') {
        this.clearGoogleCast()
        return
      }
      this.session = {
        ...session,
        state: status.state,
        currentTime: status.position,
        duration: status.duration,
        isMuted: status.muted,
        volume: status.volume,
      }
      this.notify()
    } catch (err) {
      if (this.session !== session) return
      this.lastError = typeof err === 'string' ? err : 'The Google Cast receiver stopped responding.'
      void this.stopGoogleCast()
    } finally {
      this.castRequests--
      if (!this.castRequests && this.pendingCastAction) {
        const pending = this.pendingCastAction
        this.pendingCastAction = undefined
        void this.sendGoogleCast(pending)
      }
      if (!this.castRequests && this.pendingCastVolume !== undefined) {
        const value = this.pendingCastVolume
        this.pendingCastVolume = undefined
        void this.sendGoogleCast({ kind: 'volume', value })
      }
    }
  }
}

export const castingManager = new CastingManager()

export function useCasting() {
  const [devices, setDevices] = useState(() => castingManager.getDevices())
  const [session, setSession] = useState(() => castingManager.getSession())
  const [isScanning, setIsScanning] = useState(() => castingManager.getIsScanning())
  const [error, setError] = useState(() => castingManager.getError())

  useEffect(() => {
    return castingManager.subscribe(() => {
      setDevices(castingManager.getDevices())
      setSession(castingManager.getSession())
      setIsScanning(castingManager.getIsScanning())
      setError(castingManager.getError())
    })
  }, [])

  return {
    devices,
    session,
    isScanning,
    error,
    isConnected: session !== null && session.state !== 'idle' && session.state !== 'error',
    startDiscovery: () => castingManager.startDiscovery(),
    connect: (device: CastDevice, media?: CastMedia) => castingManager.connect(device, media),
    disconnect: () => castingManager.disconnect(),
    play: () => castingManager.play(),
    pause: () => castingManager.pause(),
    setVolume: (v: number) => castingManager.setVolume(v),
    toggleMute: () => castingManager.toggleMute(),
    seek: (s: number) => castingManager.seek(s),
    clearError: () => castingManager.clearError(),
  }
}
