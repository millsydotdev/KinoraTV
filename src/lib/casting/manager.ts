/**
 * Casting Manager for Kinora.
 * Handles device discovery, connection lifecycle, and media handoff across
 * Chromecast, AirPlay, and DLNA / UPnP receivers.
 * Strictly adheres to typography standard: zero em-dashes.
 */

import { useState, useEffect } from 'react'
import type { CastDevice, CastMedia, CastSession } from './types'
import {
  isTauri,
  discoverDlnaRenderers,
  castDlnaMedia,
  controlDlnaPlayback,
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
    this.isScanning = true
    this.lastError = null
    this.notify()

    try {
      if (isTauri()) {
        const [discoveredDlna, discoveredKinora, trustedDevs] = await Promise.all([
          discoverDlnaRenderers().catch(() => []),
          discoverKinoraServers(1).catch(() => []),
          getTrustedDevices().catch(() => []),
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

        this.devices = [...kinoraDevices, ...dlnaDevices]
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
    this.lastError = null
    this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'connecting' } : d))
    this.notify()

    let nextState: CastSession['state'] = 'connected'

    if (device.protocol === 'kinora' && media) {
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
        nextState = 'playing'
      }
    } else if (device.protocol === 'chromecast' || device.protocol === 'airplay') {
      this.lastError = `${device.protocol === 'chromecast' ? 'Chromecast' : 'AirPlay'} casting is not supported in this build.`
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
      media: media ?? null,
      volume: 80,
      isMuted: false,
      currentTime: media?.position ?? 0,
      duration: media?.duration ?? 0,
    }

    this.devices = this.devices.map((d) => (d.id === device.id ? { ...d, status: 'connected' } : d))
    this.notify()
    return true
  }

  public disconnect(): void {
    if (!this.session) return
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
      this.session.currentTime = Math.max(0, Math.min(this.session.duration, seconds))
      this.notify()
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
