import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { clientSyncManager } from './clientSync'
import { applyPairedPosition, editionDigest, readPairedPosition, type PairedDecoder } from './pairedDecoder'
import {
  RemoteSyncPlaySession, syncPlayManager,
  type RemoteSyncPlayCommand, type RemoteSyncPlaySnapshot,
} from './syncPlay'

interface Playback {
  mediaRef: string
  streamUrl: string
  serverEdition?: () => {identity:string; current:()=>boolean} | null
  stream: object
  attempt: object
  route: string
  profile: string
  profileEpoch: number
  videoRef: RefObject<HTMLVideoElement | null>
  admitted(): boolean
  play(): void
  pause(): void
  seek(seconds: number): void
}

interface View {
  room: RemoteSyncPlaySnapshot | null
  message: string
  busy: boolean
  offline: boolean
  departing: boolean
  driftMs: number | null
}

const initial: View = { room: null, message: '', busy: false, offline: false, departing: false, driftMs: null }
const checking = 'Checking this edition and the paired server…'
const status = {
  accepted: 'Command accepted. Waiting for this player.',
  applied: 'Playback confirmed on this device.',
  not_applied: 'This player could not confirm playback. Check the stream and retry.',
  unknown: 'The server did not confirm the command. Refresh the room.',
}

const observePairing = (changed: () => void) => clientSyncManager.subscribe(changed)
const readPairing = () => clientSyncManager.getSyncPlayOwnerRevision()
const disabledPairing = () => -1
const skipPairing = () => () => {}

export interface PairedControls extends View {
  readonly consentOwner: object
  start(invite?: string): Promise<void>
  leave(): Promise<void>
  refresh(): Promise<void>
  handoff(device: string): Promise<void>
  send(command: RemoteSyncPlayCommand): Promise<void>
}

