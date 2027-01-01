// Real HLS playback for playlist channels. Rust opens a guarded stream session and gives the page an
// opaque `kstream` address (never the upstream one); hls.js (loaded on demand, no workers) plays it
// through Media Source Extensions. Status comes only from media and hls.js events: selecting a channel
// or starting a request never counts as playing. Nothing waits forever: starting and buffering are
// both bounded, and a timeout tears the attempt down and says so.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { parseOwnedCatchupTransport } from './xtreamCatchupIdentity'
import { closeClientServerStream, closeStream, inNativeShell, IngestError, openClientServerStream, openM3uCatchup, openStream, openXtreamCatchup, type StreamOptions } from './native'
import { clientSyncManager } from './clientSync'
import { languageName, trackLabel } from './languageNames'
import { mediaServerManager, type MediaServerPlaybackSession } from './mediaServer'
import { createNativeHlsTrace, NATIVE_HLS_TRACE_EVENTS } from './nativeHlsTrace'
import { createNativeHlsStartupSeekRecovery, nativeHlsStartupRestartCurrent, nativeStartupSeekIntentToken, restartNativeHlsAtBufferedInterior } from './nativeHlsStartupSeek'
import type { MediaServerPlaybackSourceEvidence } from './mediaServer/playbackSourceEvidence'

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'buffering' | 'error' | 'unsupported'

const receiverSources = new WeakMap<HTMLVideoElement, string>()
const playerOwnedExternalTracks = new WeakSet<TextTrack>()

/** Mark the exact Player attachment before the media element reports its new native track. */
export function registerPlayerExternalSubtitle(track: TextTrack): void {
  playerOwnedExternalTracks.add(track)
}

export function receiverSource(video: HTMLVideoElement | null): string | undefined {
  return video ? receiverSources.get(video) : undefined
}

export interface PlaybackState {
  status: PlaybackStatus
  /** Safe to show: never contains a stream address. */
  message: string | null
  canRetry: boolean
}

const IDLE: PlaybackState = { status: 'idle', message: null, canRetry: false }
const LOADING: PlaybackState = { status: 'loading', message: null, canRetry: false }
const state = (status: PlaybackStatus, message: string | null = null, canRetry = false): PlaybackState => ({ status, message, canRetry })

/** Statuses the `kstream` protocol answers with (src-tauri/src/stream.rs), as messages. */
const BY_STATUS: Record<number, PlaybackState> = {
  403: state('unsupported', 'This stream refers to an address Kinora does not fetch from, such as a local or private network.'),
  404: state('error', 'The stream session expired.', true),
  410: state('error', 'The stream was closed.', true),
  413: state('unsupported', 'Part of this stream is larger than Kinora allows.'),
  415: state('unsupported', 'This stream format is not supported by Kinora.'),
  416: state('error', 'The stream asked for an invalid byte range.', true),
  422: state('unsupported', 'This stream uses features Kinora does not support, such as DRM.'),
  502: state('error', 'The stream server could not be reached or refused the request.', true),
  503: state('error', 'The stream is busy. Try again in a moment.', true),
  504: state('error', 'The stream server did not answer in time.', true),
}

/** How long a stream may take to show its first frame, and how long it may buffer once playing. */
export const START_TIMEOUT_MS = 30_000
export const STALL_TIMEOUT_MS = 30_000
/** Without H.264 almost nothing can play, so do not make the user wait as long to find out. */
const START_TIMEOUT_NO_H264_MS = 12_000

export interface CodecSupport { h264: boolean; hevc: boolean; av1: boolean; vp9: boolean; aac: boolean; mp3: boolean }

/** What the system's media stack says it can decode through Media Source Extensions. */
export function codecSupport(): CodecSupport | null {
  const ms = typeof MediaSource === 'undefined' ? null : MediaSource
  if (!ms) return null
  const can = (t: string) => ms.isTypeSupported(t)
  return {
    h264: can('video/mp4; codecs="avc1.42e01e"'),
    hevc: can('video/mp4; codecs="hvc1.1.6.L93.B0"'),
    av1: can('video/mp4; codecs="av01.0.05M.08"'),
    vp9: can('video/mp4; codecs="vp09.00.10.08"'),
    aac: can('audio/mp4; codecs="mp4a.40.2"'),
    mp3: can('audio/mpeg'),
  }
}

export const CODEC_HELP = 'Your system has no decoder for this video. On Fedora, install gstreamer1-plugin-openh264 (H.264) or the RPM Fusion codecs. On Debian or Ubuntu, install gstreamer1.0-libav. Then restart Kinora. Settings › Playback shows what your system supports.'

const INCOMPATIBLE = new Set(['manifestIncompatibleCodecsError', 'bufferIncompatibleCodecsError', 'bufferAddCodecError'])

/** Turns a fatal hls.js error into a state. Exported for tests. */
export function fromHlsError(data: { type: string; details?: string; response?: { code?: number } }): PlaybackState {
  const code = data.response?.code
  if (code !== undefined && BY_STATUS[code]) return BY_STATUS[code]
  if (data.details && INCOMPATIBLE.has(data.details)) return state('unsupported', CODEC_HELP)
  if (data.type === 'mediaError') return state('error', 'This stream could not be decoded. Your system may be missing a video codec: see Settings › Playback.', true)
  if (data.type === 'networkError') return state('error', 'The stream stopped responding.', true)
  return state('error', 'This stream could not be played.', true)
}

/** Turns a dash.js error event into a safe playback state without exposing any stream URL. Exported for tests. */
export function fromDashError(data: {
  error?: { code?: number; data?: { response?: { status?: number }; status?: number } }
  event?: { status?: number }
}): PlaybackState {
  const httpStatus = data.error?.data?.response?.status ?? data.error?.data?.status ?? data.event?.status
  if (httpStatus !== undefined && BY_STATUS[httpStatus]) return BY_STATUS[httpStatus]
  const code = data.error?.code
  if (code === 23) return state('unsupported', 'This system cannot play MPEG-DASH: Media Source Extensions are unavailable.')
  if (code === 24) return state('unsupported', 'This stream uses DRM protection, which Kinora does not support.')
  if (code === 20 || code === 31 || code === 32) return state('unsupported', CODEC_HELP)
  if (code === 10 || code === 11 || code === 25 || code === 26 || code === 27 || code === 28) {
    return state('error', 'The MPEG-DASH stream stopped responding.', true)
  }
  return state('error', 'This MPEG-DASH stream could not be played.', true)
}

function fromOpenError(e: unknown): PlaybackState {
  if (!(e instanceof IngestError)) return state('error', 'Playback could not start.', true)
  // Stream refusals from Rust name no address; the shared address refusals mention the host, so the
  // player uses its own wording for those, the same as for a stream that turns out to be blocked.
  if (e.code === 'unsupported-stream') return state('unsupported', e.message)
  if (e.code === 'busy') return state('error', e.message || 'Too many concurrent streams are open.', true)
  if (e.code === 'blocked') return BY_STATUS[403] ?? state('unsupported', 'This stream cannot be played.')
  if (e.code === 'invalid-url') return state('unsupported', 'This stream’s address is not valid.')
  return state('error', 'Playback could not start.', true)
}

/** The status line for a playlist stream; messages never contain a stream address. */
export function playbackText(s: PlaybackState): string {
  if (s.message) return s.message
  if (s.status === 'buffering') return 'Buffering…'
  if (s.status === 'paused') return 'Paused'
  if (s.status === 'ended') return 'Playback finished'
  return 'Loading stream…'
}

export interface Track {
  playerOwnedExternal?: true
  id: number
  label: string
  lang: string | null
  /** A selected rendition declaration, never a decoded speaker layout or device capability. */
  audioCodec?: string
  audioChannels?: string
}
export interface LevelInfo {
  id: number
  height: number
  width?: number
  bitrate?: number
  name?: string
  videoCodec?: string
  audioCodec?: string
  videoRange?: string
  frameRate?: number
}
export interface Tracks {
  audio: Track[]
  audioId: number
  /** Rendition observed by the playback engine; never physical audio output. */
  activeAudioId?: number
  subtitles: Track[]
  subtitleId: number
  levels: LevelInfo[]
  levelId: number
  activeLevelId?: number
}
const NO_TRACKS: Tracks = { audio: [], audioId: -1, activeAudioId: -1, subtitles: [], subtitleId: -1, levels: [], levelId: -1, activeLevelId: -1 }

export interface PlaybackPrefs {
  quality: string
  audioLanguage: string
  subtitles: boolean
  subtitleLanguage: string
  streamOptions?: StreamOptions
  timeshiftBufferMins?: number
  /** Keep other active kstream sessions open (used by Live Mosaic concurrent tiles). */
  keepExisting?: boolean
}
const NO_PREFS: PlaybackPrefs = { quality: 'auto', audioLanguage: 'English', subtitles: false, subtitleLanguage: 'English' }

