/**
 * Casting Manager for Kinora.
 * Handles device discovery, connection lifecycle, and media handoff across
 * Google Cast, DLNA / UPnP, and Kinora receivers.
 * Strictly adheres to typography standard: zero em-dashes.
 */

import { useState, useEffect } from 'react'
import { receiverKey, sameReceiverIdentity, type CastDevice, type CastMedia, type CastSession } from './types'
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
} from '../native'
import { clientSyncManager } from '../clientSync'

function resolveAvTransportUrl(device: CastDevice): string {
  return device.avTransportUrl ?? ''
}

class CastingManager {
  private devices: CastDevice[] = []
  private session: CastSession | null = null
  private listeners = new Set<() => void>()
  private isScanning = false
  private lastError: string | null = null
  private connectionAttempt: { device: CastDevice; abandoned: boolean } | null = null
  private nextSessionId = 0
  private kinoraPairingRevision: number | null = null
  private dlnaReceipt: {deviceId:string; id:string} | null = null
  private dlnaPolling = false
  private castRequests = 0
  private pendingCastVolume: number | undefined
  private pendingCastAction: GoogleCastAction | undefined
  private castTimer: ReturnType<typeof setInterval> | undefined

  constructor() {
    // Outbound pairing ownership can be revoked/replaced after the initial
    // acknowledgement. Never keep presenting that stale tracking session.
    clientSyncManager.subscribe(() => {
      const session=this.session
      if(session?.device.protocol!=='kinora')return
      const state=clientSyncManager.getState()
      if(this.kinoraPairingRevision!==clientSyncManager.getCastPairingRevision()||state.status==='disconnected'||state.status==='error'){
        this.lastError='The verified receiver pairing changed. Local tracking ended; remote playback was not confirmed stopped.'
        this.endTracking(session)
      }
    })
  }

  public getDevices(): CastDevice[] {
    return [...this.devices]
  }

  public setDevices(devices: CastDevice[]): void {
    this.devices = [...devices]
    this.notify()
  }

  public registerDevice(device: CastDevice): void {
    if (!this.devices.some(d => receiverKey(d) === receiverKey(device))) {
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
        const [dlna, kinora, google] = await Promise.allSettled([
          discoverDlnaRenderers(), discoverKinoraServers(1), discoverGoogleCast(),
        ])
        const warnings = []
        if (dlna.status === 'rejected') warnings.push('DLNA receiver discovery could not confirm current device admission. Scan again.')
        if (kinora.status === 'rejected') warnings.push('Kinora server discovery could not be confirmed. Scan again.')
        if (google.status === 'rejected') warnings.push('Google Cast discovery could not run on this network.')
        if (warnings.length) this.lastError = [this.lastError, ...warnings].filter(Boolean).join(' ')
        const discoveredDlna = dlna.status === 'fulfilled' ? dlna.value : []
        const discoveredKinora = kinora.status === 'fulfilled' ? kinora.value : []
        const discoveredCast = google.status === 'fulfilled' ? google.value : []

        const dlnaDevices: CastDevice[] = discoveredDlna.map((d) => ({
          id: d.id,
          name: d.name,
          protocol: 'dlna' as const,
          model: `${d.manufacturer} ${d.model}`.trim(),
          location: d.location || d.avTransportUrl || undefined,
          avTransportUrl: d.avTransportUrl ?? undefined,
          admissionId: d.admissionId,
          renderingControlUrl: d.renderingControlUrl ?? undefined,
          ip: d.ip,
          port: d.port,
          status: 'available' as const,
        }))

        const kinoraDevices: CastDevice[] = discoveredKinora.map((s) => ({
          id: `kinora-${s.ip}:${s.port}`,
          name: `${s.name} (Kinora TV)`,
          protocol: 'kinora' as const,
          model: `Kinora v${s.version} (${s.mode})`,
          location: `https://${s.ip.includes(':') ? '[' + s.ip + ']' : s.ip}:${s.port}`,
          ip: s.ip,
          port: s.port,
          status: 'available' as const,
        }))

        const castDevices: CastDevice[] = discoveredCast.map((device) => ({
          ...device,
          model: device.model ?? undefined,
          port: 8009,
          protocol: 'chromecast',
          status: 'available',
        }))
        this.devices = [...kinoraDevices, ...dlnaDevices, ...castDevices].map(device => ({
          ...device,
          status: this.connectionAttempt && sameReceiverIdentity(device, this.connectionAttempt.device)
            && device.admissionId === this.connectionAttempt.device.admissionId ? 'connecting'
            : this.session && sameReceiverIdentity(device, this.session.device) ? 'connected' : device.status,
        }))
        this.isScanning = false
        this.notify()
        return
      }
    } catch {
      this.lastError = 'Network device discovery failed.'
    }

