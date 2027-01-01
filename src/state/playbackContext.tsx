// Persistent universal playback context for Kinora.
// Sole authority for stream playback, video element, and presentation modes.
// Strictly follows project typography standards: zero em-dashes across all code and comments.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { useLocation } from 'react-router-dom'
import { activeCalibrationKey, calibrationStorageKey, readCalibration, CALIBRATION_RESTORED_EVENT } from '../lib/playerCalibration'
import type { Channel, StreamVariant } from '../data/types'
export type { StreamVariant }
import {
  useStreamPlayback,
  type PlaybackState,
  type PlaybackPipeline,
  type PlaybackProgressAdmission,
  type Tracks,
} from '../lib/playback'
import { registerCommandHandler } from '../lib/commands'
import { PersistentPlayerDock } from '../components/PersistentPlayerDock'
import {
  type AspectRatioMode,
  type PictureCalibrationSettings,
  DEFAULT_PICTURE_SETTINGS,
  type AbLoopPoints,
  DEFAULT_AB_LOOP,
  evaluateAbLoop,
} from '../lib/videoGeometry'
import {
  AudioEnhancer,
  DEFAULT_AUDIO_SETTINGS,
  isAudioEnhancerActive,
  type AudioEnhancerSettings,
} from '../lib/audioEnhancer'
import { getNextFailoverUrl, replaceStreamUrlHost } from '../lib/xtreamFallback'
import { useStore } from './store'
import { getProfileRestoreGeneration, isProfileStoreMutationAllowed, useProfiles } from './profiles'
import { artworkEngine } from '../data/artworkEngine'
import { broadcastRemotePlaybackState } from '../lib/remoteServerSync'
import { scrobbleMedia, canonicalTraktScrobble } from '../lib/trakt'
import { isFeatureEnabled } from '../lib/featureFlags'
import type { MediaServerPlaybackSourceEvidence } from '../lib/mediaServer/playbackSourceEvidence'
import { type EdlEntry, parseEdl, findActiveEdlCut } from '../lib/edlParser'
import { inNativeShell } from '../lib/native'
import { traceNativeAppSeek } from '../lib/nativeHlsTrace'
import { markNativeStartupSeekIntent } from '../lib/nativeHlsStartupSeek'
import { currentStalkerLiveStream } from '../lib/stalkerLiveTune'
import { currentOwnedStalkerPublication, getStalkerRevision, subscribeStalkerRevision } from '../lib/stalker'
import { retireChannelTuneRoute } from '../lib/channelTuneRoute'

// A forward download buffer, or a browser's degenerate [0, 0] range,
// cannot establish a live position or a seek target.
function seekableLiveRange(video: HTMLVideoElement): { start: number; end: number } | null {
  try {
    const ranges = video.seekable
    const last = ranges.length - 1
    if (last < 0) return null
    const start = ranges.start(last)
    const end = ranges.end(last)
    return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end - start > 1 ? { start, end } : null
  } catch {
    return null
  }
}

function seekableLiveEnd(video: HTMLVideoElement): number | null {
  return seekableLiveRange(video)?.end ?? null
}

// A seek half a second from a rolling playlist's advertised edge can land
// on a decoder tail that starves before the next ordinary HLS segment arrives.
// Stay within the existing live (<=4s) band while preferring an actual
// contiguous buffered interval with at least one second of forward data.
// The seekable-only fallback still permits a real decoder seek when bytes
// have not arrived; it does not assert the stream is playing.
function liveJumpTarget(video: HTMLVideoElement): number | null {
  const range = seekableLiveRange(video)
  if (!range) return null
  const { start, end } = range
  const earliest = Math.max(start + 0.25, end - 4)
  const latest = end - 0.5
  const preferred = Math.max(earliest, Math.min(latest, end - 2.5))
  let best: number | null = null
  try {
    const buffered = video.buffered
    for (let i = 0; i < buffered.length; i++) {
      const from = buffered.start(i)
      const to = buffered.end(i)
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue
      const lower = Math.max(earliest, from + 0.25)
      const upper = Math.min(latest, to - 1)
      if (lower > upper) continue
      const candidate = Math.max(lower, Math.min(upper, preferred))
      if (best === null || Math.abs(candidate - preferred) < Math.abs(best - preferred)) best = candidate
    }
  } catch {
    // Buffer telemetry is advisory, not seek authority.
  }
  return best ?? preferred
}

function parseMediaServerRef(ref: string | undefined): { serverId: string; itemId: string } | null {
  if (!ref) return null
  if (ref.startsWith('movie:ms:')) {
    const rest = ref.slice('movie:ms:'.length)
    const idx = rest.indexOf(':')
    if (idx <= 0) return null
    return { serverId: rest.slice(0, idx), itemId: rest.slice(idx + 1) }
  }
  if (ref.startsWith('episode:ms:')) {
    const rest = ref.slice('episode:ms:'.length)
    const slashIdx = rest.indexOf('/')
    const colonIdx = rest.indexOf(':')
    if (colonIdx <= 0 || slashIdx <= colonIdx) return null
    return { serverId: rest.slice(0, colonIdx), itemId: rest.slice(slashIdx + 1) }
  }
  return null
}

export interface ActiveStreamItem {
  ref?: string
  /** Only the owning Player film/episode may opt this view into decoder-confirmed history. */
  historyOwner?: { ref: string; profileId: string }
  streamUrl: string
  title: string
  subtitle?: string
  channel?: Channel
  sourceAdmission?: () => boolean
  /** Opt-in, bounded boolean/enum receipt for native source-owner diagnosis. */
  sourceAdmissionDiagnostics?: () => Record<string, boolean | string>
  sourceOwner?: object | null
  isLive?: boolean
  programmeArt?: string
  art?: string
  duration?: number
  position?: number
  sourceId?: string
  streamOptions?: StreamVariant[]
  selectedServerId?: string
  httpUserAgent?: string
  httpReferrer?: string
  customHeaders?: Record<string, string>
  edl?: EdlEntry[] | string
}

export interface PlayerVolumeOwner {
  stream: ActiveStreamItem
  profileId: string
  profileEpoch: number | null
  restoreGeneration: number
}

export interface PlayerVolumeLease {
  owner: PlayerVolumeOwner
  telemetryOwner: object
  video: HTMLVideoElement
  policyAllowed: boolean
}

export function isPlayerVolumeOwnerCurrent(input: {
  expectedStream: ActiveStreamItem
  currentStream: ActiveStreamItem | null
  expectedProfileId: string
  currentProfileId: string
  expectedProfileEpoch: number | null
  currentProfileIdFromAuthority: string | null
  currentProfileEpoch: number | null
  expectedRestoreGeneration: number
  profileAuthorityCurrent: boolean
  restoreBoundaryCurrent: boolean
  currentRestoreGeneration: number
  playbackReady: boolean
  expectedTelemetryOwner: object
  currentTelemetryOwner: object | null
  expectedVideo: HTMLVideoElement
  currentVideo: HTMLVideoElement | null
  leaseActive: boolean
  policyAllowed: boolean
}): boolean {
  return input.currentStream === input.expectedStream &&
    input.currentProfileId === input.expectedProfileId &&
    input.currentProfileIdFromAuthority === input.expectedProfileId &&
    input.currentProfileEpoch === input.expectedProfileEpoch &&
    input.profileAuthorityCurrent && input.restoreBoundaryCurrent &&
    input.currentRestoreGeneration === input.expectedRestoreGeneration && input.playbackReady &&
    input.currentTelemetryOwner === input.expectedTelemetryOwner && input.currentVideo === input.expectedVideo &&
    input.leaseActive && input.policyAllowed
}

type NativeLiveAdmissionReceipt = {
  event: 'live-admission-retired'
  wallClockMs: number
  monotonicMs: number
  nightMode: boolean
  admission: Readonly<Record<string, boolean | null | string>>
  sourceOwner: Readonly<Record<string, boolean | string>> | null
  decoder: {
    connected: boolean
    readyState: number | null
    networkState: number | null
    paused: boolean | null
    seeking: boolean | null
    hasCurrentSource: boolean
    currentTime: number | null
    width: number | null
    height: number | null
    errorCode: number | null
  }
}

declare global {
  interface Window {
    /** Installed only by native smoke fixtures. The app emits no default logs. */
    __KINORA_NATIVE_SMOKE_DIAGNOSTICS__?: {
      onLiveAdmissionRetired?: (receipt: NativeLiveAdmissionReceipt) => void
    }
  }
}

const nativeLiveAdmissionObserver = () => {
  const observer = typeof window === 'undefined'
    ? undefined
    : window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__?.onLiveAdmissionRetired
  return typeof observer === 'function' ? observer : undefined
}

export type PlaybackSpeedReceipt = 'applied' | 'unavailable' | 'refused'
/** Exact volatile caller identity; never persisted or shown in diagnostic text. */
export type PlaybackSpeedTarget = Readonly<{ref:string;streamUrl:string;sourceId?:string;selectedServerId?:string}>

export type PipMode = 'hidden' | 'docked' | 'minimized' | 'fullscreen'

export interface PlaybackTimeContextValue {
  currentTime: number
  duration: number
}

export interface UniversalPlaybackContextValue {
  currentChannelReturn: (ref: string, channel: Channel) => string | undefined
  activeStream: ActiveStreamItem | null
  playbackState: PlaybackState
  pipMode: PipMode
  tracks: Tracks
  hasCurrentTrackReport?: boolean
  telemetryOwner?: object
  telemetryStateCurrent?: boolean
  telemetryFormat?: PlaybackPipeline
  telemetryReady?: boolean
  mediaServerSourceEvidence?: MediaServerPlaybackSourceEvidence
  muted: boolean
  volume: number
  ready: boolean
  isSeekable: boolean
  hasTimeshiftWindow: boolean
  playbackSpeed: number
  playbackSpeedConfirmed: boolean
  audioDelayMs: number
  appliedAudioDelayMs: number | null
  isCalibrationOwnerCurrent: (expectedKey: string) => boolean
  subDelaySecs: number
  timeshiftOffsetSecs: number
  isTimeshiftDelayed: boolean
  aspectRatio: AspectRatioMode
  pictureSettings: PictureCalibrationSettings
  audioEnhancerSettings: AudioEnhancerSettings
  audioEnhancerApplication: AudioEnhancerApplication
  abLoop: AbLoopPoints
  watchdogState: 'healthy' | 'buffering' | 'stalled'
  streamOptions: StreamVariant[]
  selectedServerId: string | null
  attemptedServers: Set<string>
  fallbackNotice: string | null
  retryAttempt: number
  retryTimerRemaining: number | null
  videoRef: RefObject<HTMLVideoElement | null>
  playStream: (item: ActiveStreamItem) => void
  stopPlayback: () => void
  play: () => void
  pause: () => void
  triggerAutoRecovery: () => void
  togglePlay: () => void
  toggleMute: () => void
  setVolume: (v: number) => void
  acquirePlayerVolumeLease: (owner: PlayerVolumeOwner, policyAllowed: boolean) => PlayerVolumeLease | null
  releasePlayerVolumeLease: (lease: PlayerVolumeLease) => void
  setVolumeForLease: (lease: PlayerVolumeLease, v: number) => boolean
  toggleMuteForLease: (lease: PlayerVolumeLease) => boolean
  setAudioTrack: (id: number) => void
  setSubtitleTrack: (id: number) => void
  setLevel: (id: number) => void
  seek: (toSecs: number) => void
  seekDelta: (deltaSecs: number) => void
  seekTimeshift: (deltaSecs: number) => void
  jumpToLiveEdge: () => boolean
  setPlaybackSpeed: (speed: number, expected: PlaybackSpeedTarget) => PlaybackSpeedReceipt
  setAudioDelayMs: (ms: number) => void
  setSubDelaySecs: (secs: number) => void
  setAspectRatio: (ar: AspectRatioMode) => void
  setPictureSettings: (settings: PictureCalibrationSettings) => void
  setAudioEnhancerSettings: (
    settings: AudioEnhancerSettings | ((prev: AudioEnhancerSettings) => AudioEnhancerSettings)
  ) => void
  setAbLoop: (loop: AbLoopPoints) => void
  selectServer: (serverId: string) => void
  setPipMode: (mode: PipMode) => void
  retry: () => void
  cancelRetry: () => void
  dismissFallbackNotice: () => void
}