interface NativeAudioTrackLike {
  id?: string
  label?: string
  language?: string
  enabled: boolean
}

interface NativeAudioTrackListLike {
  length: number
  [index: number]: NativeAudioTrackLike | undefined
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

type VideoWithNativeTracks = HTMLVideoElement & {
  audioTracks?: NativeAudioTrackListLike
}

const LANG_CODES: Record<string, string[]> = { English: ['en', 'eng'], French: ['fr', 'fra', 'fre'], German: ['de', 'deu', 'ger'], Spanish: ['es', 'spa'], Welsh: ['cy', 'cym', 'wel'] }

/** The track for a preferred language name, by name or language code. Exported for tests. */
export function matchLanguage(tracks: Track[], language: string): Track | undefined {
  const base = language.split(' (')[0] ?? language
  const codes = LANG_CODES[base] ?? []
  return tracks.find((t) => t.label.toLowerCase().startsWith(base.toLowerCase()))
    ?? tracks.find((t) => t.lang !== null && codes.includes(t.lang.toLowerCase().split('-')[0] ?? ''))
    ?? tracks.find((t) => t.lang !== null && languageName(t.lang.split('-')[0])?.toLowerCase() === base.toLowerCase())
}

/** The highest level at or under a quality cap such as `720p`; -1 means no cap. Exported for tests. */
export function levelCap(levels: { height: number }[], quality: string): number {
  const max = Number.parseInt(quality, 10)
  if (Number.isNaN(max)) return -1
  let best = -1
  levels.forEach((l, i) => { if (l.height <= max && (best < 0 || l.height >= (levels[best]?.height ?? 0))) best = i })
  return best
}

export type PlaybackPipeline = 'hls' | 'dash' | 'direct'

type MediaServerProgressTarget={serverId:string;itemId:string;streamUrl:string;isCurrent:()=>boolean}

export interface Playback {
  state: PlaybackState
  tracks: Tracks
  /** The displayed roster was observed in this exact source URL and retry attempt. */
  hasCurrentTrackReport: boolean
  /** Opaque exact effect attempt identity; contains no provider address. */
  telemetryOwner?: object
  /** The current status itself belongs to this exact source attempt. */
  telemetryStateCurrent?: boolean
  telemetryFormat?: PlaybackPipeline
  telemetryReady?: boolean
  /** Read only measurements from the currently confirmed decoder attempt. */
  readOwnedProgress?: (video: HTMLVideoElement) => {position:number;duration:number}|null
  /** Metadata/seek eligibility only from the exact current attached decoder. */
  readOwnedMetadata?: (video: HTMLVideoElement) => {duration:number;seekable:boolean}|null
  progressAdmission?: PlaybackProgressAdmission
  /** Original provider input metadata owned by this active playback attempt. */
  mediaServerSourceEvidence?: MediaServerPlaybackSourceEvidence
  /** Report the current decoded provider session, never an unbound catalogue reference. */
  reportMediaServerProgress?: (target:MediaServerProgressTarget, paused?:boolean)=>void
  setAudioTrack: (id: number) => void
  setSubtitleTrack: (id: number) => void
  setLevel: (id: number) => void
  muted: boolean
  volume: number
  /** True once there is media to control (playing, paused or buffering). */
  ready: boolean
  retry: () => void
  togglePlay: () => void
  toggleMute: () => void
  setVolume: (v: number) => void
}

/** Bounded MSE buffer caps for WebKitGTK / GStreamer so long playback cannot spike WebKitWebProcess RSS. */
export const HLS_MSE_BUFFER_LIMITS = {
  backBufferLength: 30,
  maxBufferLength: 15,
  maxMaxBufferLength: 30,
  maxBufferSize: 20 * 1000 * 1000,
} as const

// WebKitGTK can remain in HAVE_METADATA while hls.js skips a tiny initial
// gap. Seeking an additional default 100ms into that first range may leave
// the decoder seeking. Narrow native Linux WebKit startup only: enter just
// inside the reported range and restore the vendor's ordinary gap policy on
// exact playback evidence. The HLS engine still owns all seeks and retries.
function nativeWebKitStartupGapPadding(native: boolean, userAgent: string): number | undefined {
  return native && /\bLinux\b/i.test(userAgent) && /AppleWebKit\//i.test(userAgent)
    && /\bVersion\//i.test(userAgent) && /\bSafari\//i.test(userAgent)
    && !/(?:Android|Chrome|Chromium|Edg)\b/i.test(userAgent) ? 0.001 : undefined
}

/**
 * Lazily attaches hls.js (with workers disabled for CSP parity) to any media element
 * (used by AudioPlayerBar for HLS audio/radio streams while keeping hls.js centralized here).
 */
export async function attachHlsMedia(
  el: HTMLMediaElement,
  url: string,
  onFatalError?: (message: string) => void,
  signal?: AbortSignal,
): Promise<(() => void) | null> {
  const { default: Hls } = await import('hls.js')
  if (signal?.aborted || !Hls.isSupported()) return null
  const hls = new Hls({
    enableWorker: false,
    lowLatencyMode: false,
    ...HLS_MSE_BUFFER_LIMITS,
  })
  let recoveredMediaError = false
  let detached = false
  const destroy = () => {
    if (detached) return
    detached = true
    signal?.removeEventListener('abort', destroy)
    hls.destroy()
  }
  signal?.addEventListener('abort', destroy, { once: true })
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (detached || signal?.aborted || !data.fatal) return
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMediaError) {
      recoveredMediaError = true
      hls.recoverMediaError()
      return
    }
    destroy()
    onFatalError?.(fromHlsError(data).message ?? 'Unable to play HLS audio stream.')
  })
  try {
    hls.attachMedia(el)
    hls.loadSource(url)
  } catch (error) {
    destroy()
    throw error
  }
  return destroy
}

/** Internal opt-in for a Player-owned title; the object is a specific viewing intent, not a URL identity. */
export interface PlaybackHistoryObservation {
  owner: object
  confirm: (owner: object, streamUrl: string) => void
}

/** The caller's synchronous immutable stream/ref/profile admission. URL alone
 * is not a playback identity, including when the persistent video is reused. */
export interface PlaybackProgressAdmission {
  streamUrl:string
  ref:string|undefined
  profileId:string|null
  profileEpoch:number|null
  isCurrent:()=>boolean
}