    // Browser preview and failed native discovery finish immediately.
    this.isScanning = false
    this.devices = []
    this.notify()
  }

  private setDeviceStatus(receiver: CastDevice, status: CastDevice['status']): void {
    this.devices = this.devices.map(device => sameReceiverIdentity(device, receiver) ? { ...device, status } : device)
  }

  public async connect(device: CastDevice, media?: CastMedia): Promise<boolean> {
    if (this.castRequests || this.connectionAttempt || this.session) {
      this.lastError = this.session ? 'End the current receiver session before selecting another receiver.' : 'A receiver request is already pending.'
      this.notify()
      return false
    }
    this.lastError = null
    if (!media || (device.protocol === 'kinora' && !media.streamUrl.trim())) {
      this.lastError = 'Start playback in Kinora before casting to another device.'
      this.setDeviceStatus(device, 'available')
      this.notify()
      return false
    }
    const attempt = {device: {...device}, abandoned: false}
    this.connectionAttempt = attempt
    this.setDeviceStatus(device, 'connecting')
    this.notify()

    let remoteStatus: GoogleCastStatus | null = null
    let pairingRevision: number | null = null
    let dlnaReceipt: {deviceId:string; id:string} | null = null
    const admitted = () => this.devices.some(current => sameReceiverIdentity(current, device)
      && current.admissionId === device.admissionId)
    try {
      switch (device.protocol) {
        case 'chromecast': {
          if (!media.receiverSource) throw Error('Start HLS video in Kinora, then choose a Google Cast receiver.')
          if (!admitted()) throw Error('Receiver is no longer available. Scan again.')
          remoteStatus = await startGoogleCast({deviceId:device.id,source:media.receiverSource,live:!!media.live,position:media.position})
          if (!remoteStatus || remoteStatus.state === 'idle') throw Error('Google Cast receiver did not report active playback.')
          break
        }
        case 'kinora': {
          const target = device.location
          if (!admitted() || !target || !clientSyncManager.canCastTo(target)) throw Error('Pair and verify this exact HTTPS Kinora server in Settings before casting.')
          pairingRevision=clientSyncManager.getCastPairingRevision()
          const accepted = await clientSyncManager.castMedia(target,{
            title:media.title,streamUrl:media.streamUrl,subtitle:media.subtitle,position:media.position,isLive:media.live,artUrl:media.artUrl,
          })
          if (accepted !== true || pairingRevision!==clientSyncManager.getCastPairingRevision() || !clientSyncManager.canCastTo(target)) throw Error('The Kinora receiver did not acknowledge the cast request. Check the pairing and try again.')
          break
        }
        case 'dlna': {
          if (!isTauri()) throw Error('DLNA casting requires the Kinora desktop app.')
          if (!media.receiverSource) throw Error('DLNA needs a current receiver-safe native HLS playback relay. Direct or unverified URLs are not sent to receivers.')
          if (!admitted()) throw Error('Receiver is no longer available. Scan again.')
          const endpoint = resolveAvTransportUrl(device)
          if (!endpoint) throw Error('The receiver does not advertise an AVTransport control endpoint.')
          if (!device.admissionId || !/^[0-9a-f]{32}$/.test(device.admissionId)) throw Error('Receiver admission is missing. Scan again.')
          const receipt = await castDlnaMedia(device.id,endpoint,device.admissionId,media.receiverSource,media.title)
          if (typeof receipt !== 'string' || !/^[0-9a-f]{32}$/.test(receipt)) throw Error('The DLNA receiver did not acknowledge the cast request. Try again.')
          dlnaReceipt={deviceId:device.id,id:receipt}
          break
        }
        default: throw Error('This receiver protocol is not supported in this build.')
      }
      if (attempt.abandoned || this.connectionAttempt !== attempt || !admitted()) {
        this.lastError='Receiver admission changed before confirmation. The request may already have been delivered.'
        if(remoteStatus)try{await controlGoogleCast({kind:'stop'})}catch{this.lastError='Receiver tracking ended; relay stop could not be confirmed.'}
        if(dlnaReceipt)try{
          await controlDlnaPlayback(dlnaReceipt.deviceId,dlnaReceipt.id,'stop')
        }catch{
          // Native ownership may already have revoked the relay. Never claim remote stop.
        }
        return false
      }
      this.kinoraPairingRevision = pairingRevision
      this.dlnaReceipt = dlnaReceipt
      this.session = {
        sessionId: 'cast-sess-' + (++this.nextSessionId),
        device: {...device,status:'connected'},
        state: remoteStatus?.state ?? 'connected',
        // Acknowledged dispatch is not decoded playback. No speculative
        // volume, mute, duration or position and no retained raw stream URL.
        media: {title:media.title,streamUrl:'',live:media.live},
        volume: remoteStatus?.volume ?? null,
        isMuted: remoteStatus?.muted ?? null,
        currentTime: remoteStatus?.position ?? null,
        duration: remoteStatus?.duration ?? null,
        ...(!remoteStatus ? {lastAcknowledgedCommand:'Cast request acknowledged; receiver playback is not verified.'} : {}),
      }
      if (remoteStatus) this.castTimer = setInterval(() => void this.sendGoogleCast({kind:'status'}),2000)
      if (dlnaReceipt) this.castTimer = setInterval(() => void this.refreshDlnaRelay(),2000)
      this.setDeviceStatus(device,'connected')
      return true
    } catch (err) {
      if (!attempt.abandoned) this.lastError = err instanceof Error ? err.message : 'The receiver request failed. Try again.'
      return false
    } finally {
      if (this.connectionAttempt === attempt) {
        this.connectionAttempt = null
        if (!this.session || !sameReceiverIdentity(this.session.device, device)) this.setDeviceStatus(device,'available')
        this.notify()
      }
    }
  }

  public disconnect(): void {
    if (this.connectionAttempt) {
      this.connectionAttempt.abandoned = true
      this.lastError = 'Receiver request is no longer tracked. If it was already delivered, the receiver may still act.'
      this.notify()
      return
    }
    const session = this.session
    if (!session) return
    if (session.device.protocol === 'chromecast') { void this.stopGoogleCast(); return }
    if (session.device.protocol === 'dlna') { void this.sendDlna('stop'); return }
    this.endTracking(session)
  }

  private endTracking(session: CastSession): void {
    if (this.session?.sessionId !== session.sessionId) return
    this.session = null
    this.kinoraPairingRevision = null
    this.dlnaReceipt = null
    clearInterval(this.castTimer)
    this.castTimer = undefined
    this.setDeviceStatus(session.device,'available')
    this.notify()
  }

  /** DLNA SOAP acknowledgement is delivery only. Do not publish invented
   * playing/paused/mute/volume/position values, including on command failure. */
  private async sendDlna(action: 'play' | 'pause' | 'stop' | 'volume', value?: number): Promise<void> {
    const session = this.session
    if (!session || session.device.protocol !== 'dlna' || session.commandPending) return
    const receipt = this.dlnaReceipt
    if (!isTauri() || !receipt || receipt.deviceId !== session.device.id) {
      this.lastError = 'This receiver session no longer owns a native relay.'
      this.notify()
      return
    }
    this.lastError = null
    this.session = {...session,commandPending:true}
    this.notify()
    try {
      const accepted = await controlDlnaPlayback(receipt.deviceId,receipt.id,action,value)
      if (this.session?.sessionId !== session.sessionId) return
      if (accepted !== true) throw Error('Receiver did not acknowledge ' + action + '. Try again.')
      if (action === 'stop') { this.endTracking(session); return }
      this.session = {...this.session,commandPending:false,lastAcknowledgedCommand:action==='volume' ? 'Volume request acknowledged ('+value+'%); actual receiver volume is unknown.' : action+' request acknowledged; receiver playback is not verified.'}
      this.notify()
    } catch (err) {
      if (this.session?.sessionId !== session.sessionId) return
      this.lastError = err instanceof Error ? err.message : 'Receiver command failed. Try again.'
      this.session = {...this.session,commandPending:false}
      this.notify()
    }
  }

  private async refreshDlnaRelay(): Promise<void> {
    const session=this.session, receipt=this.dlnaReceipt
    if (!session || session.device.protocol!=='dlna' || !receipt || this.dlnaPolling || session.commandPending) return
    this.dlnaPolling=true
    try {
      const alive=await controlDlnaPlayback(receipt.deviceId,receipt.id,'status')
      if (this.session?.sessionId!==session.sessionId || this.dlnaReceipt!==receipt || this.session.commandPending) return
      if (alive!==true) {
        this.lastError='Receiver-safe local relay ended. Remote playback was not confirmed stopped.'
        this.endTracking(session)
      }
    } catch {
      // Transport contention or an unavailable status receipt is not positive proof of a stop.
      if (this.session?.sessionId===session.sessionId && this.dlnaReceipt===receipt && !this.session.commandPending) {
        this.lastError='Could not confirm the local receiver relay. Retry the receiver or stop request.'
        this.notify()
      }
    } finally { this.dlnaPolling=false }
  }

  public play(): void {
    if (this.session?.device.protocol === 'chromecast') void this.sendGoogleCast({kind:'play'})
    else if (this.session?.device.protocol === 'dlna') void this.sendDlna('play')
  }

  public pause(): void {
    if (this.session?.device.protocol === 'chromecast') void this.sendGoogleCast({kind:'pause'})
    else if (this.session?.device.protocol === 'dlna') void this.sendDlna('pause')
  }

  public setVolume(vol: number): void {
    if (!Number.isFinite(vol)) return
    const clamped = Math.max(0,Math.min(100,Math.round(vol)))
    if (this.session?.device.protocol === 'chromecast') void this.sendGoogleCast({kind:'volume',value:clamped})
    else if (this.session?.device.protocol === 'dlna') void this.sendDlna('volume',clamped)
  }

  public toggleMute(): void {
    if (this.session?.device.protocol === 'chromecast' && this.session.isMuted !== null) {
      void this.sendGoogleCast({kind:'mute',value:!this.session.isMuted})
    }
  }

  public seek(seconds: number): void {
    if (this.session?.device.protocol === 'chromecast' && Number.isFinite(seconds)) void this.sendGoogleCast({kind:'seek',value:seconds})
  }

  private clearGoogleCast(): void {
    clearInterval(this.castTimer)
    this.castTimer = undefined
    this.pendingCastVolume = undefined
    this.pendingCastAction = undefined
    const receiver = this.session?.device
    this.session = null
    if (receiver) this.setDeviceStatus(receiver, 'available')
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