/** Confirms Web Audio graph application only. It does not report physical audibility or device routing. */
export type AudioEnhancerApplication = 'inactive' | 'requested' | 'graph-applied' | 'unavailable' | 'error'

const defaultPlaybackState: PlaybackState = {
  status: 'idle',
  message: null,
  canRetry: false,
}

const defaultTracks: Tracks = {
  audio: [],
  audioId: -1,
  subtitles: [],
  subtitleId: -1,
  levels: [],
  levelId: -1,
}

const DEFAULT_TIME_VALUE: PlaybackTimeContextValue = {
  currentTime: 0,
  duration: 0,
}

const EMPTY_STREAM_OPTIONS: StreamVariant[] = []
const STALL_RECOVERY_MS = 10_000
const MAX_RETRY_ATTEMPTS = 5
const REMOTE_BROADCAST_THROTTLE_MS = 2_000

const UniversalPlaybackContext = createContext<UniversalPlaybackContextValue | null>(null)
const PlaybackTimeContext = createContext<PlaybackTimeContextValue>(DEFAULT_TIME_VALUE)
const noStalkerSubscription = () => () => {}
const noStalkerRevision = () => 0
function subscribeRestoreBoundary(listener: () => void) {
  window.addEventListener('kinora-profile-restore-boundary', listener)
  return () => window.removeEventListener('kinora-profile-restore-boundary', listener)
}