/** Plays `streamUrl` (a playlist channel's address, held in memory only) into `video`. `null` plays nothing. */
export function useStreamPlayback(streamUrl: string | null, video: RefObject<HTMLVideoElement | null>, prefs: PlaybackPrefs = NO_PREFS, historyObservation?: PlaybackHistoryObservation, isLive = true, progressAdmission?: PlaybackProgressAdmission): Playback {
  const [statusReceipt,setStatusReceipt] = useState<{owner:object|null;state:PlaybackState}>(()=>({owner:null,state:streamUrl?LOADING:IDLE}))
  const current=statusReceipt.state
  const [trackSnapshot, setTrackSnapshot] = useState<{
    tracks: Tracks
    owner: { streamUrl: string; attempt: number; telemetryOwner: object } | null
  }>({ tracks: NO_TRACKS, owner: null })
  const prefsRef = useRef(prefs)
  const userPaused = useRef(false)
  prefsRef.current = prefs
  const hlsRef = useRef<import('hls.js').default | null>(null)
  const dashRef = useRef<import('dashjs').MediaPlayerClass | null>(null)
  // A retained React callback must not command the mutable engine refs after
  // its decoder attempt has been replaced.
  const trackCommandOwnerRef = useRef<object | null>(null)
  const [attempt, setAttempt] = useState(0)
  const telemetryOwner = useMemo(() => ({}), [streamUrl, attempt, video, historyObservation, isLive, progressAdmission])
  const [pipelineReceipt, setPipelineReceipt] = useState<{owner:object; format:PlaybackPipeline}|null>(null)
  const mediaServerProgressRef = useRef<{owner:object;report:(target:MediaServerProgressTarget,paused?:boolean)=>void}|null>(null)
  const ownedProgressRef = useRef<{owner:object;read:(video:HTMLVideoElement)=>{position:number;duration:number}|null;
    metadata:(video:HTMLVideoElement)=>{duration:number;seekable:boolean}|null}|null>(null)
  const lastDirectAttachment=useRef<string|null>(null)
  const [mediaServerSourceReceipt,setMediaServerSourceReceipt] = useState<{owner:object;evidence:MediaServerPlaybackSourceEvidence}|null>(null)
  const tracks = trackSnapshot.owner?.streamUrl === streamUrl && trackSnapshot.owner?.attempt === attempt &&
    trackSnapshot.owner?.telemetryOwner === telemetryOwner
    ? trackSnapshot.tracks : NO_TRACKS
  const [muted, setMuted] = useState(false)
  const [volume, setVolumeState] = useState(1)

  useEffect(() => {
    const el = video.current
    if (!streamUrl || !el) {
      trackCommandOwnerRef.current = null
      setStatusReceipt({owner:telemetryOwner,state:IDLE})
      return
    }
    trackCommandOwnerRef.current = telemetryOwner
    // Everything below belongs to this channel and attempt; once superseded it must not touch state.
    let live = true
    // Explicit pause belongs to this decoder attempt, not the old channel.
    userPaused.current = false
    const startupSeekIntent = nativeStartupSeekIntentToken(el)
    let session: number | null = null
    let isClientServerSession = false
    let remoteProxySessionKey: string | null = null
    let pairingCurrent = () => true
    const releaseRemoteProxy = () => {
      const key = remoteProxySessionKey
      remoteProxySessionKey = null
      // closeServerStream uses the currently paired server. Never send A's key to B.
      if (key && pairingCurrent()) void clientSyncManager.closeServerStream(key)
    }
    let activeMsSession: MediaServerPlaybackSession | null = null
    let hls: { destroy: () => void } | null = null
    let dash: import('dashjs').MediaPlayerClass | null = null
    let directCleanup: (() => void) | null = null
    let hlsPlayRetry: (() => void) | null = null
    let hlsLateReadyRetryUsed = false
    let restoreHlsStartupGapPolicy: (() => void) | null = null
    let cancelHlsStartupGap: (() => void) | null = null
    let retireHlsStartupRecovery: (() => void) | null = null
    // The retired attachment must stay excluded for the entire attempt,
    // independently of the temporary state of waiting for decoded playback.
    let retiredStartupSource: string | null = null
    let startupRecoveryPending = false
    const clearHlsPlayRetry=()=>{if(hlsPlayRetry)el.removeEventListener('canplay',hlsPlayRetry);hlsPlayRetry=null}
    let directFetchController: AbortController | null = null
    let hasPlayed = false
    let lastOwnedPosition:number|null=null
    const admissionCurrent=()=>pairingCurrent()&&(!progressAdmission||
      progressAdmission.streamUrl===streamUrl&&progressAdmission.isCurrent())
    let stalling = false
    let stallAt = 0
    let directObjectUrl: string | null = null
    const set = (s: PlaybackState) => { if (live) setStatusReceipt(previous=>previous.owner===telemetryOwner&&previous.state===s?previous:{owner:telemetryOwner,state:s}) }
    set(LOADING)
    setTrackSnapshot({ tracks: NO_TRACKS, owner: null })
    const publishTracks = (next: Tracks, observed = true) => {
      if (!live) return
      setTrackSnapshot({ tracks: next, owner: observed ? { streamUrl, attempt, telemetryOwner } : null })
    }

    // One watchdog: armed while the stream should be making progress, cleared when it does.
    let timer = 0
    const disarm = () => window.clearTimeout(timer)
    const cancelDirectFetch = () => {
      const controller = directFetchController
      directFetchController = null
      controller?.abort()
    }
    const retireProgress = () => { if (mediaServerProgressRef.current?.owner===telemetryOwner) mediaServerProgressRef.current=null }
    const stopAttempt = () => {
      retireProgress()
      if(ownedProgressRef.current?.owner===telemetryOwner)ownedProgressRef.current=null
      setMediaServerSourceReceipt(previous=>previous?.owner===telemetryOwner?null:previous)
      cancelDirectFetch()
      attached=false
      confirmedDecoderSource=null
      historyAttached = false
      resetHistoryDecoder()
      receiverSources.delete(el)
      disarm()
      directCleanup?.()
      directCleanup = null
      clearHlsPlayRetry()
      retireHlsStartupRecovery?.()
      retireHlsStartupRecovery = cancelHlsStartupGap = null
      startupRecoveryPending = false
      restoreHlsStartupGapPolicy = null
      try { hls?.destroy() } catch {}
      hls = null
      hlsRef.current = null
      if (dash) {
        try { dash.destroy() } catch {}
        dash = null
      }
      dashRef.current = null
      if (session !== null && session > 0) {
        if (isClientServerSession) void closeClientServerStream(session)
        else void closeStream(session)
      }
      releaseRemoteProxy()
      if (activeMsSession) {
        // stopAttempt is terminal and may run after live=false. Never read
        // the reused element here; only a previously admitted sample belongs.
        const positionMs = lastOwnedPosition===null?null:Math.floor(lastOwnedPosition*1000)
        void mediaServerManager.stopPlaybackSession(activeMsSession, positionMs)
        activeMsSession = null
      }
      session = null
    }
    const retiredBeforeAttach = () => {
      if (!live) return true
      if (admissionCurrent()) return false
      set(state('error', 'Channel source changed. Select the channel again.'))
      live = false
      stopAttempt()
      return true
    }
    const arm = (ms: number, message: () => PlaybackState) => {
      disarm()
      timer = window.setTimeout(() => {
        if (!live) return
        set(message())
        live = false
        stopAttempt()
      }, ms)
    }
    const support = codecSupport()
    const noH264 = support !== null && !support.h264
    arm(noH264 ? START_TIMEOUT_NO_H264_MS : START_TIMEOUT_MS, () => (noH264
      ? state('unsupported', CODEC_HELP)
      : state('error', 'The stream did not start within 30 seconds. It may be offline, blocked where you are, or too slow.', true)))

    // The DOM node is reused; listeners installed for the next attempt can
    // still receive queued events from the detached media. Do not credit them,
    // including while a native open is pending. Direct media must match its
    // assigned URL; adaptive media gets its distinct URL from the MSE attachment.
    const previousDecoderSource=el.currentSrc
    let attached=false
    let expectedDecoderSource:string|null=null
    let confirmedDecoderSource:string|null=null
    let freshDirectLoad=true
    const attachedSourceCurrent=()=>live&&admissionCurrent()&&attached&&freshDirectLoad&&video.current===el&&!!el.currentSrc&&
      el.currentSrc!==retiredStartupSource&&
      (expectedDecoderSource!==null ? el.currentSrc===expectedDecoderSource : el.currentSrc===el.src&&el.currentSrc!==previousDecoderSource)
    const decoderCurrent=()=>attachedSourceCurrent()&&confirmedDecoderSource===el.currentSrc
    const ownsDecoder=(videoElement:HTMLVideoElement)=>!isLive&&videoElement===el&&decoderCurrent()&&!el.error&&
      video.current===el&&ownedProgressRef.current?.owner===telemetryOwner&&admissionCurrent()
    const readMetadata=(videoElement:HTMLVideoElement)=>{
      if(el.readyState<1||!ownsDecoder(videoElement))return null
      const duration=el.duration,seekable=el.seekable.length>0
      if(!Number.isFinite(duration)||duration<=0||el.readyState<1||!ownsDecoder(videoElement))return null
      return {duration,seekable}
    }
    const readProgress=(videoElement:HTMLVideoElement)=>{
      const current=()=>hasPlayed&&el.readyState>=2&&!el.seeking&&ownsDecoder(videoElement)
      if(!current())return null
      const position=el.currentTime,duration=el.duration
      if(!Number.isFinite(position)||!Number.isFinite(duration)||position<0||duration<=0||position>duration||!current())return null
      lastOwnedPosition=position
      return {position,duration}
    }
    ownedProgressRef.current={owner:telemetryOwner,read:readProgress,metadata:readMetadata}
    const reportMediaServerProgress = (target:MediaServerProgressTarget, paused=false) => {
      const current=activeMsSession
      const owns=()=>live && activeMsSession===current && mediaServerProgressRef.current?.owner===telemetryOwner && admissionCurrent() && target.isCurrent()
      if (isLive || !current || !hasPlayed || !owns() || !decoderCurrent() ||
          target.streamUrl!==streamUrl || target.serverId!==current.serverId || target.itemId!==current.itemId) return
      // Read decoder measurements once, and check reciprocal current ownership
      // after the native getters have returned, before publishing this sample.
      const readyState=el.readyState, seeking=el.seeking, error=el.error
      const duration=el.duration, position=el.currentTime, isPaused=el.paused
      if (readyState<2 || seeking || error || !Number.isFinite(position) || !Number.isFinite(duration) ||
          duration<=0 || position<0 || !decoderCurrent() || !owns()) return
      const durationMs=Math.floor(duration*1000)
      const positionMs=Math.min(durationMs,Math.floor(position*1000))
      void mediaServerManager.reportProgress(current,{
        positionMs,durationMs,isPaused:paused||isPaused,isCompleted:durationMs>0&&positionMs/durationMs>=0.9,
      })
    }
    const onAttemptLoadStart=()=>{
      // A newly admitted identity may resolve to the same direct URL. It
      // must observe a new load at HAVE_NOTHING before metadata/playing
      // events can qualify the persistent element. URL equality alone fails.
      if(live&&attached&&!freshDirectLoad&&expectedDecoderSource!==null&&
          video.current===el&&el.src===expectedDecoderSource&&el.readyState===0)freshDirectLoad=true
    }
    const onAttemptMetadata=()=>{
      if(attachedSourceCurrent()&&el.readyState>=1)confirmedDecoderSource=el.currentSrc
    }
    const onAttemptEmptied=()=>{if(!attachedSourceCurrent()||el.readyState===0)confirmedDecoderSource=null}
    const onPlaying = () => {
      if (!decoderCurrent()||el.readyState<2) return
      if (startupRecoveryPending && el.seeking) return
      if (!hasPlayed && restoreHlsStartupGapPolicy && el.seeking) return
      // A queued playing event (or late interrupted play) cannot revoke an
      // explicit pause. Only a new user play intent clears it.
      if (userPaused.current) { if (!el.paused) el.pause(); return }
      if (el.paused) return
      if (stalling && el.currentTime <= stallAt) return
      hasPlayed = true
      startupRecoveryPending = false
      retireHlsStartupRecovery?.()
      restoreHlsStartupGapPolicy?.()
      stalling = false
      disarm()
      set(state('playing'))
    }
    const onEnded = () => {
      if (!decoderCurrent() || isLive || !el.ended) return
      stalling = false
      userPaused.current = false
      disarm()
      set(state('ended'))
    }
    const onPause = () => {
      if (!decoderCurrent() || !el.paused || (!isLive && el.ended)) return
      cancelHlsStartupGap?.()
      // An interrupted startup is not an explicit pause. Keep its original
      // watchdog alive until actual decoded playback or a user pause.
      if ((!hasPlayed || stalling) && !userPaused.current) return
      stalling = false
      disarm()
      set(state('paused'))
    }
    const onWaiting = () => {
      if (!decoderCurrent() || stalling || userPaused.current) return
      // A vendor reattachment is still the initial startup, not a fresh
      // stall budget. Keep the already-armed attempt deadline.
      if (startupRecoveryPending && !hasPlayed) return
      stalling = true
      stallAt = el.currentTime
      set(state('buffering'))
      // Before the native HLS startup gap policy is restored, waiting is
      // part of the original first-frame deadline, not a new stall budget.
      if (hasPlayed || !restoreHlsStartupGapPolicy)
        arm(STALL_TIMEOUT_MS, () => state('error', 'The stream stopped sending video for 30 seconds.', true))
    }
    const onTimeUpdate = () => {
      readProgress(el)
      // A playing event can precede completion of the initial seek. Retry
      // the one-shot policy restore on ordinary exact decoded time updates,
      // without changing the existing stall/state/watchdog logic.
      if (hasPlayed) restoreHlsStartupGapPolicy?.()
      if (startupRecoveryPending ||
          (!hasPlayed && restoreHlsStartupGapPolicy && (el.seeking || el.readyState < 2))) return
      if (!decoderCurrent() || !stalling || el.paused || userPaused.current || el.currentTime <= stallAt) return
      hasPlayed = true
      restoreHlsStartupGapPolicy?.()
      stalling = false
      disarm()
      set(state('playing'))
    }
    const onMediaError = () => {
      if (!attachedSourceCurrent() || !el.error) return
      retireHlsStartupRecovery?.()
      stalling = false
      receiverSources.delete(el)
      disarm()
      set(el.error.code === 4 ? state('unsupported', CODEC_HELP) : state('error', 'This stream could not be decoded.', true))
      live = false
      stopAttempt()
    }
    const onVolume = () => {
      if (!live) return
      setMuted(el.muted)
      setVolumeState(el.volume)
    }

    // History opt-in observes the actual media of this precise transport attempt.
    // An opened URL, a stale ready state, or a seek alone is not a viewing receipt.
    let historyAttached = false
    let historyExpectedSource: string | null = null
    let historyMetadataSource: string | null = null
    let historySample: number | null = null
    let historyEmitted = false
    function watchHistoryAttachment(expectedSource: string | null = null) {
      attached=true
      expectedDecoderSource=expectedSource
      const previous=lastDirectAttachment.current
      freshDirectLoad=expectedSource===null||!progressAdmission||previous!==expectedSource
      if(expectedSource!==null)lastDirectAttachment.current=expectedSource
      confirmedDecoderSource=null
      historyAttached = true
      historyExpectedSource = expectedSource
    }
    function resetHistorySample() { historySample = null }
    function resetHistoryDecoder() {
      historyMetadataSource = null
      resetHistorySample()
    }
    const acceptHistoryMetadata = (event: Event) => {
      if (!historyObservation || !live || !historyAttached || !event.isTrusted || event.target !== el || !attachedSourceCurrent() ||
          video.current !== el || !el.currentSrc || (historyExpectedSource !== null && historyExpectedSource !== el.currentSrc)) return
      historyMetadataSource = el.currentSrc
      resetHistorySample()
    }
    const observeHistoryProgress = (event: Event) => {
      if (!historyObservation || historyEmitted || !live || !event.isTrusted || event.target !== el || !decoderCurrent() ||
          video.current !== el || !historyMetadataSource || historyMetadataSource !== el.currentSrc ||
          el.paused || el.seeking || el.ended || el.error || el.readyState < 2 || el.videoWidth <= 0 ||
          !Number.isFinite(el.currentTime)) {
        resetHistorySample()
        return
      }
      const time = el.currentTime
      if (historySample === null || time < historySample) {
        historySample = time
        return
      }
      // Leave one advancing-clock sample on either side; a seek resets both seek events.
      if (time - historySample < 0.05) return
      historyEmitted = true
      historyObservation.confirm(historyObservation.owner, streamUrl)
    }
    const historyEvents: [string, (event: Event) => void][] = [
      ['loadedmetadata', acceptHistoryMetadata],
      ['timeupdate', observeHistoryProgress],
      ['seeking', resetHistorySample],
      ['seeked', resetHistorySample],
      ['pause', resetHistorySample],
      ['emptied', resetHistoryDecoder],
    ]
    if (historyObservation) for (const [name, fn] of historyEvents) el.addEventListener(name, fn)

    const events: [string, () => void][] = [['loadstart',onAttemptLoadStart], ['loadedmetadata',onAttemptMetadata], ['emptied',onAttemptEmptied], ['playing', onPlaying], ['pause', onPause], ['ended', onEnded], ['waiting', onWaiting], ['timeupdate', onTimeUpdate], ['volumechange', onVolume], ['error', onMediaError]]
    for (const [name, fn] of events) el.addEventListener(name, fn)

    const start = async () => {
      let opened
      try {
        if (!admissionCurrent()) {
          disarm()
          set(state('error', 'Channel source changed. Select the channel again.'))
          live = false
          stopAttempt()
          return
        }
        if (streamUrl.startsWith('kstream://') || streamUrl.startsWith('http://kstream.localhost/')) {
          const isDirect = streamUrl.includes('/stream') || (!streamUrl.endsWith('.m3u8') && !streamUrl.endsWith('.mpd'))
          opened = inNativeShell() ? { url: streamUrl, session: 0, format: isDirect ? ('direct' as const) : ('hls' as const) } : null
        } else if (streamUrl.startsWith('catchup://m3u/')) {
          const parsed = new URL(streamUrl)
          const baseStreamUrl = parsed.searchParams.get('url') || ''
          const catchupType = parsed.searchParams.get('type')
          const catchupSource = parsed.searchParams.get('source')
          const startTimestamp = parseInt(parsed.searchParams.get('start') || '0', 10)
          const durationMins = parseInt(parsed.searchParams.get('dur') || '60', 10)
          const stopTimestamp = parseInt(parsed.searchParams.get('stop') || '0', 10)
          opened = await openM3uCatchup(
            baseStreamUrl,
            catchupType,
            catchupSource,
            startTimestamp,
            durationMins,
            stopTimestamp,
          )
        } else if (streamUrl.startsWith('catchup://')) {
          const selection=parseOwnedCatchupTransport(streamUrl)
          if(!selection)throw new IngestError('storage','Select the current provider guide item again.')
          opened=await openXtreamCatchup(selection.sourceId,selection.streamId,selection.startTimestamp,selection.durationMins,selection.publication,selection.owner)
        } else if (streamUrl.startsWith('mediaserver://')) {
          const withoutScheme = streamUrl.slice('mediaserver://'.length)
          const slashIdx = withoutScheme.indexOf('/')
          const serverId = decodeURIComponent(slashIdx >= 0 ? withoutScheme.slice(0, slashIdx) : withoutScheme)
          const itemId = decodeURIComponent(slashIdx >= 0 ? withoutScheme.slice(slashIdx + 1) : '')
          const msSession = await mediaServerManager.startPlaybackSession(serverId, itemId)
          if (!live||!admissionCurrent()) {
            // Negotiation returned, but no decoder measurement belonged to it.
            void mediaServerManager.stopPlaybackSession(msSession, null)
            return
          }
          if (msSession.serverId!==serverId || msSession.itemId!==itemId) {
            void mediaServerManager.stopPlaybackSession(msSession,null)
            throw new Error('Media server returned a different playback session.')
          }
          activeMsSession = msSession
          mediaServerProgressRef.current={owner:telemetryOwner,report:reportMediaServerProgress}
          const isHls = msSession.playMethod === 'transcode' || /\.m3u8(\?|$)/i.test(msSession.streamUrl)
          if (inNativeShell()) {
            opened = await openStream(msSession.streamUrl)
          } else {
            opened = { url: msSession.streamUrl, session: 0, format: isHls ? ('hls' as const) : ('direct' as const) }
          }
        } else if (streamUrl.startsWith('client-sync://') || streamUrl.startsWith('client-sync-media://')) {
          const isMedia = streamUrl.startsWith('client-sync-media://')
          const targetId = isMedia
            ? streamUrl.replace('client-sync-media://', '')
            : streamUrl.replace('client-sync://', '')
          const syncState = clientSyncManager.getState()
          if (syncState.status !== 'connected' || !syncState.serverUrl || !syncState.authToken) {
            disarm()
            return set(state('error', 'Connect to a Kinora Server first to play this item.'))
          }
          const revision = clientSyncManager.getCastPairingRevision()
          pairingCurrent = () => {
            const current = clientSyncManager.getState()
            return current.status === 'connected' && revision === clientSyncManager.getCastPairingRevision() &&
              current.serverUrl === syncState.serverUrl && current.authToken === syncState.authToken &&
              current.tlsFingerprint === syncState.tlsFingerprint
          }
          if (inNativeShell()) {
            opened = await openClientServerStream(
              syncState.serverUrl,
              syncState.tlsFingerprint ?? '',
              syncState.authToken,
              isMedia ? { mediaId: targetId } : { channelId: targetId },
            )
            isClientServerSession = true
          } else {
            const proxied = isMedia
              ? await clientSyncManager.openServerMediaStream(targetId)
              : await clientSyncManager.openServerStream(targetId)
            if (!proxied) {
              if (retiredBeforeAttach()) return
              disarm()
              return set(state('error', 'Unable to open proxied stream on Kinora server.', true))
            }
            remoteProxySessionKey = proxied.sessionKey
            opened = { url: proxied.streamUrl, session: 0, format: proxied.format }
          }
        } else {
          const baseOpts = prefsRef.current.streamOptions
          const mergedOpts: StreamOptions | undefined = prefsRef.current.keepExisting
            ? { ...(baseOpts ?? {}), keepExisting: true }
            : baseOpts
          opened = mergedOpts
            ? await openStream(streamUrl, mergedOpts)
            : await openStream(streamUrl)
        }
      } catch (e) {
        if (retiredBeforeAttach()) return
        disarm()
        set(fromOpenError(e))
        if (activeMsSession) { live=false;stopAttempt() }
        return
      }
      if (!opened) {
        if (retiredBeforeAttach()) return
        disarm()
        set(state('unsupported', 'Playback needs the Kinora desktop app.'))
        if (activeMsSession) { live=false;stopAttempt() }
        return
      }
      if (!live || !admissionCurrent()) {
        if (isClientServerSession && opened.session > 0) void closeClientServerStream(opened.session)
        else if (remoteProxySessionKey) releaseRemoteProxy()
        else if (opened.session > 0) void closeStream(opened.session)
        if (live) {
          set(state('error', 'Channel source changed. Select the channel again.'))
          live = false
          stopAttempt()
        }
        return
      }
      if (opened.format === 'hls' || opened.format === 'dash' || opened.format === 'direct') {
        setPipelineReceipt({owner:telemetryOwner, format:opened.format})
        const evidence = activeMsSession?.sourceEvidence
        if (evidence && activeMsSession?.mediaSourceId===evidence.mediaSourceId &&
            (activeMsSession.serverType==='jellyfin'||activeMsSession.serverType==='emby')) {
          setMediaServerSourceReceipt({owner:telemetryOwner,evidence})
        }
      }
      session = remoteProxySessionKey || opened.session <= 0 ? null : opened.session
      if (opened.format === 'direct') {
        let sourceUrl = opened.url
        if (sourceUrl.startsWith('kstream://localhost/')) {
          const controller = new AbortController()
          directFetchController = controller
          try {
            const response = await fetch(sourceUrl, { signal: controller.signal })
            if (retiredBeforeAttach()) return
            if (!response.ok) {
              set(BY_STATUS[response.status] ?? state('error', 'Direct media could not be loaded.', true))
              live = false
              stopAttempt()
              return
            }
            const bytes = await response.blob()
            if (retiredBeforeAttach()) return
            directObjectUrl = URL.createObjectURL(bytes)
            sourceUrl = directObjectUrl
          } catch {
            // A superseded read must not clean up the current attempt's shared decoder refs.
            if (controller.signal.aborted || retiredBeforeAttach()) return
            set(state('error', 'Direct media could not be loaded.', true))
            live = false
            stopAttempt()
            return
          } finally {
            if (directFetchController === controller) directFetchController = null
          }
        }
        const videoWithTracks = el as VideoWithNativeTracks
        let metadataSeen = false
        const syncDirectTracks = (applyDefaults = false) => {
          if (!live) return
          const audioList = videoWithTracks.audioTracks
          const audio: Track[] = []
          let audioId = -1
          let activeAudioId = -1
          if (audioList && typeof audioList.length === 'number') {
            for (let i = 0; i < audioList.length; i++) {
              const t = audioList[i]
              if (!t) continue
              audio.push({
                id: i,
                label: trackLabel({ id: i, name: t.label || undefined, lang: t.language || undefined }),
                lang: t.language || null,
              })
              if (t.enabled) { audioId = i; activeAudioId = i }
            }
            if (applyDefaults && audio.length > 1) {
              const preferred = matchLanguage(audio, prefsRef.current.audioLanguage)
              if (preferred && audioList[preferred.id]) {
                for (let i = 0; i < audioList.length; i++) {
                  const t = audioList[i]
                  if (t) t.enabled = i === preferred.id
                }
                audioId = preferred.id
              }
            }
          }

          const textList = el.textTracks
          const subtitles: Track[] = []
          let subtitleId = -1
          if (textList && typeof textList.length === 'number') {
            for (let i = 0; i < textList.length; i++) {
              const t = textList[i]
              if (!t) continue
              if (t.kind !== 'subtitles' && t.kind !== 'captions') continue
              subtitles.push({
                id: i,
                label: trackLabel({ id: i, name: t.label || undefined, lang: t.language || undefined }),
                lang: t.language || null,
                ...(playerOwnedExternalTracks.has(t) ? { playerOwnedExternal: true as const } : {}),
              })
              if (t.mode === 'showing') subtitleId = i
            }
            if (applyDefaults && subtitles.length > 0 && prefsRef.current.subtitles) {
              const preferredSub = matchLanguage(subtitles, prefsRef.current.subtitleLanguage) ?? subtitles[0]
              if (preferredSub) {
                for (let i = 0; i < textList.length; i++) {
                  const t = textList[i]
                  if (t && (t.kind === 'subtitles' || t.kind === 'captions')) {
                    t.mode = i === preferredSub.id ? 'showing' : 'disabled'
                  }
                }
                subtitleId = preferredSub.id
              }
            }
          }

          publishTracks({
            audio,
            audioId,
            activeAudioId: metadataSeen ? activeAudioId : -1,
            subtitles,
            subtitleId,
            levels: [],
            levelId: -1,
            activeLevelId: -1,
          }, metadataSeen)
        }

        const onLoadedMeta = () => {
          if(!decoderCurrent())return
          metadataSeen = true
          syncDirectTracks(true)
        }
        const onTrackChanged = () => syncDirectTracks(false)

        el.src = sourceUrl
        watchHistoryAttachment(el.src)
        const tryPlay = () => el.play().catch((e: unknown) => {
          if (!live||!attached||video.current!==el) return
          // Abort is not confirmation; keep listening until the newly attached
          // decoder actually owns canplay. A stale event cannot consume it.
          if (e instanceof DOMException && e.name === 'AbortError') el.addEventListener('canplay', onCanPlay)
          else if(attachedSourceCurrent()) { disarm(); set(state('paused', 'Press Play to start.')) }
        })
        const onCanPlay = () => {
          if (!decoderCurrent()||el.readyState<2) return
          el.removeEventListener('canplay',onCanPlay)
          void tryPlay()
        }
        const onError = () => {
          if (!attachedSourceCurrent()||!el.error) return
          el.removeEventListener('error',onError)
          disarm()
          set(state('error', 'Direct stream playback could not be decoded or was interrupted.', true))
          live = false
          stopAttempt()
        }
        directCleanup = () => {
          el.removeEventListener('loadedmetadata', onLoadedMeta)
          el.removeEventListener('canplay', onCanPlay)
          el.removeEventListener('error', onError)
          if (directObjectUrl) URL.revokeObjectURL(directObjectUrl)
          videoWithTracks.audioTracks?.removeEventListener?.('addtrack', onTrackChanged)
          videoWithTracks.audioTracks?.removeEventListener?.('removetrack', onTrackChanged)
          videoWithTracks.audioTracks?.removeEventListener?.('change', onTrackChanged)
          el.textTracks?.removeEventListener?.('addtrack', onTrackChanged)
          el.textTracks?.removeEventListener?.('removetrack', onTrackChanged)
          el.textTracks?.removeEventListener?.('change', onTrackChanged)
        }
        el.addEventListener('loadedmetadata', onLoadedMeta)
        el.addEventListener('canplay', onCanPlay)
        el.addEventListener('error', onError)
        videoWithTracks.audioTracks?.addEventListener?.('addtrack', onTrackChanged)
        videoWithTracks.audioTracks?.addEventListener?.('removetrack', onTrackChanged)
        videoWithTracks.audioTracks?.addEventListener?.('change', onTrackChanged)
        el.textTracks?.addEventListener?.('addtrack', onTrackChanged)
        el.textTracks?.addEventListener?.('removetrack', onTrackChanged)
        el.textTracks?.addEventListener?.('change', onTrackChanged)
        el.load()
        return
      }
      if (opened.format === 'dash') {
        const hasMse = typeof MediaSource !== 'undefined' || (typeof window !== 'undefined' && 'ManagedMediaSource' in window)
        if (!hasMse) {
          disarm()
          set(state('unsupported', 'This system cannot play MPEG-DASH: Media Source Extensions are unavailable.'))
          live = false
          stopAttempt()
          return
        }
        const dashModule = await import('dashjs')
        if (retiredBeforeAttach()) return
        const dashFactory = dashModule.MediaPlayer ?? (dashModule as unknown as { default?: { MediaPlayer?: typeof dashModule.MediaPlayer } }).default?.MediaPlayer
        if (!dashFactory) {
          disarm()
          set(state('unsupported', 'MPEG-DASH playback module could not be initialized.'))
          live = false
          stopAttempt()
          return
        }
        const dashPlayer = dashFactory().create()
        dash = dashPlayer
        dashRef.current = dashPlayer
        dashPlayer.updateSettings({
          debug: { logLevel: 0 },
          streaming: {
            // Native manifests remove remote UTC sources; do not use the engine's
            // default out-of-band clock endpoint either.
            utcSynchronization: { enabled: false },
            abr: {
              autoSwitchBitrate: { video: true, audio: true },
            },
          },
        })

        let renderedDashAudio: import('dashjs').MediaInfo | null = null
        const syncDashTracks = () => {
          if (!live) return
          const audioInfos = dashPlayer.getTracksFor('audio') ?? []
          const curAudio = dashPlayer.getCurrentTrackFor('audio')
          const audioId = curAudio ? audioInfos.findIndex((t) => t.id === curAudio.id && t.lang === curAudio.lang) : -1
          const activeAudioMatches = renderedDashAudio && (renderedDashAudio.id != null || renderedDashAudio.index != null)
            ? audioInfos.flatMap((t, index) => t.id === renderedDashAudio?.id &&
                t.index === renderedDashAudio?.index && t.lang === renderedDashAudio?.lang &&
                t.streamInfo?.id === renderedDashAudio?.streamInfo?.id ? [index] : [])
            : []
          const activeAudioId = activeAudioMatches.length === 1 ? activeAudioMatches[0]! : -1
          if (activeAudioId < 0) renderedDashAudio = null
          const textInfos = dashPlayer.getTracksFor('text') ?? []
          const subtitleId = dashPlayer.getCurrentTextTrackIndex()
          const reps = dashPlayer.getRepresentationsByType('video') ?? []
          const curRep = dashPlayer.getCurrentRepresentationForType('video')
          const activeLevelId = curRep ? reps.findIndex((r) => r.id === curRep.id) : -1
          const abrAuto = dashPlayer.getSettings().streaming?.abr?.autoSwitchBitrate?.video !== false
          publishTracks({
            audio: audioInfos.map((t, idx) => ({
              id: idx,
              label: trackLabel({ id: idx, name: t.labels?.[0]?.text, lang: t.lang ?? undefined }),
              lang: t.lang ?? null,
              audioCodec: t.codec ?? undefined,
            })),
            audioId,
            activeAudioId,
            subtitles: textInfos.map((t, idx) => ({
              id: idx,
              label: trackLabel({ id: idx, name: t.labels?.[0]?.text, lang: t.lang ?? undefined }),
              lang: t.lang ?? null,
            })),
            subtitleId,
            levels: reps.map((r, idx) => ({
              id: idx,
              height: r.height ?? 0,
              width: r.width ?? undefined,
              bitrate: r.bandwidth ?? undefined,
              name: r.height ? `${r.height}p` : `Level ${idx + 1}`,
              videoCodec: r.codecs || undefined,
              frameRate: typeof r.frameRate === 'number' ? r.frameRate : undefined,
            })),
            levelId: abrAuto ? -1 : activeLevelId,
            activeLevelId,
          })
        }

        const eventsApi = dashFactory.events
        dashPlayer.on(eventsApi.STREAM_INITIALIZED, () => {
          if (!live) return
          const audioInfos = dashPlayer.getTracksFor('audio') ?? []
          const audioTracks = audioInfos.map((t, idx) => ({
            id: idx,
            label: trackLabel({ id: idx, name: t.labels?.[0]?.text, lang: t.lang ?? undefined }),
            lang: t.lang ?? null,
          }))
          const preferredAudio = matchLanguage(audioTracks, prefsRef.current.audioLanguage)
          if (preferredAudio && audioInfos[preferredAudio.id]) {
            dashPlayer.setCurrentTrack(audioInfos[preferredAudio.id]!)
          }

          const textInfos = dashPlayer.getTracksFor('text') ?? []
          const textTracks = textInfos.map((t, idx) => ({
            id: idx,
            label: trackLabel({ id: idx, name: t.labels?.[0]?.text, lang: t.lang ?? undefined }),
            lang: t.lang ?? null,
          }))
          const preferredSub = prefsRef.current.subtitles
            ? matchLanguage(textTracks, prefsRef.current.subtitleLanguage) ?? textTracks[0]
            : undefined
          dashPlayer.setTextTrack(preferredSub ? preferredSub.id : -1)

          const reps = dashPlayer.getRepresentationsByType('video') ?? []
          const cap = levelCap(reps.map((r) => ({ height: r.height ?? 0 })), prefsRef.current.quality)
          if (cap >= 0) {
            dashPlayer.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } })
            dashPlayer.setRepresentationForTypeByIndex('video', cap, true)
          }
          syncDashTracks()
        })
        dashPlayer.on(eventsApi.QUALITY_CHANGE_RENDERED, syncDashTracks)
        dashPlayer.on(eventsApi.TRACK_CHANGE_RENDERED, (event) => {
          if (!live) return
          if (event.mediaType === 'audio' && event.newMediaInfo) renderedDashAudio = event.newMediaInfo
          syncDashTracks()
        })
        dashPlayer.on(eventsApi.TEXT_TRACKS_ADDED, syncDashTracks)
        dashPlayer.on(eventsApi.ERROR, (ev: unknown) => {
          if (!live) return
          set(fromDashError((ev ?? {}) as Parameters<typeof fromDashError>[0]))
          live = false
          stopAttempt()
        })

        if (!isClientServerSession && session && /^(?:kstream:\/\/localhost|http:\/\/kstream\.localhost)\/[0-9a-f]{32}$/.test(opened.url)) {
          receiverSources.set(el, opened.url)
        }
        watchHistoryAttachment()
        dashPlayer.initialize(el, opened.url, true)
        return
      }
      const { default: Hls } = await import('hls.js')
      if (retiredBeforeAttach()) return
      if (!Hls.isSupported()) {
        disarm()
        set(state('unsupported', 'This system cannot play HLS: Media Source Extensions are unavailable.'))
        live = false
        stopAttempt()
        return
      }
      const bufferMins = prefsRef.current.timeshiftBufferMins
      const backBufferLength =
        typeof bufferMins === 'number' && bufferMins > 0
          ? Math.min(bufferMins * 60, HLS_MSE_BUFFER_LIMITS.backBufferLength)
          : HLS_MSE_BUFFER_LIMITS.backBufferLength
      const desiredStartupPadding = nativeWebKitStartupGapPadding(inNativeShell(), navigator.userAgent)
      // Only override a supported, restorable vendor policy. An unknown
      // runtime/default must keep the ordinary HLS configuration.
      const normalGapPadding = desiredStartupPadding === undefined ? undefined : Hls.DefaultConfig?.skipBufferHolePadding
      const nativeStartupPadding = desiredStartupPadding !== undefined
        && typeof normalGapPadding === 'number' && Number.isFinite(normalGapPadding)
        && normalGapPadding > desiredStartupPadding ? desiredStartupPadding : undefined
      const player = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        ...HLS_MSE_BUFFER_LIMITS,
        backBufferLength,
        ...(nativeStartupPadding === undefined ? {} : { skipBufferHolePadding: nativeStartupPadding }),
      })
      hls = player
      hlsRef.current = player
      if (nativeStartupPadding !== undefined && normalGapPadding !== undefined) {
        restoreHlsStartupGapPolicy = () => {
          if (!live || hls !== player || hlsRef.current !== player || !decoderCurrent()
              || el.readyState < 2 || el.seeking || el.paused || userPaused.current) return
          player.config.skipBufferHolePadding = normalGapPadding
          restoreHlsStartupGapPolicy = null
        }
      }
      const trace=createNativeHlsTrace(inNativeShell(),window as Window & Parameters<typeof createNativeHlsTrace>[1],el,
        ()=>live&&hls===player&&hlsRef.current===player&&video.current===el,
        ()=>player.config.skipBufferHolePadding)
      if(trace){
        for(const event of NATIVE_HLS_TRACE_EVENTS){
          player.on(Hls.Events[event],(_name:unknown,data:unknown)=>trace(event,data))
        }
      }
      let observedHlsAudio: { id: number; groupId: string; name: string; url: string } | null = null
      const showTracks = () => {
        if (!live) return
        // IDs are local to a rendition group. Do not transfer a switched
        // receipt to another group merely because its numeric ID is reused.
        const activeAudio = observedHlsAudio && player.audioTracks.find((t) =>
          t.id === observedHlsAudio?.id && t.groupId === observedHlsAudio?.groupId &&
          t.name === observedHlsAudio?.name && t.url === observedHlsAudio?.url)
        if (!activeAudio) observedHlsAudio = null
        publishTracks({
          audio: player.audioTracks.map((t) => ({
            id: t.id,
            label: trackLabel(t),
            lang: t.lang ?? null,
            // hls.js can infer a codec from an entire group; only CHANNELS is rendition-specific.
            audioChannels: t.channels,
          })),
          audioId: player.audioTrack,
          activeAudioId: activeAudio?.id ?? -1,
          subtitles: player.subtitleTracks.map((t) => ({ id: t.id, label: trackLabel(t), lang: t.lang ?? null })),
          subtitleId: player.subtitleTrack,
          levels: player.levels.map((l, id) => {
            const rawLevel = l as unknown as {
              videoCodec?: string
              audioCodec?: string
              videoRange?: string
              frameRate?: number
              attrs?: Record<string, string>
            }
            const attrFps = rawLevel.attrs?.['FRAME-RATE'] ? Number.parseFloat(rawLevel.attrs['FRAME-RATE']) : undefined
            const frameRate = rawLevel.frameRate ?? (attrFps && Number.isFinite(attrFps) ? attrFps : undefined)
            const videoRange = rawLevel.videoRange ?? rawLevel.attrs?.['VIDEO-RANGE']
            return {
              id,
              height: l.height,
              width: l.width,
              bitrate: l.bitrate,
              name: l.name || (l.height ? `${l.height}p` : `Level ${id + 1}`),
              videoCodec: rawLevel.videoCodec || undefined,
              audioCodec: rawLevel.audioCodec || undefined,
              videoRange: videoRange || undefined,
              frameRate,
            }
          }),
          // Manual choice owns selection; decoded quality may briefly be the
          // previous level until buffered frames switch to the requested one.
          levelId: player.manualLevel,
          activeLevelId: player.currentLevel,
        })
      }
      player.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
        if (!live) return
        const list = data.audioTracks.map((t) => ({ id: t.id, label: trackLabel(t), lang: t.lang ?? null }))
        const pick = matchLanguage(list, prefsRef.current.audioLanguage)
        if (pick && pick.id !== player.audioTrack) player.audioTrack = pick.id
        showTracks()
      })
      player.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, data) => {
        if (!live) return
        const list = data.subtitleTracks.map((t) => ({ id: t.id, label: trackLabel(t), lang: t.lang ?? null }))
        const pick = prefsRef.current.subtitles ? matchLanguage(list, prefsRef.current.subtitleLanguage) ?? list[0] : undefined
        player.subtitleTrack = pick ? pick.id : -1
        showTracks()
      })
      player.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
        if (!live) return
        observedHlsAudio = { id: data.id, groupId: data.groupId, name: data.name, url: data.url }
        showTracks()
      })
      player.on(Hls.Events.SUBTITLE_TRACK_SWITCH, showTracks)
      player.on(Hls.Events.LEVEL_SWITCHED, showTracks)
      let recovered = false
      const ownsHls = () => live && admissionCurrent() && hls === player && hlsRef.current === player && video.current === el
      let hlsAttachmentGeneration = 0
      const tryPlay = () => {
        const generation = hlsAttachmentGeneration
        const ownsPlay = () => ownsHls() && attached && generation === hlsAttachmentGeneration && !userPaused.current &&
          // The normal manifest may request initial playback before metadata.
          // Once a vendor recovery retires its blob, even a same-player
          // manifest must wait for the exact replacement decoder's metadata.
          (retiredStartupSource === null || (decoderCurrent() && el.readyState >= 1))
        if (!ownsPlay()) return
        return el.play().catch((e: unknown) => {
          if (!ownsPlay()) return
          // An interrupted pipeline retries only on admitted current metadata
          // and data. Stale canplay cannot consume the listener or disarm the watchdog.
          if (e instanceof DOMException && e.name === 'AbortError') {
            clearHlsPlayRetry()
            hlsPlayRetry=()=>{
              if(!ownsPlay()||!decoderCurrent()||el.readyState<2)return
              clearHlsPlayRetry()
              if(!userPaused.current&&el.paused)void tryPlay()
            }
            el.addEventListener('canplay',hlsPlayRetry)
            // WebKit can deliver loadedmetadata/canplay before an interrupted
            // play promise rejects. A listener installed after that event
            // would wait for data already available, leaving a ready decoder
            // paused until the normal watchdog. Recheck the exact attachment
            // once; repeated aborts still require a later real event or timeout.
            if(!hlsLateReadyRetryUsed&&decoderCurrent()&&el.readyState>=2&&el.paused&&!userPaused.current){
              hlsLateReadyRetryUsed=true
              hlsPlayRetry()
            }
          } else if(attachedSourceCurrent()) { disarm(); set(state('paused', 'Press Play to start.')) }
        })
      }
      let recoveryReady: (() => void) | null = null
      const clearRecoveryReady = () => {
        if (!recoveryReady) return
        el.removeEventListener('loadedmetadata', recoveryReady)
        el.removeEventListener('canplay', recoveryReady)
        recoveryReady = null
      }
      // The observed native Linux WebKit live-channel failure is a
      // buffer-seek-over-hole event followed by a stalled in-buffer seek.
      // Recover at a proven small interior position, not the failed edge,
      // once through the vendor lifecycle and without an app clock write.
      const startupRecoveryOwned = () => ownsHls() && admissionCurrent() && !hasPlayed && !userPaused.current &&
        nativeStartupSeekIntentToken(el) === startupSeekIntent
      const startupRecovery = nativeStartupPadding !== undefined && isLive
        ? createNativeHlsStartupSeekRecovery(el,
          () => startupRecoveryOwned() && decoderCurrent() && !recovered,
          receipt => {
            if (!startupRecoveryOwned() || !decoderCurrent() || recovered || player.media !== el || !player.loadingEnabled ||
                !nativeHlsStartupRestartCurrent(el, receipt)) return
            recovered = true
            hlsAttachmentGeneration += 1
            retiredStartupSource = receipt.source
            startupRecoveryPending = true
            trace?.('STARTUP_SEEK_RECOVERY', {restartPosition: receipt.restartPosition})
            clearHlsPlayRetry()
            hlsLateReadyRetryUsed = false
            resetHistoryDecoder()
            watchHistoryAttachment()
            stalling = false
            // The replacement decoder is not ready. Retain the initial
            // loading controls instead of exposing a false Pause affordance.
            set(state('loading', 'Recovering stalled video startup…'))
            recoveryReady = () => {
              if (!ownsHls() || !decoderCurrent()) return
              clearRecoveryReady()
              if (!userPaused.current && el.paused) void tryPlay()
            }
            el.addEventListener('loadedmetadata', recoveryReady)
            el.addEventListener('canplay', recoveryReady)
            try {
              if (!restartNativeHlsAtBufferedInterior(player, el, receipt, startupRecoveryOwned)) {
                clearRecoveryReady()
                if (startupRecoveryOwned()) {
                  set(state('error', 'The video decoder could not recover.', true))
                  live = false
                  stopAttempt()
                }
                return
              }
              recoveryReady?.()
            } catch {
              clearRecoveryReady()
              if (startupRecoveryOwned()) {
                set(state('error', 'The video decoder could not recover.', true))
                live = false
                stopAttempt()
              }
            }
          })
        : null
      if (startupRecovery) {
        cancelHlsStartupGap = startupRecovery.cancel
        retireHlsStartupRecovery = () => { startupRecovery.retire(); clearRecoveryReady() }
        player.on(Hls.Events.FRAG_BUFFERED, startupRecovery.buffered)
        player.on(Hls.Events.BUFFER_APPENDED, startupRecovery.buffered)
      }
      player.on(Hls.Events.ERROR, (_event, data) => {
        if (!ownsHls()) return
        if (!data.fatal) {
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && data.details === 'bufferSeekOverHole') startupRecovery?.gap()
          return
        }
        startupRecovery?.cancel()
        // One decoder reset is worth trying before giving up on a media error.
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true
          hlsAttachmentGeneration += 1
          clearHlsPlayRetry()
          player.recoverMediaError()
          return
        }
        set(fromHlsError(data))
        live = false
        stopAttempt()
      })
      player.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!ownsHls()) return
        const cap = levelCap(player.levels, prefsRef.current.quality)
        if (cap >= 0) player.autoLevelCapping = cap
        showTracks()
        void tryPlay()
      })
      watchHistoryAttachment()
      player.attachMedia(el)
      if (!isClientServerSession && session && /^(?:kstream:\/\/localhost|http:\/\/kstream\.localhost)\/[0-9a-f]{32}$/.test(opened.url)) {
        receiverSources.set(el, opened.url)
      }
      player.loadSource(opened.url)
    }
    start().catch(() => {
      if (!live) return
      receiverSources.delete(el)
      disarm()
      set(state('error', 'Playback could not start.', true))
      live = false
      stopAttempt()
    })

    return () => {
      const finalProgress=readProgress(el)
      live = false
      if (trackCommandOwnerRef.current === telemetryOwner) trackCommandOwnerRef.current = null
      retireProgress()
      if(ownedProgressRef.current?.owner===telemetryOwner)ownedProgressRef.current=null
      cancelDirectFetch()
      receiverSources.delete(el)
      directCleanup?.()
      directCleanup = null
      clearHlsPlayRetry()
      retireHlsStartupRecovery?.()
      retireHlsStartupRecovery = cancelHlsStartupGap = null
      startupRecoveryPending = false
      restoreHlsStartupGapPolicy = null
      for (const [name, fn] of events) el.removeEventListener(name, fn)
      if (historyObservation) for (const [name, fn] of historyEvents) el.removeEventListener(name, fn)
      disarm()
      hls?.destroy() // stops its loaders and detaches the media source
      hlsRef.current = null
      if (dash) {
        try { dash.destroy() } catch {}
        dash = null
      }
      dashRef.current = null
      if (activeMsSession) {
        const position=finalProgress?.position??lastOwnedPosition
        const positionMs=position===null?null:Math.floor(position*1000)
        void mediaServerManager.stopPlaybackSession(activeMsSession, positionMs)
        activeMsSession = null
      }
      el.removeAttribute('src')
      el.load()
      if (session !== null && session > 0) {
        if (isClientServerSession) void closeClientServerStream(session)
        else void closeStream(session)
      }
      releaseRemoteProxy()
    }
  }, [streamUrl, attempt, video, historyObservation, isLive, progressAdmission])

  const setAudioTrack = useCallback((id: number) => {
    if (trackCommandOwnerRef.current !== telemetryOwner) return
    const h = hlsRef.current
    if (h) h.audioTrack = id
    const d = dashRef.current
    if (d) {
      const list = d.getTracksFor('audio') ?? []
      if (list[id]) d.setCurrentTrack(list[id]!)
    }
    if (!h && !d) {
      const el = video.current as VideoWithNativeTracks | null
      const audioList = el?.audioTracks
      if (audioList && typeof audioList.length === 'number') {
        for (let i = 0; i < audioList.length; i++) {
          const t = audioList[i]
          if (t) t.enabled = i === id
        }
      }
    }
    setTrackSnapshot((report) => report.owner?.telemetryOwner === telemetryOwner
      ? { ...report, tracks: { ...report.tracks, audioId: id } }
      : report)
  }, [video, streamUrl, attempt, telemetryOwner])

  const setSubtitleTrack = useCallback((id: number) => {
    if (trackCommandOwnerRef.current !== telemetryOwner) return
    const h = hlsRef.current
    if (h) h.subtitleTrack = id
    const d = dashRef.current
    if (d) d.setTextTrack(id)
    if (!h && !d) {
      const el = video.current
      const textList = el?.textTracks
      if (textList && typeof textList.length === 'number') {
        for (let i = 0; i < textList.length; i++) {
          const t = textList[i]
          if (t && (t.kind === 'subtitles' || t.kind === 'captions')) {
            t.mode = i === id ? 'showing' : 'disabled'
          }
        }
      }
    }
    setTrackSnapshot((report) => report.owner?.telemetryOwner === telemetryOwner
      ? { ...report, tracks: { ...report.tracks, subtitleId: id } }
      : report)
  }, [video, telemetryOwner])

  const setLevel = useCallback((id: number) => {
    if (trackCommandOwnerRef.current !== telemetryOwner) return
    const h = hlsRef.current
    if (h) h.nextLevel = id
    const d = dashRef.current
    if (d) {
      if (id < 0) {
        d.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } })
      } else {
        d.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } })
        d.setRepresentationForTypeByIndex('video', id, true)
      }
    }
    setTrackSnapshot((report) => report.owner?.telemetryOwner === telemetryOwner
      ? { ...report, tracks: { ...report.tracks, levelId: id } }
      : report)
  }, [telemetryOwner])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  const togglePlay = useCallback(() => {
    const v = video.current
    if (!v) return
    if (v.paused) {
      userPaused.current = false
      v.play().catch(() => setStatusReceipt(previous=>video.current===v&&previous.owner===telemetryOwner&&['playing','paused','buffering','ended'].includes(previous.state.status)
        ? {owner:telemetryOwner,state:state('paused','Press Play to start.')} : previous))
    } else {
      userPaused.current = true
      v.pause()
    }
  }, [video,telemetryOwner])

  const toggleMute = useCallback(() => {
    const v = video.current
    if (v) v.muted = !v.muted
  }, [video])

  const setVolume = useCallback((level: number) => {
    const v = video.current
    if (!v) return
    v.volume = level
    v.muted = level === 0
  }, [video])

  const reportMediaServerProgress=useCallback((target:MediaServerProgressTarget,paused?:boolean)=>{
    const current=mediaServerProgressRef.current
    if(current?.owner===telemetryOwner) current.report(target,paused)
  },[telemetryOwner])
  const readOwnedProgress=useCallback((videoElement:HTMLVideoElement)=>{
    const current=ownedProgressRef.current
    return current?.owner===telemetryOwner?current.read(videoElement):null
  },[telemetryOwner])
  const readOwnedMetadata=useCallback((videoElement:HTMLVideoElement)=>{
    const current=ownedProgressRef.current
    return current?.owner===telemetryOwner?current.metadata(videoElement):null
  },[telemetryOwner])

  const ready = current.status === 'playing' || current.status === 'paused' || current.status === 'ended' || current.status === 'buffering'
  const hasCurrentTrackReport = trackSnapshot.owner?.streamUrl === streamUrl
    && trackSnapshot.owner?.attempt === attempt
    && trackSnapshot.owner?.telemetryOwner === telemetryOwner

  const telemetryFormat = pipelineReceipt?.owner === telemetryOwner ? pipelineReceipt.format : undefined
  const telemetryStateCurrent=statusReceipt.owner===telemetryOwner
  const telemetryReady = Boolean(streamUrl && ready && hasCurrentTrackReport && telemetryFormat && telemetryStateCurrent)
  const mediaServerSourceEvidence = telemetryReady && mediaServerSourceReceipt?.owner===telemetryOwner
    ? mediaServerSourceReceipt.evidence : undefined

  return useMemo(() => ({
    state: current,
    telemetryOwner,
    telemetryStateCurrent,
    telemetryFormat,
    telemetryReady,
    readOwnedProgress,
    readOwnedMetadata,
    progressAdmission,
    mediaServerSourceEvidence,
    reportMediaServerProgress,
    tracks,
    hasCurrentTrackReport,
    setAudioTrack,
    setSubtitleTrack,
    setLevel,
    muted,
    volume,
    ready,
    retry,
    togglePlay,
    toggleMute,
    setVolume,
  }), [current, tracks, hasCurrentTrackReport, telemetryOwner, telemetryStateCurrent, telemetryFormat, telemetryReady, readOwnedProgress, readOwnedMetadata, progressAdmission, mediaServerSourceEvidence, reportMediaServerProgress, setAudioTrack, setSubtitleTrack, setLevel, muted, volume, ready, retry, togglePlay, toggleMute, setVolume])
}