/** A room outlives its dialog, but never its media, decoder, pairing or profile. */
export function usePairedPlayback(input: Playback | null): PairedControls | null {
  const current = useRef(input)
  const active = useRef<RemoteSyncPlaySession | null>(null)
  const [view, setView] = useState<View>(initial)
  const pairing = useSyncExternalStore(input ? observePairing : skipPairing, input ? readPairing : disabledPairing, disabledPairing)
  const key = useMemo(() => ({}), [pairing, input?.stream, input?.mediaRef, input?.streamUrl, input?.attempt,
    input?.profile, input?.profileEpoch, input?.route])
  const liveKey = useRef(key)
  const pending = useRef(false)
  const leaving = useRef(false)
  const generation = useRef(0)
  const cleanup = useRef<(() => void) | null>(null)

  function stop(message = '') {
    generation.current++
    leaving.current = false
    pending.current = false
    cleanup.current?.()
    cleanup.current = null
    active.current?.dispose()
    active.current = null
    setView({ ...initial, message })
  }

  useLayoutEffect(() => { current.current = input })
  useLayoutEffect(() => {
    liveKey.current = key
    setView(initial)
    return () => {
      current.current = null
      stop()
    }
  }, [key])

  if (!input) return null

  const withSession = async (operation: (s: RemoteSyncPlaySession) => Promise<boolean>, failure: string) => {
    const s = active.current
    if (!s || pending.current || liveKey.current !== key || !current.current?.admitted() ||
        !clientSyncManager.canUsePairedSyncPlay()) return
    const attempt = generation.current
    pending.current = true
    setView(old => ({ ...old, busy: true, message: '' }))
    let ok = false
    try { ok = await operation(s) } catch { /* No raw transport details in the UI. */ }
    if (attempt !== generation.current || leaving.current) return
    pending.current = false
    if (s.getState() !== 'joined') return stop(failure)
    setView(old => ({ ...old, busy: false, message: ok ? old.message : failure, room: s.getSnapshot() }))
  }

  async function start(invite?: string) {
    if (!input || liveKey.current !== key || !current.current || pending.current || active.current) return
    const parts = invite === undefined ? null : /^([A-Za-z0-9-]{1,64})\.([1-9]\d{0,15})$/.exec(invite.trim())
    if (invite !== undefined && (!parts || !Number.isSafeInteger(Number(parts[2])))) return stop('Enter the complete room code including the number after the dot.')
    if (pairing !== readPairing() || !clientSyncManager.canUsePairedSyncPlay()) return stop('Connect to a paired Kinora Server with access to your library first.')
    const video = input.videoRef.current
    if (!video || !current.current.admitted() || syncPlayManager.getRoom()) return stop('Use an active on-demand video and leave any local room first.')
    const edition = input.serverEdition?.()
    const movieId = input.streamUrl.startsWith('client-sync-media://') ? input.streamUrl.slice('client-sync-media://'.length) : null
    const selected = movieId === null ? undefined : clientSyncManager.getState().media.find(row => row.id === movieId)
    const authorized = () => {
      if (input.streamUrl.startsWith('mediaserver://')) return edition?.current() === true
      if (movieId === null) return true
      const entries = clientSyncManager.getState().media.filter(row => row.id === movieId)
      return entries.length === 1 && entries[0] === selected && selected?.kind === 'movie'
    }
    if (!authorized()) return stop('The current edition could not be verified. Reopen it from your library.')
    const owner = clientSyncManager.getSyncPlayOwnerRevision()
    const attempt = ++generation.current
    const duration = video.duration
    const source = video.currentSrc
    const valid = () => generation.current === attempt && liveKey.current === key &&
      current.current?.videoRef.current === video && video.currentSrc === source && video.duration === duration &&
      clientSyncManager.getSyncPlayOwnerRevision() === owner && !syncPlayManager.getRoom() &&
      current.current.admitted() && authorized()
    const decoder: PairedDecoder = {
      video, source, current: () => valid() && clientSyncManager.canUsePairedSyncPlay(),
      play: () => current.current?.play(), pause: () => current.current?.pause(),
      seek: seconds => current.current?.seek(seconds),
    }
    if (!readPairedPosition(decoder)) return stop('Wait for seekable video at normal speed and retry.')
    pending.current = true
    setView({ ...initial, busy: true, message: checking })
    try {
      const mediaId = await editionDigest(input.mediaRef, input.streamUrl, duration, edition?.identity)
      if (attempt !== generation.current || leaving.current) return
      if (!mediaId || !readPairedPosition(decoder)) return stop('This stream cannot be matched to a paired edition.')
      const session = new RemoteSyncPlaySession({ mediaId, readDecoder: () => readPairedPosition(decoder), isCurrent: valid })
      active.current = session
      let applying = false
      const update = () => {
        if (generation.current !== attempt) return
        if (!valid() || session.getState() === 'error' || session.getState() === 'disposed') {
          stop('The room or playback owner changed. Reconnect to continue.')
          return
        }
        const offline = !clientSyncManager.canUsePairedSyncPlay()
        setView(old => ({ ...old, room: session.getSnapshot(), driftMs: offline ? null : session.getDriftMs(), offline }))
      }
      session.setLocalApplyHandler(async (_command, signal, target) => {
        if (!target || !decoder.current()) return false
        applying = true
        try { return await applyPairedPosition(decoder, target, signal) }
        finally { applying = false }
      }, state => {
        if (valid()) setView(old => ({ ...old, message: status[state] }))
      })
      if (!await session.negotiate()) {
        if (attempt === generation.current) stop('This server has not enabled paired playback or access was refused.')
        return
      }
      if (generation.current !== attempt) return
      if (!decoder.current()) return stop('This edition is no longer active.')
      const joined = parts ? await session.join(parts[1]!, Number(parts[2])) : await session.create()
      if (attempt !== generation.current || leaving.current) return
      if (!joined || !decoder.current()) return stop('Could not enter the room. Check the code, edition and device permissions.')
      pending.current = false
      const detach = session.subscribe(update)
      const disconnect = clientSyncManager.subscribe(update)
      const retire = () => {
        if (generation.current === attempt) stop('The current stream ended or changed. The paired session stopped.')
      }
      const hostAction = (e: Event) => {
        if (!valid() || applying || pending.current || session.getSnapshot()?.role !== 'host') return
        const position = readPairedPosition(decoder)
        if (!position) return
        const command: RemoteSyncPlayCommand = e.type === 'seeked'
          ? { action: 'seek', positionMs: position.positionMs }
          : { action: position.playing ? 'play' : 'pause' }
        void session.command(command).then(ok => {
          if (!ok && !leaving.current && valid()) setView(old => ({ ...old, message: status.unknown }))
        })
      }
      const hostEvents = ['playing', 'pause', 'seeked']
      const stopEvents = ['emptied', 'ended', 'error', 'ratechange']
      for (const e of hostEvents) video.addEventListener(e, hostAction)
      for (const e of stopEvents) video.addEventListener(e, retire)
      const timer = window.setInterval(() => {
        if (!valid()) return retire()
        if (!applying && !pending.current && session.getState() === 'joined' && clientSyncManager.canUsePairedSyncPlay()) {
          void session.resume().then(update, retire)
        }
      }, 5000)
      cleanup.current = () => {
        window.clearInterval(timer)
        for (const e of hostEvents) video.removeEventListener(e, hostAction)
        for (const e of stopEvents) video.removeEventListener(e, retire)
        detach()
        disconnect()
      }
      setView(old => ({ ...old, busy: false, message: old.message === checking ? '' : old.message }))
      update()
    } catch {
      if (generation.current === attempt && !leaving.current) stop('The server or player could not confirm this room.')
    }
  }

  return {
    ...view, start, consentOwner: key,
    send: command => withSession(s => s.command(command), 'Command was not confirmed. Refresh the room.'),
    handoff: device => withSession(s => s.handoff(device), 'Could not confirm the new host. Refresh the room.'),
    refresh: () => withSession(async s => !!await s.resume(), 'Could not refresh this room.'),
    leave: async () => {
      if (key !== liveKey.current || leaving.current) return
      const s = active.current
      if (!s || !s.getSnapshot()) return stop('The pending room request was cancelled locally.')
      leaving.current = true
      cleanup.current?.()
      cleanup.current = null
      pending.current = true
      setView({ ...initial, busy: true, departing: true, message: 'Local control stopped. Checking server membership…' })
      const attempt = generation.current
      let left = false
      try { left = !!s && await s.leave() } catch { /* No confirmed server leave. */ }
      if (generation.current === attempt) stop(left ? 'Left the paired room.' : 'Control stopped locally. Server departure was not confirmed.')
    },
  }
}