export function PlaybackProvider({ children }: { children: ReactNode }) {
  const store = useStore()
  const { getProfileOwnershipSnapshot, isProfileOwnershipCurrent } = useProfiles()
  const speedProfileId = store.activeProfile.id
  const speedProfileEpoch = getProfileOwnershipSnapshot()?.epoch ?? null
  const { prefs } = store
  const storeRef = useRef(store)
  storeRef.current = store

  let pathname = ''
  let tuneRouteToken: string | undefined
  try {
    const location = useLocation()
    pathname = location.pathname
    tuneRouteToken = (location.state as { channelTuneToken?: string } | null)?.channelTuneToken ??
      new URLSearchParams(location.search).get('channelTuneToken') ?? undefined
  } catch {
    // Safe fallback when rendered outside router
  }
  const previousTuneRouteToken = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (previousTuneRouteToken.current && previousTuneRouteToken.current !== tuneRouteToken) {
      retireChannelTuneRoute(previousTuneRouteToken.current)
    }
    previousTuneRouteToken.current = tuneRouteToken
  }, [tuneRouteToken])

  const [activeStream, setActiveStream] = useState<ActiveStreamItem | null>(null)
  const observesRestore = Boolean(activeStream && (!activeStream.isLive || activeStream.sourceAdmission))
  const restoreGeneration = useSyncExternalStore(
    observesRestore ? subscribeRestoreBoundary : noStalkerSubscription,
    observesRestore ? getProfileRestoreGeneration : noStalkerRevision,
    noStalkerRevision,
  )
  const observesStalker = Boolean(activeStream?.isLive && activeStream.streamUrl.startsWith('stalker-owned:'))
  const stalkerRevision = useSyncExternalStore(
    observesStalker ? subscribeStalkerRevision : noStalkerSubscription,
    observesStalker ? getStalkerRevision : noStalkerRevision,
    observesStalker ? getStalkerRevision : noStalkerRevision,
  )
  const activeStreamRef = useRef<ActiveStreamItem | null>(null)
  const vodProfileRef = useRef<string | null>(null)
  type StreamAdmission = PlaybackProgressAdmission & {
    returnId?: string
    diagnosticSnapshot: () => Readonly<Record<string, boolean | null | string>>
  }
  const progressAdmissionRef=useRef<StreamAdmission|null>(null)
  // Only the opaque occurrence travels through browser history. A retired
  // player cannot be restored by an equal channel ID, URL or profile name.
  const currentChannelReturn = useCallback((ref: string, channel: Channel) => {
    const stream = activeStreamRef.current
    const admission = progressAdmissionRef.current
    return stream?.isLive && stream.ref === ref && stream.channel === channel &&
      admission?.returnId && admission.isCurrent() ? admission.returnId : undefined
  }, [])
  const profileAuthorityRef=useRef({getProfileOwnershipSnapshot,isProfileOwnershipCurrent})
  profileAuthorityRef.current={getProfileOwnershipSnapshot,isProfileOwnershipCurrent}
  activeStreamRef.current = activeStream
  const captureProgressAdmission=useCallback((item:ActiveStreamItem, continuedChannel?: string):StreamAdmission=>{
    const profileId=item.isLive?null:storeRef.current.activeProfile.id
    const snapshot=profileAuthorityRef.current.getProfileOwnershipSnapshot()
    const profileEpoch=profileId===null?null:snapshot?.epoch??null
    const restoreGeneration=getProfileRestoreGeneration()
    const returnId = item.isLive && item.channel && item.sourceAdmission
      ? continuedChannel ?? globalThis.crypto?.randomUUID?.() : undefined
    let lastCheck:Readonly<Record<string,boolean|null|string>>={failedAt:'not-checked'}
    const isCurrent=()=>{
      const stream=activeStreamRef.current
      const fields:Record<string,boolean|null|string>={
        progressAdmissionCurrent:progressAdmissionRef.current===admission,
        streamPresent:!!stream,
        streamRefMatches:!!stream&&stream.ref===admission.ref,
        streamUrlMatches:!!stream&&stream.streamUrl===admission.streamUrl,
        liveKindMatches:!!stream&&Boolean(stream.isLive)===(profileId===null),
        sourceAdmissionResult:null,
        stalkerPublicationCurrent:null,
        profileOwnerCurrent:null,
        profileEpochCurrent:null,
      }
      const fail=(failedAt:string)=>{lastCheck={...fields,failedAt};return false}
      if(!fields.progressAdmissionCurrent)return fail('progress-admission-identity')
      if(!stream)return fail('active-stream-missing')
      if(!fields.streamRefMatches)return fail('stream-ref-changed')
      if(!fields.streamUrlMatches)return fail('stream-url-changed')
      if(!fields.liveKindMatches)return fail('stream-kind-changed')
      if(item.sourceAdmission){
        fields.sourceAdmissionResult=item.sourceAdmission()
        if(!fields.sourceAdmissionResult)return fail('source-admission-rejected')
      }
      if(item.isLive){
        fields.stalkerPublicationCurrent=currentStalkerLiveStream(item.streamUrl,currentOwnedStalkerPublication)
        if(!fields.stalkerPublicationCurrent)return fail('stalker-publication-rejected')
      }
      if(profileId===null){lastCheck={...fields,failedAt:'none'};return true}
      if(!isProfileStoreMutationAllowed()||getProfileRestoreGeneration()!==restoreGeneration)return fail('profile-restore-boundary')
      const authority=profileAuthorityRef.current
      fields.profileOwnerCurrent=vodProfileRef.current===profileId&&storeRef.current.activeProfile.id===profileId&&authority.isProfileOwnershipCurrent()
      if(!fields.profileOwnerCurrent)return fail('profile-owner-changed')
      const now=authority.getProfileOwnershipSnapshot()
      fields.profileEpochCurrent=now===null?profileId==='default'&&profileEpoch===null:now.profileId===profileId&&now.epoch===profileEpoch
      if(!fields.profileEpochCurrent)return fail('profile-epoch-changed')
      lastCheck={...fields,failedAt:'none'}
      return true
    }
    const admission:StreamAdmission={returnId,streamUrl:item.streamUrl,ref:item.ref,profileId,profileEpoch,isCurrent,
      diagnosticSnapshot:()=>lastCheck}
    return admission
  },[])

  const [pipMode, setPipMode] = useState<PipMode>(() => {
    return pathname.startsWith('/watch/') ? 'fullscreen' : 'hidden'
  })
  const videoRef = useRef<HTMLVideoElement | null>(null)

  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [isSeekable, setIsSeekable] = useState(false)
  const [hasTimeshiftWindow, setHasTimeshiftWindow] = useState(false)
  const currentTimeRef = useRef(0)
  const durationRef = useRef(0)
  currentTimeRef.current = currentTime
  durationRef.current = duration

  const [playbackSpeed, setPlaybackSpeedState] = useState(1.0)
  // Requested session rate survives a retry of the same media, but never a
  // different stream or profile. Only decoder readback publishes a change.
  const speedIntent = useRef(1.0)
  const speedProfile = useMemo(() => ({id:speedProfileId,epoch:speedProfileEpoch}), [speedProfileId,speedProfileEpoch])
  const [audioDelayMs, setAudioDelayMs] = useState(0)
  const [subDelaySecs, setSubDelaySecs] = useState(0)
  // Calibration belongs to current actual decoder identity, including when
  // playback changes while docked. Presentation-only changes must not reload it.
  const activeCalibration = activeCalibrationKey(activeStream)
  const restoreCalibration = useCallback(() => {
    const receipt = activeCalibration && store.canWritePlayerCalibration()
      ? readCalibration(localStorage, store.activeProfile.id) : null
    const saved = receipt && activeCalibration ? receipt.document.offsets[activeCalibration] : undefined
    setAudioDelayMs(saved?.audioDelayMs ?? 0)
    setSubDelaySecs(saved?.subDelaySecs ?? 0)
  }, [activeCalibration, activeStream?.streamUrl, store.activeProfile.id, store.canWritePlayerCalibration])
  useLayoutEffect(() => {
    restoreCalibration()
  }, [restoreCalibration])
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === null || event.key === calibrationStorageKey(store.activeProfile.id))) restoreCalibration()
    }
    const restored = (event: Event) => {
      if ((event as CustomEvent<{profileId:string}>).detail?.profileId === store.activeProfile.id) restoreCalibration()
    }
    window.addEventListener('storage', changed)
    window.addEventListener(CALIBRATION_RESTORED_EVENT, restored)
    return () => {
      window.removeEventListener('storage', changed)
      window.removeEventListener(CALIBRATION_RESTORED_EVENT, restored)
    }
  }, [restoreCalibration, store.activeProfile.id])
  const [timeshiftOffsetSecs, setTimeshiftOffsetSecs] = useState(0)
  const [aspectRatio, setAspectRatio] = useState<AspectRatioMode>('auto')
  const [pictureSettings, setPictureSettings] = useState<PictureCalibrationSettings>(DEFAULT_PICTURE_SETTINGS)
  const [audioEnhancerSettings, setAudioEnhancerSettingsState] = useState<AudioEnhancerSettings>(DEFAULT_AUDIO_SETTINGS)
  const [audioEnhancerApplicationReceipt, setAudioEnhancerApplicationReceipt] = useState<{
    owner: object
    state: AudioEnhancerApplication
  } | null>(null)
  const [abLoop, setAbLoop] = useState<AbLoopPoints>(DEFAULT_AB_LOOP)
  const abLoopRef = useRef<AbLoopPoints>(DEFAULT_AB_LOOP)
  abLoopRef.current = abLoop

  const audioEnhancerRef = useRef<AudioEnhancer | null>(null)

  const edlEntries = useMemo(() => {
    if (!activeStream?.edl) return []
    if (Array.isArray(activeStream.edl)) return activeStream.edl
    return parseEdl(activeStream.edl)
  }, [activeStream?.edl])
  const edlEntriesRef = useRef<EdlEntry[]>([])
  edlEntriesRef.current = edlEntries

  const [attemptedServers, setAttemptedServers] = useState<Set<string>>(() => new Set())
  const attemptedServersRef = useRef<Set<string>>(new Set())
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [retryTimerRemaining, setRetryTimerRemaining] = useState<number | null>(null)
  const retryCancelledRef = useRef(false)
  const retryIntervalRef = useRef<number>(0)
  const retryGenerationRef = useRef(0)

  const [watchdogState, setWatchdogState] = useState<'healthy' | 'buffering' | 'stalled'>('healthy')
  const stallTimerRef = useRef<number | null>(null)
  const stallOwnerRef = useRef<{stream:ActiveStreamItem; attempt:object; video:HTMLVideoElement; source:string; at:number}|null>(null)
  const lastCurrentTimeRef = useRef<number>(0)
  const lastSavedProgressSecRef = useRef<number>(-1)
  const lastScrobbleRef = useRef<{ action: string; progress: number; at: number } | null>(null)

  const streamOptions = useMemo(() => {
    const userAgent = activeStream?.httpUserAgent || prefs.customUserAgent || undefined
    const referrer = activeStream?.httpReferrer || prefs.customReferrer || undefined
    const headers = activeStream?.customHeaders || undefined
    if (!userAgent && !referrer && !headers) return undefined
    return {
      userAgent: userAgent || null,
      referrer: referrer || null,
      headers: headers || null,
    }
  }, [activeStream?.httpUserAgent, activeStream?.httpReferrer, activeStream?.customHeaders, prefs.customUserAgent, prefs.customReferrer])

  const combinedPrefs = useMemo(() => ({
    ...prefs,
    streamOptions,
    timeshiftBufferMins: store.dvrConfig?.timeshiftBufferMins,
  }), [prefs, streamOptions, store.dvrConfig?.timeshiftBufferMins])


  const historyOwner = activeStream?.historyOwner
  const consumedHistoryOwners = useRef(new WeakSet<object>())
  const activeHistoryRoute = useRef<string | null>(null)
  useLayoutEffect(() => {
    let routeRef: string | null = null
    try { if (pathname.startsWith('/watch/')) routeRef = decodeURIComponent(pathname.slice('/watch/'.length)) } catch {}
    activeHistoryRoute.current = routeRef
    if (historyOwner && (routeRef !== historyOwner.ref || store.activeProfile.id !== historyOwner.profileId)) {
      consumedHistoryOwners.current.add(historyOwner)
    }
  }, [pathname, historyOwner, store.activeProfile.id])

  const confirmHistory = useCallback((owner: object, url: string) => {
    const stream = activeStreamRef.current
    const expected = stream?.historyOwner
    const ownerStore = storeRef.current
    if (!expected || expected !== owner || !stream || stream.isLive || stream.ref !== expected.ref || stream.streamUrl !== url ||
        activeHistoryRoute.current !== expected.ref || ownerStore.activeProfile.id !== expected.profileId ||
        consumedHistoryOwners.current.has(owner)) return
    consumedHistoryOwners.current.add(owner)
    ownerStore.recordView(expected.ref)
  }, [])
  const historyObservation = useMemo(() => historyOwner ? { owner: historyOwner, confirm: confirmHistory } : undefined,
    [historyOwner, confirmHistory])

  const playback = useStreamPlayback(
    activeStream?.streamUrl ?? null,
    videoRef,
    combinedPrefs,
    historyObservation,
    Boolean(activeStream?.isLive),
    progressAdmissionRef.current??undefined,
  )
  const playbackRef = useRef(playback)
  playbackRef.current = playback
  const playerVolumeLeases = useRef(new Set<PlayerVolumeLease>())
  const isVolumeOwnerCurrent = useCallback((owner: PlayerVolumeOwner) => {
    try {
      const snapshot = profileAuthorityRef.current.getProfileOwnershipSnapshot()
      const video = videoRef.current
      const telemetryOwner = playbackRef.current.telemetryOwner
      if (!video || !telemetryOwner) return false
      return isPlayerVolumeOwnerCurrent({
      expectedStream: owner.stream,
      currentStream: activeStreamRef.current,
      expectedProfileId: owner.profileId,
      currentProfileId: storeRef.current.activeProfile.id,
      expectedProfileEpoch: owner.profileEpoch,
      currentProfileIdFromAuthority: snapshot?.profileId ?? null,
      currentProfileEpoch: snapshot?.epoch ?? null,
      expectedRestoreGeneration: owner.restoreGeneration,
      currentRestoreGeneration: getProfileRestoreGeneration(),
      profileAuthorityCurrent: profileAuthorityRef.current.isProfileOwnershipCurrent(),
      restoreBoundaryCurrent: isProfileStoreMutationAllowed(),
      playbackReady: playbackRef.current.ready,
      expectedTelemetryOwner: telemetryOwner,
      currentTelemetryOwner: telemetryOwner,
      expectedVideo: video,
      currentVideo: video,
      leaseActive: true,
      policyAllowed: true,
      })
    } catch { return false }
  }, [])
  const acquirePlayerVolumeLease = useCallback((owner: PlayerVolumeOwner, policyAllowed: boolean): PlayerVolumeLease | null => {
    const video = videoRef.current
    const telemetryOwner = playbackRef.current.telemetryOwner
    if (!policyAllowed || !video || !telemetryOwner || playbackRef.current.telemetryReady !== true || !isVolumeOwnerCurrent(owner)) return null
    const lease: PlayerVolumeLease = { owner, telemetryOwner, video, policyAllowed }
    playerVolumeLeases.current.add(lease)
    return lease
  }, [isVolumeOwnerCurrent])
  const releasePlayerVolumeLease = useCallback((lease: PlayerVolumeLease) => {
    playerVolumeLeases.current.delete(lease)
  }, [])
  const isVolumeLeaseCurrent = useCallback((lease: PlayerVolumeLease) => {
    try {
      const snapshot = profileAuthorityRef.current.getProfileOwnershipSnapshot()
      return isPlayerVolumeOwnerCurrent({
      expectedStream: lease.owner.stream,
      currentStream: activeStreamRef.current,
      expectedProfileId: lease.owner.profileId,
      currentProfileId: storeRef.current.activeProfile.id,
      expectedProfileEpoch: lease.owner.profileEpoch,
      currentProfileIdFromAuthority: snapshot?.profileId ?? null,
      currentProfileEpoch: snapshot?.epoch ?? null,
      expectedRestoreGeneration: lease.owner.restoreGeneration,
      currentRestoreGeneration: getProfileRestoreGeneration(),
      profileAuthorityCurrent: profileAuthorityRef.current.isProfileOwnershipCurrent(),
      restoreBoundaryCurrent: isProfileStoreMutationAllowed(),
      playbackReady: playbackRef.current.ready && playbackRef.current.telemetryReady === true,
      expectedTelemetryOwner: lease.telemetryOwner,
      currentTelemetryOwner: playbackRef.current.telemetryOwner as object | null,
      expectedVideo: lease.video,
      currentVideo: videoRef.current,
      leaseActive: playerVolumeLeases.current.has(lease),
      policyAllowed: lease.policyAllowed,
      })
    } catch { return false }
  }, [])
  const setVolumeForLease = useCallback((lease: PlayerVolumeLease, value: number) => {
    if (!isVolumeLeaseCurrent(lease) || !Number.isFinite(value)) return false
    playbackRef.current.setVolume(Math.max(0, Math.min(1, value)))
    return true
  }, [isVolumeLeaseCurrent])
  const toggleMuteForLease = useCallback((lease: PlayerVolumeLease) => {
    if (!isVolumeLeaseCurrent(lease)) return false
    playbackRef.current.toggleMute()
    return true
  }, [isVolumeLeaseCurrent])
  const progressOwnerCurrent=useCallback((admission:PlaybackProgressAdmission|null,stream:ActiveStreamItem,video:HTMLVideoElement,reporter:typeof playback)=>{
    return !!admission&&reporter.progressAdmission===admission&&admission.isCurrent()&&activeStreamRef.current===stream&&videoRef.current===video&&
      playbackRef.current.telemetryOwner===reporter.telemetryOwner
  },[])

  // The Guide starts with no <video>; Player can pre-mount one from its
  // route. Bind calibration to the committed persistent node and its real
  // media attachment events, not a ref sampled before the dock mounts.
  const [calibrationAttachment,setCalibrationAttachment] = useState<{video:HTMLVideoElement;source:string}|null>(null)
  useLayoutEffect(() => {
    const video=videoRef.current
    if (!video || !activeStream) {
      setCalibrationAttachment(previous => previous === null ? previous : null)
      return
    }
    const attempt=playback.telemetryOwner
    const publish = () => {
      if (videoRef.current !== video || playbackRef.current.telemetryOwner !== attempt) return
      const source=video.currentSrc
      setCalibrationAttachment(previous => previous?.video === video && previous.source === source
        ? previous : {video,source})
    }
    const events=['loadstart','loadedmetadata','canplay','playing','emptied']
    for(const name of events) video.addEventListener(name,publish)
    publish()
    return () => {for(const name of events) video.removeEventListener(name,publish)}
  }, [activeStream !== null,playback.telemetryOwner])
  const calibrationDecoder = calibrationAttachment?.video ?? null
  const calibrationSource = calibrationAttachment?.source ?? ''
  const calibrationDecoderOwner = useMemo(() => ({stream:activeStream, attempt:playback.telemetryOwner,
    video:calibrationDecoder, source:calibrationSource, admission:store.canWritePlayerCalibration}),
    [activeStream, playback.telemetryOwner, calibrationDecoder, calibrationSource, store.canWritePlayerCalibration])
  const liveCalibrationDecoderOwner = useRef<typeof calibrationDecoderOwner | null>(null)
  useLayoutEffect(() => {
    liveCalibrationDecoderOwner.current = calibrationDecoderOwner
    return () => { if (liveCalibrationDecoderOwner.current === calibrationDecoderOwner) liveCalibrationDecoderOwner.current = null }
  }, [calibrationDecoderOwner])
  const calibrationDecoderCurrent = useCallback(() => {
    const o = calibrationDecoderOwner
    return liveCalibrationDecoderOwner.current === o && !!o.stream && activeStreamRef.current === o.stream &&
      !!o.attempt && playbackRef.current.telemetryOwner === o.attempt && playbackRef.current.telemetryReady === true &&
      (o.stream.isLive || vodProfileRef.current === storeRef.current.activeProfile.id) &&
      !!o.video && o.video.isConnected && videoRef.current === o.video && o.video.readyState >= 1 &&
      !!o.source && o.video.currentSrc === o.source && storeRef.current.canWritePlayerCalibration === o.admission && o.admission()
  }, [calibrationDecoderOwner])
  const publishAudioEnhancerApplication = useCallback((owner: object, state: AudioEnhancerApplication) => {
    if (owner === calibrationDecoderOwner && calibrationDecoderCurrent()) {
      setAudioEnhancerApplicationReceipt({ owner, state })
    }
  }, [calibrationDecoderCurrent, calibrationDecoderOwner])
  const audioEnhancerApplication = audioEnhancerApplicationReceipt?.owner === calibrationDecoderOwner &&
    calibrationDecoderCurrent() ? audioEnhancerApplicationReceipt.state : 'inactive'
  const isCalibrationOwnerCurrent = useCallback((expectedKey: string) =>
    calibrationDecoderCurrent() && activeCalibrationKey(calibrationDecoderOwner.stream) === expectedKey,
    [calibrationDecoderCurrent, calibrationDecoderOwner])
  const [delayReadback, setDelayReadback] = useState<{owner: typeof calibrationDecoderOwner; value: number|null} | null>(null)
  const appliedAudioDelayMs = playback.telemetryReady && delayReadback?.owner === calibrationDecoderOwner ? delayReadback.value : null

  const setAudioEnhancerSettings = useCallback(
    (next: AudioEnhancerSettings | ((prev: AudioEnhancerSettings) => AudioEnhancerSettings)) => {
      setAudioEnhancerSettingsState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next
        if (
          resolved.dialogueBoost === prev.dialogueBoost &&
          resolved.nightMode === prev.nightMode &&
          resolved.volumeBoost === prev.volumeBoost &&
          resolved.audioDelayMs === prev.audioDelayMs &&
          resolved.autoLoudness === prev.autoLoudness &&
          resolved.eqPreset === prev.eqPreset &&
          resolved.eqBass === prev.eqBass &&
          resolved.eqLowMid === prev.eqLowMid &&
          resolved.eqMid === prev.eqMid &&
          resolved.eqPresence === prev.eqPresence &&
          resolved.eqTreble === prev.eqTreble
        ) {
          return prev
        }
        return resolved
      })
    },
    []
  )

  // Lazily attach Web Audio enhancer to the persistent <video> element ONLY when the feature flag
  // is enabled and non-default processing is requested. Keep the single MediaElementAudioSourceNode
  // alive across Player <-> PiP transitions, and suspend the AudioContext when playback stops so
  // no idle DSP continues running.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const featureEnabled = isFeatureEnabled('audioEnhancer')
    const admitted = calibrationDecoderCurrent()
    const effectiveSettings: AudioEnhancerSettings = featureEnabled && admitted
      ? { ...audioEnhancerSettings, audioDelayMs }
      : DEFAULT_AUDIO_SETTINGS
    const active = featureEnabled && admitted && isAudioEnhancerActive(effectiveSettings)
    if (!active) {
      const requested = isAudioEnhancerActive({ ...audioEnhancerSettings, audioDelayMs })
      let resetFailed = false
      if (audioEnhancerRef.current?.isAttached()) {
        try { audioEnhancerRef.current.apply(DEFAULT_AUDIO_SETTINGS) } catch { resetFailed = true }
        if (!activeStream) audioEnhancerRef.current.suspend()
      }
      publishAudioEnhancerApplication(calibrationDecoderOwner, resetFailed ? 'error' : featureEnabled && requested ? 'requested' : 'inactive')
      setDelayReadback({owner:calibrationDecoderOwner,value:null})
      return
    }
    publishAudioEnhancerApplication(calibrationDecoderOwner, 'requested')
    if (!audioEnhancerRef.current) audioEnhancerRef.current = new AudioEnhancer()
    const enhancer = audioEnhancerRef.current
    if (!enhancer.isAttachedTo(video) && !enhancer.attach(video)) {
      publishAudioEnhancerApplication(calibrationDecoderOwner, 'unavailable')
      setDelayReadback({owner:calibrationDecoderOwner,value:null})
      return
    }
    try {
      enhancer.apply(effectiveSettings)
      publishAudioEnhancerApplication(calibrationDecoderOwner, 'graph-applied')
    } catch {
      publishAudioEnhancerApplication(calibrationDecoderOwner, 'error')
    }
    return enhancer.observeDelayState(video, value => {
      if (calibrationDecoderCurrent()) setDelayReadback({owner:calibrationDecoderOwner,value})
    })
  }, [audioEnhancerSettings, audioDelayMs, activeStream, playback.telemetryReady, calibrationDecoderCurrent, calibrationDecoderOwner, publishAudioEnhancerApplication])

  useEffect(() => {
    return () => {
      audioEnhancerRef.current?.detach()
      audioEnhancerRef.current = null
    }
  }, [])

  const clearTimers = useCallback(() => {
    retryGenerationRef.current++
    if (retryIntervalRef.current) {
      window.clearInterval(retryIntervalRef.current)
      retryIntervalRef.current = 0
    }
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current)
      stallTimerRef.current = null
    }
    stallOwnerRef.current = null
  }, [])

  const isTimeshiftDelayed = timeshiftOffsetSecs > 0

  const beginStream = useCallback((item: ActiveStreamItem, mirrorOf?: ActiveStreamItem) => {
    if (!item.isLive && !isProfileStoreMutationAllowed()) return
    const continued = mirrorOf ? progressAdmissionRef.current : undefined
    if (mirrorOf && (activeStreamRef.current !== mirrorOf || !continued?.isCurrent())) return
    if (item.sourceAdmission && !item.sourceAdmission()) return
    if (item.isLive && !currentStalkerLiveStream(item.streamUrl, currentOwnedStalkerPublication)) return
    // Enforce single active native stream session across audio and video players
    storeRef.current.mediaLibrary?.stopAudio?.()

    const prev = activeStreamRef.current
    const nextOwner = item.isLive ? null : storeRef.current.activeProfile.id
    const isSameStream = Boolean(prev && prev.streamUrl === item.streamUrl && prev.ref === item.ref &&
      (prev.sourceAdmission || item.sourceAdmission
        ? Boolean(prev.sourceAdmission && item.sourceAdmission && prev.sourceOwner &&
            prev.sourceOwner === item.sourceOwner && prev.channel === item.channel &&
            prev.sourceId === item.sourceId && prev.selectedServerId === item.selectedServerId &&
            prev.sourceAdmission() && item.sourceAdmission())
        : true) &&
      Boolean(prev.isLive)===Boolean(item.isLive)&&vodProfileRef.current === nextOwner && progressAdmissionRef.current?.isCurrent())
    // Retire the old owner synchronously, before React commits or another
    // event/explicit seek can see the newly selected ref on the old decoder.
    if (mirrorOf && (prev !== mirrorOf || progressAdmissionRef.current !== continued || !continued?.isCurrent())) return
    if (!isSameStream) progressAdmissionRef.current = captureProgressAdmission(item, continued?.returnId)
    vodProfileRef.current = nextOwner

    setActiveStream((curr) => {
      if (isSameStream && curr) {
        return { ...curr, ...item }
      }
      return item
    })
    activeStreamRef.current = isSameStream && prev ? { ...prev, ...item } : item

    artworkEngine.setPlaybackActive(true)
    clearTimers()
    setWatchdogState('healthy')
    setPipMode((mode) => (mode === 'hidden' ? 'docked' : mode))

    if (!isSameStream) {
      retryCancelledRef.current = false
      if (!mirrorOf) {
        const empty = new Set<string>()
        attemptedServersRef.current = empty
        setAttemptedServers(empty)
      }
      setFallbackNotice(null)
      setRetryAttempt(0)
      setRetryTimerRemaining(null)
      lastCurrentTimeRef.current = 0
      lastSavedProgressSecRef.current = -1
      lastScrobbleRef.current = null
      currentTimeRef.current = 0
      durationRef.current = 0
      setIsSeekable(false)
      setHasTimeshiftWindow(false)
      setCurrentTime(0)
      setDuration(0)
      setTimeshiftOffsetSecs(0)
      setAbLoop(DEFAULT_AB_LOOP)
      speedIntent.current = 1.0
      setPlaybackSpeedState(1.0)
      setAspectRatio('auto')
      setPictureSettings(DEFAULT_PICTURE_SETTINGS)
      setAudioEnhancerSettingsState(DEFAULT_AUDIO_SETTINGS)
    }
  }, [clearTimers,captureProgressAdmission])

  // Only the internal fallback can continue a live session across an endpoint
  // change. A public request always has to establish its own admission.
  const playStream = useCallback((item: ActiveStreamItem) => beginStream(item), [beginStream])

  const stopPlayback = useCallback(() => {
    const stream = activeStreamRef.current
    const video=videoRef.current,reporter=playbackRef.current,admission=progressAdmissionRef.current
    const sample=stream&&!stream.isLive&&video&&progressOwnerCurrent(admission,stream,video,reporter)
      ?reporter.readOwnedProgress?.(video):null
    const dur=sample?.duration??0,cur=sample?.position??0
    if (stream && !stream.isLive && video && sample && progressOwnerCurrent(admission,stream,video,reporter)) {
      const progress = Math.max(0, Math.min(100, (cur / dur) * 100))
      if (isFeatureEnabled('traktScrobble')) {
        const owner = storeRef.current.activeProfile.id
        const ownerProbe = storeRef.current.importTraktWatchedChecked
        const payload = canonicalTraktScrobble(stream.ref, progress)
        if (payload && ownerProbe([], owner)) {
          void scrobbleMedia('stop', payload, owner, () => ownerProbe([], owner))
        }
      }
      const msRef = parseMediaServerRef(stream.ref)
      if (msRef) {
        reporter.reportMediaServerProgress?.({...msRef,streamUrl:stream.streamUrl,isCurrent:()=>
          progressOwnerCurrent(admission,stream,video,reporter)},true)
      }
    }
    artworkEngine.setPlaybackActive(false)
    clearTimers()
    const empty = new Set<string>()
    attemptedServersRef.current = empty
    progressAdmissionRef.current=null
    activeStreamRef.current = null
    vodProfileRef.current = null
    lastScrobbleRef.current = null
    lastCurrentTimeRef.current = 0
    lastSavedProgressSecRef.current = -1
    currentTimeRef.current = 0
    durationRef.current = 0
    setIsSeekable(false)
    setHasTimeshiftWindow(false)
    setActiveStream(null)
    setPipMode('hidden')
    setFallbackNotice(null)
    retryCancelledRef.current = false
    setAttemptedServers(empty)
    setRetryAttempt(0)
    setRetryTimerRemaining(null)
    setWatchdogState('healthy')
    setTimeshiftOffsetSecs(0)
    setCurrentTime(0)
    setDuration(0)
    setAbLoop(DEFAULT_AB_LOOP)
    speedIntent.current = 1.0
    setPlaybackSpeedState(1.0)
    setAspectRatio('auto')
    setPictureSettings(DEFAULT_PICTURE_SETTINGS)
    setAudioEnhancerSettingsState(DEFAULT_AUDIO_SETTINGS)
  }, [clearTimers, store.activeProfile.id,progressOwnerCurrent])

  const observedAdmission = progressAdmissionRef.current
  useEffect(() => {
    const stillOwnsStream = () => progressAdmissionRef.current === observedAdmission &&
      activeStreamRef.current === activeStream
    if (!activeStream?.isLive || !observedAdmission || !stillOwnsStream() ||
        observedAdmission.isCurrent() || !stillOwnsStream()) return
    const observeRetirement=nativeLiveAdmissionObserver()
    if(observeRetirement){
      const video=videoRef.current
      let sourceOwner:Readonly<Record<string,boolean|string>>|null=null
      try { sourceOwner=activeStream.sourceAdmissionDiagnostics?.()??null } catch {}
      const receipt:NativeLiveAdmissionReceipt={
        event:'live-admission-retired',
        wallClockMs:Date.now(),
        monotonicMs:typeof performance!=='undefined'?performance.now():0,
        nightMode:audioEnhancerSettings.nightMode,
        admission:{...observedAdmission.diagnosticSnapshot(),activeStreamIdentityCurrent:activeStreamRef.current===activeStream,
          decoderRefPresent:!!video,decoderConnected:!!video?.isConnected},
        sourceOwner,
        decoder:{
          connected:!!video?.isConnected,
          readyState:video?.readyState??null,
          networkState:video?.networkState??null,
          paused:video?.paused??null,
          seeking:video?.seeking??null,
          hasCurrentSource:!!video?.currentSrc,
          currentTime:Number.isFinite(video?.currentTime)?video!.currentTime:null,
          width:video?.videoWidth??null,
          height:video?.videoHeight??null,
          errorCode:video?.error?.code??null,
        },
      }
      try { observeRetirement(receipt) } catch { /* Diagnostics must never alter playback. */ }
    }
    videoRef.current?.pause()
    // A pause listener may have synchronously admitted a replacement.
    if (!stillOwnsStream()) return
    stopPlayback()
    setFallbackNotice('Channel source changed. Select the channel again.')
  }, [activeStream, observedAdmission, store.channels, store.playlists, stalkerRevision,
    store.activeProfile.id, speedProfileEpoch, restoreGeneration, stopPlayback])

  useLayoutEffect(() => {
    const stream = activeStreamRef.current
    const admission = progressAdmissionRef.current
    if (!stream || stream.isLive || (vodProfileRef.current === store.activeProfile.id && admission?.isCurrent())) return
    // Pausing can synchronously admit a replacement through a media listener.
    videoRef.current?.pause()
    if (activeStreamRef.current !== stream || progressAdmissionRef.current !== admission) return
    stopPlayback()
  }, [store.activeProfile.id,speedProfileEpoch,restoreGeneration,stopPlayback])

  const selectServer = useCallback((serverId: string) => {
    const prev=activeStreamRef.current
    if(!prev)return
    const matches = prev.streamOptions?.filter((o) => o.id === serverId) ?? []
    const variant = matches.length === 1 ? matches[0] : undefined
    if (!variant || !variant.streamUrl || (prev.selectedServerId===serverId&&prev.streamUrl===variant.streamUrl)) return
    const next = {...prev,selectedServerId:serverId,streamUrl:variant.streamUrl}
    // Server selection and automatic fallback replace the decoder attempt
    // within this channel session. Never carry a retired route to a new owner.
    const previous = progressAdmissionRef.current
    if (prev.sourceAdmission && !previous?.isCurrent()) return
    progressAdmissionRef.current = captureProgressAdmission(next, previous?.returnId)
    activeStreamRef.current=next
    setActiveStream(next)
  }, [captureProgressAdmission])

  const dismissFallbackNotice = useCallback(() => {
    setFallbackNotice(null)
  }, [])

  // Deterministic automatic server fallback on stream playback failure or buffer stall
  const attemptServerFallback = useCallback((): boolean => {
    const stream = activeStreamRef.current
    if (!stream) return false

    // Check multi-server options first
    if (stream.streamOptions && stream.streamOptions.length > 1) {
      const currentOptionId = stream.selectedServerId ?? stream.streamOptions[0]?.id
      const currentOption = stream.streamOptions.find((o) => o.id === currentOptionId)
      const nextSet = new Set(attemptedServersRef.current)
      if (currentOption) nextSet.add(currentOption.id)
      attemptedServersRef.current = nextSet
      setAttemptedServers(nextSet)

      const nextCandidate = stream.streamOptions.find((opt) => !nextSet.has(opt.id) && opt.streamUrl)
      if (nextCandidate) {
        setFallbackNotice(`Server "${currentOption?.name ?? 'current'}" failed or stalled. Trying "${nextCandidate.name}"...`)
        selectServer(nextCandidate.id)
        return true
      }
      if (nextSet.size >= stream.streamOptions.length) {
        setFallbackNotice('All available servers for this channel have been attempted.')
      }
    }

    // A merged channel's primary source is not authority for a peer URL.
    // Require a unique current catalogue member before consulting its mirrors.
    // Opaque native references cannot be redirected as HTTP endpoints.
    const variants = stream.streamOptions ?? []
    const members = variants.filter(option => option.id === stream.selectedServerId)
    const selected = members.length === 1 ? members[0] : undefined
    const mirrorSource = variants.length
      ? selected && selected.streamUrl === stream.streamUrl ? selected.sourceId : undefined
      : stream.sourceId
    if (mirrorSource && /^https?:\/\//i.test(stream.streamUrl) &&
        (!stream.sourceAdmission || progressAdmissionRef.current?.isCurrent())) {
      const nextMirror = getNextFailoverUrl(mirrorSource, stream.streamUrl)
      if (nextMirror) {
        const newStreamUrl = replaceStreamUrlHost(stream.streamUrl, nextMirror)
        if (newStreamUrl !== stream.streamUrl) {
          setFallbackNotice('Primary endpoint unreachable. Trying a configured mirror.')
          beginStream({ ...stream, streamUrl: newStreamUrl }, stream)
          return true
        }
      }
    }

    return false
  }, [selectServer, beginStream])

  const triggerAutoRecovery = useCallback(() => {
    const stream=activeStreamRef.current, video=videoRef.current, current=playbackRef.current
    if (!stream || !video || video.paused || !video.currentSrc || !current.telemetryOwner ||
        !current.telemetryStateCurrent || current.state.status !== 'buffering') return
    setWatchdogState('stalled')
    // The early watchdog may use an explicitly configured alternative, but
    // must not destroy the exact same still-recovering decoder. The decoder
    // owns the 30-second failure deadline and existing error retry owns
    // same-source reconnection after that actual failure.
    const fellBack = storeRef.current.autoFallbackEnabled && attemptServerFallback()
    if (!fellBack) setFallbackNotice('Stream is still buffering. Waiting for playback timeout...')
  }, [attemptServerFallback])
  const triggerAutoRecoveryRef = useRef(triggerAutoRecovery)
  triggerAutoRecoveryRef.current = triggerAutoRecovery
  // A changed actual hook attempt retires a pending early-fallback timer
  // before a replacement owner can publish or arm its own buffering event.
  useLayoutEffect(() => {
    if (stallTimerRef.current !== null) window.clearTimeout(stallTimerRef.current)
    stallTimerRef.current=null
    stallOwnerRef.current=null
    lastCurrentTimeRef.current=0
    setWatchdogState('healthy')
    setFallbackNotice(previous=>previous==='Stream is still buffering. Waiting for playback timeout...' ? null : previous)
  }, [playback.telemetryOwner])

  // Automatic server fallback on stream playback failure
  useEffect(() => {
    if (!activeStream) return
    const hasOptions = Boolean(activeStream.streamOptions && activeStream.streamOptions.length > 1)
    const hasSource = Boolean(activeStream.sourceId)
    if (!hasOptions && !hasSource) return

    // The previous attempt's error remains visible until the new decoder
    // publishes loading. Never charge that error to a pending replacement.
    if (playback.state.status === 'error' && store.autoFallbackEnabled &&
        playback.telemetryStateCurrent && playback.progressAdmission === progressAdmissionRef.current &&
        playback.progressAdmission?.isCurrent()) {
      attemptServerFallback()
    }
  }, [playback.state.status, playback.telemetryStateCurrent, playback.progressAdmission,
    activeStream, store.autoFallbackEnabled, attemptServerFallback])

  // Single automated exponential backoff retry for retryable stream errors
  useEffect(() => {
    if (playback.state.status === 'playing') {
      setRetryAttempt(0)
      setRetryTimerRemaining(null)
      if (retryIntervalRef.current) {
        window.clearInterval(retryIntervalRef.current)
        retryIntervalRef.current = 0
      }
      return
    }

    if (playback.state.status !== 'error' || !playback.state.canRetry || retryAttempt >= MAX_RETRY_ATTEMPTS) {
      setRetryTimerRemaining(null)
      return
    }

    const generation = ++retryGenerationRef.current
    const backoffSecs = Math.min(16, Math.pow(2, retryAttempt))
    setRetryTimerRemaining(backoffSecs)
    if (retryIntervalRef.current) window.clearInterval(retryIntervalRef.current)

    retryIntervalRef.current = window.setInterval(() => {
      if (generation !== retryGenerationRef.current) return
      setRetryTimerRemaining((prev) => {
        if (generation !== retryGenerationRef.current) return prev
        if (prev === null || prev <= 1) {
          window.clearInterval(retryIntervalRef.current)
          retryIntervalRef.current = 0
          setRetryAttempt((a) => a + 1)
          playbackRef.current.retry()
          return null
        }
        return prev - 1
      })
    }, 1000)

    return () => {
      if (retryIntervalRef.current) {
        window.clearInterval(retryIntervalRef.current)
        retryIntervalRef.current = 0
      }
      if (retryGenerationRef.current === generation) retryGenerationRef.current++
    }
  }, [playback.state.status, playback.state.canRetry, retryAttempt])

  const { recordStreamFailure, clearStreamFailure } = store

  const retry = useCallback(() => {
    retryCancelledRef.current = false
    clearTimers()
    setRetryAttempt(0)
    setRetryTimerRemaining(null)
    const stream = activeStreamRef.current
    const channelId = stream?.channel?.id || (stream?.ref?.startsWith('channel:') ? stream.ref.slice('channel:'.length) : null)
    if (channelId) {
      clearStreamFailure(channelId)
    }
    playbackRef.current.retry()
  }, [clearTimers, clearStreamFailure])

  // Synchronise real-play stream failures with session state in store
  useEffect(() => {
    if (!activeStream) return
    const channelId = activeStream.channel?.id || (activeStream.ref?.startsWith('channel:') ? activeStream.ref.slice('channel:'.length) : null)
    if (!channelId) return

    if (playback.state.status === 'error' || playback.state.status === 'unsupported') {
      if (!playback.state.message?.includes('desktop app')) {
        recordStreamFailure(channelId, {
          message: playback.state.message || 'Stream playback failed',
          canRetry: playback.state.canRetry,
        })
      }
    } else if (playback.state.status === 'playing') {
      clearStreamFailure(channelId)
    }
  }, [playback.state.status, playback.state.message, playback.state.canRetry, activeStream?.channel?.id, activeStream?.ref, recordStreamFailure, clearStreamFailure])

  const cancelRetry = useCallback(() => {
    retryCancelledRef.current = true
    clearTimers()
    setRetryTimerRemaining(null)
    setRetryAttempt(MAX_RETRY_ATTEMPTS)
  }, [clearTimers])

  // Single instant auto-reconnect listener upon network restoration
  useEffect(() => {
    const handleOnline = () => {
      const currentPlayback = playbackRef.current
      if (!retryCancelledRef.current && currentPlayback.state.status === 'error' && currentPlayback.state.canRetry) {
        if (retryIntervalRef.current) {
          window.clearInterval(retryIntervalRef.current)
          retryIntervalRef.current = 0
        }
        setRetryTimerRemaining(null)
        setRetryAttempt(0)
        currentPlayback.retry()
      }
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('kinora:network-online', handleOnline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('kinora:network-online', handleOnline)
    }
  }, [])

  // Video element event listeners: attached once per element lifecycle via refs (zero thrashing)
  useEffect(() => {
    const el = videoRef.current
    if (!el) return

    const clearStallTimer = () => {
      if (stallTimerRef.current !== null) {
        window.clearTimeout(stallTimerRef.current)
        stallTimerRef.current = null
      }
      stallOwnerRef.current=null
    }
    const exactStallOwner=(owner:NonNullable<typeof stallOwnerRef.current>) =>
      activeStreamRef.current===owner.stream && videoRef.current===owner.video &&
      playbackRef.current.telemetryOwner===owner.attempt &&
      playbackRef.current.telemetryStateCurrent && owner.video.currentSrc===owner.source
    const markStallRecovered=()=>{
      clearStallTimer()
      setWatchdogState((prev) => (prev === 'healthy' ? prev : 'healthy'))
      setFallbackNotice(previous=>previous==='Stream is still buffering. Waiting for playback timeout...' ? null : previous)
    }

    const onTimeUpdate = () => {
      const stream=activeStreamRef.current,admission=progressAdmissionRef.current,reporter=playbackRef.current
      const owns=()=>!!stream&&progressOwnerCurrent(admission,stream,el,reporter)
      const owned=stream&&!stream.isLive&&owns()?reporter.readOwnedProgress?.(el):null
      // A persistent video element can still expose the previous decoder's
      // measurements while the next source is being attached.
      if(!stream||!owns()||(!stream.isLive&&!owned))return
      const nextTime = owned?.position??el.currentTime
      currentTimeRef.current = nextTime
      setCurrentTime(nextTime)

      if (el.seekable.length > 0 && abLoopRef.current.a !== null && abLoopRef.current.b !== null) {
        const loopCheck = evaluateAbLoop(nextTime, abLoopRef.current)
        if (loopCheck.shouldSeek) {
          try {
            traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],el,'ab-loop',loopCheck.seekTarget)
            if(owns()&&(stream.isLive||reporter.readOwnedMetadata?.(el))){
              if(stream.isLive)markNativeStartupSeekIntent(el)
              el.currentTime = loopCheck.seekTarget
            }
          } catch {
            // Ignore seek errors
          }
        }
      }
      if (el.seekable.length > 0 && edlEntriesRef.current.length > 0) {
        const activeCut = findActiveEdlCut(nextTime, edlEntriesRef.current)
        if (activeCut) {
          try {
            traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],el,'edl-skip',activeCut.endSec + 0.05)
            if(owns()&&(stream.isLive||reporter.readOwnedMetadata?.(el))){
              if(stream.isLive)markNativeStartupSeekIntent(el)
              el.currentTime = activeCut.endSec + 0.05
            }
          } catch {
            // Ignore seek errors
          }
        }
      }
      const stalled=stallOwnerRef.current
      if (!el.paused && !el.seeking && Number.isFinite(nextTime) &&
          (stalled ? exactStallOwner(stalled)&&nextTime-stalled.at>0.05 : Math.abs(nextTime-lastCurrentTimeRef.current)>0.05)) {
        lastCurrentTimeRef.current = nextTime
        markStallRecovered()
      }
      if (stream.ref && !stream.isLive && owned && owns()) {
        const pos = Math.floor(nextTime)
        const dur = Math.floor(owned.duration)
        if (pos > 0 && pos % 5 === 0 && pos !== lastSavedProgressSecRef.current) {
          lastSavedProgressSecRef.current = pos
          storeRef.current.setProgress(stream.ref, pos, dur)
          if (pos % 15 === 0) {
            const msRef = parseMediaServerRef(stream.ref)
            if (msRef) {
              reporter.reportMediaServerProgress?.({...msRef,streamUrl:stream.streamUrl,isCurrent:owns})
            }
          }
        }
      }
    }

    const syncLivePosition = () => {
      const edge = activeStreamRef.current?.isLive ? seekableLiveEnd(el) : null
      setHasTimeshiftWindow(edge !== null)
      const time = el.currentTime
      const lag = edge !== null && Number.isFinite(time) ? Math.max(0, Math.round(edge - time)) : 0
      setTimeshiftOffsetSecs(lag > 4 ? lag : 0)
    }

    const currentMetadata=()=>{
      const stream=activeStreamRef.current,admission=progressAdmissionRef.current,reporter=playbackRef.current
      if(!stream)return null
      const owns=()=>progressOwnerCurrent(admission,stream,el,reporter)
      if(!owns())return null
      const metadata=stream.isLive?{duration:el.duration||0,seekable:false}:reporter.readOwnedMetadata?.(el)
      return metadata&&owns()?{stream,metadata,owns}:null
    }
    const onLoadedMetadata = () => {
      const current=currentMetadata()
      if(!current)return
      const {stream,metadata,owns}=current
      durationRef.current = metadata.duration
      setDuration(metadata.duration)
      setIsSeekable(metadata.seekable)
      syncLivePosition()
      if (!stream.isLive && stream.position && stream.position > 0 && owns()) {
        try {
          traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],el,'resume',stream.position)
          if(owns()&&playbackRef.current.readOwnedMetadata?.(el)&&owns())el.currentTime = stream.position
        } catch {
          // Ignore if seeking is not immediately available
        }
      }
    }

    const onDurationChange = () => {
      const current=currentMetadata()
      if(!current)return
      durationRef.current = current.metadata.duration
      setDuration(current.metadata.duration)
      setIsSeekable(current.metadata.seekable)
      syncLivePosition()
    }

    const onSeekableChange = () => {
      const current=currentMetadata()
      if(!current){if(!activeStreamRef.current?.isLive)setIsSeekable(false);return}
      setIsSeekable(current.metadata.seekable)
      syncLivePosition()
    }

    const onSeeked = () => {
      onSeekableChange()
      const stream=activeStreamRef.current,admission=progressAdmissionRef.current,reporter=playbackRef.current
      if(!stream||stream.isLive)return
      const owns=()=>progressOwnerCurrent(admission,stream,el,reporter)
      const measured=owns()?reporter.readOwnedProgress?.(el):null
      if(!measured||!owns())return
      currentTimeRef.current=measured.position
      setCurrentTime(measured.position)
      if(stream.ref&&owns()){
        const position=Math.floor(measured.position)
        lastSavedProgressSecRef.current=position
        storeRef.current.setProgress(stream.ref,position,Math.floor(measured.duration))
      }
    }

    const onPlaying = () => {
      if (!currentMetadata()||el.paused || el.seeking || !Number.isFinite(el.currentTime)) return
      const stalled=stallOwnerRef.current
      if (stalled && (!exactStallOwner(stalled)||el.currentTime-stalled.at<=0.05)) return
      markStallRecovered()
      lastCurrentTimeRef.current = el.currentTime
    }

    const onPause = () => {
      // An early alternate must not start underneath a paused decoder. The
      // lower owned stall/start watchdog still retains its own authority.
      if (el.paused) clearStallTimer()
    }

    const onWaitingOrStalled = () => {
      const stream=activeStreamRef.current,current=playbackRef.current
      if (!currentMetadata()||el.paused||el.seeking||!stream||!el.currentSrc||!Number.isFinite(el.currentTime)||
          !current.telemetryOwner||!current.telemetryStateCurrent||
          !['playing','buffering'].includes(current.state.status)) return
      const pending=stallOwnerRef.current
      if (pending && exactStallOwner(pending)) return
      clearStallTimer()
      const owner={stream,attempt:current.telemetryOwner,video:el,source:el.currentSrc,at:el.currentTime}
      stallOwnerRef.current=owner
      setWatchdogState('buffering')
      const timer=window.setTimeout(() => {
        if (stallTimerRef.current!==timer || stallOwnerRef.current!==owner) return
        stallTimerRef.current=null
        if (!exactStallOwner(owner)||el.paused||el.seeking||el.currentTime-owner.at>0.05) {
          if (stallOwnerRef.current===owner) stallOwnerRef.current=null
          return
        }
        triggerAutoRecoveryRef.current()
      }, STALL_RECOVERY_MS)
      stallTimerRef.current=timer
    }

    el.addEventListener('timeupdate', onTimeUpdate)
    el.addEventListener('loadedmetadata', onLoadedMetadata)
    el.addEventListener('durationchange', onDurationChange)
    el.addEventListener('progress', onSeekableChange)
    el.addEventListener('seeked', onSeeked)
    el.addEventListener('emptied', onSeekableChange)
    el.addEventListener('timeupdate', onSeekableChange)
    el.addEventListener('playing', onPlaying)
    el.addEventListener('pause', onPause)
    el.addEventListener('waiting', onWaitingOrStalled)
    el.addEventListener('stalled', onWaitingOrStalled)

    return () => {
      clearStallTimer()
      el.removeEventListener('timeupdate', onTimeUpdate)
      el.removeEventListener('loadedmetadata', onLoadedMetadata)
      el.removeEventListener('durationchange', onDurationChange)
      el.removeEventListener('progress', onSeekableChange)
      el.removeEventListener('seeked', onSeeked)
      el.removeEventListener('emptied', onSeekableChange)
      el.removeEventListener('timeupdate', onSeekableChange)
      el.removeEventListener('playing', onPlaying)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('waiting', onWaitingOrStalled)
      el.removeEventListener('stalled', onWaitingOrStalled)
    }
  }, [activeStream !== null,playback.telemetryOwner,progressOwnerCurrent])

  const play = useCallback(() => {
    const v = videoRef.current
    if (activeStreamRef.current && v?.paused) playbackRef.current.togglePlay()
  }, [])

  const pause = useCallback(() => {
    const v = videoRef.current
    if (activeStreamRef.current && v && !v.paused) playbackRef.current.togglePlay()
  }, [])

  const seek = useCallback((toSecs: number) => {
    const v=videoRef.current,stream=activeStreamRef.current,admission=progressAdmissionRef.current,reporter=playbackRef.current
    if(!v||!stream||!Number.isFinite(toSecs))return
    const owns=()=>progressOwnerCurrent(admission,stream,v,reporter)
    if(!owns())return
    const metadata=stream.isLive?null:reporter.readOwnedMetadata?.(v)
    if(!stream.isLive&&(!metadata?.seekable||!owns()))return
    const target = Math.max(0, metadata ? Math.min(toSecs,metadata.duration) : toSecs)
    try {
      traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],v,'user-seek',target)
      if(!owns()||(!stream.isLive&&!reporter.readOwnedMetadata?.(v)?.seekable)||!owns())return
      if(stream.isLive)markNativeStartupSeekIntent(v)
      v.currentTime = target
      const confirmed=stream.isLive?null:reporter.readOwnedMetadata?.(v)
      if(!owns()||(!stream.isLive&&!confirmed))return
      if(stream.isLive){
        currentTimeRef.current=target
        setCurrentTime(target)
      }
    } catch {
      // Ignore if seeking fails
    }
  }, [progressOwnerCurrent])

  const seekDelta = useCallback((deltaSecs: number) => {
    const v = videoRef.current
    if (!v) return
    seek(v.currentTime + deltaSecs)
  }, [seek])

  const maxTimeshiftSecs = (store.dvrConfig?.timeshiftBufferMins ?? 60) * 60

  const seekTimeshift = useCallback((deltaSecs: number) => {
    const v = videoRef.current
    if (!v) return
    let minBuffered: number
    let liveEdge: number
    try {
      if (v.seekable.length === 0) return
      minBuffered = v.seekable.start(0)
      liveEdge = v.seekable.end(v.seekable.length - 1)
    } catch {
      return
    }
    if (!Number.isFinite(minBuffered) || !Number.isFinite(liveEdge) || liveEdge - minBuffered <= 1) {
      return
    }
    const minAllowed = Math.max(minBuffered + 0.5, liveEdge - maxTimeshiftSecs)
    const clampedTarget = Math.min(liveEdge - 0.25, Math.max(minAllowed, v.currentTime + deltaSecs))
    try {
      traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],v,'timeshift',clampedTarget)
      markNativeStartupSeekIntent(v)
      v.currentTime = clampedTarget
    } catch {
      // Keep the truthful state if the media element refuses the seek.
    }
  }, [maxTimeshiftSecs])

  const jumpToLiveEdge = useCallback(() => {
    const v = videoRef.current
    if (!v || !activeStreamRef.current?.isLive) return false
    // Re-read on activation: a previously known position may have disappeared.
    const target = liveJumpTarget(v)
    if (target === null) return false
    try {
      traceNativeAppSeek(inNativeShell(),window as Window & Parameters<typeof traceNativeAppSeek>[1],v,'live-edge',target)
      markNativeStartupSeekIntent(v)
      v.currentTime = target
      return true
    } catch {
      // Keep the delayed state when the media element rejects the seek.
      return false
    }
  }, [])

  // The decoder is reusable. Bind controls to the actual current attempt,
  // active item and profile admission (including a profile's owner epoch).
  // Share the committed, event-backed decoder attachment with calibration.
  // A render-time currentSrc read can precede the actual native attachment.
  const speedDecoder = calibrationDecoder
  const speedSource = calibrationSource
  const speedRateOwner = useMemo(() => ({stream:activeStream,attempt:playback.telemetryOwner,profile:speedProfile,decoder:speedDecoder,source:speedSource}),
    [activeStream,playback.telemetryOwner,speedProfile,speedDecoder,speedSource])
  const speedOwner = useMemo(() => ({...speedRateOwner,pathname}), [speedRateOwner,pathname])
  const [confirmedSpeed,setConfirmedSpeed] = useState<{owner:object,rate:number}|null>(null)
  const confirmedSpeedRef = useRef(confirmedSpeed)
  const publishConfirmedSpeed = useCallback((receipt:{owner:object,rate:number}|null) => {
    confirmedSpeedRef.current = receipt
    setConfirmedSpeed(receipt)
  }, [])
  const playbackSpeedConfirmed = confirmedSpeed?.owner === speedRateOwner &&
    playback.telemetryReady === true
  const liveSpeedOwner = useRef<typeof speedOwner | null>(speedOwner)
  useLayoutEffect(() => {
    liveSpeedOwner.current = speedOwner
    return () => { if (liveSpeedOwner.current === speedOwner) liveSpeedOwner.current = null }
  }, [speedOwner])
  const speedOwnershipCurrent = useCallback(() => {
    try {
      if (liveSpeedOwner.current !== speedOwner || !speedOwner.stream ||
        activeStreamRef.current !== speedOwner.stream ||
        playbackRef.current.telemetryOwner !== speedOwner.attempt ||
        playbackRef.current.telemetryReady !== true ||
        !speedOwner.decoder || videoRef.current !== speedOwner.decoder ||
        !speedOwner.source || speedOwner.decoder.currentSrc !== speedOwner.source ||
        storeRef.current.activeProfile.id !== speedOwner.profile.id ||
        !isProfileStoreMutationAllowed() || !isProfileOwnershipCurrent()) return false
      const profile = getProfileOwnershipSnapshot()
      return profile === null ? speedOwner.profile.epoch === null :
        profile.profileId === speedOwner.profile.id && profile.epoch === speedOwner.profile.epoch
    } catch { return false }
  }, [speedOwner,isProfileOwnershipCurrent,getProfileOwnershipSnapshot])

  const applyOwnedSpeed = useCallback((speed: number): PlaybackSpeedReceipt => {
    if (![0.5,0.75,1,1.25,1.5,2].includes(speed)) return 'refused'
    const video = videoRef.current
    if (!speedOwnershipCurrent() || !video?.isConnected || video.readyState < 1 || !video.currentSrc) return 'unavailable'
    const source = video.currentSrc
    let actual: number
    let failed = false
    try {
      if (video.playbackRate !== speed) video.playbackRate = speed
    } catch { failed = true }
    if (!speedOwnershipCurrent() || videoRef.current !== video || !video.isConnected || video.currentSrc !== source) return 'unavailable'
    try { actual = video.playbackRate } catch { publishConfirmedSpeed(null); return 'refused' }
    if (failed || actual !== speed) {
      // Keep a same-owner prior confirmation only if the actual rate is still
      // exactly that receipt. A refused new-owner reset has no confirmation.
      const prior = confirmedSpeedRef.current
      if (!prior || prior.owner !== speedRateOwner || prior.rate !== actual) publishConfirmedSpeed(null)
      return 'refused'
    }
    speedIntent.current = speed
    setPlaybackSpeedState(speed)
    publishConfirmedSpeed({owner:speedRateOwner,rate:speed})
    return 'applied'
  }, [speedOwnershipCurrent,speedRateOwner,publishConfirmedSpeed])
  const setPlaybackSpeed = useCallback((speed:number, expected:PlaybackSpeedTarget):PlaybackSpeedReceipt => {
    const stream = speedOwner.stream
    if (!expected?.ref || !stream || expected.ref !== stream.ref || expected.streamUrl !== stream.streamUrl ||
        expected.sourceId !== stream.sourceId || expected.selectedServerId !== stream.selectedServerId) return 'unavailable'
    return applyOwnedSpeed(speed)
  }, [speedOwner,applyOwnedSpeed])

  // Apply the last confirmed session rate only once when a new exact decoder
  // attempt becomes ready; never re-issue a user write on pause/playing changes.
  const appliedSpeedAttempt = useRef<{attempt:object | undefined,profile:typeof speedProfile,stream:ActiveStreamItem,decoder:HTMLVideoElement,source:string} | null>(null)
  const priorSpeedProfile = useRef(speedProfile)
  useLayoutEffect(() => {
    if (priorSpeedProfile.current === speedProfile) return
    priorSpeedProfile.current = speedProfile
    speedIntent.current = 1
    setPlaybackSpeedState(1)
  }, [speedProfile])
  useEffect(() => {
    if (!playback.telemetryReady || !speedOwnershipCurrent()) return
    const previous = appliedSpeedAttempt.current
    if (previous && previous.attempt === speedOwner.attempt && previous.profile === speedProfile &&
        previous.stream === speedOwner.stream && previous.decoder === speedOwner.decoder && previous.source === speedOwner.source) return
    // Refuse to publish an automatic rate to an unavailable/stale decoder.
    const result = applyOwnedSpeed(speedIntent.current)
    if (result !== 'unavailable' && speedOwner.stream && speedOwner.decoder) appliedSpeedAttempt.current = {
      attempt:speedOwner.attempt,profile:speedProfile,stream:speedOwner.stream,decoder:speedOwner.decoder,source:speedOwner.source,
    }
  }, [playback.telemetryReady,speedOwner.attempt,speedProfile,speedOwnershipCurrent,applyOwnedSpeed])

  // Typed voice/API requests require an admitted actual media attachment.
  // Reuse the existing exact stream/attempt/decoder/profile ownership fence;
  // the audio-only player has a separate transport and is not claimed here.
  // true acknowledges the request (or an already-achieved desired mode), not
  // completion: the stream playback hook reports asynchronous play refusal.
  useLayoutEffect(() => {
    const requestPaused = (desired: boolean): boolean => {
      const video = videoRef.current
      if (!speedOwner.stream || !speedOwner.attempt || !speedOwnershipCurrent() ||
          !video?.isConnected || video.readyState < 1 || !video.currentSrc ||
          (!speedOwner.stream.isLive && vodProfileRef.current !== speedOwner.profile.id)) return false
      if (video.paused !== desired) playbackRef.current.togglePlay()
      return true
    }
    const unregPause = registerCommandHandler('pausePlayback', () => requestPaused(true))
    const unregResume = registerCommandHandler('resumePlayback', () => requestPaused(false))
    return () => { unregPause(); unregResume() }
  }, [speedOwner, speedOwnershipCurrent])

  // Listen to central application commands for playback
  useEffect(() => {
    const unregPlay = registerCommandHandler('playMedia', (cmd) => {
      if (cmd.payload?.streamUrl) {
        playStream({
          ref: cmd.payload.ref,
          streamUrl: cmd.payload.streamUrl,
          title: cmd.payload.title || 'Live Stream',
          subtitle: cmd.payload.subtitle,
          isLive: cmd.payload.isLive ?? true,
        })
      }
    })

    const unregToggle = registerCommandHandler('togglePlayback', () => {
      playbackRef.current.togglePlay()
    })

    const unregVol = registerCommandHandler('setVolume', (cmd) => {
      if (cmd.payload && typeof cmd.payload.level === 'number') {
        playbackRef.current.setVolume(cmd.payload.level)
      }
    })
    const adjustVolume = (delta: number) => {
      if (Number.isFinite(delta) && delta !== 0) {
        const cur = playbackRef.current
        cur.setVolume(Math.max(0, Math.min(1, (videoRef.current?.volume ?? cur.volume) + delta)))
      }
    }
    const unregVolumeDelta = registerCommandHandler('adjustVolume', (cmd) => {
      if (typeof cmd.payload?.delta === 'number') adjustVolume(cmd.payload.delta)
    })

    const unregMute = registerCommandHandler('toggleMute', () => {
      playbackRef.current.toggleMute()
    })
    const unregSetMuted = registerCommandHandler('setMuted', (cmd) => {
      const video = videoRef.current
      const desired = cmd.payload?.muted
      if (video && typeof desired === 'boolean' && video.muted !== desired) video.muted = desired
    })

    const unregPip = registerCommandHandler('togglePiP', (cmd) => {
      const requestedState = cmd.payload?.state
      if (requestedState !== 'hidden' && !activeStreamRef.current) return false
      if (requestedState) {
        setPipMode(requestedState)
      } else {
        setPipMode((curr) => (curr === 'docked' ? 'minimized' : curr === 'minimized' ? 'docked' : 'docked'))
      }
    })

    const onRemoteSeek = (e: Event) => {
      const pos = Number((e as CustomEvent<{ positionSec?: number }>).detail?.positionSec)
      if (Number.isFinite(pos) && pos >= 0) {
        seek(pos)
      }
    }
    const onRemoteSeekDelta = (e: Event) => {
      const delta = Number((e as CustomEvent<{ deltaSec?: number }>).detail?.deltaSec)
      if (Number.isFinite(delta) && delta !== 0) {
        seekDelta(delta)
      }
    }
    const onRemoteVolDelta = (e: Event) => {
      const delta = Number((e as CustomEvent<{ delta?: number }>).detail?.delta)
      adjustVolume(delta)
    }
    window.addEventListener('kinora:remote_stop', stopPlayback)
    window.addEventListener('kinora:remote_seek', onRemoteSeek)
    window.addEventListener('kinora:remote_seek_delta', onRemoteSeekDelta)
    window.addEventListener('kinora:remote_volume_delta', onRemoteVolDelta)

    return () => {
      unregPlay()
      unregToggle()
      unregVol()
      unregVolumeDelta()
      unregMute()
      unregSetMuted()
      unregPip()
      window.removeEventListener('kinora:remote_stop', stopPlayback)
      window.removeEventListener('kinora:remote_seek', onRemoteSeek)
      window.removeEventListener('kinora:remote_seek_delta', onRemoteSeekDelta)
      window.removeEventListener('kinora:remote_volume_delta', onRemoteVolDelta)
    }
  }, [playStream, stopPlayback, seek, seekDelta])

  // Broadcast playback state to companion remote servers (immediate on state change, throttled on time ticks)
  const lastRemoteBroadcastRef = useRef<{ at: number; sig: string }>({ at: 0, sig: '' })
  useEffect(() => {
    const sig = `${activeStream?.ref ?? ''}|${activeStream?.streamUrl ?? ''}|${playback.state.status}|${playback.volume}|${playback.muted}|${Math.floor(duration)}`
    const now = Date.now()
    const stateChanged = sig !== lastRemoteBroadcastRef.current.sig
    if (!stateChanged && now - lastRemoteBroadcastRef.current.at < REMOTE_BROADCAST_THROTTLE_MS) {
      return
    }
    lastRemoteBroadcastRef.current = { at: now, sig }
    broadcastRemotePlaybackState({
      title: activeStream?.title || 'Kinora TV',
      subtitle: activeStream?.subtitle || activeStream?.channel?.name || null,
      isPlaying: playback.state.status === 'playing',
      volume: playback.volume,
      isMuted: playback.muted,
      durationSec: duration,
      positionSec: currentTime,
      isLive: Boolean(activeStream?.isLive),
      channelName: activeStream?.channel?.name || null,
      channelNumber: activeStream?.channel?.number || null,
    })
  }, [activeStream, playback.state.status, playback.volume, playback.muted, duration, currentTime])

  // Trakt scrobbling on start/pause transitions
  useEffect(() => {
    const video=videoRef.current,admission=progressAdmissionRef.current,reporter=playbackRef.current
    if (!activeStream || activeStream.isLive || !video||!progressOwnerCurrent(admission,activeStream,video,reporter)) return
    if (!isFeatureEnabled('traktScrobble')) return
    const sample=reporter.readOwnedProgress?.(video)
    if(!sample||!progressOwnerCurrent(admission,activeStream,video,reporter))return
    const progress = Math.max(0, Math.min(100, (sample.position / sample.duration) * 100))
    const status = playback.state.status
    const owner = store.activeProfile.id
    const ownerProbe = store.importTraktWatchedChecked
    const payload = canonicalTraktScrobble(activeStream.ref, progress)
    if (!payload || !ownerProbe([], owner)) return
    const isCurrent = () => ownerProbe([], owner) && progressOwnerCurrent(admission,activeStream,video,reporter)

    if (status === 'playing') {
      const last = lastScrobbleRef.current
      const now = Date.now()
      if (!last || last.action !== 'start' || (now - last.at > 300000 && Math.abs(progress - last.progress) > 10)) {
        lastScrobbleRef.current = { action: 'start', progress, at: now }
        void scrobbleMedia('start', payload, owner, isCurrent)
      }
    } else if (status === 'paused') {
      const last = lastScrobbleRef.current
      if (last && last.action === 'start') {
        lastScrobbleRef.current = { action: 'pause', progress, at: Date.now() }
        void scrobbleMedia('pause', payload, owner, isCurrent)
      }
    }
  }, [activeStream, playback.state.status, currentTime, duration, store.activeProfile.id,progressOwnerCurrent])

  const streamOptionsList = activeStream?.streamOptions ?? EMPTY_STREAM_OPTIONS
  const selectedServerId = activeStream?.selectedServerId ?? null

  const value = useMemo<UniversalPlaybackContextValue>(() => ({
    activeStream,
    currentChannelReturn,
    playbackState: playback.state,
    pipMode,
    tracks: playback.tracks,
    hasCurrentTrackReport: playback.hasCurrentTrackReport,
    telemetryOwner: playback.telemetryOwner,
    telemetryStateCurrent: playback.telemetryStateCurrent,
    telemetryFormat: playback.telemetryFormat,
    telemetryReady: playback.telemetryReady,
    mediaServerSourceEvidence: playback.mediaServerSourceEvidence,
    muted: playback.muted,
    volume: playback.volume,
    ready: playback.ready,
    isSeekable,
    hasTimeshiftWindow,
    playbackSpeed,
    playbackSpeedConfirmed,
    audioDelayMs,
    appliedAudioDelayMs,
    isCalibrationOwnerCurrent,
    subDelaySecs,
    timeshiftOffsetSecs,
    isTimeshiftDelayed,
    aspectRatio,
    pictureSettings,
    audioEnhancerSettings,
    audioEnhancerApplication,
    abLoop,
    watchdogState,
    streamOptions: streamOptionsList,
    selectedServerId,
    attemptedServers,
    fallbackNotice,
    retryAttempt,
    retryTimerRemaining,
    videoRef,
    playStream,
    stopPlayback,
    play,
    pause,
    triggerAutoRecovery,
    togglePlay: playback.togglePlay,
    toggleMute: playback.toggleMute,
    setVolume: playback.setVolume,
    acquirePlayerVolumeLease,
    releasePlayerVolumeLease,
    setVolumeForLease,
    toggleMuteForLease,
    setAudioTrack: playback.setAudioTrack,
    setSubtitleTrack: playback.setSubtitleTrack,
    setLevel: playback.setLevel,
    seek,
    seekDelta,
    seekTimeshift,
    jumpToLiveEdge,
    setPlaybackSpeed,
    setAudioDelayMs,
    setSubDelaySecs,
    setAspectRatio,
    setPictureSettings,
    setAudioEnhancerSettings,
    setAbLoop,
    selectServer,
    setPipMode,
    retry,
    cancelRetry,
    dismissFallbackNotice,
  }), [
    activeStream,
    currentChannelReturn,
    playback.state,
    pipMode,
    playback.tracks,
    playback.hasCurrentTrackReport,
    playback.telemetryOwner,
    playback.telemetryStateCurrent,
    playback.telemetryFormat,
    playback.telemetryReady,
    playback.mediaServerSourceEvidence,
    playback.muted,
    playback.volume,
    playback.ready,
    isSeekable,
    hasTimeshiftWindow,
    playbackSpeed,
    playbackSpeedConfirmed,
    audioDelayMs,
    appliedAudioDelayMs,
    isCalibrationOwnerCurrent,
    subDelaySecs,
    timeshiftOffsetSecs,
    isTimeshiftDelayed,
    aspectRatio,
    pictureSettings,
    audioEnhancerSettings,
    audioEnhancerApplication,
    abLoop,
    watchdogState,
    streamOptionsList,
    selectedServerId,
    attemptedServers,
    fallbackNotice,
    retryAttempt,
    retryTimerRemaining,
    playStream,
    stopPlayback,
    play,
    pause,
    triggerAutoRecovery,
    playback.togglePlay,
    playback.toggleMute,
    playback.setVolume,
    acquirePlayerVolumeLease,
    releasePlayerVolumeLease,
    setVolumeForLease,
    toggleMuteForLease,
    playback.setAudioTrack,
    playback.setSubtitleTrack,
    playback.setLevel,
    seek,
    seekDelta,
    seekTimeshift,
    jumpToLiveEdge,
    setPlaybackSpeed,
    setAudioEnhancerSettings,
    selectServer,
    retry,
    cancelRetry,
    dismissFallbackNotice,
  ])

  const timeValue = useMemo<PlaybackTimeContextValue>(() => ({
    currentTime,
    duration,
  }), [currentTime, duration])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as { __kinoraPlayback?: UniversalPlaybackContextValue }).__kinoraPlayback = value
    }
  }, [value])

  return (
    <UniversalPlaybackContext.Provider value={value}>
      <PlaybackTimeContext.Provider value={timeValue}>
        {children}
        <PersistentPlayerDock />
      </PlaybackTimeContext.Provider>
    </UniversalPlaybackContext.Provider>
  )
}

export function usePlaybackTime(): PlaybackTimeContextValue {
  return useContext(PlaybackTimeContext)
}

const FALLBACK_CONTEXT: UniversalPlaybackContextValue = {
  activeStream: null,
  currentChannelReturn: () => undefined,
  playbackState: defaultPlaybackState,
  pipMode: 'hidden',
  tracks: defaultTracks,
  hasCurrentTrackReport: false,
  muted: false,
  volume: 1,
  ready: false,
  isSeekable: false,
  hasTimeshiftWindow: false,
  playbackSpeed: 1.0,
  playbackSpeedConfirmed: false,
  audioDelayMs: 0,
  appliedAudioDelayMs: null,
  isCalibrationOwnerCurrent: () => false,
  subDelaySecs: 0,
  timeshiftOffsetSecs: 0,
  isTimeshiftDelayed: false,
  aspectRatio: 'auto',
  pictureSettings: DEFAULT_PICTURE_SETTINGS,
  audioEnhancerSettings: DEFAULT_AUDIO_SETTINGS,
  audioEnhancerApplication: 'inactive',
  abLoop: DEFAULT_AB_LOOP,
  watchdogState: 'healthy',
  streamOptions: EMPTY_STREAM_OPTIONS,
  selectedServerId: null,
  attemptedServers: new Set(),
  fallbackNotice: null,
  retryAttempt: 0,
  retryTimerRemaining: null,
  videoRef: { current: null },
  playStream: () => {},
  stopPlayback: () => {},
  play: () => {},
  pause: () => {},
  triggerAutoRecovery: () => {},
  togglePlay: () => {},
  toggleMute: () => {},
  setVolume: () => {},
  acquirePlayerVolumeLease: () => null,
  releasePlayerVolumeLease: () => {},
  setVolumeForLease: () => false,
  toggleMuteForLease: () => false,
  setAudioTrack: () => {},
  setSubtitleTrack: () => {},
  setLevel: () => {},
  seek: () => {},
  seekDelta: () => {},
  seekTimeshift: () => {},
  jumpToLiveEdge: () => false,
  setPlaybackSpeed: () => 'unavailable',
  setAudioDelayMs: () => {},
  setSubDelaySecs: () => {},
  setAspectRatio: () => {},
  setPictureSettings: () => {},
  setAudioEnhancerSettings: () => {},
  setAbLoop: () => {},
  selectServer: () => {},
  setPipMode: () => {},
  retry: () => {},
  cancelRetry: () => {},
  dismissFallbackNotice: () => {},
}

export function useUniversalPlayback(): UniversalPlaybackContextValue {
  return useContext(UniversalPlaybackContext) ?? FALLBACK_CONTEXT
}
