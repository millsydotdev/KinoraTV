import { displayClassificationForTitle } from '../lib/titleClassification'
import { describeMediaServerCatalogueAccess, mediaServerManager } from '../lib/mediaServer'
import { useTrackedRecordingChange } from '../components/useTrackedRecordingChange'
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { channelRef, episodeCode, findNextEpisodeFromRef, resolve, type Resolved } from '../data/refs'
import { describeSavedVideo } from '../lib/downloadPlayback'
import { hasSavedRecordingMedia, recordingFinishPending, recordingOwners } from '../lib/recordingPlayback'
import { useSavedVideo } from '../state/useSavedVideo'
import { Dialog } from '../components/Dialog'
import { Icon, type IconName } from '../components/Icon'
import { useToast } from '../components/Toast'
import { useSavedMembershipAction } from '../components/useSavedMembershipAction'
import { NotificationContext } from '../components/Notifications'
import { Art, ChannelMark, ProgrammeArt, hasProgrammeArtwork, StateBlock } from '../components/ui'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import { XtreamArt } from '../components/Tiles'
import { startOfDay } from '../data/channels'
import { clock, timecode, useNow } from '../lib/time'
import { describePlayerTrackDiagnostics } from '../lib/playerTrackDiagnostics'
import { playbackText, registerPlayerExternalSubtitle } from '../lib/playback'
import { usePlaybackTime, useUniversalPlayback, type PlaybackSpeedTarget } from '../state/playbackContext'
import { programmeSleepTarget, useVideoSleepTimer } from '../state/useVideoSleepTimer'
import { categoryLabel, unavailableReason } from '../state/playlists'
import { activeCalibrationKey, calibrationOwnerKey, calibrationStorageKey, readCalibration, writeCalibration, isCalibration, CALIBRATION_RESTORED_EVENT } from '../lib/playerCalibration'
import { useStore } from '../state/store'
import { isTauri, resolveXtreamCatchupOwner } from '../lib/native'
import { parseCatchupIdentity, stableCatchupRef, ownedCatchupTransport, type CatchupOwnerReceipt } from '../lib/xtreamCatchupIdentity'
import { useProfiles } from '../state/profiles'
import { isResolvedPlaybackRestrictedForKids } from '../lib/resolvedKidsMode'
import { EDUCATION_LESSON_REF, resolveEducationLesson } from '../lib/educationLessons'

import { useSubtitleAppearance } from '../state/useSubtitleAppearance'
import type { Channel, StreamVariant } from '../data/types'
import { testStreamVariant, type StreamTestRecord } from '../lib/streamTesting'
import { CollapsibleSection } from '../components/CollapsibleSection'
import { TitleClassificationBadge } from '../components/AgeRatingBadge'
import { TechnicalBadge, TechnicalBadgeGroup } from '../components/TechnicalBadges'
import { MediaServerSourceDiagnostics } from '../components/MediaServerSourceDiagnostics'
import { deriveStreamBadgeEvidence, formatBitrate, resolveRenderedLevel } from '../lib/qualityBadges'
import { PlayerRecoveryStage, type RecoveryPhase } from '../components/PlayerRecoveryStage'
import { QuickChannelDrawer } from '../components/QuickChannelDrawer'
import { StreamTelemetry, describeTelemetryPipeline } from '../components/StreamTelemetry'
import { NumericZapHUD } from '../components/NumericZapHUD'
import { issueChannelTuneRoute, readChannelTuneRoute } from '../lib/channelTuneRoute'
import { BingeCountdownOverlay } from '../components/BingeCountdownOverlay'
import { loadBingeSettings } from '../lib/bingeMode'
import { useFocusTrap } from '../lib/useFocusTrap'
import { getTopOverlay } from '../lib/overlayFocus'
import { cleanChannelTitle } from '../lib/cleanTitle'
import { getPreviousChannelId, recordChannelTune } from '../lib/channelRecall'
import { changeEqBand, EQ_BAND_KEYS, EQ_BANDS, EQ_PRESET_LABELS, EQ_PRESETS, getEqBands, type EqSelection } from '../lib/audioEnhancer'
import { useFeatureFlag } from '../lib/featureFlags'
import {
  parseSubtitleText,
  detachOwnedSubtitleElement,
  showOwnedSubtitleElement,
  cuesToVttBlobUrl,
  type SubtitlePlacement,
  placeParsedSubtitleCues,
  DEFAULT_SUBTITLE_STYLES,
  subtitleCueEdges,
  subtitleCueBackground,
  type SubtitleStyleSettings,
} from '../lib/subtitles'
import { InactivityGuard } from '../lib/inactivityGuard'
import { InactivityPromptOverlay } from '../components/InactivityPromptOverlay'
import { usePairedPlayback } from '../lib/usePairedPlayback'
import { SyncPlayModal } from '../components/SyncPlayModal'
import { calculateClockDrift, syncPlayManager } from '../lib/syncPlay'
import { chapterMarkers, chapterAt, type ChapterInfo } from '../lib/chapters'
import { ChapterTicks } from '../components/ChapterTicks'
import { liveRetainedTimeline, retainedTimelineHas, stepLiveRetainedTimeline } from '../lib/liveRetainedTimeline'
import { StoryboardFrame } from '../components/StoryboardFrame'
import {
  parseStoryboardVtt,
  getStoryboardThumbnailAt,
  type StoryboardCue,
} from '../lib/trickplay'
import {
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPositionState,
  registerMediaSessionHandlers,
} from '../lib/mediaSession'
import {
  captureVideoFrame,
  copyFrameToClipboard,
  downloadFrame,
  generateScreenshotFilename,
} from '../lib/screenshot'
import {
  extractSkipIntervals,
  evaluateSkip,
} from '../lib/skipEngine'
import {
  DEFAULT_PICTURE_SETTINGS,
  DEFAULT_AB_LOOP,
  type AspectRatioMode,
} from '../lib/videoGeometry'
import {
  computeFrameStep,
  PlayerGestureManager,
  type GestureState,
} from '../lib/gestures'
import {
  allowsTransientFeedback,
  hasOverlayToUnwind,
  INITIAL_PLAYER_OVERLAY_STATE,
  reducePlayerOverlay,
  shouldAutoHideHud,
  type PlayerDrawerKind,
} from '../lib/playerOverlayController'
import { BroadcastHub, type HubStreamStatus } from '../components/BroadcastHub'
import { PlayerControlHub, PlayerActionFeedbackNotice, type PlayerActionFeedback } from '../components/PlayerControlHub'
import { LiveMosaicGrid } from '../components/LiveMosaicGrid'
import { SubtitleSearchModal } from '../components/SubtitleSearchModal'
import { CastModal } from '../components/CastModal'
import './Player.css'

type SpeedOwnerStream = Parameters<typeof activeCalibrationKey>[0]
/** The view must prove the exact same qualified title/source/variant as the
 * current decoder. A legacy dock may omit selectedServerId, but a unique
 * exact URL in its admitted variant list can prove that same variant. */
export function resolveOwnedPlayerSpeedTarget(requested:SpeedOwnerStream, active:SpeedOwnerStream):PlaybackSpeedTarget|null {
  if(!requested?.ref||!active?.ref||requested.ref!==active.ref||!requested.streamUrl||
    requested.streamUrl!==active.streamUrl||Boolean(requested.isLive)!==Boolean(active.isLive))return null
  const source=(stream:NonNullable<SpeedOwnerStream>)=>stream.sourceId??stream.channel?.sourceId??undefined
  if(source(requested)!==source(active))return null
  const exactVariant=(stream:NonNullable<SpeedOwnerStream>)=>{
    const variants=stream.streamOptions??[]
    if(!variants.length)return !stream.selectedServerId
    return variants.filter(v=>v.streamUrl===stream.streamUrl &&
      (!stream.selectedServerId||v.id===stream.selectedServerId)).length===1
  }
  // The canonical key also rejects duplicate selected IDs and carries the
  // owning variant source, ID and raw provider ID, not merely the URL.
  const key=activeCalibrationKey(requested)
  if(!exactVariant(requested)||!exactVariant(active)||!key||activeCalibrationKey(active)!==key)return null
  return {ref:active.ref,streamUrl:active.streamUrl,sourceId:active.sourceId,selectedServerId:active.selectedServerId}
}

/** The last external caption can be the only reason the live Subtitles
 * menu exists. After intentional Off closes it, recover the dock's focus
 * without stealing a newer focus target or a new modal's input. */
export function restorePlayerSubtitleMenuFocus(root: HTMLElement): boolean {
  if (!root.isConnected) return false
  const doc = root.ownerDocument
  const active = doc.activeElement
  if (active && active !== doc.body && active !== doc.documentElement && active.isConnected) return false
  if (doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return false
  const target = root.querySelector<HTMLButtonElement>('.player-bottom .menu > button[aria-label="Subtitles"]:not(:disabled)')
    ?? root.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]:not(:disabled)')
  if (!target || target.closest('[inert], [aria-hidden="true"]')) return false
  target.focus({ preventScroll: true })
  if (doc.activeElement !== target) return false
  // Both axes of the short dock can scroll. Leave the focused target
  // actually visible instead of merely focusing a clipped control.
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return true
}

function Menu({ icon, label, children, onInteract, onCompactOpenChange, compactFeedback }: {
  icon: IconName
  label: string
  children: (close: () => void) => ReactNode
  onInteract: () => void
  onCompactOpenChange: (label: string, open: boolean) => void
  compactFeedback?: PlayerActionFeedback
}) {
  const [open, setOpen] = useState(false)
  const [compactHost, setCompactHost] = useState<HTMLElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const close = useCallback(() => {
    if (compactHost) {
      restoreFocus.current = true
      onCompactOpenChange(label, false)
      onInteract()
    }
    setOpen(false)
  }, [compactHost, label, onCompactOpenChange, onInteract])
  const toggle = () => {
    if (open) { close(); return }
    // A short dock has both horizontal and vertical scrolling ancestors.
    // Its anchored popup cannot escape those clipping boundaries.
    const short = typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-height: 500px) and (max-width: 960px)').matches
    const host = short ? box.current?.closest<HTMLElement>('.player') ?? null : null
    setCompactHost(host)
    if (host) {
      box.current?.querySelector('button')?.focus({ preventScroll: true })
      onCompactOpenChange(label, true)
      onInteract()
    }
    setOpen(true)
  }
  useEffect(() => {
    if (!open || !compactHost) return
    // Menu availability can disappear when the media or owner changes.
    return () => onCompactOpenChange(label, false)
  }, [open, compactHost, label, onCompactOpenChange])
  useEffect(() => {
    if (open || !restoreFocus.current) return
    restoreFocus.current = false
    box.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    if (!open) return
    if (compactHost) {
      // The shared native dialog owns backdrop, focus and ordinary close;
      // stop Escape before the Player can unwind or leave this title.
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !compactHost.querySelector('dialog[open] .player-compact-menu')) return
        e.preventDefault()
        e.stopPropagation()
        close()
      }
      document.addEventListener('keydown', onKey, true)
      return () => document.removeEventListener('keydown', onKey, true)
    }
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true) }
  }, [open, compactHost, close])
  return (
    <div className="menu" ref={box}>
      <button type="button" className="icon-btn" aria-label={label} aria-expanded={open} aria-haspopup={compactHost ? 'dialog' : 'true'} data-tip={label} onClick={toggle}>
        <Icon name={icon} />
      </button>
      {open && !compactHost && <div className="menu-pop material-surface" data-material-surface="menu" role="group" aria-label={label}>{children(close)}</div>}
      {compactHost && createPortal(
        <Dialog open={open} onClose={close} title={label}
          notice={compactFeedback && <PlayerActionFeedbackNotice feedback={compactFeedback}/>}>
          <div className="player-compact-menu" role="group" aria-label={label}>{children(close)}</div>
        </Dialog>,
        compactHost
      )}
    </div>
  )
}

function MenuOption({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={selected} className="menu-item" onClick={onSelect}>
      <span className={`menu-dot${selected ? ' is-on' : ''}`} aria-hidden="true" />
      {children}
    </button>
  )
}

const INTERACTIVE_PLAYER_SELECTOR =
  'button, a, input, select, textarea, label, dialog, .menu-pop, .player-top, .player-bottom, .player-dock, .player-drawer, .quick-channel-drawer, .broadcast-hub, .pch-root, .recovery-stage, .recovery-card, .player-status, .player-fallback-banner, .stream-telemetry-hud, .player-osd-transient-hud'

function getBufferAhead(video: HTMLVideoElement | null): string {
  if (!video || video.readyState < 1 || !video.currentSrc || !Number.isFinite(video.currentTime)) return 'Not reported'
  try {
    const cur = video.currentTime
    for (let i = 0; i < video.buffered.length; i++) {
      const start = video.buffered.start(i)
      const end = video.buffered.end(i)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 'Not reported'
      if (cur >= start && cur <= end) return `${(end - cur).toFixed(1)}s ahead (Measured)`
    }
    return '0.0s ahead (Measured)'
  } catch {
    return 'Not reported'
  }
}

function playerDrawerCanHandleTab(): boolean {
  // The portaled child owns Tab without releasing the drawer's saved opener.
  return !getTopOverlay()?.matches('.subtitle-modal-overlay')
}

export function Player() {
  const { ref = '' } = useParams()
  const { xtreamSources, findChannel } = useStore()
  const { currentChannelReturn } = useUniversalPlayback()
  const state = useLocation().state as { returnToActiveChannel?: unknown } | null
  if (state?.returnToActiveChannel !== undefined) {
    const channel = ref.startsWith('channel:') ? findChannel(ref.slice('channel:'.length)) : undefined
    // Check before PlayerScreen mounts. Its effects can stop background
    // audio or record a view even if a later decoder admission is refused.
    if (!channel || currentChannelReturn(ref, channel) !== state.returnToActiveChannel) {
      return <div className="page">
        <StateBlock icon="play" title="This channel session has ended"
          action={<Link to="/live" className="btn btn-primary">Open Guide</Link>}>
          Select a channel in Guide to start playback.
        </StateBlock>
      </div>
    }
  }
  const providerId = /^(?:movie|episode):xt:([^:]+):/.exec(ref)?.[1]
  const disabledProvider = providerId === 'kinora-server'
    ? undefined
    : xtreamSources.find((source) => source.id === providerId && source.enabled === false)

  if (disabledProvider) return <DisabledProviderPlayback sourceName={disabledProvider.name} itemRef={ref} />
  const mediaServerId = /^(?:movie|episode):ms:([^:]+):/.exec(ref)?.[1]
  const accessIssue = mediaServerId ? mediaServerManager.getCatalogueAccessIssue(mediaServerId) : null
  if (accessIssue) return (
    <div className="page">
      <StateBlock icon="lock" title="Media server playback unavailable"
        action={<Link to="/sources" className="btn btn-primary">Manage sources</Link>}>
        {describeMediaServerCatalogueAccess(accessIssue)}
      </StateBlock>
    </div>
  )
  if (ref.startsWith('catchup:xt:')||ref.startsWith('catchup:xt2:'))return <OwnedCatchupPlayer refId={ref}/>
  if (ref.startsWith('recording:')) return <RecordingPlayer refId={ref} />
  return ref.startsWith('download:') ? <SavedVideoPlayer refId={ref} /> : <PlayerScreen />
}

/** A cold/deep-linked archive is metadata only until a real button press.
 * One in-memory receipt follows the immediate legacy -> stable navigation.
 * It is not router state and cannot be replayed by reload or Back/Forward.
 */
function OwnedCatchupPlayer({refId}:{refId:string}){
  const store=useStore(),profiles=useProfiles(),location=useLocation(),navigate=useNavigate()
  const {activeStream,stopPlayback}=useUniversalPlayback()
  const snapshot=profiles.getProfileOwnershipSnapshot()
  const profileKey=snapshot?JSON.stringify([snapshot.profileId,snapshot.epoch]):''
  const current=useRef({refId,key:location.key,profileKey})
  current.current={refId,key:location.key,profileKey}
  const pending=useRef<{from:string;to:string;profileKey:string;receipt:CatchupOwnerReceipt}|null>(null)
  const [admitted,setAdmitted]=useState<{key:string;refId:string;profileKey:string;receipt:CatchupOwnerReceipt}|null>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null)
  const [collisionRef,setCollisionRef]=useState<string|null>(null)
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;pending.current=null}},[])
  useLayoutEffect(()=>{
    const next=pending.current
    pending.current=null
    if(next&&next.to===refId&&next.from!==location.key&&next.profileKey===profileKey){
      setAdmitted({key:location.key,refId,profileKey,receipt:next.receipt})
    }else setAdmitted(null)
    setBusy(false);setError(null);setCollisionRef(null)
  },[location.key,refId,profileKey])
  const selection=parseCatchupIdentity(refId)
  const active=admitted&&admitted.refId===refId&&admitted.key===location.key&&admitted.profileKey===profileKey&&profileKey
  const sourceRow=selection&&store.xtreamSources.find(row=>row.id===selection.sourceId)
  const allowed=Boolean(profileKey&&!store.isKidsMode&&sourceRow&&sourceRow.enabled!==false&&!sourceRow.connectionUnknown&&
    selection&&(selection.kind==='owned'||selection.publication))
  useEffect(()=>{
    if(admitted&&!allowed&&activeStream?.ref===admitted.refId)stopPlayback()
  },[admitted,allowed,activeStream?.ref,stopPlayback])
  const click=async()=>{
    if(!allowed||!selection||busy||!profileKey)return
    const request={...current.current}
    const stillCurrent=()=>mounted.current&&current.current.refId===request.refId&&current.current.key===request.key&&
      current.current.profileKey===request.profileKey&&profiles.isProfileOwnershipCurrent()&&
      JSON.stringify([profiles.getProfileOwnershipSnapshot()?.profileId,profiles.getProfileOwnershipSnapshot()?.epoch])===request.profileKey
    setBusy(true);setError(null);setCollisionRef(null)
    try {
      const receipt=await resolveXtreamCatchupOwner(selection)
      if(!stillCurrent())return
      const stable=stableCatchupRef(receipt)
      if(selection.kind==='legacy'){
        const migration=store.migrateCurrentCatchup(refId,receipt)
        if(migration==='collision'){
          setCollisionRef(stable);setError('This archive already has a saved record. The older history and progress are unchanged.');return
        }
        if(migration==='storage'||migration==='refused'){
          setError('Saved history could not be safely updated. Nothing was removed.');return
        }
        if(!stillCurrent())return
        pending.current={from:location.key,to:stable,profileKey,receipt}
        navigate('/watch/'+encodeURIComponent(stable),{replace:true})
      }else{
        if(stable!==refId)throw new Error('Source ownership changed')
        setAdmitted({key:location.key,refId,profileKey,receipt})
      }
    }catch{if(stillCurrent())setError('Catch-up is unavailable or the source changed. Return to the current TV Guide.')}
    finally{if(stillCurrent())setBusy(false)}
  }
  if(admitted&&active&&allowed){
    const item=resolve(refId,Date.now(),store.findChannel,store.programmeAt,false)
    if(item?.kind==='catchup')return <PlayerScreen key={JSON.stringify([profileKey,location.key,refId])}
      catchupVideoItem={{...item,streamUrl:ownedCatchupTransport(admitted.receipt)}}/>
  }
  return <div className="page">
    <StateBlock icon="sources" title={allowed?'Watch catch-up':'Catch-up unavailable'}
      action={<><Link to="/live" className="btn btn-secondary">TV Guide</Link>
        {allowed&&<button className="btn btn-primary" type="button" disabled={busy} onClick={()=>void click()}>{busy?'Checking source…':'Watch / Resume'}</button>}
        {collisionRef&&<Link to={'/watch/'+encodeURIComponent(collisionRef)} className="btn btn-secondary">Open existing saved record</Link>}
      </>}>
      {error?<span role="alert">{error}</span>:allowed?'Select Watch / Resume to verify the current source and archive before playing.':'This saved archive cannot be automatically rebound. Your history stays unchanged.'}
    </StateBlock>
  </div>
}

function DisabledProviderPlayback({ sourceName, itemRef }: { sourceName: string; itemRef: string }) {
  const { activeStream, stopPlayback } = useUniversalPlayback()
  const activeRef = activeStream?.ref

  useEffect(() => {
    if (activeRef === itemRef) stopPlayback()
  }, [activeRef, itemRef, stopPlayback])

  return (
    <div className="page">
      <StateBlock icon="sources" title="Source is disabled" action={<Link to="/sources" className="btn btn-primary">Manage Sources</Link>}>
        Enable {sourceName} in Sources to play this title. Your saved progress is unchanged.
      </StateBlock>
    </div>
  )
}

function SavedVideoPlayer({ refId }: { refId: string }) {
  const store = useStore()
  const { stopPlayback } = useUniversalPlayback()
  const profileId = store.activeProfile?.id ?? ''
  const saved = useSavedVideo(refId, profileId, Boolean(profileId) && !store.isKidsMode)
  const media = saved.status === 'ready' ? describeSavedVideo(refId, saved.item) : undefined
  useEffect(() => {
    if (saved.status !== 'ready') stopPlayback()
  }, [saved.status, stopPlayback])

  // Only mount the playback screen once the saved identity is validated.
  // A pending or superseded lookup must not initialize a player.
  if (media) return <PlayerScreen key={`${profileId}:${refId}`} savedVideoItem={media} />

  const restricted = saved.status === 'restricted'
  const pending = saved.status === 'loading'
  return (
    <div className="page">
      <StateBlock icon={restricted ? 'lock' : pending ? 'download' : 'warning'}
        title={restricted ? 'Restricted in Kids Mode' : pending ? 'Checking saved video…' : 'Saved video unavailable'}
        action={restricted
          ? <><Link to="/library" className="btn btn-secondary">Back to Library</Link> <Link to="/settings/profiles" className="btn btn-primary">Switch Profile</Link></>
          : <Link to="/library" className="btn btn-primary">Back to Library</Link>}>
        {restricted
          ? 'This saved video doesn’t have a verified age rating for Kids Mode.'
          : pending ? 'Finding this download on your device.' : 'Check its status in Downloads or reconnect the storage where it was saved.'}
      </StateBlock>
    </div>
  )
}

type RecordingVideoItem = Extract<Resolved, { kind: 'recording' }>

function RecordingPlayer({ refId }: { refId: string }) {
  const { recordings, dvrAvailability, refreshDvrState } = useStore()
  const { activeStream, stopPlayback } = useUniversalPlayback()
  const refreshInFlight = useRef(false)
  const owners = useMemo(() => recordingOwners(recordings), [recordings])
  const recording = refId.startsWith('recording:') ? owners.get(refId.slice('recording:'.length)) ?? undefined : undefined
  const hasSavedMedia = hasSavedRecordingMedia(recording)
  const ready = dvrAvailability === 'available' && hasSavedMedia
  const activeRef = activeStream?.ref
  const keepCurrentWhileChecking = dvrAvailability === 'checking' && hasSavedMedia && activeRef === refId
  useEffect(() => {
    // A stale recording route must not keep a superseded recording playing in its place,
    // but it has no right to stop an unrelated live/video/audio session.
    if (!ready && !keepCurrentWhileChecking && activeRef?.startsWith('recording:')) stopPlayback()
  }, [activeRef, keepCurrentWhileChecking, ready, stopPlayback])

  if (ready && recording) {
    const media: RecordingVideoItem = {
      kind: 'recording',
      ref: refId,
      title: recording.title,
      meta: `${recording.channelName} · ${recording.status === 'failed' ? 'Saved portion' : recording.status === 'recording' ? 'Recording in progress' : 'Recorded broadcast'}`,
      art: '',
      focus: 50,
      href: '/recordings',
      play: `/watch/${encodeURIComponent(refId)}`,
      streamUrl: `kstream://localhost/dvr/${encodeURIComponent(recording.id)}/playlist.m3u8`,
      item: { id: recording.id, title: recording.title, channelName: recording.channelName, durationSecs: recording.durationSecs },
    }
    return <PlayerScreen key={refId} recordingVideoItem={media} />
  }

  const checking = dvrAvailability === 'checking'
  const unavailable = dvrAvailability === 'unavailable'
  const waitingForMedia = recording?.status === 'recording'
  const refresh = async () => {
    if (refreshInFlight.current) return
    refreshInFlight.current = true
    try {
      await refreshDvrState()
    } finally {
      refreshInFlight.current = false
    }
  }

  return (
    <div className="page">
      <StateBlock icon={checking ? 'clock' : 'warning'}
        title={checking ? 'Checking recording…' : unavailable ? 'Could not read your recordings' :
          !recording ? 'Recording not found' : waitingForMedia ? 'No saved recording media yet' : 'No saved recording media'}
        action={<>
          <Link to="/recordings" className="btn btn-secondary">Back to Recordings</Link>
          {(unavailable || (!checking && waitingForMedia)) && (
            <button type="button" className="btn btn-primary" onClick={() => void refresh()}>
              {unavailable ? 'Retry DVR check' : 'Refresh recordings'}
            </button>
          )}
        </>}
      >
        {checking ? 'Looking for the saved recording in your DVR.' : unavailable ? 'The DVR could not be read. Retry the check without changing your recordings.' :
          !recording ? 'This recording is no longer in your DVR library.' : waitingForMedia ? 'Playback becomes available after the first segment is saved.' :
            'This recording does not have a playable saved portion.'}
      </StateBlock>
    </div>
  )
}

function PlayerScreen({ savedVideoItem, recordingVideoItem, catchupVideoItem }: {
  savedVideoItem?: ReturnType<typeof describeSavedVideo>
  recordingVideoItem?: RecordingVideoItem
  catchupVideoItem?: Extract<Resolved,{kind:'catchup'}>
}) {
  const { ref = '' } = useParams()
  const navigate = useNavigate()
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const dismissNoticeByKey = useContext(NotificationContext)?.dismissByKey
  const clockTick = useNow()
  const [timeCheck, setTimeCheck] = useState<{ tick: number; at: number } | null>(null)
  const now = timeCheck?.tick === clockTick ? timeCheck.at : clockTick
  const { prefs, library } = store
  useArtworkRegistryRevision()
  const location = useLocation()
  const intentOwner = useRef({ locationKey: location.key, profileId: store.activeProfile.id, generation: 0, invalidated: false })
  if (intentOwner.current.locationKey !== location.key) {
    intentOwner.current = { locationKey: location.key, profileId: store.activeProfile.id, generation: intentOwner.current.generation + 1, invalidated: false }
  } else if (intentOwner.current.profileId !== store.activeProfile.id) {
    intentOwner.current.invalidated = true
  }
  const [resumeChoice, setResumeChoice] = useState<{ key: string; position: number } | null>(null)
  const lessonRoute = ref.startsWith(EDUCATION_LESSON_REF)
  const resolvedItem = lessonRoute
    ? resolveEducationLesson(ref, store.mediaLibrary.mySources, store.isKidsMode)
    : catchupVideoItem ?? savedVideoItem ?? recordingVideoItem ?? resolve(ref, now, store.findChannel, store.programmeAt, store.demoTitles, store.findXtreamMovie, store.findXtreamSeries, store.findXtreamEpisode)
  const selection=ref.startsWith('episode:xt:')&&location.state&&typeof location.state==='object'&&'xtreamEpisodeSelection' in location.state
    ? location.state.xtreamEpisodeSelection : undefined
  const staleEpisodeSelection=selection!==undefined&&(!resolvedItem||!('streamUrl' in resolvedItem)||selection!==resolvedItem.streamUrl)
  const item=staleEpisodeSelection?undefined:resolvedItem
  const shell = useRef<HTMLDivElement>(null)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(80)
  const [fullscreen, setFullscreen] = useState(false)
  const [pip, setPip] = useState(false)
  const [inAppPip] = useState(false)
  const [rippleFeedback, setRippleFeedback] = useState<{ side: 'left' | 'right'; text: string } | null>(null)
  const rippleTimer = useRef<number>(0)
  const [scrubHover, setScrubHover] = useState<{ time: number; percent: number; mediaRef: string } | null>(null)
  const previewArt = (item?.kind === 'movie' || item?.kind === 'episode') ? item.art : null
  const [shutterFlash, setShutterFlash] = useState(false)

  // Centralised deterministic overlay state controller (12 modes, 6 layers, coordinated timers)
  const [overlay, dispatchOverlay] = useReducer(reducePlayerOverlay, INITIAL_PLAYER_OVERLAY_STATE)
  const expireCompactBroadcastHub = useCallback(() => dispatchOverlay({ type: 'AUTO_DISMISS_COMPACT_HUB' }), [])
  const overlayRef = useRef(overlay)
  overlayRef.current = overlay
  const activeDrawer = overlay.drawer
  const cinemaMode = overlay.mode === 'cinema'
  const controlsVisible = overlay.controlsVisible
  const nowNextBarOpen = overlay.hubLevel !== 'hidden'
  const setActiveDrawer = useCallback((next: PlayerDrawerKind | ((prev: PlayerDrawerKind) => PlayerDrawerKind)) => {
    const resolved = typeof next === 'function' ? next(overlayRef.current.drawer) : next
    if (resolved === 'none') {
      dispatchOverlay({ type: 'CLOSE_DRAWER' })
    } else {
      dispatchOverlay({ type: 'OPEN_DRAWER', drawer: resolved })
    }
  }, [])
  const setNowNextBarOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const prevExpanded = overlayRef.current.hubLevel !== 'hidden' && overlayRef.current.hubLevel !== 'compact'
    const resolved = typeof next === 'function' ? next(prevExpanded) : next
    if (resolved) {
      dispatchOverlay({ type: 'OPEN_HUB', level: 'now-next' })
    } else {
      dispatchOverlay({ type: 'CLOSE_HUB' })
    }
  }, [])
  const hideTimerRef = useRef<number>(0)
  const playerTopRef = useRef<HTMLDivElement | null>(null)
  const playerBottomRef = useRef<HTMLDivElement | null>(null)
  const playerDrawerRef = useRef<HTMLElement | null>(null)
  const broadcastHubHostRef = useRef<HTMLDivElement | null>(null)
  const broadcastHubOpenerRef = useRef<HTMLElement | null>(null)
  const focusInteractiveHubRef = useRef(false)
  const previousHubLevelRef = useRef(overlay.hubLevel)
  const toggleBroadcastHubFrom = (trigger: HTMLElement) => {
    if (overlay.hubLevel !== 'hidden' && overlay.hubLevel !== 'compact') {
      dispatchOverlay({ type: 'CLOSE_HUB' })
    } else {
      broadcastHubOpenerRef.current = trigger
      focusInteractiveHubRef.current = true
      dispatchOverlay({ type: 'OPEN_HUB', level: 'now-next' })
    }
  }
  useLayoutEffect(() => {
    const previous = previousHubLevelRef.current
    const current = overlay.hubLevel
    previousHubLevelRef.current = current
    const wasInteractive = previous !== 'hidden' && previous !== 'compact'
    const isInteractive = current !== 'hidden' && current !== 'compact'
    const active = document.activeElement
    const lostFocus = !active || active === document.body || !active.isConnected
    if (isInteractive && (focusInteractiveHubRef.current || (wasInteractive && previous !== current && lostFocus))) {
      focusInteractiveHubRef.current = false
      broadcastHubHostRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
    } else if (current === 'hidden' && wasInteractive) {
      const opener = broadcastHubOpenerRef.current
      broadcastHubOpenerRef.current = null
      focusInteractiveHubRef.current = false
      if (!lostFocus || activeDrawer !== 'none') return
      // Do not steal a Control Hub drawer's focus or resurrect an old auto-banner.
      const target = opener?.isConnected ? opener : shell.current?.querySelector<HTMLElement>('[data-testid="dock-hub-btn"]')
      target?.focus({ preventScroll: true })
    }
  }, [overlay.hubLevel, activeDrawer])

  // Player diagnostics HUD, delay persistence flag, up next
  const recallHistoryRef = useRef<string[]>([])
  const [statsHudOpen, setStatsHudOpen] = useState(false)
  const [rememberOffsets, setRememberOffsets] = useState(false)
  const [upNextDismissed, setUpNextDismissed] = useState(false)
  const [inactivityPromptOpen, setInactivityPromptOpen] = useState(false)
  const [inactivityCountdown, setInactivityCountdown] = useState(60)
  const inactivityGuardRef = useRef<InactivityGuard | null>(null)
  const profileId = store.activeProfile?.id ?? 'default'
  const [bingeSettings] = useState(() => loadBingeSettings(profileId))
  const [mosaicOpen, setMosaicOpen] = useState(false)
  const [subtitleSearchOpen, setSubtitleSearchOpen] = useState(false)
  const [syncPlayOpen, setSyncPlayOpen] = useState(false)
  const [castOpen, setCastOpen] = useState(false)
  const isSyncPlayEnabled = useFeatureFlag('syncPlay')
  const isDlnaCastingEnabled = useFeatureFlag('dlnaCasting')
  const isAudioEnhancerEnabled = useFeatureFlag('audioEnhancer')
  const isTimeshiftEnabled = useFeatureFlag('timeshiftLive')
  const isSmartBingeEnabled = useFeatureFlag('smartBinge')
  const isLiveMosaicEnabled = useFeatureFlag('liveMosaic')
  const [transientNotice, setTransientNotice] = useState<string | null>(null)
  const transientNoticeTimerRef = useRef<number | null>(null)
  const gestureManagerRef = useRef<PlayerGestureManager>(new PlayerGestureManager())
  const suppressNextClickRef = useRef(false)
  const currentEpgItemRef = useRef<HTMLDivElement | null>(null)
  const [gestureOsd, setGestureOsd] = useState<GestureState | null>(null)
  const gestureOsdTimerRef = useRef<number | null>(null)

  // Stream variant testing in player
  const [testingVariantId, setTestingVariantId] = useState<string | null>(null)
  const [variantTestResults, setVariantTestResults] = useState<Record<string, StreamTestRecord>>({})

  // Audio processing: dialogue clarity boost, night mode dynamic compression and volume boost
  const [dialogueBoost, setDialogueBoost] = useState(false)
  const [nightMode, setNightMode] = useState(false)
  const [volumeBoost, setVolumeBoost] = useState(1.0)
  const [autoLoudness, setAutoLoudness] = useState(false)
  const [eqSelection, setEqSelection] = useState<EqSelection>({ preset: 'flat' })
  const eqPreset = eqSelection.preset
  const eqBands = getEqBands(eqSelection)

  // Subtitle synchronization, styling and external loader
  const subtitleAppearance = useSubtitleAppearance(profileId)
  const [localSubStyles, setSubStyles] = useState<SubtitleStyleSettings>(DEFAULT_SUBTITLE_STYLES)
  const subStyles = useMemo<SubtitleStyleSettings>(() => ({...localSubStyles,...subtitleAppearance.appearance}),
    [localSubStyles,subtitleAppearance.appearance.color,subtitleAppearance.appearance.backgroundOpacity])
  const [externalSubTitle, setExternalSubTitle] = useState<string | null>(null)
  const [externalSubFileName, setExternalSubFileName] = useState<string | null>(null)
  const externalSubTrackRef = useRef<HTMLTrackElement | null>(null)
  const externalSubVideoRef = useRef<HTMLVideoElement | null>(null)
  const externalSubRetiredRef = useRef(false)
  const externalSubBlobUrlRef = useRef<string | null>(null)
  const subFileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (activeDrawer !== 'epg') return
    const el = currentEpgItemRef.current
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center' })
    }
  }, [activeDrawer, ref])

  const showControls = useCallback(() => {
    dispatchOverlay({ type: 'SHOW_HUD' })
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    if (shouldAutoHideHud(overlayRef.current)) {
      hideTimerRef.current = window.setTimeout(() => {
        dispatchOverlay({ type: 'AUTO_HIDE_HUD' })
      }, 3500)
    }
  }, [])

  useEffect(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    if (shouldAutoHideHud(overlay) && overlay.controlsVisible) {
      hideTimerRef.current = window.setTimeout(() => {
        dispatchOverlay({ type: 'AUTO_HIDE_HUD' })
      }, 3500)
    }
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    }
  }, [overlay])

  // Sync Layer 6 blocking modal state into the centralised overlay controller
  useEffect(() => {
    if (inactivityPromptOpen) {
      dispatchOverlay({ type: 'SET_BLOCKING_MODAL', modal: 'inactivity' })
    } else if (overlayRef.current.blockingModal === 'inactivity') {
      dispatchOverlay({ type: 'SET_BLOCKING_MODAL', modal: 'none' })
    }
  }, [inactivityPromptOpen])

  // Live ResizeObserver-driven overlay, notice and subtitle-safe geometry.
  useLayoutEffect(() => {
    const stageEl = shell.current
    if (!stageEl) return
    const rootStyle = document.documentElement.style
    const syncGeometry = () => {
      const topH = (!cinemaMode && controlsVisible && playerTopRef.current)
        ? Math.round(playerTopRef.current.getBoundingClientRect().height)
        : 0
      const measuredBottom = Math.ceil(playerBottomRef.current?.getBoundingClientRect().height ?? 0)
      const bottomH = !cinemaMode && controlsVisible ? measuredBottom : 0
      // The full player is fixed to the viewport; this height includes its safe-area padding.
      rootStyle.setProperty('--video-dock-notice-inset', `${measuredBottom}px`)
      const drawerW = (activeDrawer !== 'none' && playerDrawerRef.current)
        ? Math.round(playerDrawerRef.current.getBoundingClientRect().width)
        : 0
      const hubEl = broadcastHubHostRef.current?.firstElementChild as HTMLElement | null
      const hubH = (nowNextBarOpen && hubEl)
        ? Math.round(hubEl.getBoundingClientRect().height)
        : (nowNextBarOpen ? 116 : 0)
      const safeBottom = Math.max(28, bottomH + hubH + 18)
      stageEl.style.setProperty('--measured-top-hud-h', `${topH || 76}px`)
      stageEl.style.setProperty('--measured-bottom-hud-h', `${bottomH || 24}px`)
      stageEl.style.setProperty('--measured-drawer-w', `${drawerW}px`)
      stageEl.style.setProperty('--player-subtitle-safe-bottom', `${safeBottom}px`)
    }
    syncGeometry()
    const clearNoticeInset = () => rootStyle.removeProperty('--video-dock-notice-inset')
    if (typeof ResizeObserver === 'undefined') return () => { clearNoticeInset() }
    const ro = new ResizeObserver(syncGeometry)
    if (playerTopRef.current) ro.observe(playerTopRef.current)
    if (playerBottomRef.current) ro.observe(playerBottomRef.current)
    if (playerDrawerRef.current) ro.observe(playerDrawerRef.current)
    if (broadcastHubHostRef.current) ro.observe(broadcastHubHostRef.current)
    ro.observe(stageEl)
    return () => { ro.disconnect(); clearNoticeInset() }
  }, [activeDrawer, cinemaMode, controlsVisible, nowNextBarOpen, overlay.hubLevel])


  // Stop background audio playback when video player mounts
  useEffect(() => {
    if (store.mediaLibrary?.isAudioPlaying) {
      store.mediaLibrary.stopAudio()
    }
  }, [store.mediaLibrary])

  const leave = () => (window.history.length > 1 ? navigate(-1) : navigate(item?.href ?? '/'))

  const isRestricted = Boolean(store.isKidsMode && item && isResolvedPlaybackRestrictedForKids(item))

  const isHistoryOwnedVideo = item?.kind === 'movie' || item?.kind === 'episode' || (item?.kind==='catchup'&&item.ref.startsWith('catchup:xt2:'))
  // Other entry types retain their existing policy. A film/episode needs its own advancing decoder.
  const viewed = isRestricted || isHistoryOwnedVideo ? undefined : item?.ref
  const record = store.recordView
  useEffect(() => {
    if (viewed) record(viewed)
  }, [viewed, record])

  useEffect(() => {
    let mounted = true
    let unlisten: (() => void) | undefined
    const sync = () => {
      if (isTauri()) void getCurrentWindow().isFullscreen().then((value) => { if (mounted) setFullscreen(value) })
      else setFullscreen(!!document.fullscreenElement)
    }
    document.addEventListener('fullscreenchange', sync)
    if (isTauri()) {
      const win = getCurrentWindow()
      sync()
      void win.onResized(sync).then((stop) => {
        if (mounted) unlisten = stop
        else stop()
      })
    }
    return () => {
      mounted = false
      unlisten?.()
      document.removeEventListener('fullscreenchange', sync)
    }
  }, [])

  const demoMovie = item?.kind === 'movie' && 'runtime' in item.item ? item.item : null
  const recItem = item?.kind === 'recording' ? recordingOwners(store.recordings).get(item.item.id) ?? undefined : undefined
  const metadataDurationSec = demoMovie
    ? demoMovie.runtime * 60
    : item?.kind === 'episode'
      ? ('runtime' in item.item ? item.item.runtime * 60 : (item.item.runtimeSeconds ?? 0))
      : item?.kind === 'recording'
        ? (recItem?.durationSecs ?? item.item.durationSecs ?? 0)
        : item?.kind === 'catchup'
          ? (item.item.durationMins * 60)
          : 0

  // Imported channels and provider streams play for real (HLS through Rust, see lib/playback.ts)
  const channelItem = item?.kind === 'channel' ? item.item : null
  const programme = (item && item.kind === 'channel') ? store.programmeAt(item.item, now) : undefined

  // The right-side context drawer holds the Control Hub, so it owns the keyboard focus while it is open.
  const drawerTrapActive =
    activeDrawer === 'controls' ||
    activeDrawer === 'servers' ||
    activeDrawer === 'diagnostics' ||
    (activeDrawer === 'epg' && Boolean(channelItem))
  useFocusTrap(playerDrawerRef, drawerTrapActive, playerDrawerCanHandleTab)

  // Escape, the close control or a dock toggle can close the drawer from the body. Put focus back on a real trigger.
  const previousDrawerRef = useRef<PlayerDrawerKind>('none')
  useEffect(() => {
    const previous = previousDrawerRef.current
    previousDrawerRef.current = activeDrawer
    if (previous === 'none' || activeDrawer !== 'none') return
    const active = document.activeElement as HTMLElement | null
    if (active && active !== document.body) return
    const fallback = previous === 'epg'
      ? 'player-quick-guide-btn'
      : previous === 'channels'
        ? 'player-quick-channels-btn'
        : 'player-control-hub-btn'
    const trigger=shell.current?.querySelector<HTMLElement>(`[data-testid="${fallback}"]`)
    const compactReceiptDock=typeof window.matchMedia==='function'&&window.matchMedia('(max-height: 500px) and (max-width: 960px)').matches&&
      Boolean(shell.current?.querySelector('.player-bottom .player-dock > .player-action-feedback'))
    trigger?.focus({preventScroll:!compactReceiptDock})
    if(compactReceiptDock)trigger?.scrollIntoView({block:'nearest',inline:'nearest'})
  }, [activeDrawer])

  // Show sleek L1 Compact Broadcast Hub banner when tuning a live channel (retires legacy ZappingOverlay)
  useEffect(() => {
    if (channelItem && overlayRef.current.drawer === 'none' && overlayRef.current.mode !== 'cinema') {
      dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
    }
  }, [channelItem?.id])

  const fromPlaylist = channelItem !== null && channelItem.sourceId !== null
  const declaredStreamUrl = (item?.kind === 'movie' || item?.kind === 'episode') &&
    'streamUrl' in item.item && typeof item.item.streamUrl === 'string'
    ? item.item.streamUrl
    : null
  const itemStreamUrl = (item && 'streamUrl' in item ? item.streamUrl : null) ?? declaredStreamUrl
  const hasRealStream = fromPlaylist || Boolean(itemStreamUrl)

  const { currentTime: contextCurrentTime, duration: contextDuration } = usePlaybackTime()
  const playbackCtx = useUniversalPlayback()
  const {
    activeStream,
    playbackState,
    tracks,
    muted: contextMuted,
    volume: contextVolume,
    ready: playbackReady,
    hasTimeshiftWindow,
    playbackSpeed,
    playbackSpeedConfirmed,
    audioDelayMs: sharedAudioDelayMs,
    appliedAudioDelayMs,
    isCalibrationOwnerCurrent,
    subDelaySecs: sharedSubDelaySecs,
    timeshiftOffsetSecs,
    isTimeshiftDelayed,
    aspectRatio,
    pictureSettings,
    audioEnhancerApplication,
    abLoop,
    watchdogState,
    selectedServerId: contextSelectedServerId,
    attemptedServers,
    fallbackNotice,
    retryAttempt,
    retryTimerRemaining,
    videoRef,
    playStream,
    togglePlay: contextTogglePlay,
    toggleMute: contextToggleMute,
    setVolume: contextSetVolume,
    setAudioTrack,
    setSubtitleTrack,
    setLevel,
    seek: contextSeek,
    seekTimeshift,
    jumpToLiveEdge,
    setPlaybackSpeed,
    setAudioDelayMs: setSharedAudioDelayMs,
    setSubDelaySecs: setSharedSubDelaySecs,
    setAspectRatio,
    setPictureSettings,
    setAbLoop,
    selectServer,
    setPipMode,
    retry: contextRetry,
    cancelRetry,
    dismissFallbackNotice,
  } = playbackCtx
  const audioEnhancerApplicationLabel = (requested: boolean) => audioEnhancerApplication === 'graph-applied' ? 'Web Audio graph applied' :
    audioEnhancerApplication === 'unavailable' ? 'Web Audio unavailable; preferences kept' :
    audioEnhancerApplication === 'error' ? 'Web Audio application failed; preferences kept' :
    audioEnhancerApplication === 'requested' || requested ? 'Requested; application unconfirmed' : 'Off'

  // Sample controls are explicitly local and cannot touch a retained real
  // decoder or its live DSP settings, even while browsing over a dock.
  const [sampleAudioDelayMs,setSampleAudioDelayMs] = useState(0)
  const [sampleSubDelaySecs,setSampleSubDelaySecs] = useState(0)
  // The full player already owns the identity and actual loading/playing feedback for this channel.
  // Its Guide-entry success pill must not cover the player's interactive Hub; other notices stay.
  useLayoutEffect(() => {
    if (!channelItem || !item || !activeStream || activeStream.ref !== item.ref) return
    dismissNoticeByKey?.('live-channel-switch')
  }, [activeStream?.ref, channelItem?.id, dismissNoticeByKey, item?.ref])

  const durationSec = hasRealStream && !channelItem
    ? (contextDuration > 0 ? Math.floor(contextDuration) : metadataDurationSec)
    : 0
  const [liveRailHover, setLiveRailHover] = useState<{ ref: string; seconds: number } | null>(null)
  const activeLiveRef = isTimeshiftEnabled && channelItem && activeStream?.isLive &&
    activeStream.ref === item?.ref && hasTimeshiftWindow ? activeStream.ref : null
  const readLiveWindow = () => activeLiveRef && videoRef.current
    ? liveRetainedTimeline(videoRef.current.seekable, (store.dvrConfig?.timeshiftBufferMins ?? 60) * 60)
    : null
  const liveWindow = readLiveWindow()
  const liveHoverTarget = liveRailHover?.ref === activeLiveRef ? liveRailHover?.seconds : undefined
  const canSeek = durationSec > 0 && playbackCtx.isSeekable

  // Media chapters and seekbar markers
  const mediaChapters = useMemo(() => {
    if (!item) return []
    const inner = (item as unknown as { item?: { chapters?: ChapterInfo[] } }).item
    if (inner && Array.isArray(inner.chapters)) {
      return inner.chapters
    }
    return []
  }, [item])

  const scrubTarget = scrubHover?.mediaRef === item?.ref ? scrubHover : null

  const computedChapterMarkers = useMemo(() => {
    return chapterMarkers(mediaChapters, durationSec)
  }, [mediaChapters, durationSec])

  const hoverChapter = useMemo(() => {
    if (!scrubTarget || mediaChapters.length === 0) return null
    return chapterAt(scrubTarget.time, mediaChapters)
  }, [scrubTarget, mediaChapters])

  const storyboardCues = useMemo<StoryboardCue[]>(() => {
    if (item?.kind !== 'movie' && item?.kind !== 'episode') return []
    const media = item.item
    return 'storyboardVtt' in media && typeof media.storyboardVtt === 'string'
      ? parseStoryboardVtt(media.storyboardVtt)
      : []
  }, [item])

  const hoverStoryboardCue = useMemo(() => {
    if (!scrubTarget || storyboardCues.length === 0) return null
    const cue = getStoryboardThumbnailAt(storyboardCues, scrubTarget.time)
    // The reusable lookup tolerates boundary rounding. The displayed frame must actually cover the time.
    if (!cue || scrubTarget.time < cue.startSec || scrubTarget.time >= cue.endSec) return null
    return cue
  }, [scrubTarget, storyboardCues])

  const hoverStoryboardUrl = useMemo(() => {
    if (!hoverStoryboardCue?.url) return null
    try {
      const url = new URL(hoverStoryboardCue.url, window.location.href)
      return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
        ? url.href
        : null
    } catch { return null }
  }, [hoverStoryboardCue])

  const skipIntervals = useMemo(() => {
    return extractSkipIntervals(mediaChapters, item?.kind === 'episode', durationSec)
  }, [mediaChapters, item?.kind, durationSec])

  const playback = {
    state: playbackState,
    ready: playbackReady,
    tracks,
    muted: contextMuted,
    volume: contextVolume,
    togglePlay: contextTogglePlay,
    toggleMute: contextToggleMute,
    setVolume: contextSetVolume,
    setAudioTrack,
    setSubtitleTrack,
    setLevel,
    retry: contextRetry,
  }

  const activeChannelRecording = channelItem
    ? store.recordings.find((r) => r.channelId === channelItem.id && r.status === 'recording')
    : undefined

  const streamOptions: StreamVariant[] = useMemo(() => {
    if (!channelItem) return []
    if (channelItem.streamOptions && channelItem.streamOptions.length > 0) {
      return channelItem.streamOptions
    }
    if (channelItem.sourceId) {
      const srcName = store.playlists.find((s) => s.id === channelItem.sourceId)?.name ?? 'Source'
      return [{
        id: channelItem.id,
        channelId: channelItem.id,
        sourceId: channelItem.sourceId,
        sourceName: srcName,
        name: `Server 1 - ${srcName} - ${channelItem.hd ? 'HD' : 'SD'}`,
        streamUrl: channelItem.streamUrl,
        availability: channelItem.streamUrl ? 'untested' : 'unavailable',
        quality: channelItem.hd ? 'HD' : 'SD',
      }]
    }
    return []
  }, [channelItem, store.playlists])

  const preferredServer = channelItem ? store.getPreferredServer(channelItem) : undefined
  const [streamSelection, setStreamSelection] = useState(() => ({
    ref: item?.ref ?? '',
    id: preferredServer?.id ?? streamOptions[0]?.id ?? '',
  }))

  useEffect(() => {
    if (item?.ref) {
      const preferred = channelItem ? store.getPreferredServer(channelItem) : undefined
      setStreamSelection({
        ref: item.ref,
        id: preferred?.id ?? streamOptions[0]?.id ?? '',
      })
    }
  }, [item?.ref, channelItem, streamOptions, store])

  const activeContextServerId = activeStream?.ref === item?.ref ? contextSelectedServerId : null
  const streamOptionId = activeContextServerId ?? (streamSelection.ref === item?.ref ? streamSelection.id : (preferredServer?.id ?? streamOptions[0]?.id ?? ''))
  const streamOption = streamOptions.find((option) => option.id === streamOptionId) ?? streamOptions[0]
  const realStreamUrl = fromPlaylist ? (streamOption?.streamUrl ?? null) : itemStreamUrl

  const runRecording = useTrackedRecordingChange(store.activeProfile.id)
  const recordingProfiles = useProfiles()
  const playerDvrRequests = useRef(new Set<string>())
  const playerDvrAvailable = isTauri() && store.dvrAvailability === 'available' && Boolean(store.dvrConfig)
  const recordingStreamFor = (target: Channel) => (
    target.id === channelItem?.id ? realStreamUrl : target.streamUrl
  )
  const playerRecordingFor = (target: Channel) => store.recordings.find(
    (recording) => recording.channelId === target.id && recording.status === 'recording',
  )
  const playerCaptureReview = (target: Channel) => store.recordings.find(recording =>
    recording.channelId === target.id && (recordingFinishPending(recording) || store.recordingCaptureReviewIds?.has(recording.id)))
  const canTogglePlayerRecording = (target: Channel) => playerDvrAvailable && !playerCaptureReview(target) && Boolean(
    playerRecordingFor(target)
    || (target.sourceId && /^(?:https?|xtream|stalker):\/\//i.test(recordingStreamFor(target) ?? '')),
  )
  const togglePlayerRecording = async (target: Channel) => {
    const review = playerCaptureReview(target)
    if (review && playerDvrAvailable) {
      const owner = recordingProfiles.getProfileOwnershipSnapshot()
      const currentOwner = () => {
        const current = recordingProfiles.getProfileOwnershipSnapshot()
        return recordingProfiles.isProfileOwnershipCurrent() && current?.profileId === owner?.profileId && current?.epoch === owner?.epoch
      }
      if (!currentOwner() || store.recordingScheduleChangeIds.has(review.id)) return
      try {
        const result = await store.reviewRecordingCapture(review, review.status === 'scheduled' ? 'cancel' : 'stop')
        if (currentOwner()) toast(result.message)
      } catch {
        if (currentOwner()) toast('Recording state could not be checked. Open Recordings and try again.')
      }
      return
    }
    if (!canTogglePlayerRecording(target)) {
      toast('Recording is unavailable for this channel.')
      return
    }
    if (playerDvrRequests.current.has(target.id)) return
    playerDvrRequests.current.add(target.id)
    try {
      const existing = playerRecordingFor(target)
      if (existing) {
        const result = await runRecording({ action: 'stop', channelId: target.id, recordingId: existing.id, captureExpected: existing },
          () => store.changeRecordingCapture(existing, 'stop'))
        if (result.isCurrent()) toast(result.ok ? result.warning ? result.message : `Stopped recording "${existing.title}"` : result.message)
      } else {
        const at = Date.now()
        const airing = store.programmeAt(target, at)
        const selected = airing?.channelId === target.id && airing.start <= at && at < airing.stop ? airing : undefined
        setTimeCheck({ tick: clockTick, at })
        const title = selected?.title ?? `${target.name} Live Broadcast`
        const result = await runRecording({ action: 'start', channelId: target.id, programmeId: selected?.id },
          () => store.startRecording(target.id, target.name, title, {
            channelLogo: target.logoUrl,
            programmeId: selected?.id,
            description: selected?.desc,
            streamUrl: recordingStreamFor(target),
          }))
        if (result.isCurrent()) toast(result.ok ? `Started recording "${title}"` : result.error !== null ? 'Could not change recording. Check the source and DVR storage, then try again.' : result.message)
      }
    } catch {
      toast('Could not change recording. Check the source and DVR storage, then try again.')
    } finally {
      playerDvrRequests.current.delete(target.id)
    }
  }

  const unavailableActiveLesson = lessonRoute && !item && activeStream?.ref === ref
  const saved = library.progress[ref]
  const savedPos = saved?.pos ?? 0
  const resumeEligible = isHistoryOwnedVideo && Number.isFinite(savedPos) && savedPos > 0 &&
    (!saved?.dur || !Number.isFinite(saved.dur) || savedPos < saved.dur)
  const entryProfileMatches = !intentOwner.current.invalidated && intentOwner.current.profileId === store.activeProfile.id
  const ownsExistingStream = Boolean(activeStream && item && activeStream.ref === item.ref &&
    activeStream.streamUrl === realStreamUrl && (!isHistoryOwnedVideo || activeStream.historyOwner?.profileId === store.activeProfile.id))
  const speedTarget = hasRealStream && ownsExistingStream && entryProfileMatches && !isRestricted && item?.ref && realStreamUrl
    ? resolveOwnedPlayerSpeedTarget({ref:item.ref,streamUrl:realStreamUrl,isLive:Boolean(channelItem),
        sourceId:channelItem?.sourceId??undefined,channel:channelItem??undefined,streamOptions,selectedServerId:streamOption?.id},activeStream)
    : null
  // Font scale and edge are this real player's temporary decoder controls.
  // Sample routes must never modify the retained dock's cue rendering.
  useLayoutEffect(() => {
    const video = videoRef.current
    if (!video || !speedTarget) return
    const edges = subtitleCueEdges(subStyles.outline,subStyles.color)
    const styles = {
      '--cue-font-size': `${subStyles.fontSizePercent}%`,
      '--cue-font-scale': (subStyles.fontSizePercent/100).toFixed(2),
      '--cue-text-shadow': edges.boxed,
      '--cue-soft-shadow': edges.shadow,
      '--cue-outline-shadow': edges.outline,
    }
    for(const [key,value] of Object.entries(styles))video.style.setProperty(key,value)
    return () => {
      for(const [key,value] of Object.entries(styles))if(video.style.getPropertyValue(key)===value)video.style.removeProperty(key)
    }
  }, [videoRef, speedTarget?.ref, speedTarget?.streamUrl, speedTarget?.sourceId, speedTarget?.selectedServerId, subStyles.fontSizePercent, subStyles.outline, subStyles.color])
  const displayedSpeed = speedTarget && playbackSpeedConfirmed ? playbackSpeed : null
  const feedbackOwner=useMemo(()=>({profileId,location:location.key,ref:item?.ref,realStreamUrl,server:streamOption?.id,admission:store.canWritePlayerCalibration}),
    [profileId,location.key,item?.ref,realStreamUrl,streamOption?.id,store.canWritePlayerCalibration])
  const liveFeedbackOwner=useRef<typeof feedbackOwner|null>(null)
  useLayoutEffect(()=>{liveFeedbackOwner.current=feedbackOwner;return()=>{if(liveFeedbackOwner.current===feedbackOwner)liveFeedbackOwner.current=null}},[feedbackOwner])
  const [latestPlayerFeedback,setLatestPlayerFeedback]=useState<{owner:typeof feedbackOwner;feedback:PlayerActionFeedback}|null>(null)
  const [compactMenuLabel, setCompactMenuLabel] = useState<string | null>(null)
  const onCompactMenuOpenChange = useCallback((label: string, open: boolean) => {
    setCompactMenuLabel(current => open ? label : current === label ? null : current)
  }, [])

  // The requested server changes the ordinary feedback owner. Retain its
  // pending receipt only across that exact route/profile selection transition.
  const serverRouteOwner=useMemo(()=>({profileId,location:location.key,ref:item?.ref,admission:store.canWritePlayerCalibration}),
    [profileId,location.key,item?.ref,store.canWritePlayerCalibration])
  type ServerRequest={owner:typeof serverRouteOwner;targetId:string;targetSourceId:string;targetUrl:string;label:string;
    previousStream:typeof activeStream;previousAttempt:object|undefined;observed:boolean;preferenceIntent:number;channelId:string|null}
  const serverPreferenceIntent=useRef(0)
  const newerPreferenceSaved=useRef<boolean|null>(null)
  const serverRequestRef=useRef<ServerRequest|null>(null)
  const [serverRequest,setServerRequest]=useState<ServerRequest|null>(null)
  useLayoutEffect(()=>{
    const previous=serverRequestRef.current
    if(previous&&previous.owner!==serverRouteOwner){serverRequestRef.current=null;setServerRequest(null)}
  },[serverRouteOwner])
  const pendingServer:PlayerActionFeedback|undefined=serverRequest?.owner===serverRouteOwner&&serverRequest.preferenceIntent===serverPreferenceIntent.current
    ? {scope:'server',message:`Connecting to ${serverRequest.label}. Waiting for decoder confirmation.`,error:false}:undefined
  const [latestServerFeedback,setLatestServerFeedback]=useState<{owner:typeof feedbackOwner;feedback:PlayerActionFeedback}|null>(null)
  const ordinaryFeedback=latestPlayerFeedback?.owner===feedbackOwner?latestPlayerFeedback.feedback:undefined
  const serverFeedback=latestServerFeedback?.owner===feedbackOwner?latestServerFeedback.feedback:undefined
  const onServerSurface=activeDrawer==='servers'||(activeDrawer==='controls'&&overlay.controlCategory==='sources')
  const actionFeedback=onServerSurface ? pendingServer??serverFeedback
    : ordinaryFeedback?.scope!=='server'&&ordinaryFeedback ? ordinaryFeedback
    : activeDrawer==='none' ? pendingServer??serverFeedback : undefined
  const publishPlayerFeedback=useCallback((scope:PlayerActionFeedback['scope'],message:string,error=false)=>{
    if(liveFeedbackOwner.current!==feedbackOwner)return
    if(scope==='server')setLatestServerFeedback({owner:feedbackOwner,feedback:{scope,message,error}})
    else setLatestPlayerFeedback({owner:feedbackOwner,feedback:{scope,message,error}})
    showControls()
    // Notification history records actual outcomes without stacking banners
    // over the controls that own the action and the retry.
    toast(message,{silent:true,level:error?'error':'info'})
  },[feedbackOwner,showControls,toast])
  const hasConfirmedServerDecoder=useCallback((key:string|null)=>Boolean(key&&playbackCtx.telemetryStateCurrent===true&&
    isCalibrationOwnerCurrent(key)&&videoRef.current&&videoRef.current.readyState>=2&&
    ['playing','paused','ended'].includes(playbackState.status)),
    [playbackCtx.telemetryStateCurrent,isCalibrationOwnerCurrent,videoRef,playbackState.status])
  useEffect(()=>{
    const request=serverRequestRef.current
    if(!request||request.owner!==serverRouteOwner||!request.owner.admission()||!entryProfileMatches)return
    const finish=(message:string,error=false)=>{
      if(serverRequestRef.current!==request)return
      serverRequestRef.current=null
      setServerRequest(null)
      publishPlayerFeedback('server',message,error)
    }
    const sameTarget=!!activeStream&&activeStream.ref===request.owner.ref&&activeStream.selectedServerId===request.targetId&&
      activeStream.streamUrl===request.targetUrl&&activeStream.streamOptions?.filter(v=>v.id===request.targetId&&
        v.sourceId===request.targetSourceId&&v.streamUrl===request.targetUrl).length===1
    if(!sameTarget){
      // Selection updates and the pending receipt share the same committed
      // action. A no-op or automatic fallback cannot claim our target played.
      if(request.observed||activeStream!==request.previousStream)finish(`Requested server ${request.label} was not retained. Check the current source.`,true)
      else finish(`Could not select ${request.label}. Current stream unchanged.`,true)
      return
    }
    request.observed=true
    const sameDecoderAddress=request.previousStream?.streamUrl===request.targetUrl
    if(!sameDecoderAddress&&playbackCtx.telemetryOwner===request.previousAttempt)return
    if(playbackCtx.telemetryStateCurrent!==true)return
    if(playbackState.status==='error'||playbackState.status==='unsupported'){
      finish(`Could not connect to ${request.label}. Choose another server or retry.`,true)
      return
    }
    const decoderKey=activeCalibrationKey(activeStream)
    if(!hasConfirmedServerDecoder(decoderKey))return
    const connected=sameDecoderAddress?`Selected ${request.label}; retained the current decoder stream.`:
      `Connected to ${request.label}.${playbackState.status==='paused'?' Playback paused.':playbackState.status==='ended'?' Playback ended.':''}`
    // Keep the existing preferred-server behaviour only after the exact
    // decoder is confirmed. A newer explicit preferred choice wins instead.
    if(request.channelId===null){finish(connected);return}
    if(request.preferenceIntent!==serverPreferenceIntent.current){
      if(newerPreferenceSaved.current===true)finish(connected+' Newer preferred-server choice retained.')
      else finish(connected+(store.userPreferences?.isWriteUnconfirmed?.()?' Newer preferred-server change could not be confirmed. Reload this profile before retrying.':' Newer preferred-server change could not be saved. Last confirmed default retained. Retry that action.'),true)
      return
    }
    const saved=store.setPreferredServer(request.channelId,request.targetId)
    finish(connected+(saved?' Saved as preferred server.':store.userPreferences?.isWriteUnconfirmed?.()?' Preferred server change could not be confirmed. Playback continues. Reload this profile before retrying.':' Preferred server could not be saved. Playback continues. Retry selecting this server.'),!saved)
  },[serverRequest,serverRouteOwner,activeStream,playbackCtx.telemetryOwner,playbackCtx.telemetryStateCurrent,
    playbackCtx.telemetryReady,playbackState.status,isCalibrationOwnerCurrent,videoRef,entryProfileMatches,publishPlayerFeedback,store.setPreferredServer,store.userPreferences,hasConfirmedServerDecoder])
  const choosePlaybackSpeed = (rate:number) => {
    const receipt = speedTarget ? setPlaybackSpeed(rate,speedTarget) : 'unavailable'
    publishPlayerFeedback('speed',receipt === 'applied' ? `Playback speed set to ${rate}x` : receipt === 'unavailable'
      ? 'Playback speed is unavailable until this video is ready.'
      : 'Could not confirm the requested playback speed.',receipt!=='applied')
  }
  const resumeKey = JSON.stringify([intentOwner.current.generation, location.key, store.activeProfile.id, item?.ref, realStreamUrl])
  const selectedPosition = resumeChoice?.key === resumeKey ? resumeChoice.position : null
  const awaitingResumeChoice = !isRestricted && entryProfileMatches && resumeEligible &&
    hasRealStream && Boolean(realStreamUrl) && !ownsExistingStream && prefs.resume === 'ask' && selectedPosition === null
  const chooseResume = (position: number) => {
    if (awaitingResumeChoice) setResumeChoice({ key: resumeKey, position })
  }
  const pos = hasRealStream && !channelItem && contextCurrentTime > 0
    ? Math.floor(contextCurrentTime)
    : savedPos

  const activeSkip = useMemo(() => {
    return evaluateSkip(pos, skipIntervals, false)
  }, [pos, skipIntervals])

  useEffect(() => {
    if (isRestricted) {
      playbackCtx.stopPlayback()
      return
    }
    if (unavailableActiveLesson) playbackCtx.stopPlayback()
    if (!item || !hasRealStream || (isHistoryOwnedVideo && !entryProfileMatches)) return
    // Returning from Guide may only reveal the still-admitted live stream.
    // Never use a stale history entry as authority to open a replacement.
    const intent = location.state as { channelTuneToken?: string; returnToActiveChannel?: string } | null
    if (intent?.returnToActiveChannel) {
      // A recovered mirror can have a different URL from its catalogue
      // member. Only restore presentation of this exact live occurrence.
      if (!channelItem || activeStream?.channel !== channelItem || !activeStream.sourceAdmission?.() ||
          playbackCtx.currentChannelReturn(item.ref, channelItem) !== intent.returnToActiveChannel) return
      setPipMode('fullscreen')
      return () => { setPipMode('docked') }
    }
    const token = intent?.channelTuneToken
    const routeOwner = token === undefined ? undefined : readChannelTuneRoute(token)
    if (token !== undefined && (!routeOwner || routeOwner() !== channelItem)) return
    const channelOwner = channelItem
      ? store.captureChannelTune({ id: channelItem.id, sourceId: channelItem.sourceId })
      : undefined
    if (channelOwner && channelOwner() !== channelItem) return
    if (awaitingResumeChoice) return
    setPipMode('fullscreen')

    if (hasRealStream && realStreamUrl) {
      if (ownsExistingStream) {
        // Reusing the shared decoder still owns the fullscreen presentation.
        // Returning to Guide or Settings releases it back to the same dock.
        return () => { setPipMode('docked') }
      }

      playStream({
        ref: item.ref,
        historyOwner: isHistoryOwnedVideo ? { ref: item.ref, profileId: store.activeProfile.id } : undefined,
        streamUrl: realStreamUrl,
        title: item.title,
        subtitle: channelItem ? (programme?.title ?? undefined) : ('series' in item && item.series ? ('title' in item.series ? item.series.title : item.series.name) : undefined),
        channel: channelItem ?? undefined,
        sourceAdmission: channelOwner && channelItem ? () => channelOwner.retainsStream(channelItem) : undefined,
        sourceAdmissionDiagnostics: channelOwner && channelItem ? () => channelOwner.diagnoseStreamRetention(channelItem) : undefined,
        sourceOwner: channelOwner?.owner ?? null,
        isLive: channelItem !== null,
        duration: metadataDurationSec,
        position: isHistoryOwnedVideo
          ? (resumeEligible ? (selectedPosition ?? (prefs.resume === 'start' ? 0 : savedPos)) : 0)
          : savedPos,
        sourceId: channelItem?.sourceId ?? undefined,
        streamOptions,
        selectedServerId: streamOption?.id,
      })
    }

    return () => {
      setPipMode('docked')
    }
  }, [isRestricted, item?.ref, realStreamUrl, hasRealStream, unavailableActiveLesson, resumeChoice, location.key])

  // Bind saved calibration to exact stable provider/title/variant identity, never URL.
  const offsetKey = !item ? null : hasRealStream
    ? activeCalibrationKey({ref: item.ref, streamUrl: realStreamUrl ?? '', isLive: Boolean(channelItem),
        sourceId: channelItem?.sourceId ?? undefined, channel: channelItem ?? undefined,
        streamOptions, selectedServerId: streamOption?.id})
    : calibrationOwnerKey(['sample', item.ref, null, null, null])
  const sharedCalibrationMatches = ownsExistingStream && entryProfileMatches && !!offsetKey &&
    activeCalibrationKey(activeStream) === offsetKey
  const audioDelayMs = hasRealStream ? (sharedCalibrationMatches ? sharedAudioDelayMs : 0) : sampleAudioDelayMs
  const subDelaySecs = hasRealStream ? (sharedCalibrationMatches ? sharedSubDelaySecs : 0) : sampleSubDelaySecs
  const setAudioDelayMs = hasRealStream ? setSharedAudioDelayMs : setSampleAudioDelayMs
  const setSubDelaySecs = hasRealStream ? setSharedSubDelaySecs : setSampleSubDelaySecs
  const delayCapability = !hasRealStream ? 'Sample only; no decoder delay applied.' :
    sharedCalibrationMatches && appliedAudioDelayMs !== null ? `Audio graph reports ${appliedAudioDelayMs} ms applied.` :
    audioDelayMs === 0 ? 'No extra audio delay configured; current graph not confirmed.' :
    'Audio delay configured; current decoder application is not confirmed.'
  const offsetOwner = useMemo(() => ({ profileId, offsetKey, generation: intentOwner.current.generation,
    admission: store.canWritePlayerCalibration, channelRef: item?.ref, realStreamUrl }),
    [profileId, offsetKey, location.key, store.canWritePlayerCalibration, item?.ref, realStreamUrl])
  const currentOffsetOwner = useRef<typeof offsetOwner | null>(null)
  const offsetActionCurrent = () => currentOffsetOwner.current === offsetOwner &&
    Boolean(offsetOwner.offsetKey && !isRestricted && entryProfileMatches && offsetOwner.admission() &&
      (hasRealStream ? ownsExistingStream && activeCalibrationKey(activeStream) === offsetKey && isCalibrationOwnerCurrent(offsetKey!) : true))
  const [offsetReadIssue, setOffsetReadIssue] = useState(false)
  const [offsetNotice, setOffsetNotice] = useState('')
  const restoreOffsets = useCallback(() => {
    const saved = offsetKey && offsetOwner.admission() ? readCalibration(localStorage, profileId) : null
    const found = saved && offsetKey ? saved.document.offsets[offsetKey] : undefined
    // Real calibration is restored only by the shared current decoder owner.
    // Re-entering fullscreen must preserve a session-only docked calibration.
    if (!hasRealStream) {
      setAudioDelayMs(found?.audioDelayMs ?? 0)
      setSubDelaySecs(found?.subDelaySecs ?? 0)
    }
    setRememberOffsets(Boolean(found))
    setOffsetReadIssue(!saved)
    let legacy = false
    try { legacy = Boolean(saved && saved.raw === null && profileId === 'default' && localStorage.getItem('kinora.stream_offsets.v1') !== null) } catch {}
    setOffsetNotice(!saved ? 'Saved calibration unavailable. Check storage and retry.' :
      legacy ? 'Older calibration could not be assigned to this exact source. Recalibrate to save it; original records were kept.' : '')
  }, [offsetOwner, offsetKey, profileId, hasRealStream, setAudioDelayMs, setSubDelaySecs])
  useLayoutEffect(() => {
    currentOffsetOwner.current = offsetOwner
    restoreOffsets()
    return () => { if (currentOffsetOwner.current === offsetOwner) currentOffsetOwner.current = null }
  }, [offsetOwner, restoreOffsets])
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === null || event.key === calibrationStorageKey(profileId))) restoreOffsets()
    }
    const restored = (event: Event) => {
      if ((event as CustomEvent<{profileId:string}>).detail?.profileId === profileId) restoreOffsets()
    }
    window.addEventListener('storage', changed)
    window.addEventListener(CALIBRATION_RESTORED_EVENT, restored)
    return () => {
      window.removeEventListener('storage', changed)
      window.removeEventListener(CALIBRATION_RESTORED_EVENT, restored)
    }
  }, [profileId, restoreOffsets])
  const saveOffsets = (audioMs: number, subSecs: number, remember: boolean): boolean => {
    if (!offsetActionCurrent() || !isCalibration({audioDelayMs: audioMs, subDelaySecs: subSecs})) return false
    if (offsetReadIssue && remember) {
      publishPlayerFeedback('calibration','Saved calibration unavailable. Check storage and retry.',true)
      return false
    }
    // Ordinary session-only adjustments never write/read-delete saved settings.
    // A requested toggle or modification to a remembered setting requires readback.
    if (remember || rememberOffsets) {
      const saved = writeCalibration(localStorage, profileId, offsetKey!, remember
        ? { audioDelayMs: audioMs, subDelaySecs: subSecs } : null, offsetActionCurrent)
      if (!saved) {
        const notice = 'Could not confirm saving calibration. Displayed calibration is unchanged. Check storage and retry.'
        publishPlayerFeedback('calibration',notice,true)
        return false
      }
    }
    setAudioDelayMs(audioMs)
    setSubDelaySecs(subSecs)
    setRememberOffsets(remember)
    if (!offsetReadIssue) setOffsetNotice('')
    const configuration=!hasRealStream?'Sample only; no decoder delay applied. ':audioMs!==audioDelayMs
      ? `Audio delay configured: ${audioMs} ms. `
      : subSecs!==subDelaySecs ? `Subtitle timing configured: ${Math.round(subSecs*1000)} ms. ` : 'Calibration unchanged for this session. '
    const persistence=remember?'Saved calibration for this item.':rememberOffsets?'Saved calibration forgotten; current session configuration retained.'
      :offsetReadIssue?'Session only; saved calibration unavailable.':'Session only; calibration not saved.'
    publishPlayerFeedback('calibration',configuration+persistence)
    return true
  }

  const diagnosticFeedback=actionFeedback?.scope==='calibration'?actionFeedback:offsetNotice
    ? {scope:'calibration' as const,message:offsetNotice,error:offsetReadIssue}:undefined
  const hubFeedback=actionFeedback??(offsetNotice?{scope:'calibration' as const,message:offsetNotice,error:offsetReadIssue}:undefined)
  const feedbackInHub=activeDrawer==='controls'&&((overlay.controlCategory==='audio'&&actionFeedback?.scope==='calibration'&&isAudioEnhancerEnabled)||
    (overlay.controlCategory==='subtitles'&&(actionFeedback?.scope==='caption'||actionFeedback?.scope==='calibration'))||
    (overlay.controlCategory==='playback'&&actionFeedback?.scope==='speed')||
    (overlay.controlCategory==='sources'&&actionFeedback?.scope==='server'))
  const feedbackInDiagnostics=activeDrawer==='diagnostics'&&actionFeedback?.scope==='calibration'
  const feedbackInServers=activeDrawer==='servers'&&actionFeedback?.scope==='server'
  // A server receipt belongs to its Servers surfaces or the unobstructed dock;
  // never add it to an unrelated caption/calibration drawer.
  const dockFeedback=actionFeedback&&!feedbackInHub&&!feedbackInDiagnostics&&!feedbackInServers&&
    (actionFeedback.scope!=='server'||activeDrawer==='none')?actionFeedback:undefined

  const parsedCuesRef = useRef<ReturnType<typeof parseSubtitleText>>([])

  const showTransientNotice = useCallback((msg: string) => {
    setTransientNotice(msg)
    if (transientNoticeTimerRef.current !== null) {
      window.clearTimeout(transientNoticeTimerRef.current)
    }
    transientNoticeTimerRef.current = window.setTimeout(() => {
      setTransientNotice(null)
      transientNoticeTimerRef.current = null
    }, 1800)
  }, [])

  const cycleAspectRatio = useCallback(() => {
    const ASPECT_MODES: AspectRatioMode[] = ['auto', '16:9', '4:3', 'fill', 'smart-stretch', '21:9']
    const ASPECT_LABELS: Record<AspectRatioMode, string> = {
      auto: 'Auto',
      '16:9': '16:9 Widescreen',
      '4:3': '4:3 Standard',
      fill: 'Fill / Zoom',
      'smart-stretch': 'Smart Stretch',
      '21:9': '21:9 Ultrawide',
    }
    const nextIndex = (ASPECT_MODES.indexOf(aspectRatio) + 1) % ASPECT_MODES.length
    const nextMode = ASPECT_MODES[nextIndex] || 'auto'
    setAspectRatio(nextMode)
    showTransientNotice(`Aspect Ratio: ${ASPECT_LABELS[nextMode]}`)
  }, [aspectRatio, setAspectRatio, showTransientNotice])

  const toggleAudioEnhancement = useCallback(() => {
    const nextActive = !dialogueBoost
    setDialogueBoost(nextActive)
    setNightMode(nextActive)
    showTransientNotice(nextActive ? 'Audio: Dialogue Boost & Night Mode ON' : 'Audio: Standard Stereo')
  }, [dialogueBoost, setDialogueBoost, setNightMode, showTransientNotice])

  const unavailable = fromPlaylist && channelItem && streamOption?.streamUrl === null
    ? unavailableReason(store.playlists.find((s) => s.id === streamOption.sourceId)) ?? 'This channel cannot play yet.'
    : null

  const applyingSyncRef = useRef(false)
  const lastBroadcastSyncStatusRef = useRef<string | null>(null)
  const syncOwner = isSyncPlayEnabled ? recordingProfiles.getProfileOwnershipSnapshot() : null
  const syncMedia = syncOwner?.profileId === profileId && entryProfileMatches && ownsExistingStream && !isRestricted
    ? item?.ref : undefined
  useLayoutEffect(() => {
    if (!isSyncPlayEnabled) return
    return () => {
      syncPlayManager.leaveRoom()
      lastBroadcastSyncStatusRef.current = null
      applyingSyncRef.current = false
    }
  }, [isSyncPlayEnabled, syncMedia, profileId, syncOwner?.epoch, location.key])
  const ownsSyncMedia = useCallback(() => {
    if (!syncMedia || !recordingProfiles.isProfileOwnershipCurrent() || activeStream?.sourceAdmission?.() === false) return false
    const now = recordingProfiles.getProfileOwnershipSnapshot()
    return now?.profileId === profileId && now.epoch === syncOwner?.epoch
  }, [syncMedia, profileId, syncOwner?.epoch, recordingProfiles, activeStream])
  const pairedControls = usePairedPlayback(
    syncMedia && syncOwner && !store.isKidsMode && !channelItem && !activeStream?.isLive &&
    activeStream?.historyOwner?.ref === syncMedia && activeStream.historyOwner.profileId === profileId &&
    playbackCtx.telemetryOwner && (item?.kind === 'movie' || item?.kind === 'episode') ? {
      mediaRef: syncMedia, streamUrl: activeStream.streamUrl, stream: activeStream, attempt: playbackCtx.telemetryOwner,
      serverEdition: () => mediaServerManager.pairedEdition(playbackCtx.mediaServerSourceEvidence),
      route: location.key, profile: profileId, profileEpoch: syncOwner.epoch, videoRef,
      admitted: () => ownsSyncMedia() && playbackCtx.telemetryReady === true &&
        playbackCtx.telemetryStateCurrent === true && canSeek && abLoop.b === null,
      play: playbackCtx.play, pause: playbackCtx.pause, seek: contextSeek,
    } : null,
  )
  const ownsSyncRoom = useCallback(() => (
    ownsSyncMedia() && syncPlayManager.getRoom()?.mediaRef === syncMedia
  ), [ownsSyncMedia, syncMedia])

  const seek = useCallback((to: number) => {
    if (!canSeek || !videoRef.current?.seekable.length) return
    const target = Math.min(durationSec - 1, Math.max(0, to))
    contextSeek(target)
    if (!applyingSyncRef.current && isSyncPlayEnabled && ownsSyncRoom()) {
      const stateStr = playback.state.status === 'playing' ? 'playing' : 'paused'
      syncPlayManager.sendAction('SEEK', target, stateStr)
    }
  }, [canSeek, durationSec, contextSeek, isSyncPlayEnabled, ownsSyncRoom, playback.state.status, videoRef])

  const seekRef = useRef(seek)
  seekRef.current = seek
  const posRef = useRef(pos)
  posRef.current = pos
  const playbackStatusRef = useRef(playback.state.status)
  playbackStatusRef.current = playback.state.status

  useEffect(() => {
    if (!isSyncPlayEnabled) return
    const unsub = syncPlayManager.onAction((action) => {
      if (!ownsSyncRoom() || action.mediaRef !== syncMedia) return
      if (action.type !== 'PLAY' && action.type !== 'PAUSE' && action.type !== 'SEEK') return
      applyingSyncRef.current = true
      const drift = calculateClockDrift(
        posRef.current,
        action.positionSec,
        action.playbackState,
        action.timestamp,
      )
      if (drift.needsSeek && Number.isFinite(drift.targetSeekSec)) {
        seekRef.current(drift.targetSeekSec)
      }
      if (action.playbackState === 'playing' && playbackStatusRef.current !== 'playing') {
        playbackCtx.play()
      } else if (action.playbackState === 'paused' && playbackStatusRef.current === 'playing') {
        playbackCtx.pause()
      }
      window.setTimeout(() => {
        applyingSyncRef.current = false
      }, 150)
    })
    return unsub
  }, [isSyncPlayEnabled, playbackCtx, ownsSyncRoom, syncMedia])

  useEffect(() => {
    if (!isSyncPlayEnabled || !ownsSyncRoom() || applyingSyncRef.current) return
    const status = playback.state.status
    if (status !== 'playing' && status !== 'paused') return
    if (lastBroadcastSyncStatusRef.current === status) return
    lastBroadcastSyncStatusRef.current = status
    syncPlayManager.sendAction(status === 'playing' ? 'PLAY' : 'PAUSE', posRef.current, status)
  }, [isSyncPlayEnabled, playback.state.status, ownsSyncRoom])

  // Channel recall history recording
  useEffect(() => {
    if (channelItem?.id) {
      recallHistoryRef.current = recordChannelTune(channelItem.id, recallHistoryRef.current)
    }
  }, [channelItem?.id])

  const recallPreviousChannel = useCallback(() => {
    const prevId = getPreviousChannelId(recallHistoryRef.current, channelItem?.id)
    if (prevId) {
      const prevCh = store.findChannel(prevId)
      if (prevCh) {
        toast(`Recalled: ${prevCh.cleanName || cleanChannelTitle(prevCh.name)}`)
        dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
        navigate(`/watch/${encodeURIComponent(channelRef(prevCh.id))}`)
      }
    } else {
      toast('No previous channel in memory')
    }
  }, [channelItem?.id, store, navigate, toast])

  useEffect(() => {
    const onRecallEvent = () => recallPreviousChannel()
    window.addEventListener('kinora:recall-channel', onRecallEvent)
    return () => {
      window.removeEventListener('kinora:recall-channel', onRecallEvent)
    }
  }, [recallPreviousChannel])

  const takeScreenshot = async () => {
    const video = videoRef.current
    const owner = feedbackOwner
    const isCurrentOwner = () => liveFeedbackOwner.current === owner &&
      !intentOwner.current.invalidated && entryProfileMatches && !isRestricted
    if (!video || !isCurrentOwner()) return
    try {
      setShutterFlash(true)
      window.setTimeout(() => setShutterFlash(false), 200)

      const result = await captureVideoFrame(video)
      if (!isCurrentOwner()) return
      const itemTitle = channelItem?.name || (item && 'title' in item ? (item as any).title : 'Stream')
      const filename = generateScreenshotFilename(itemTitle, pos)

      const copied = await copyFrameToClipboard(result.blob)
      if (!isCurrentOwner()) return
      if (copied) {
        toast(`Frame copied to clipboard (${result.width}x${result.height})`)
      } else {
        downloadFrame(result.blob, filename)
        toast(`Snapshot download requested: ${filename}`)
      }
    } catch {
      if (isCurrentOwner()) toast('Could not capture frame from video')
    }
  }

  const timerOwner = item ? JSON.stringify([profileId, item.ref]) : null
  const { timer: sleepTimer, arm: armSleepTimer, cancel: cancelSleepTimer } = useVideoSleepTimer(timerOwner, () => {
    const video = videoRef.current
    if (!hasRealStream || !item || activeStream?.ref !== item.ref || !video?.isConnected || video.paused || video.ended) return
    video.pause()
    if (video.paused) toast('Sleep timer: Playback stopped')
  })
  const sleepTimerMinutes = sleepTimer?.minutes ?? null
  const sleepTimerRemaining = sleepTimer?.seconds ?? null
  const sleepTimerMode = sleepTimer?.mode ?? null
  const sleepGain = sleepTimerRemaining !== null && sleepTimerRemaining <= 30
    ? Math.max(0.05, sleepTimerRemaining / 30) : 1
  const turnOffSleepTimer = () => {
    if (cancelSleepTimer()) toast('Sleep timer turned off')
  }
  const selectSleepPreset = (minutes: number | null) => {
    if (minutes === null) turnOffSleepTimer()
    else if (armSleepTimer(minutes * 60, minutes, 'minutes')) toast(`Sleep timer set for ${minutes} minutes`)
  }
  const currentProgrammeSleepTarget = (at: number) => {
    if (!channelItem || channelItem.sourceId === null || !hasRealStream || !activeStream?.isLive ||
        activeStream.ref !== item?.ref || !playbackReady || !hasTimeshiftWindow || isTimeshiftDelayed ||
        store.guideWindowReadiness(startOfDay(at), channelItem) !== 'ready') return null
    return programmeSleepTarget(store.programmeAt(channelItem, at), at)
  }
  const programmeSleep = currentProgrammeSleepTarget(now)
  const programmeSleepSelected = sleepTimerMode === 'programme' && sleepTimer?.programmeKey === programmeSleep?.key
  const startProgrammeSleepTimer = () => {
    const current = currentProgrammeSleepTarget(Date.now())
    if (!current || current.key !== programmeSleep?.key) {
      toast('The programme end changed. Check the current listing before setting the timer.')
      return
    }
    if (armSleepTimer(current.remaining, Math.ceil(current.remaining / 60), 'programme', current.key)) {
      toast(`Sleep timer: Stopping after "${current.title}"`)
    }
  }

  const inactivityOwner = item?.ref
  const inactivityPlaybackActive = Boolean(inactivityOwner && hasRealStream && playback.ready && playback.state.status === 'playing')
  const pauseAfterInactivity = useEffectEvent(() => {
    if (!inactivityPlaybackActive) return
    playback.togglePlay()
    toast('Playback paused due to inactivity')
  })

  // Tie the timer to a playing media owner, not to each decoder position update.
  useEffect(() => {
    if (!inactivityPlaybackActive) {
      setInactivityPromptOpen(false)
      return
    }
    const guard = new InactivityGuard({
      inactivityThresholdMs: 3 * 60 * 60 * 1000,
      promptGracePeriodMs: 60 * 1000,
      onTimeout: pauseAfterInactivity,
    })
    inactivityGuardRef.current = guard

    const unsubscribe = guard.subscribe((state, countdownSecs) => {
      setInactivityPromptOpen(state === 'prompting')
      setInactivityCountdown(countdownSecs)
    })

    guard.start()

    const onUserAction = () => {
      guard.recordActivity()
    }

    window.addEventListener('keydown', onUserAction)
    window.addEventListener('mousemove', onUserAction)
    window.addEventListener('pointerdown', onUserAction)

    return () => {
      window.removeEventListener('keydown', onUserAction)
      window.removeEventListener('mousemove', onUserAction)
      window.removeEventListener('pointerdown', onUserAction)
      guard.stop()
      unsubscribe()
      inactivityGuardRef.current = null
    }
  }, [inactivityOwner, inactivityPlaybackActive])

  // Delegate Web Audio processing to PlaybackProvider (lazily attached and kept alive across PiP)
  useEffect(() => {
    if (!ownsExistingStream || !hasRealStream || !entryProfileMatches || isRestricted) return
    playbackCtx.setAudioEnhancerSettings({
      dialogueBoost,
      nightMode,
      volumeBoost: volumeBoost * sleepGain,
      autoLoudness,
      ...eqBands,
    })
  }, [playbackCtx.setAudioEnhancerSettings, dialogueBoost, nightMode, volumeBoost, autoLoudness, eqBands, sleepGain, ownsExistingStream, hasRealStream, entryProfileMatches, isRestricted])

  const restoreSleepGainOnLeave = useEffectEvent(() => {
    if (ownsExistingStream && hasRealStream && entryProfileMatches && !isRestricted && sleepGain < 1) {
      const attenuated = volumeBoost * sleepGain
      playbackCtx.setAudioEnhancerSettings((current) =>
        current.volumeBoost === attenuated ? { ...current, volumeBoost } : current)
    }
  })
  useEffect(() => () => restoreSleepGainOnLeave(), [])

  const setPlayerFullscreen = async (enabled: boolean) => {
    try {
      if (isTauri()) await getCurrentWindow().setFullscreen(enabled)
      else if (enabled) {
        const request = document.documentElement?.requestFullscreen?.() ?? shell.current?.requestFullscreen?.()
        if (!request) throw new Error('Fullscreen unavailable')
        await request
      } else if (document.fullscreenElement) await document.exitFullscreen()
      setFullscreen(enabled)
    } catch {
      toast('Full screen is not available in this window')
    }
  }

  const toggleFullscreen = () => {
    if (isTauri()) {
      void getCurrentWindow().isFullscreen().then((active) => setPlayerFullscreen(!active)).catch(() => toast('Full screen is not available in this window'))
    } else {
      void setPlayerFullscreen(!document.fullscreenElement)
    }
  }

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    const onEnter = () => setPip(true)
    const onLeave = () => setPip(false)
    el.addEventListener('enterpictureinpicture', onEnter)
    el.addEventListener('leavepictureinpicture', onLeave)
    return () => {
      el.removeEventListener('enterpictureinpicture', onEnter)
      el.removeEventListener('leavepictureinpicture', onLeave)
    }
  }, [hasRealStream])

  const togglePip = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else if (videoRef.current && 'requestPictureInPicture' in videoRef.current) {
        await videoRef.current.requestPictureInPicture()
      } else {
        throw new Error('Native Picture-in-Picture unavailable')
      }
    } catch {
      setPipMode('docked')
      leave()
      toast('Minimised to floating dock')
    }
  }

  // The shared video element survives navigation, so its identity alone is insufficient.
  const externalSubtitleScope = JSON.stringify([profileId, item?.ref ?? null])
  const [placedCaption, setPlacedCaption] = useState<{scope:string; value:SubtitlePlacement} | null>(null)
  const subtitlePlacement = placedCaption?.scope === externalSubtitleScope ? placedCaption.value : 'auto'
  const subtitlePlacementRef = useRef<SubtitlePlacement>(subtitlePlacement)
  subtitlePlacementRef.current = subtitlePlacement
  const liveExternalSubtitleScope = useRef<string | null>(null)
  const localSubtitleDelayRef = useRef(subDelaySecs)
  const activeCaptionMediaRef = useRef(activeStream?.ref)
  const localSubtitleRequest = useRef<{ scope: string; mediaRef: string; video: HTMLVideoElement; automaticKey?: string } | null>(null)
  const localSubtitlePickerScope = useRef<string | null>(null)
  const skipAutomaticSidecarScope = useRef<string | null>(null)

  const hasOwnedExternalSubtitle = !externalSubRetiredRef.current && externalSubTitle !== null && !!item?.ref && activeStream?.ref === item.ref &&
    liveExternalSubtitleScope.current === externalSubtitleScope && externalSubTrackRef.current?.isConnected === true &&
    externalSubTrackRef.current.parentElement === videoRef.current
  const visibleExternalSubtitleTrack = hasOwnedExternalSubtitle ? externalSubTrackRef.current : null
  const canSyncSubtitleTiming = hasOwnedExternalSubtitle && parsedCuesRef.current.length > 0
  // Keep the playback engine IDs unchanged for keyboard/remote toggles. Only the
  // source inventory excludes the exact external track already shown separately.
  const streamCaptionTracks = playback.tracks.subtitles.filter(track => !track.playerOwnedExternal)
  const applyParsedCaptionView = useCallback((offset: number, placement: SubtitlePlacement) => {
    const track = externalSubTrackRef.current
    if (externalSubRetiredRef.current || !track?.isConnected || track.parentElement !== videoRef.current ||
        liveExternalSubtitleScope.current !== externalSubtitleScope || activeStream?.ref !== item?.ref ||
        parsedCuesRef.current.length === 0) {
      return false
    }
    const nextBlobUrl = cuesToVttBlobUrl(parsedCuesRef.current, offset, placement)
    if (externalSubBlobUrlRef.current) URL.revokeObjectURL(externalSubBlobUrlRef.current)
    externalSubBlobUrlRef.current = nextBlobUrl
    // Timing rebuilds the VTT. Keep pending completions fenced to the exact
    // newly selected track and apply the same placement to its new cue objects.
    track.addEventListener('load', () => {
      if (externalSubTrackRef.current === track && track.src === nextBlobUrl) {
        placeParsedSubtitleCues(track.track, placement)
      }
    }, { once: true })
    track.src = nextBlobUrl
    localSubtitleDelayRef.current = offset
    return true
  }, [activeStream?.ref, externalSubtitleScope, item?.ref, videoRef])

  const updateSubtitleSync = useCallback((next: number, remember = rememberOffsets) => {
    if (!offsetActionCurrent()) return
    const clamped = Math.max(-10, Math.min(10, Math.round(next * 1000) / 1000))
    if (!applyParsedCaptionView(clamped, subtitlePlacementRef.current)) {
      publishPlayerFeedback('calibration','Subtitle timing requires a loaded .srt or .vtt file.',true)
      return
    }
    if (!saveOffsets(audioDelayMs, clamped, remember)) {
      applyParsedCaptionView(subDelaySecs, subtitlePlacementRef.current)
      return
    }

  }, [applyParsedCaptionView, audioDelayMs, subDelaySecs, rememberOffsets, saveOffsets, publishPlayerFeedback])
  const changeSubtitlePlacement = (value: SubtitlePlacement) => {
    const track = externalSubTrackRef.current
    if (!canSyncSubtitleTiming || !track?.isConnected || track.parentElement !== videoRef.current ||
        liveExternalSubtitleScope.current !== externalSubtitleScope || !placeParsedSubtitleCues(track.track, value)) return
    subtitlePlacementRef.current = value
    setPlacedCaption({scope: externalSubtitleScope, value})
  }
  const nudgeSubtitleSync = useCallback((deltaSec: number) => {
    updateSubtitleSync(subDelaySecs + deltaSec)
  }, [subDelaySecs, updateSubtitleSync])

  const clearExternalSubtitleTrack = useCallback((retiring = false) => {
    const clearedOwner = liveFeedbackOwner.current
    localSubtitleRequest.current = null
    if (retiring) externalSubRetiredRef.current = true
    const previous = externalSubTrackRef.current
    if (previous) {
      const ownerVideo = externalSubVideoRef.current
      // Keep the exact object and its URL on refusal: no replacement may
      // orphan the element or revoke cues that are still attached.
      let alreadyDetached = false
      try {
        alreadyDetached = !previous.isConnected && previous.parentNode === null && previous.track.mode === 'disabled'
      } catch {
        // Keep exact ownership; the helper can still retire the attached
        // element independently of a failed mode read.
      }
      if (!alreadyDetached && (!ownerVideo || !detachOwnedSubtitleElement(previous, ownerVideo, retiring || externalSubRetiredRef.current))) return false
      externalSubTrackRef.current = null
      externalSubVideoRef.current = null
    }
    externalSubRetiredRef.current = false
    if (externalSubBlobUrlRef.current) {
      URL.revokeObjectURL(externalSubBlobUrlRef.current)
      externalSubBlobUrlRef.current = null
    }
    parsedCuesRef.current = []
    setExternalSubTitle(null)
    setExternalSubFileName(null)
    // Retire the previous caption outcome, including silent replacement or
    // explicit track selection. Preserve feedback from other action scopes.
    setLatestPlayerFeedback(current => clearedOwner && current?.owner === clearedOwner && current.feedback.scope === 'caption' ? null : current)
    return true
  }, [])

  const removeOwnedExternalSubtitle = () => {
    const track = visibleExternalSubtitleTrack
    const video = videoRef.current
    // Bind the button to the exact element represented by that render.
    // A retired callback, even from the same media after a replacement or
    // profile A -> B -> A, cannot clear the newer caption.
    if (!track || !video || externalSubTrackRef.current !== track ||
        liveFeedbackOwner.current !== feedbackOwner || intentOwner.current.invalidated ||
        !entryProfileMatches || isRestricted ||
        liveExternalSubtitleScope.current !== externalSubtitleScope ||
        activeCaptionMediaRef.current !== item?.ref || !item?.ref || !track.isConnected ||
        track.parentElement !== video) return false
    if (!detachOwnedSubtitleElement(track, video)) {
      publishPlayerFeedback('caption', 'Could not confirm removing the external caption. Check the current captions and retry.', true)
      return false
    }
    // Removing the current file must not make a default sidecar replace it.
    // Do not clear an existing stream track or change captions for other items.
    skipAutomaticSidecarScope.current = externalSubtitleScope
    externalSubTrackRef.current = null // Already verified detached.
    externalSubVideoRef.current = null
    clearExternalSubtitleTrack()
    publishPlayerFeedback('caption', 'External caption removed from this video.')
    return true
  }
  const clearCaptionForStreamSelection = () => {
    if (liveFeedbackOwner.current !== feedbackOwner || intentOwner.current.invalidated || !entryProfileMatches || isRestricted) return false
    if (visibleExternalSubtitleTrack) return removeOwnedExternalSubtitle()
    // There may still be a pending file/sidecar read. Cancel it without
    // claiming that a caption was removed or the stream track is applied.
    if (externalSubTrackRef.current && !externalSubRetiredRef.current) return false
    if (!clearExternalSubtitleTrack()) {
      publishPlayerFeedback('caption','Could not confirm clearing previous captions. Check the current captions and retry.',true)
      return false
    }
    return true
  }

  // Invalidate pending local work in the same commit that changes the owner.
  // Do not reset captions for a fallback attempt of the same profile and media.
  useLayoutEffect(() => {
    liveExternalSubtitleScope.current = externalSubtitleScope
    setPlacedCaption(current => current?.scope === externalSubtitleScope ? current : null)
    return () => {
      liveExternalSubtitleScope.current = null
      skipAutomaticSidecarScope.current = null
      localSubtitlePickerScope.current = null
      clearExternalSubtitleTrack(true)
    }
  }, [externalSubtitleScope, clearExternalSubtitleTrack])
  useLayoutEffect(() => {
    // The same title can keep its explicitly loaded caption across server
    // changes, but the timing must follow the newly restored calibration.
    if (localSubtitleDelayRef.current !== subDelaySecs) {
      const ownedTrack = !externalSubRetiredRef.current && externalSubTrackRef.current?.isConnected && liveExternalSubtitleScope.current === externalSubtitleScope
      if (!ownedTrack || (offsetKey && isCalibrationOwnerCurrent(offsetKey))) {
        if (ownedTrack) applyParsedCaptionView(subDelaySecs, subtitlePlacementRef.current)
        localSubtitleDelayRef.current = subDelaySecs
      }
    }
    activeCaptionMediaRef.current = activeStream?.ref
  }, [subDelaySecs, activeStream?.ref, applyParsedCaptionView, externalSubtitleScope, offsetKey, isCalibrationOwnerCurrent])

  const startLocalSubtitleRead = useCallback((automaticKey?: string) => {
    const video = videoRef.current
    const mediaRef = item?.ref
    if (!video || !mediaRef || activeCaptionMediaRef.current !== mediaRef || liveExternalSubtitleScope.current !== externalSubtitleScope) return null
    const pending = localSubtitleRequest.current
    if (automaticKey && pending?.scope === externalSubtitleScope && pending.video === video &&
        (!pending.automaticKey || pending.automaticKey === automaticKey)) return null
    const request = { scope: externalSubtitleScope, mediaRef, video, automaticKey }
    localSubtitleRequest.current = request
    return request
  }, [externalSubtitleScope, item?.ref, videoRef])

  const ownsLocalSubtitleRead = useCallback((request: NonNullable<typeof localSubtitleRequest.current>) =>
    localSubtitleRequest.current === request &&
    liveExternalSubtitleScope.current === request.scope && activeCaptionMediaRef.current === request.mediaRef &&
    videoRef.current === request.video, [videoRef])

  const handleLoadSubtitleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    const pickerScope = localSubtitlePickerScope.current
    localSubtitlePickerScope.current = null
    if (!file || pickerScope !== externalSubtitleScope || !item || activeStream?.ref !== item.ref) return
    const request = startLocalSubtitleRead()
    if (!request) return
    const reader = new FileReader()
    reader.onerror = () => {
      if (!ownsLocalSubtitleRead(request)) return
      localSubtitleRequest.current = null
      publishPlayerFeedback('caption','Could not read the selected subtitle file',true)
    }
    reader.onload = (event) => {
      if (!ownsLocalSubtitleRead(request)) return
      const text = event.target?.result
      const cues = typeof text === 'string' ? parseSubtitleText(text) : []
      if (cues.length === 0) {
        localSubtitleRequest.current = null
        publishPlayerFeedback('caption','No subtitle cues found in file',true)
        return
      }
      if (!clearExternalSubtitleTrack()) {
        publishPlayerFeedback('caption','Could not replace the external caption. Check the current captions and retry.',true)
        return
      }
      parsedCuesRef.current = cues
      const blobUrl = cuesToVttBlobUrl(cues, localSubtitleDelayRef.current, subtitlePlacementRef.current)
      externalSubBlobUrlRef.current = blobUrl
      const track = document.createElement('track')
      track.kind = 'subtitles'
      track.label = file.name.replace(/\.[^/.]+$/, '')
      track.srclang = 'en'
      track.src = blobUrl
      track.default = true
      registerPlayerExternalSubtitle(track.track)
      request.video.appendChild(track)
      externalSubTrackRef.current = track
      externalSubVideoRef.current = request.video
      setExternalSubTitle(track.label)
      setExternalSubFileName(file.name)
      const showing = showOwnedSubtitleElement(track, request.video)
      if (showing) {
        store.setPref('subtitles', true)
        publishPlayerFeedback('caption',`Loaded subtitles: ${track.label}`)
      } else {
        // Keep the exact attachment removable/retryable even on a refusal.
        publishPlayerFeedback('caption', 'Could not activate the selected subtitle file. Remove it or retry.', true)
      }
    }
    reader.readAsText(file)
  }

  const handleApplyExternalSubtitle = useCallback((blobUrl: string, trackLabel: string, silent = false) => {
    const video = videoRef.current
    if (!video || liveFeedbackOwner.current !== feedbackOwner || !entryProfileMatches || isRestricted || !clearExternalSubtitleTrack()) {
      if (!silent) publishPlayerFeedback('caption','Could not replace the external caption. Check the current captions and retry.',true)
      return false
    }
    if (blobUrl.startsWith('blob:')) {
      externalSubBlobUrlRef.current = blobUrl
    }
    const track = document.createElement('track')
    track.kind = 'subtitles'
    track.label = trackLabel
    track.srclang = 'en'
    track.src = blobUrl
    track.default = true
    registerPlayerExternalSubtitle(track.track)
    video.appendChild(track)
    externalSubTrackRef.current = track
    externalSubVideoRef.current = video
    setExternalSubTitle(trackLabel)
    const showing = showOwnedSubtitleElement(track, video)
    if (showing) {
      store.setPref('subtitles', true)
      if (!silent) publishPlayerFeedback('caption',`Applied subtitles: ${trackLabel}`)
    } else {
      publishPlayerFeedback('caption', 'Could not activate the selected subtitle track. Remove it or retry.', true)
    }
    // Attachment was admitted and is still owned, so the caller must not
    // revoke its URL. Explicit removal or replacement performs that cleanup.
    return true
  }, [clearExternalSubtitleTrack, store, publishPlayerFeedback, videoRef, feedbackOwner, entryProfileMatches, isRestricted])

  const localSubtitles = useMemo(() => {
    if (!item || !('localSubtitles' in item) || !Array.isArray(item.localSubtitles)) return []
    return item.localSubtitles.filter((s) => Boolean(s.url))
  }, [item])

  const activateLocalSidecarSubtitle = useCallback(async (
    sub: { label: string; lang: string | null; url?: string },
    silent = false,
  ) => {
    if (!sub.url || !item?.ref || activeStream?.ref !== item.ref) return
    const request = startLocalSubtitleRead(silent ? sub.url : undefined)
    if (!request) return
    try {
      const res = await fetch(sub.url)
      if (!ownsLocalSubtitleRead(request)) return
      if (!res.ok) {
        if (!silent) publishPlayerFeedback('caption','Could not open the selected subtitle track. Try again.',true)
        return
      }
      const text = await res.text()
      if (!ownsLocalSubtitleRead(request)) return
      const cues = parseSubtitleText(text)
      if (cues.length > 0) {
        const blobUrl = cuesToVttBlobUrl(cues, localSubtitleDelayRef.current, subtitlePlacementRef.current)
        if (handleApplyExternalSubtitle(blobUrl, sub.label, silent)) parsedCuesRef.current = cues
        else URL.revokeObjectURL(blobUrl)
      } else {
        if (!silent) publishPlayerFeedback('caption','No subtitle cues found in the selected track.',true)
      }
    } catch {
      if (!silent && ownsLocalSubtitleRead(request)) publishPlayerFeedback('caption','Could not open the selected subtitle track. Try again.',true)
    } finally {
      if (localSubtitleRequest.current === request) localSubtitleRequest.current = null
    }
  }, [activeStream?.ref, item?.ref, handleApplyExternalSubtitle, ownsLocalSubtitleRead, startLocalSubtitleRead, publishPlayerFeedback])

  useEffect(() => {
    if (!hasRealStream || !prefs.subtitles || localSubtitles.length === 0 || externalSubTitle !== null ||
        skipAutomaticSidecarScope.current === externalSubtitleScope) return
    const prefLang = prefs.subtitleLanguage?.toLowerCase().slice(0, 2) ?? ''
    const match = localSubtitles.find((s) => s.lang && prefLang && s.lang.toLowerCase().startsWith(prefLang))
      ?? localSubtitles[0]
    if (match) {
      void activateLocalSidecarSubtitle(match, true)
    }
  }, [hasRealStream, prefs.subtitles, prefs.subtitleLanguage, localSubtitles, externalSubTitle, externalSubtitleScope, activateLocalSidecarSubtitle])

  // Channel stepping
  const channelList = store.channels

  const stepChannel = useCallback((delta: number) => {
    if (!channelItem) return
    const result = store.channelTuning.step(channelItem.id, delta < 0 ? -1 : 1)
    const resolve = result.status === 'matched' ? store.captureChannelTune({ id: result.channel.id, sourceId: result.channel.sourceId }) : undefined
    const nextChan = resolve?.()
    if (nextChan) {
      dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
      navigate(`/watch/${encodeURIComponent(channelRef(nextChan.id))}`, { state: { channelTuneToken: issueChannelTuneRoute(resolve!) } })
    }
  }, [channelItem, store, navigate])

  // OS Media Session Synchronization (MPRIS / SMTC / macOS Now Playing)
  useEffect(() => {
    if (!item) {
      updateMediaSessionMetadata(null)
      return
    }
    const title = channelItem
      ? (programme?.title || channelItem.name)
      : (item && 'title' in item ? (item as any).title : 'Live Stream')
    const artist = channelItem
      ? channelItem.name
      : (item && 'series' in item && item.series && 'title' in item.series ? (item.series as any).title : 'Kinora')
    const album = channelItem ? 'Live TV' : (item && 'series' in item ? 'Series' : 'Cinema')
    const art = previewArt || ''

    updateMediaSessionMetadata({
      title,
      artist,
      album,
      artwork: art ? [{ src: art }] : [],
    })
  }, [item, channelItem, programme, previewArt])

  useEffect(() => {
    const isPlaying = hasRealStream
      ? playback.state.status === 'playing'
      : !contextMuted
    updateMediaSessionPlaybackState(isPlaying ? 'playing' : 'paused')
  }, [hasRealStream, playback.state.status, contextMuted])

  useEffect(() => {
    if (canSeek && displayedSpeed !== null) {
      updateMediaSessionPositionState(pos, durationSec, displayedSpeed)
    }
  }, [pos, durationSec, displayedSpeed, canSeek])

  useEffect(() => {
    const unbind = registerMediaSessionHandlers({
      onPlay: () => {
        // Hardware Play and Pause are separate intents, not toggle commands. Read the
        // element at dispatch time so repeated actions cannot invert the intended state.
        if (playback.ready && videoRef.current?.paused === true) playback.togglePlay()
      },
      onPause: () => {
        if (playback.ready && videoRef.current?.paused === false) playback.togglePlay()
      },
      onSeekForward: (delta) => {
        seek(pos + delta)
      },
      onSeekBackward: (delta) => {
        seek(pos - delta)
      },
      onSeekTo: (time) => {
        seek(time)
      },
      onPreviousTrack: () => {
        if (channelItem) stepChannel(-1)
      },
      onNextTrack: () => {
        if (channelItem) stepChannel(1)
      },
      onStop: () => {
        leave()
      },
    })
    return unbind
  }, [playback, seek, pos, channelItem, stepChannel, leave])

  // The focused Control Hub owns channel surfing keys until it closes. Its
  // local controls and explicitly chosen tune actions keep their usual input.
  const controlHubOwnsChannelInput = (target: EventTarget | null = document.activeElement) => {
    const focused = target instanceof Node ? target : document.activeElement
    return overlayRef.current.drawer === 'controls' && Boolean(focused && playerDrawerRef.current?.contains(focused))
  }

  // Keyboard navigation
  useEffect(() => {
    if (isRestricted || !item) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      // Never intercept browser/system modifier shortcuts (Ctrl/Cmd + key)
      if (e.ctrlKey || e.metaKey) return
      // A short Player menu is a native dialog; it owns keyboard input.
      if (shell.current?.querySelector('dialog[open] .player-compact-menu')) return
      // Yield keyboard control while full modal overlays are active
      if (awaitingResumeChoice || mosaicOpen || subtitleSearchOpen || syncPlayOpen || inactivityPromptOpen) return
      if (channelItem && !e.altKey && controlHubOwnsChannelInput(e.target) &&
          (e.key === 'PageUp' || e.key === 'PageDown' ||
           (!e.shiftKey && (e.key === '[' || e.key === ']' || e.key.toLowerCase() === 'q')))) {
        e.preventDefault()
        return
      }

      const t = e.target as HTMLElement | null
      if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable)) {
        if (e.key !== 'Escape') return
      }

      // Let focused native controls, especially range inputs, complete their
      // own keydown/change cycle before changing player HUD state. Dispatching
      // SHOW_HUD here can rerender the overlay between Home and ArrowRight and
      // lose the slider's real focus.
      showControls()

      if (e.key === 'Escape') {
        e.preventDefault()
        if (hasOverlayToUnwind(overlayRef.current)) {
          dispatchOverlay({ type: 'UNWIND' })
          return
        }
        if (statsHudOpen) {
          setStatsHudOpen(false)
          return
        }
        if (fullscreen) {
          void setPlayerFullscreen(false)
          return
        }
        leave()
        return
      }

      // Audited conflict-free modifier shortcuts
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault()
        void takeScreenshot()
        return
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault()
        const enteringCinema = overlayRef.current.mode !== 'cinema'
        dispatchOverlay({ type: 'TOGGLE_CINEMA' })
        showTransientNotice(enteringCinema ? 'Cinema Mode (Shift+H to exit)' : 'Standard HUD restored')
        return
      }
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault()
        setActiveDrawer((d) => (d === 'controls' ? 'none' : 'controls'))
        return
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'l' || e.key === 'L')) {
        if (channelItem) {
          e.preventDefault()
          if (!jumpToLiveEdge()) showTransientNotice('Could not jump to live on this stream')
          return
        }
      }

      // Never intercept browser/OS Ctrl or Meta chords inside player single-key handlers
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return
      }

      if (!e.shiftKey && (e.key === 'f' || e.key === 'F')) { toggleFullscreen(); return }
      if (!e.shiftKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault()
        cycleAspectRatio()
        return
      }
      if (!e.shiftKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault()
        toggleAudioEnhancement()
        return
      }
      if (canSeek && (e.key === '.' || e.key === '>')) {
        e.preventDefault()
        const exactTime = videoRef.current?.currentTime ?? pos
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause()
        }
        const step = computeFrameStep(exactTime, durationSec, 1)
        seek(step.newTime)
        showTransientNotice(`Step: +1 Frame (${step.newTime.toFixed(2)}s)`)
        return
      }
      if (canSeek && (e.key === ',' || e.key === '<')) {
        e.preventDefault()
        const exactTime = videoRef.current?.currentTime ?? pos
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause()
        }
        const step = computeFrameStep(exactTime, durationSec, -1)
        seek(step.newTime)
        showTransientNotice(`Step: -1 Frame (${step.newTime.toFixed(2)}s)`)
        return
      }
      if (!e.shiftKey && (e.key === 's' || e.key === 'S')) {
        setActiveDrawer((d) => (d === 'servers' ? 'none' : 'servers'))
        return
      }
      if (e.key === 'i' || e.key === 'I') {
        if (e.shiftKey) {
          e.preventDefault()
          setStatsHudOpen((prev) => !prev)
          return
        }
        e.preventDefault()
        if (channelItem) {
          setActiveDrawer('none')
          setNowNextBarOpen((prev) => !prev)
        } else {
          setActiveDrawer((d) => (d === 'diagnostics' ? 'none' : 'diagnostics'))
        }
        return
      }
      if (e.key === 'd' || e.key === 'D') {
        if (e.shiftKey) {
          e.preventDefault()
          setStatsHudOpen((prev) => !prev)
          return
        }
        setActiveDrawer((d) => (d === 'diagnostics' ? 'none' : 'diagnostics'))
        return
      }
      if (!e.shiftKey && (e.key === 'g' || e.key === 'G' || e.key === 'e' || e.key === 'E')) {
        if (nowNextBarOpen) {
          setNowNextBarOpen(false)
          setActiveDrawer('epg')
        } else {
          setActiveDrawer((d) => (d === 'epg' ? 'none' : 'epg'))
        }
        return
      }

      if (channelItem) {
        if (!e.shiftKey && (e.key === 'q' || e.key === 'Q')) {
          e.preventDefault()
          recallPreviousChannel()
          return
        }
        if (e.shiftKey && (e.key === ']' || e.key === '}')) {
          e.preventDefault()
          nudgeSubtitleSync(0.25)
          return
        }
        if (e.shiftKey && (e.key === '[' || e.key === '{')) {
          e.preventDefault()
          nudgeSubtitleSync(-0.25)
          return
        }
        if (e.key === 'PageUp' || (!e.shiftKey && e.key === ']')) { e.preventDefault(); stepChannel(1); return }
        if (e.key === 'PageDown' || (!e.shiftKey && e.key === '[')) { e.preventDefault(); stepChannel(-1); return }
        if (!e.shiftKey && (e.key === 'v' || e.key === 'V')) {
          e.preventDefault()
          setMosaicOpen((o) => !o)
          return
        }
        if (
          (!e.shiftKey && (e.key === 'z' || e.key === 'Z' || e.key === 'l' || e.key === 'L')) ||
          (e.shiftKey && (e.key === 'c' || e.key === 'C'))
        ) {
          e.preventDefault()
          setActiveDrawer((d) => (d === 'channels' ? 'none' : 'channels'))
          return
        }
      } else {
        if (e.key === ']' || (e.shiftKey && e.key === '}')) {
          e.preventDefault()
          nudgeSubtitleSync(0.25)
          return
        }
        if (e.key === '[' || (e.shiftKey && e.key === '{')) {
          e.preventDefault()
          nudgeSubtitleSync(-0.25)
          return
        }
      }

      if (hasRealStream) {
        if (!e.shiftKey && (e.key === 'm' || e.key === 'M') && playback.ready) playback.toggleMute()
        if (e.key === ' ' && playback.ready && t?.tagName !== 'BUTTON') { e.preventDefault(); playback.togglePlay() }
        if (!e.shiftKey && (e.key === 'c' || e.key === 'C') && playback.tracks.subtitles.length > 0) playback.setSubtitleTrack(playback.tracks.subtitleId >= 0 ? -1 : playback.tracks.subtitles[0]?.id ?? -1)
        if (e.key === 'ArrowLeft' && !nowNextBarOpen) {
          e.preventDefault()
          if (channelItem) seekTimeshift(-10)
          else if (canSeek) seek(pos - 10)
        }
        if (e.key === 'ArrowRight' && !nowNextBarOpen) {
          e.preventDefault()
          if (channelItem) seekTimeshift(10)
          else if (canSeek) seek(pos + 10)
        }
        if (e.key === 'ArrowUp' && playback.ready) { e.preventDefault(); playback.setVolume(Math.min(1, playback.volume + 0.05)) }
        if (e.key === 'ArrowDown' && playback.ready) { e.preventDefault(); playback.setVolume(Math.max(0, playback.volume - 0.05)) }
        return
      }

      if (!e.shiftKey && (e.key === 'm' || e.key === 'M')) setMuted((m) => !m)
      if (!e.shiftKey && (e.key === 'c' || e.key === 'C')) store.setPref('subtitles', !prefs.subtitles)
      if (e.key === 'ArrowLeft' && !nowNextBarOpen && canSeek) { e.preventDefault(); seek(pos - 10) }
      if (e.key === 'ArrowRight' && !nowNextBarOpen && canSeek) { e.preventDefault(); seek(pos + 10) }
      if (e.key === 'ArrowUp') { e.preventDefault(); setVolume((v) => Math.min(100, v + 5)) }
      if (e.key === 'ArrowDown') { e.preventDefault(); setVolume((v) => Math.max(0, v - 5)) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Unified hardware remote & gamepad actions (Firestick, Xbox, PS4/PS5, Nintendo, PC MCE/CEC, custom binds)
  useEffect(() => {
    if (isRestricted || !item) return
    const onInputAction = (ev: Event) => {
      const custom = ev as CustomEvent<{
        action?: string
        source?: string
        rawInput?: string
      }>
      const action = custom.detail?.action
      const source = custom.detail?.source
      if (!action) return
      if (shell.current?.querySelector('dialog[open] .player-compact-menu')) {
        // Let the shared spatial dispatcher own navigation, select and Back;
        // unrelated transport commands must not tune or leave under a menu.
        if (!['up', 'down', 'left', 'right', 'select', 'back'].includes(action)) ev.preventDefault()
        return
      }
      if (awaitingResumeChoice) {
        // The modal owns navigation and activation through the shared dispatcher.
        if (['up', 'down', 'left', 'right', 'select'].includes(action)) return
        if (source === 'keyboard' && custom.detail?.rawInput === 'Escape') return
        ev.preventDefault()
        if (action === 'back') leave()
        return
      }
      if (mosaicOpen || subtitleSearchOpen || syncPlayOpen || inactivityPromptOpen) return
      if (channelItem && controlHubOwnsChannelInput() &&
          (action === 'channelUp' || action === 'channelDown' || action === 'recall')) {
        // Also prevent the global dispatcher from tuning the dock as fallback.
        ev.preventDefault()
        return
      }

      showControls()

      switch (action) {
        case 'back': {
          // Let Player's own keydown handler process raw keyboard Escape to avoid double-handling
          if (source === 'keyboard' && custom.detail?.rawInput === 'Escape') return
          ev.preventDefault()
          if (hasOverlayToUnwind(overlayRef.current)) {
            dispatchOverlay({ type: 'UNWIND' })
            return
          }
          if (statsHudOpen) {
            setStatsHudOpen(false)
            return
          }
          if (fullscreen) {
            void setPlayerFullscreen(false)
            return
          }
          leave()
          return
        }
        case 'stop': {
          ev.preventDefault()
          leave()
          return
        }
        case 'playPause': {
          ev.preventDefault()
          if (hasRealStream && playback.ready) {
            playback.togglePlay()
          }
          return
        }
        case 'seekBack': {
          ev.preventDefault()
          if (channelItem && hasRealStream) seekTimeshift(-10)
          else if (canSeek) seek(pos - 10)
          return
        }
        case 'seekForward': {
          ev.preventDefault()
          if (channelItem && hasRealStream) seekTimeshift(10)
          else if (canSeek) seek(pos + 10)
          return
        }
        case 'volumeUp': {
          ev.preventDefault()
          if (hasRealStream && playback.ready) playback.setVolume(Math.min(1, playback.volume + 0.05))
          else setVolume((v) => Math.min(100, v + 5))
          return
        }
        case 'volumeDown': {
          ev.preventDefault()
          if (hasRealStream && playback.ready) playback.setVolume(Math.max(0, playback.volume - 0.05))
          else setVolume((v) => Math.max(0, v - 5))
          return
        }
        case 'mute': {
          ev.preventDefault()
          if (hasRealStream && playback.ready) playback.toggleMute()
          else setMuted((m) => !m)
          return
        }
        case 'subtitles': {
          ev.preventDefault()
          if (hasRealStream && playback.tracks.subtitles.length > 0) {
            playback.setSubtitleTrack(playback.tracks.subtitleId >= 0 ? -1 : playback.tracks.subtitles[0]?.id ?? -1)
          } else {
            store.setPref('subtitles', !prefs.subtitles)
          }
          return
        }
        case 'fullscreen': {
          ev.preventDefault()
          toggleFullscreen()
          return
        }
        case 'info': {
          ev.preventDefault()
          if (channelItem) {
            setActiveDrawer('none')
            setNowNextBarOpen((prev) => !prev)
          } else {
            setActiveDrawer((d) => (d === 'diagnostics' ? 'none' : 'diagnostics'))
          }
          return
        }
        case 'guide': {
          ev.preventDefault()
          if (nowNextBarOpen) {
            setNowNextBarOpen(false)
            setActiveDrawer('epg')
          } else {
            setActiveDrawer((d) => (d === 'epg' ? 'none' : 'epg'))
          }
          return
        }
        case 'menu':
        case 'channelsDrawer': {
          ev.preventDefault()
          const targetDrawer = channelItem ? 'channels' : 'servers'
          setActiveDrawer((d) => (d === targetDrawer ? 'none' : targetDrawer))
          return
        }
        case 'channelUp': {
          if (channelItem && source !== 'keyboard') {
            ev.preventDefault()
            stepChannel(1)
          }
          return
        }
        case 'channelDown': {
          if (channelItem && source !== 'keyboard') {
            ev.preventDefault()
            stepChannel(-1)
          }
          return
        }
        case 'recall': {
          if (channelItem) {
            ev.preventDefault()
            recallPreviousChannel()
          }
          return
        }
        case 'left': {
          if (source === 'keyboard' || activeDrawer !== 'none' || nowNextBarOpen) return
          ev.preventDefault()
          if (channelItem && hasRealStream) seekTimeshift(-10)
          else if (canSeek) seek(pos - 10)
          return
        }
        case 'right': {
          if (source === 'keyboard' || activeDrawer !== 'none' || nowNextBarOpen) return
          ev.preventDefault()
          if (channelItem && hasRealStream) seekTimeshift(10)
          else if (canSeek) seek(pos + 10)
          return
        }
        case 'up': {
          if (source === 'keyboard' || activeDrawer !== 'none' || nowNextBarOpen) return
          ev.preventDefault()
          if (hasRealStream && playback.ready) playback.setVolume(Math.min(1, playback.volume + 0.05))
          else setVolume((v) => Math.min(100, v + 5))
          return
        }
        case 'down': {
          if (source === 'keyboard' || activeDrawer !== 'none' || nowNextBarOpen) return
          ev.preventDefault()
          if (hasRealStream && playback.ready) playback.setVolume(Math.max(0, playback.volume - 0.05))
          else setVolume((v) => Math.max(0, v - 5))
          return
        }
        case 'select': {
          if (source === 'keyboard' || activeDrawer !== 'none') return
          const active = document.activeElement as HTMLElement | null
          if (!controlsVisible || !active || active === document.body || active.tagName === 'VIDEO') {
            ev.preventDefault()
            if (hasRealStream && playback.ready) playback.togglePlay()
          }
          return
        }
      }
    }
    window.addEventListener('kinora:input-action', onInputAction)
    return () => window.removeEventListener('kinora:input-action', onInputAction)
  })

  // Active schedule for quick EPG (placed before conditional returns to satisfy Rules of Hooks)
  const todaySchedule = useMemo(() => {
    if (!channelItem) return []
    return store.schedule(channelItem, startOfDay(now))
  }, [channelItem, store, now])

  const bufferedPct = useMemo(() => {
    const video = videoRef.current
    if (!video || !durationSec || !video.buffered || video.buffered.length === 0) return 0
    try {
      const end = video.buffered.end(video.buffered.length - 1)
      return Math.max(0, Math.min(100, (end / durationSec) * 100))
    } catch {
      return 0
    }
  }, [durationSec, pos, videoRef])

  const liveProgPct = useMemo(() => {
    if (!channelItem || !programme || programme.stop <= programme.start) return 0
    return Math.max(0, Math.min(100, ((now - programme.start) / (programme.stop - programme.start)) * 100))
  }, [channelItem, programme, now])

  const liveViewerPct = useMemo(() => {
    if (!channelItem || !programme || programme.stop <= programme.start) return 0
    const viewerTs = isTimeshiftDelayed ? now - timeshiftOffsetSecs * 1000 : now
    return Math.max(0, Math.min(liveProgPct, ((viewerTs - programme.start) / (programme.stop - programme.start)) * 100))
  }, [channelItem, programme, now, isTimeshiftDelayed, timeshiftOffsetSecs, liveProgPct])

  if (isRestricted) {
    return (
      <div className="player-restricted-barrier force-dark" style={{ display: 'grid', placeItems: 'center', height: '100vh', background: 'var(--bg)', color: 'var(--text)', padding: '24px' }}>
        <div className="state">
          <div style={{ display: 'grid', placeItems: 'center', marginBottom: '16px', color: 'var(--accent)' }}>
            <Icon name="lock" size={48} />
          </div>
          <h2 className="title-m" style={{ marginBottom: '8px' }}>Restricted in Kids Mode</h2>
          <p>
            <strong>{item?.title ?? 'This content'}</strong> is rated 12A/15/18 or contains mature themes that are blocked under this profile.
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginTop: '16px' }}>
            <button type="button" className="btn btn-secondary" onClick={leave}>
              Back to Safety
            </button>
            <Link to="/settings/profiles" className="btn btn-primary">
              Switch Profile
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (!item) {
    return (
      <div className="page">
        {lessonRoute ? (
          <StateBlock icon="warning" title="Lesson unavailable" action={<Link to="/education" className="btn btn-primary">Back to Education</Link>}>
            {store.isKidsMode ? 'User-added lesson videos are not available on children’s profiles.' : 'This lesson is not enabled in My Sources for this profile.'}
          </StateBlock>
        ) : (
          <StateBlock icon="warning" title="Nothing to play here" action={<Link to="/" className="btn btn-primary">Back to Home</Link>}>
            {staleEpisodeSelection?'The provider’s episode list changed after selection. Open the series again and select the current episode.':'This link does not point to anything in the current catalogue. If it was a playlist channel, its source may have been removed.'}
          </StateBlock>
        )}
      </div>
    )
  }

  const audioTracks: string[] = demoMovie ? demoMovie.audio : savedVideoItem ? [] : ['English stereo', 'English Audio Description']
  const subtitleTracks: string[] = demoMovie ? demoMovie.subtitles : savedVideoItem ? [] : ['English', 'English (SDH)']
  const nextUp = item.kind === 'episode' ? findNextEpisodeFromRef(item.ref) : undefined
  const watched = library.watched.includes(item.ref)
  const heading = item.kind === 'episode' ? (item.series && 'title' in item.series ? item.series.title : item.title)
    : item.kind === 'recording' && recItem ? recItem.title
      : item.title
  const sub = item.kind === 'episode' ? `${episodeCode(item.item)} · ${item.item.title}`
    : item.kind === 'channel' ? (programme ? `${programme.title} · until ${clock(programme.stop, prefs.timeFormat)}` : categoryLabel(item.item))
      : item.kind === 'recording' && recItem ? `${recItem.channelName} · ${recItem.status === 'failed' ? 'Saved portion' : recItem.status === 'recording' ? 'Recording in progress' : 'DVR Recording'}`
        : item.kind === 'catchup' ? `Catch-up TV · ${item.item.durationMins}m`
          : item.kind === 'movie' && !savedVideoItem && !lessonRoute ? `(${item.item.year})` : item.meta

  const handleSelectServer = (variant: StreamVariant) => {
    if(liveFeedbackOwner.current!==feedbackOwner||!serverRouteOwner.admission()||!entryProfileMatches||isRestricted)return
    const label=variant.name||variant.sourceName||'Server'
    const matching=activeStream?.streamOptions?.filter(option=>option.id===variant.id&&option.sourceId===variant.sourceId&&option.streamUrl===variant.streamUrl)??[]
    if(!variant.streamUrl||!activeStream||activeStream.ref!==item.ref||matching.length!==1||activeStream.streamOptions?.filter(option=>option.id===variant.id).length!==1){
      const previous=serverRequestRef.current
      if(previous){
        serverRequestRef.current=null
        setServerRequest(null)
        toast(`Previous server switch request to ${previous.label} was superseded in the interface.`,{silent:true,level:'info'})
      }
      publishPlayerFeedback('server',!variant.streamUrl?`${label} has no playable stream address. Current server unchanged.`:
        `Could not select ${label} for the current playback. Current server unchanged.`,true)
      return
    }
    const actualOptions=activeStream.streamOptions?.filter(option=>activeStream.selectedServerId
      ? option.id===activeStream.selectedServerId : option.streamUrl===activeStream.streamUrl)??[]
    if(actualOptions.length===1&&actualOptions[0]?.id===variant.id&&activeStream.streamUrl===variant.streamUrl){
      // Clicking the currently selected row is not a source transition.
      if(serverRequestRef.current?.targetId===variant.id&&serverRequestRef.current.targetUrl===variant.streamUrl)return
      const current=activeCalibrationKey(activeStream)
      if(hasConfirmedServerDecoder(current)){
        const saved=channelItem?store.setPreferredServer(channelItem.id,variant.id):true
        publishPlayerFeedback('server',`${label} is already the selected server.`+(channelItem?
          saved?' Saved as preferred server.':store.userPreferences?.isWriteUnconfirmed?.()?' Preferred server change could not be confirmed. Playback continues. Reload this profile before retrying.':' Preferred server could not be saved. Playback continues. Retry selecting this server.':''),!saved)
      }else publishPlayerFeedback('server',`${label} is already selected. Decoder connection is not confirmed.`)
      return
    }
    const prior=serverRequestRef.current
    if(prior)toast(`Server switch request to ${prior.label} was replaced.`,{silent:true,level:'info'})
    const request:ServerRequest={owner:serverRouteOwner,targetId:variant.id,targetSourceId:variant.sourceId,
      targetUrl:variant.streamUrl,label,previousStream:activeStream,previousAttempt:playbackCtx.telemetryOwner,observed:false,
      preferenceIntent:serverPreferenceIntent.current,channelId:channelItem?.id??null}
    serverRequestRef.current=request
    setLatestServerFeedback(null)
    setServerRequest(request)
    setStreamSelection({ ref: item.ref, id: variant.id })
    selectServer(variant.id)
    showControls()
    toast(`Server switch requested: ${label}.`,{silent:true,level:'info'})
  }

  const handleTestVariant = async (variant: StreamVariant) => {
    setTestingVariantId(variant.id)
    try {
      const res = await testStreamVariant(variant)
      setVariantTestResults((prev) => ({ ...prev, [variant.id]: res }))
    } finally {
      setTestingVariantId(null)
    }
  }

  const handleVideoCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    showControls()
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false
      return
    }
    const target = e.target as HTMLElement | null
    if (target?.closest(INTERACTIVE_PLAYER_SELECTOR)) {
      return
    }
    if (activeDrawer !== 'none') {
      setActiveDrawer('none')
      return
    }
    if (e.detail === 2) {
      const rect = e.currentTarget.getBoundingClientRect()
      const clickX = e.clientX - rect.left
      if (clickX < rect.width * 0.4) {
        if (hasRealStream) {
          seekTimeshift(-10)
        } else if (canSeek) {
          seek(pos - 10)
        }
        setRippleFeedback({ side: 'left', text: '-10s' })
        if (rippleTimer.current) window.clearTimeout(rippleTimer.current)
        rippleTimer.current = window.setTimeout(() => setRippleFeedback(null), 800)
      } else if (clickX > rect.width * 0.6) {
        if (hasRealStream) {
          seekTimeshift(10)
        } else if (canSeek) {
          seek(pos + 10)
        }
        setRippleFeedback({ side: 'right', text: '+10s' })
        if (rippleTimer.current) window.clearTimeout(rippleTimer.current)
        rippleTimer.current = window.setTimeout(() => setRippleFeedback(null), 800)
      }
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || activeDrawer !== 'none') return
    const target = e.target as HTMLElement | null
    if (target?.closest(INTERACTIVE_PLAYER_SELECTOR)) {
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const curVol = hasRealStream ? playback.volume : (volume / 100)
    const curBright = pictureSettings?.brightness ?? 1.0
    gestureManagerRef.current.onPointerDown(
      { clientX: e.clientX, clientY: e.clientY },
      rect,
      curVol,
      curBright,
      pos
    )
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons === 0) {
      gestureManagerRef.current.onPointerUp()
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const state = gestureManagerRef.current.onPointerMove(
      { clientX: e.clientX, clientY: e.clientY },
      rect
    )
    if (!state) return
    if (state.type === 'seek' && !canSeek) return

    setGestureOsd(state)
    if (gestureOsdTimerRef.current !== null) {
      window.clearTimeout(gestureOsdTimerRef.current)
      gestureOsdTimerRef.current = null
    }

    if (state.type === 'volume') {
      if (hasRealStream) {
        playback.setVolume(state.value)
      } else {
        setVolume(Math.round(state.value * 100))
      }
    } else if (state.type === 'brightness') {
      setPictureSettings({
        ...pictureSettings,
        brightness: state.value,
      })
    }
  }

  const handlePointerUp = () => {
    const { wasGesture } = gestureManagerRef.current.onPointerUp()
    if (wasGesture) {
      suppressNextClickRef.current = true
      if (gestureOsd && gestureOsd.type === 'seek' && canSeek) {
        const target = Math.max(0, Math.min(durationSec, gestureOsd.value))
        seek(target)
      }
      if (gestureOsdTimerRef.current !== null) {
        window.clearTimeout(gestureOsdTimerRef.current)
      }
      gestureOsdTimerRef.current = window.setTimeout(() => {
        setGestureOsd(null)
        gestureOsdTimerRef.current = null
      }, 700)
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) < 2 || inAppPip) return
    const targetEl = e.target as HTMLElement | null
    if (targetEl && targetEl.closest('.menu-pop, .player-drawer, dialog, [aria-modal="true"], input, select, textarea')) {
      return
    }
    // React attaches wheel listeners as passive, so no preventDefault here; the player is a
    // fixed full-viewport surface, so there is nothing behind it to scroll.
    showControls()
    const step = e.deltaY < 0 ? 0.05 : -0.05
    const curVol = hasRealStream ? playback.volume : volume / 100
    const nextVol = Math.max(0, Math.min(1, Math.round((curVol + step) * 100) / 100))
    if (hasRealStream) {
      playback.setVolume(nextVol)
    } else {
      setVolume(Math.round(nextVol * 100))
    }
    const percent = Math.round(nextVol * 100)
    setGestureOsd({
      active: true,
      zone: 'right',
      type: 'volume',
      value: nextVol,
      percent,
      text: `${percent}%`,
    })
    if (gestureOsdTimerRef.current !== null) {
      window.clearTimeout(gestureOsdTimerRef.current)
    }
    gestureOsdTimerRef.current = window.setTimeout(() => {
      setGestureOsd(null)
      gestureOsdTimerRef.current = null
    }, 1500)
  }

  const drawerTabs = (
    <div className="player-drawer-tabs" role="tablist" aria-label="Player context panels">
      <button
        type="button"
        role="tab"
        aria-selected={activeDrawer === 'controls'}
        className={`player-drawer-tab ${activeDrawer === 'controls' ? 'is-active' : ''}`}
        onClick={() => setActiveDrawer('controls')}
      >
        Controls
      </button>
      {channelItem && (
        <button
          type="button"
          role="tab"
          aria-selected={activeDrawer === 'epg'}
          className={`player-drawer-tab ${activeDrawer === 'epg' ? 'is-active' : ''}`}
          onClick={() => setActiveDrawer('epg')}
        >
          Guide
        </button>
      )}
      {channelItem && (
        <button
          type="button"
          role="tab"
          aria-selected={activeDrawer === 'channels'}
          className={`player-drawer-tab ${activeDrawer === 'channels' ? 'is-active' : ''}`}
          onClick={() => setActiveDrawer('channels')}
        >
          Channels
        </button>
      )}
      {fromPlaylist && streamOptions.length > 0 && (
        <button
          type="button"
          role="tab"
          aria-selected={activeDrawer === 'servers'}
          className={`player-drawer-tab ${activeDrawer === 'servers' ? 'is-active' : ''}`}
          onClick={() => setActiveDrawer('servers')}
        >
          Servers ({streamOptions.length})
        </button>
      )}
      <button
        type="button"
        role="tab"
        aria-selected={activeDrawer === 'diagnostics'}
        className={`player-drawer-tab ${activeDrawer === 'diagnostics' ? 'is-active' : ''}`}
        onClick={() => setActiveDrawer('diagnostics')}
      >
        Stream Info
      </button>
    </div>
  )

  const playbackEnded = playback.state.status === 'ended'
  const hubStreamStatus: HubStreamStatus = !hasRealStream
    ? 'demo'
    : unavailable
      ? 'failed'
      : retryTimerRemaining !== null
        ? 'reconnecting'
        : playback.state.status === 'idle' || playback.state.status === 'loading'
          ? 'connecting'
          : playback.state.status === 'buffering'
            ? 'buffering'
        : playback.state.status === 'paused' || playbackEnded
          ? 'paused'
            : playback.state.status === 'error' || playback.state.status === 'unsupported'
              ? 'failed'
          : 'playing'

  // A schedule or a previous channel's decoder cannot prove that this channel is playing.
  const isCurrentLiveDecoder = activeStream?.isLive && activeStream.ref === item?.ref && playback.ready
  const dockStreamStatus = (hubStreamStatus === 'playing' || hubStreamStatus === 'paused') && !isCurrentLiveDecoder
    ? 'connecting'
    : hubStreamStatus
  const dockPositionKnown = Boolean(isCurrentLiveDecoder && hasTimeshiftWindow)
  const dockIsDelayed = Boolean(dockPositionKnown && liveWindow && isTimeshiftDelayed)
  const dockAtLiveEdge = dockPositionKnown && dockStreamStatus === 'playing' && !isTimeshiftDelayed
  const dockShowsViewer = dockAtLiveEdge || dockIsDelayed
  const dockStatusTone = dockIsDelayed ? 'is-delayed' : dockAtLiveEdge ? 'is-live' : 'is-status'
  const dockStatusText = dockIsDelayed
    ? `${dockStreamStatus === 'paused' ? 'PAUSED · ' : 'DELAYED '}-${timecode(timeshiftOffsetSecs)}`
    : dockStreamStatus === 'playing' ? (dockAtLiveEdge ? 'LIVE' : 'PLAYING') : dockStreamStatus === 'demo' ? 'SAMPLE' : dockStreamStatus === 'failed' ? 'OFFLINE' : dockStreamStatus.toUpperCase()

  const showCentralRecovery = Boolean(
    hasRealStream &&
    (unavailable ||
      playback.state.status === 'idle' ||
      playback.state.status === 'loading' ||
      playback.state.status === 'error' ||
      playback.state.status === 'unsupported'),
  )

  const recoveryPhase: RecoveryPhase = unavailable
    ? 'unavailable'
    : retryTimerRemaining !== null
      ? 'reconnecting'
      : playback.state.status === 'unsupported'
        ? 'unsupported'
        : playback.state.status === 'idle' || playback.state.status === 'loading'
          ? 'connecting'
          : 'failed'

  const isHubExpanded = overlay.hubLevel !== 'hidden' && overlay.hubLevel !== 'compact'
  const shownVideo = videoRef.current
  const hasVisibleFrame = hasRealStream && activeStream?.ref === item.ref && Boolean(
    shownVideo && shownVideo.readyState >= 2 && shownVideo.videoWidth > 0 &&
    (playback.state.status === 'playing' || playback.state.status === 'paused' ||
      playback.state.status === 'buffering' || playback.state.status === 'ended'),
  )

  if (awaitingResumeChoice && item) {
    return (
      <div className="page">
        <Dialog open onClose={leave} title="Resume playback?" describedBy="player-resume-description"
          footer={<div className="player-resume-actions">
            <button type="button" className="btn btn-ghost" onClick={leave}>Cancel</button>
            <button type="button" className="btn btn-secondary" onClick={() => chooseResume(0)}>Start over</button>
            <button type="button" className="btn btn-primary" data-dialog-initial-focus onClick={() => chooseResume(savedPos)}>Resume</button>
          </div>}>
          <p id="player-resume-description">Continue {item.title} from {timecode(savedPos)}, or start from the beginning.</p>
        </Dialog>
      </div>
    )
  }
  if (isHistoryOwnedVideo && !entryProfileMatches && item) {
    return <div className="page"><StateBlock title="Choose this title again" icon="play" action={<Link className="btn btn-primary" to={item.href}>Return to title</Link>}>Your profile has changed. Playback was not started.</StateBlock></div>
  }


  return (
    <div
      className={`player force-dark${fullscreen ? ' is-fullscreen' : ''}${inAppPip ? ' is-in-app-pip' : ''}${activeDrawer !== 'none' ? ' has-drawer' : ''}${cinemaMode ? ' is-cinema-mode' : ''}${showCentralRecovery ? ' is-recovering' : ''}${(!controlsVisible && activeDrawer === 'none' && !showCentralRecovery && !overlay.hubPinned) || cinemaMode ? ' controls-hidden' : ''}`}
      ref={shell}
      style={{ background: hasRealStream ? 'transparent' : '#000' }}
      onMouseMove={showControls}
      onClick={handleVideoCanvasClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
    >
      {/* The fallback belongs to not-yet-decoded media. Never cover a current
          paused/retained frame or its native subtitle cues with the poster. */}
      {!hasVisibleFrame && (
        item.kind === 'channel' ? (
          (prefs.guideArt && hasProgrammeArtwork(programme, channelItem, true)) ? (
            <ProgrammeArt programme={programme} channel={channelItem} focus={item.focus} eager backdropOnly className="player-art" />
          ) : (
            <div className="player-art player-channel-ambient" style={{ background: `radial-gradient(ellipse at 50% 35%, ${item.item.mark.tone}33 0%, rgba(10,12,18,0.95) 75%)` }} />
          )
        ) : 'artworkKey' in item && item.artworkKey ? (
          <XtreamArt artworkKey={item.artworkKey} contentId={item.ref} alt={item.title} eager className="player-art" />
        ) : (
          <Art src={item.art} focus={item.focus} eager className="player-art" />
        )
      )}

      {/* Primary Video Element shade */}
      {hasRealStream && <div className="player-video-shade" aria-hidden="true" />}

      {/* Double-Click Fast Forward / Rewind Ripple (Audit #51) */}
      {rippleFeedback && (
        <div className={`player-seek-ripple is-${rippleFeedback.side}`} aria-hidden="true">
          <Icon name={rippleFeedback.side === 'left' ? 'left' : 'right'} size={24} />
          <span>{rippleFeedback.text}</span>
        </div>
      )}

      {/* Direct Numeric Keypad Tuning HUD (Live TV channels only) */}
      {channelItem && (
        <NumericZapHUD
          key={store.activeProfile.id + ':' + channelItem.id}
          channels={store.channels}
          disabled={mosaicOpen || subtitleSearchOpen || syncPlayOpen || inactivityPromptOpen || castOpen}
          foregroundOwnsInput={controlHubOwnsChannelInput}
          onTune={(ch) => {
            const resolve = store.captureChannelTune({ id: ch.id, sourceId: ch.sourceId })
            const current = resolve()
            if (!current) return
            dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
            navigate(`/watch/${encodeURIComponent(channelRef(current.id))}`, { state: { channelTuneToken: issueChannelTuneRoute(resolve) } })
          }}
        />
      )}

      {/* Fallback Notice Banner */}
      {fallbackNotice && (
        <div className="player-fallback-banner material-surface" data-material-surface="recovery" role="alert">
          <Icon name="warning" size={16} />
          <span>{fallbackNotice}</span>
          <button type="button" className="text-link" onClick={dismissFallbackNotice}>Dismiss</button>
        </div>
      )}

      {/* Central Intelligent Playback Recovery Stage (when video canvas is unavailable) */}
      {showCentralRecovery && (
        <PlayerRecoveryStage
          phase={recoveryPhase}
          title={heading}
          subtitle={sub || undefined}
          channel={channelItem}
          diagnosis={unavailable ?? playbackText(playback.state)}
          retryAttempt={retryAttempt}
          maxRetryAttempts={5}
          retryTimerRemaining={retryTimerRemaining}
          canRetry={Boolean(playback.state.canRetry)}
          alternativeSourceCount={streamOptions.length}
          onRetryNow={() => {
            if (channelItem) {
              store.clearStreamFailure(channelItem.id)
            }
            playback.retry()
          }}
          onCancelRetry={retryTimerRemaining !== null ? cancelRetry : undefined}
          onOpenSources={streamOptions.length > 0 ? () => setActiveDrawer('servers') : () => navigate('/sources')}
          onOpenChannels={channelItem ? () => dispatchOverlay({ type: 'OPEN_HUB', level: 'browse' }) : undefined}
          onOpenDiagnostics={() => setActiveDrawer('diagnostics')}
          onBack={leave}
        />
      )}

      {/* Redesigned Adaptive Top Player Header */}
      <div className={`player-top${channelItem ? ' is-broadcast-header' : ''}${isHubExpanded ? ' is-compact-header' : ''}`} ref={playerTopRef}>
        <div className="player-heading">
          <div className="player-header-capsule material-surface" data-material-surface="playbackControls" data-testid="player-header-capsule">
            <button
              type="button"
              className="player-head-btn player-back-btn"
              onClick={leave}
              aria-label="Back"
              data-tip="Back (Esc)"
            >
              <Icon name="left" size={18} />
            </button>
            <span className="player-head-sep" aria-hidden="true" />
            {item.kind === 'channel' && (
              <div className="player-head-logo">
                <ChannelMark channel={item.item} size={34} />
                {item.item.number > 0 && (
                  <span className="player-head-chno tnum">{String(item.item.number).padStart(3, '0')}</span>
                )}
              </div>
            )}
            <div className="player-heading-identity">
              <div className="player-heading-line">
                <h1>{channelItem ? (channelItem.cleanName || cleanChannelTitle(channelItem.name)) : heading}</h1>
                {item.kind === 'movie' && 'year' in item.item && item.item.year ? (
                  <span className="player-heading-year tnum">{item.item.year}</span>
                ) : null}
                {store.prefs.showMediaRatings && (item.kind === 'movie' && 'titleClassification' in item.item ? (
                  <TitleClassificationBadge display={displayClassificationForTitle(item.item)} />
                ) : item.kind === 'episode' && item.series && 'titleClassification' in item.series ? (
                  <TitleClassificationBadge display={displayClassificationForTitle(item.series)} scope="series" />
                ) : null)}
                {activeChannelRecording && <span className="badge-rec">REC</span>}
              </div>
              {(() => {
                const currentQuality = Boolean(hasRealStream && playback.ready && ownsExistingStream && playbackCtx.hasCurrentTrackReport)
                const decodedVideo = currentQuality && (videoRef.current?.readyState ?? 0) >= 2 ? videoRef.current : null
                const liveQualityBadges = deriveStreamBadgeEvidence({
                  videoWidth: decodedVideo?.videoWidth,
                  videoHeight: decodedVideo?.videoHeight,
                  tracks: currentQuality ? playback.tracks : null,
                  hasRealStream: currentQuality,
                })
                const showSubLine = item.kind !== 'movie' && Boolean(sub) && !isHubExpanded
                if (!showSubLine && item.kind !== 'channel' && liveQualityBadges.length === 0) return null
                return (
                  <p className="muted player-heading-sub">
                    {item.kind === 'channel' && (
                      dockIsDelayed ? (
                        <>
                          <span className="live-dot player-live-badge is-delayed" data-testid="timeshift-delay-badge">
                            {dockStreamStatus === 'paused' ? `Paused · -${timecode(timeshiftOffsetSecs)}` : `-${timecode(timeshiftOffsetSecs)}`}
                          </span>
                          <button
                            type="button"
                            className="player-head-jump-btn"
                            onClick={jumpToLiveEdge}
                            data-testid="jump-to-live-btn"
                          >
                            Jump to Live
                          </button>
                        </>
                      ) : dockStreamStatus === 'playing' ? (
                        dockAtLiveEdge
                          ? <span className="live-dot player-live-badge is-live-edge" data-testid="live-edge-badge">Live</span>
                          : <span className="player-live-badge" data-testid="live-playing-channel">Playing channel</span>
                      ) : dockStreamStatus === 'demo' ? (
                        <span className="player-live-badge">Sample channel</span>
                      ) : dockStreamStatus === 'paused' ? (
                        <span className="player-live-badge is-paused" data-testid="paused-badge">Paused</span>
                      ) : dockStreamStatus === 'connecting' || dockStreamStatus === 'buffering' ? (
                        <span className="player-live-badge is-connecting">
                          {dockStreamStatus === 'buffering' ? 'Buffering' : 'Connecting'}
                        </span>
                      ) : dockStreamStatus === 'reconnecting' ? (
                        <span className="player-live-badge is-delayed">Reconnecting</span>
                      ) : (
                        <span className="player-live-badge is-offline">Offline</span>
                      )
                    )}
                    {showSubLine && <span className="player-heading-subtext">{sub}</span>}
                    {liveQualityBadges.length > 0 && !isHubExpanded && (
                      <TechnicalBadgeGroup>
                        {liveQualityBadges.slice(0, 4).map((b) => (
                          <TechnicalBadge key={b.format} format={b.format} compact context={b.evidence} />
                        ))}
                      </TechnicalBadgeGroup>
                    )}
                  </p>
                )
              })()}
            </div>
          </div>

          {/* Non-obstructive status for sample, buffering, paused or genuinely finished playback. */}
          {!showCentralRecovery && hasRealStream && (playback.state.status === 'buffering' || playback.state.status === 'paused' || playbackEnded) && (
            <p className="player-status material-surface" data-material-surface="playerInfo" role="status">
              <Icon name={playbackEnded ? 'check' : playback.state.status === 'paused' ? 'pause' : 'activity'} size={14} />
              <span>{playbackText(playback.state)}</span>
            </p>
          )}
          {!hasRealStream && (
            <p className="player-status material-surface" data-material-surface="playerInfo" role="status">
              <Icon name="sources" size={14} />
              <span>{`No stream connected: sample ${item.kind === 'channel' ? 'channel' : 'title'}.`}</span>
              <Link to="/sources" className="text-link">Manage sources</Link>
            </p>
          )}
        </div>

        <div className="player-top-actions">
          {sleepTimerRemaining !== null && sleepTimerRemaining > 0 && (
            <button
              type="button"
              className="player-sleep-hud-badge material-surface"
              data-material-surface="playerInfo"
              onClick={turnOffSleepTimer}
              title={`Sleep timer: stopping playback in ${Math.ceil(sleepTimerRemaining / 60)} minutes. Click to cancel.`}
              aria-label={`Sleep timer: stopping playback in ${Math.ceil(sleepTimerRemaining / 60)} minutes. Click to cancel.`}
              data-testid="player-sleep-timer-badge"
            >
              <Icon name="moon" size={13} />
              <span className="tnum">{Math.ceil(sleepTimerRemaining / 60)}m</span>
            </button>
          )}

          <div className="player-top-capsule material-surface" data-material-surface="playbackControls" role="toolbar" aria-label="Player window and info controls">
            {channelItem && (
              <button
                type="button"
                className={`player-head-pill ${isHubExpanded ? 'is-active' : ''}`}
                onClick={(event) => toggleBroadcastHubFrom(event.currentTarget)}
                aria-expanded={isHubExpanded}
                aria-label="Toggle Now and Next guide bar"
                data-tip="Broadcast Hub (I)"
              >
                <Icon name="info" size={15} />
                <span>Info</span>
              </button>
            )}
            {isDlnaCastingEnabled && (
              <button
                type="button"
                className={`player-head-btn ${castOpen ? 'is-active' : ''}`}
                onClick={() => setCastOpen(true)}
                aria-label="Cast to device"
                data-tip="Cast to device"
              >
                <Icon name="cast" size={16} />
              </button>
            )}
            {hasRealStream && (
              <button
                type="button"
                className={`player-head-btn ${pip ? 'is-active' : ''}`}
                onClick={() => void togglePip()}
                aria-pressed={pip}
                aria-label={pip ? 'Exit picture-in-picture' : 'Picture-in-picture'}
                data-tip="Picture-in-picture"
              >
                <Icon name="pip" size={16} />
              </button>
            )}
            <span className="player-head-sep" aria-hidden="true" />
            <button
              type="button"
              className="player-head-btn"
              onClick={leave}
              aria-label="Close player"
              data-tip="Close (Esc)"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      </div>

      {prefs.subtitles && !hasRealStream && (
        <p
          className={`player-sub sub-line sub-${prefs.subtitleSize} sub-${prefs.subtitleStyle}`}
          style={{
            color: subStyles.color,
            ...(prefs.subtitleStyle === 'boxed'
              ? { backgroundColor:subtitleCueBackground(subStyles.color,subStyles.backgroundOpacity) }
              : {}),
          }}
        >
          [Subtitles: {prefs.subtitleLanguage}]
        </p>
      )}

      <input
        type="file"
        ref={subFileInputRef}
        onChange={handleLoadSubtitleFile}
        accept=".srt,.vtt"
        style={{ display: 'none' }}
        aria-hidden="true"
      />

      {/* Dynamic Chapter & Heuristic Skip Action (Intro, Recap, Credits) */}
      {canSeek && activeSkip.active && activeSkip.interval && (
        <button
          type="button"
          className="player-skip-intro-btn material-surface"
          data-material-surface="playbackControls"
          onClick={() => {
            if (activeSkip.interval) {
              const target = activeSkip.interval.endSec
              seek(target)
              toast(`Skipped ${activeSkip.interval.label}`)
            }
          }}
          aria-label={`Skip ${activeSkip.interval.label} sequence`}
          data-tip={`Skip ${activeSkip.interval.label}`}
        >
          <Icon name="skip" size={16} />
          <span>Skip {activeSkip.interval.label} ({activeSkip.remainingSecs}s)</span>
        </button>
      )}

      {/* Video Frame Capture Shutter Flash */}
      {shutterFlash && <div className="player-shutter-flash" aria-hidden="true" />}

      {/* Up Next Episode Card / Automated Binge Countdown */}
      {isSmartBingeEnabled && store.prefs.autoplayNext && bingeSettings.enabled && nextUp && item.kind === 'episode' && !upNextDismissed && durationSec > 0 && (
        <BingeCountdownOverlay
          open={durationSec - pos <= (bingeSettings.promptThresholdSeconds || 35)}
          nextTitle={nextUp.title}
          nextEpisodeCode={nextUp.code}
          initialSeconds={bingeSettings.countdownSeconds}
          onPlayNext={() => {
            navigate(`/watch/${encodeURIComponent(nextUp.ref)}`, { replace: true })
          }}
          onCancel={() => setUpNextDismissed(true)}
        />
      )}

      {/* Real-Time Stream Telemetry HUD */}
      {statsHudOpen && (
        <StreamTelemetry
          videoElement={ownsExistingStream ? videoRef.current : null}
          attemptOwner={ownsExistingStream ? playbackCtx.telemetryOwner : undefined}
          sampleReady={ownsExistingStream && playbackCtx.telemetryReady === true}
          pipeline={ownsExistingStream ? playbackCtx.telemetryFormat : undefined}
          hasRealStream={hasRealStream}
          playbackStatus={hasRealStream ? ownsExistingStream && playbackCtx.telemetryFormat ? playback.state.status : 'loading' : 'simulated'}
          playbackSpeed={displayedSpeed}
          audioDelayMs={audioDelayMs}
          subDelaySecs={subDelaySecs}
          watchdogState={hasRealStream ? watchdogState : 'healthy'}
          onClose={() => setStatsHudOpen(false)}
        />
      )}

      {/* Inactivity Prompt Overlay: Are you still watching? */}
      {inactivityPromptOpen && (typeof document !== 'undefined'
        ? createPortal(
          <div className="force-dark cinema-portal-context"><InactivityPromptOverlay
            open={inactivityPromptOpen}
            countdownSecs={inactivityCountdown}
            onConfirmStillWatching={() => {
              inactivityGuardRef.current?.confirmStillWatching()
            }}
            onStopPlayback={() => {
              inactivityGuardRef.current?.stop()
              setInactivityPromptOpen(false)
              if (playback.ready && playback.state.status === 'playing') {
                playback.togglePlay()
              }
            }}
          /></div>,
          document.body,
        )
        : (
          <InactivityPromptOverlay
            open={inactivityPromptOpen}
            countdownSecs={inactivityCountdown}
            onConfirmStillWatching={() => {
              inactivityGuardRef.current?.confirmStillWatching()
            }}
            onStopPlayback={() => {
              inactivityGuardRef.current?.stop()
              setInactivityPromptOpen(false)
              if (playback.ready && playback.state.status === 'playing') {
                playback.togglePlay()
              }
            }}
          />
        ))}

      {/* Unified Single OSD Notice Slot (Layer 5: suppressed while Layer 6 blocking modals are active) */}
      {allowsTransientFeedback(overlay) && transientNotice && (
        <div className="player-osd-transient-hud material-surface" data-material-surface="playbackControls" role="status" aria-live="polite">
          <span>{transientNotice}</span>
        </div>
      )}

      {/* Unified Adaptive Floating Playback Control Console */}
      <div className="player-bottom" ref={playerBottomRef} onScroll={dockFeedback?showControls:undefined}>
        <div className="player-dock material-surface" data-material-surface="videoDock" data-testid="player-control-dock">
          {dockFeedback && compactMenuLabel === null && <PlayerActionFeedbackNotice feedback={dockFeedback}/>}
          {/* Short receipt-owning docks pin the one status above this independently
              scrollable body; ordinary layouts keep the same flex children. */}
          <div className="player-dock-body" data-testid="player-dock-body" onScroll={dockFeedback ? showControls : undefined}>
          {/* Contextual Timeline Zone: Live Dual-Track (with EPG) / Live Status Strip (without EPG) / VOD Dual-Layer */}
          {channelItem && programme && (
            <div className="live-dual-timeline" data-testid="live-dual-timeline" role="group" aria-label="Programme schedule and channel playback">
              <span className="live-dual-clock tnum">{clock(programme.start, prefs.timeFormat)}</span>
              <div className="live-dual-rail" role="meter" aria-label="Programme schedule progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(liveProgPct)}>
                <div
                  className="live-dual-broadcast-fill"
                  style={{ width: `${liveProgPct}%` }}
                  title={`Programme schedule progress (${Math.round(liveProgPct)}%)`}
                  aria-hidden="true"
                />
                {dockShowsViewer && (
                  <>
                    <div
                      className={`live-dual-viewer-fill${dockIsDelayed ? ' is-delayed' : ''}`}
                      style={{ width: `${liveViewerPct}%` }}
                      aria-hidden="true"
                    />
                    <span
                      className="live-dual-edge-pin"
                      style={{ left: `${liveProgPct}%` }}
                      aria-hidden="true"
                    />
                    {dockIsDelayed && (
                      <span
                        className="live-dual-viewer-pin"
                        style={{ left: `${liveViewerPct}%` }}
                        aria-hidden="true"
                      />
                    )}
                  </>
                )}
              </div>
              <span className="live-dual-clock tnum">{clock(programme.stop, prefs.timeFormat)}</span>
              {dockIsDelayed ? (
                <button
                  type="button"
                  className="live-dual-pill is-delayed"
                  aria-label={`Jump to Live (${timecode(timeshiftOffsetSecs)} behind live)`}
                  onClick={jumpToLiveEdge}
                  title="Jump back to live broadcast edge (Shift+L)"
                >
                  {dockStatusText}
                </button>
              ) : (
                <span className={`live-dual-pill ${dockStatusTone}`}>{dockStatusText}</span>
              )}
            </div>
          )}

          {liveWindow && activeLiveRef && (
            <div className="live-retained-control">
              <label htmlFor="live-retained-position">Live playback position</label>
              <input id="live-retained-position" type="range" min={liveWindow.start} max={liveWindow.end} step="any"
                value={Math.min(liveWindow.end, Math.max(liveWindow.start, contextCurrentTime))}
                aria-valuetext={`${timecode(Math.max(0, liveWindow.edge - contextCurrentTime))} behind live`}
                onChange={(event) => {
                  const nowWindow = readLiveWindow()
                  const target = Number(event.currentTarget.value)
                  if (nowWindow && retainedTimelineHas(nowWindow, target)) contextSeek(target)
                }}
                onKeyDown={(event) => {
                  const nowWindow = readLiveWindow()
                  if (!nowWindow || !videoRef.current || !['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  event.stopPropagation()
                  const target = event.key === 'Home' ? nowWindow.start : event.key === 'End' ? nowWindow.end
                    : stepLiveRetainedTimeline(nowWindow, videoRef.current.currentTime, event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1)
                  if (target !== null && retainedTimelineHas(nowWindow, target)) contextSeek(target)
                }}
                onPointerMove={(event) => {
                  if (event.pointerType === 'touch') return
                  const nowWindow = readLiveWindow()
                  const bounds = event.currentTarget.getBoundingClientRect()
                  if (!nowWindow || bounds.width <= 0) return
                  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
                  setLiveRailHover({ ref: activeLiveRef, seconds: nowWindow.start + fraction * (nowWindow.end - nowWindow.start) })
                }}
                onPointerLeave={() => setLiveRailHover(null)}
                onPointerCancel={() => setLiveRailHover(null)}
              />
              <span className="tnum" aria-hidden="true">
                {liveHoverTarget === undefined ? `${timecode(Math.max(0, liveWindow.edge - contextCurrentTime))} behind live`
                  : retainedTimelineHas(liveWindow, liveHoverTarget) ? `${timecode(liveWindow.edge - liveHoverTarget)} behind live`
                    : 'No retained video at this point'}
              </span>
            </div>
          )}

          {channelItem && !programme && (
            <div className="live-status-strip" data-testid="live-no-epg-timeline" role="group" aria-label="Channel playback status">
              <span className={`live-dual-pill ${dockStatusTone}`}>{dockStatusText}</span>
              <span className="live-status-copy">
                {dockIsDelayed
                  ? dockStreamStatus === 'paused'
                    ? 'Playback paused · Press Jump to Live to rejoin the broadcast edge'
                    : 'Timeshift active · Press Jump to Live to rejoin the broadcast edge'
                  : dockStreamStatus === 'paused'
                    ? 'Playback paused · Press Play to resume'
                    : dockStreamStatus === 'buffering'
                      ? 'Waiting for live media'
                      : dockStreamStatus === 'connecting'
                        ? 'Connecting to the live stream'
                        : dockStreamStatus === 'reconnecting'
                          ? 'Reconnecting to the live stream'
                          : dockStreamStatus === 'failed'
                            ? 'Live stream unavailable'
                            : dockStreamStatus === 'demo'
                              ? 'Sample channel · No playback or programme schedule'
                              : 'Continuous live feed · Programme schedule unavailable'}
              </span>
              {dockIsDelayed && (
                <button type="button" className="live-status-action" onClick={jumpToLiveEdge}>
                  Jump to Live
                </button>
              )}
            </div>
          )}

          {/* VOD / Recording Dual-Layer Timeline (Buffered + A-B Repeat Loop + Chapters + Preview) */}
          {canSeek && (
            <div className="scrub" data-testid="vod-dual-timeline">
              <div className="scrub-track-wrapper" style={{ position: 'relative', width: '100%', display: 'flex', alignItems: 'center' }}
                onPointerMove={(event) => {
                  if (event.pointerType === 'touch' || !item) return
                  const rect = event.currentTarget.getBoundingClientRect()
                  if (rect.width <= 0) return
                  const pct = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                  setScrubHover({ time: pct * durationSec, percent: pct * 100, mediaRef: item.ref })
                }}
                onPointerLeave={() => setScrubHover(null)}
                onPointerCancel={() => setScrubHover(null)}
              >
                {scrubTarget && (
                  <div className="scrub-hover-preview material-surface" data-material-surface="playbackControls"
                    aria-hidden="true" style={{ '--scrub-at': `${scrubTarget.percent}%` } as CSSProperties}>
                    {hoverStoryboardCue && hoverStoryboardUrl && (
                      <StoryboardFrame key={hoverStoryboardUrl} cue={hoverStoryboardCue} src={hoverStoryboardUrl} />
                    )}
                    <span className="scrub-hover-tip tnum">
                      {hoverChapter?.title ? `${hoverChapter.title} · ` : ''}{timecode(scrubTarget.time)}
                    </span>
                  </div>
                )}
                {bufferedPct > 0 && (
                  <div
                    className="scrub-buffered-bar"
                    style={{ width: `${bufferedPct}%` }}
                    aria-hidden="true"
                  />
                )}
                {abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a && (
                  <div
                    className="scrub-ab-bracket"
                    data-testid="scrub-ab-bracket"
                    style={{
                      left: `${Math.max(0, Math.min(100, (abLoop.a / durationSec) * 100))}%`,
                      width: `${Math.max(1, Math.min(100, ((abLoop.b - abLoop.a) / durationSec) * 100))}%`,
                    }}
                    title={`A-B Repeat: ${timecode(abLoop.a)} to ${timecode(abLoop.b)}`}
                  />
                )}
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={durationSec}
                  step={1}
                  value={pos}
                  onChange={(e) => seek(Number(e.target.value))}
                  aria-label="Resume point"
                  aria-valuetext={`${timecode(pos)} of ${timecode(durationSec)}`}
                  style={{ ['--fill' as string]: `${(pos / durationSec) * 100}%` }}
                />
                <ChapterTicks markers={computedChapterMarkers} activePercent={(pos / durationSec) * 100} />
              </div>
              <span className="scrub-timecodes tnum">{timecode(pos)} / {timecode(durationSec)}</span>
            </div>
          )}

          {/* 4 Purposeful Visual Control Families */}
          <div className="player-controls">
            {/* Family 1: Primary Playback Transport */}
            <div className="control-family control-family-primary" role="group" aria-label="Primary playback">
              {hasRealStream ? (
                <button
                  type="button"
                  className="dock-hero-play play-btn"
                  disabled={!playback.ready}
                  onClick={playback.togglePlay}
                  aria-label={!playback.ready ? 'Play, unavailable until the stream loads' : playbackEnded ? 'Replay' : playback.state.status === 'paused' ? 'Play' : 'Pause'}
                  data-tip={!playback.ready ? 'Loading' : playbackEnded ? 'Replay (Space)' : playback.state.status === 'paused' ? 'Play (Space)' : 'Pause (Space)'}
                >
                  <Icon name={playback.ready && playback.state.status !== 'paused' && !playbackEnded ? 'pause' : 'play'} size={20} />
                </button>
              ) : (
                <button type="button" className="dock-hero-play play-btn" disabled aria-label="Play, unavailable: no stream connected" data-tip="No stream connected">
                  <Icon name="play" size={20} />
                </button>
              )}

              {channelItem && (
                <>
                  <div className="dock-seg-group" role="group" aria-label="Channel stepping">
                    <button type="button" className="dock-seg-btn" onClick={() => stepChannel(-1)} aria-label="Previous channel" data-tip="Previous Channel ([)">
                      <Icon name="left" size={15} />
                    </button>
                    <button type="button" className="dock-seg-btn" onClick={() => stepChannel(1)} aria-label="Next channel" data-tip="Next Channel (])">
                      <Icon name="right" size={15} />
                    </button>
                  </div>
                  {isTimeshiftEnabled && hasTimeshiftWindow && (
                    <div className="dock-seg-group dock-timeshift-group" role="group" aria-label="Timeshift seek">
                      <button
                        type="button"
                        className="dock-seg-btn dock-seek-pill"
                        onClick={() => seekTimeshift(-15)}
                        aria-label="Rewind live TV 15 seconds"
                        data-tip="Rewind 15s"
                        data-testid="timeshift-rewind-btn"
                      >
                        <Icon name="left" size={14} />
                        <span className="tnum">15s</span>
                      </button>
                      <button
                        type="button"
                        className="dock-seg-btn dock-seek-pill"
                        disabled={!isTimeshiftDelayed}
                        onClick={() => seekTimeshift(15)}
                        aria-label="Fast-forward live TV 15 seconds"
                        data-tip="Forward 15s"
                        data-testid="timeshift-forward-btn"
                      >
                        <span className="tnum">15s</span>
                        <Icon name="right" size={14} />
                      </button>
                    </div>
                  )}
                  {(canTogglePlayerRecording(channelItem) || (playerDvrAvailable && playerCaptureReview(channelItem))) && <button
                    type="button"
                    className={`dock-pill-btn ${activeChannelRecording ? 'is-rec' : ''}`}
                    disabled={store.recordingScheduleChangeIds.has(playerCaptureReview(channelItem)?.id ?? '')}
                    onClick={() => void togglePlayerRecording(channelItem)}
                    aria-label={playerCaptureReview(channelItem) ? 'Check recording state' : activeChannelRecording ? 'Stop recording' : 'Record live TV'}
                    data-tip={playerCaptureReview(channelItem) ? 'Check recording state' : activeChannelRecording ? 'Stop Recording' : 'Record Live TV'}
                    data-testid="player-record-btn"
                  >
                    <Icon name="record" size={15} />
                    <span className="dock-pill-text">{playerCaptureReview(channelItem) ? 'Check' : activeChannelRecording ? 'REC' : 'Rec'}</span>
                  </button>}
                </>
              )}

              {canSeek && (
                <div className="dock-seg-group" role="group" aria-label="Seek 10 seconds">
                  <button type="button" className="dock-seg-btn dock-seek-pill" onClick={() => seek(pos - 10)} aria-label="Back 10 seconds" data-tip="Back 10 s">
                    <Icon name="left" size={14} />
                    <span className="tnum">10s</span>
                  </button>
                  <button type="button" className="dock-seg-btn dock-seek-pill" onClick={() => seek(pos + 10)} aria-label="Forward 10 seconds" data-tip="Forward 10 s">
                    <span className="tnum">10s</span>
                    <Icon name="right" size={14} />
                  </button>
                </div>
              )}
            </div>

            {(!hasRealStream || playback.ready) && (
              <>
                <span className="control-divider" aria-hidden="true" />

                {/* Family 2: Audio & Accessibility */}
                <div className="control-family control-family-audio" role="group" aria-label="Audio and volume">
                  {hasRealStream && playback.ready && (
                    <div className="dock-volume-capsule">
                      <button type="button" className="dock-icon-btn" onClick={playback.toggleMute} aria-pressed={playback.muted} aria-label={playback.muted ? 'Unmute' : 'Mute'} data-tip={playback.muted ? 'Unmute (M)' : 'Mute (M)'}>
                        <Icon name={playback.muted ? 'mute' : 'volume'} size={17} />
                      </button>
                      <input type="range" className="range volume" min={0} max={100} value={playback.muted ? 0 : Math.round(playback.volume * 100)} onChange={(e) => playback.setVolume(Number(e.target.value) / 100)} onInput={(e) => playback.setVolume(Number((e.target as HTMLInputElement).value) / 100)} aria-label="Volume" style={{ ['--fill' as string]: `${playback.muted ? 0 : Math.round(playback.volume * 100)}%` }} />
                    </div>
                  )}
                  {!hasRealStream && (
                    <div className="dock-volume-capsule">
                      <button type="button" className="dock-icon-btn" onClick={() => setMuted(!muted)} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'} data-tip={muted ? 'Unmute (M)' : 'Mute (M)'}><Icon name={muted ? 'mute' : 'volume'} size={17} /></button>
                      <input type="range" className="range volume" min={0} max={100} value={muted ? 0 : volume} onChange={(e) => { setVolume(Number(e.target.value)); setMuted(Number(e.target.value) === 0) }} onInput={(e) => { const v = Number((e.target as HTMLInputElement).value); setVolume(v); setMuted(v === 0) }} aria-label="Volume" style={{ ['--fill' as string]: `${muted ? 0 : volume}%` }} />
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Family 3: Media & Contextual Navigation (Obvious Labelled Pills) */}
            <div className="control-family control-family-context" role="group" aria-label="Media and guide navigation">
              {channelItem && (
                <button
                  type="button"
                  className={`dock-pill-btn ${isHubExpanded ? 'is-active' : ''}`}
                  onClick={(event) => toggleBroadcastHubFrom(event.currentTarget)}
                  aria-expanded={isHubExpanded}
                  aria-label="Broadcast Hub"
                  data-tip="Broadcast Hub (I)"
                  data-testid="dock-hub-btn"
                >
                  <Icon name="info" size={15} />
                  <span className="dock-pill-text">Hub</span>
                </button>
              )}

              {channelItem && (
                <button
                  type="button"
                  className={`dock-pill-btn ${overlay.hubLevel === 'mini-grid' || activeDrawer === 'epg' ? 'is-active' : ''}`}
                  onClick={() => setActiveDrawer((d) => (d === 'epg' ? 'none' : 'epg'))}
                  aria-label="Quick TV Guide"
                  data-testid="player-quick-guide-btn"
                  data-tip="Channel Guide (G)"
                >
                  <Icon name="guide" size={15} />
                  <span className="dock-pill-text">Guide</span>
                </button>
              )}

              {channelItem && (
                <button
                  type="button"
                  className={`dock-pill-btn ${activeDrawer === 'channels' ? 'is-active' : ''}`}
                  onClick={() => setActiveDrawer((d) => (d === 'channels' ? 'none' : 'channels'))}
                  aria-label="Quick Channels (Z)"
                  data-testid="player-quick-channels-btn"
                  data-tip="Channels (Z)"
                >
                  <Icon name="tv" size={15} />
                  <span className="dock-pill-text">Channels</span>
                </button>
              )}

              {fromPlaylist && streamOptions.length > 0 && (
                <button
                  type="button"
                  className={`dock-pill-btn ${activeDrawer === 'servers' ? 'is-active' : ''}`}
                  onClick={() => setActiveDrawer((d) => (d === 'servers' ? 'none' : 'servers'))}
                  aria-label={`Server selector: ${streamOptions.length} available`}
                  data-tip={`Servers (${streamOptions.length}) (S)`}
                >
                  <Icon name="sources" size={15} />
                  <span className="dock-pill-text">Sources</span>
                </button>
              )}

              {item.kind !== 'channel' && (
                <button
                  type="button"
                  className={`dock-pill-btn ${watched ? 'is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : watched}
                  aria-label={watched ? 'Mark as not watched' : 'Mark as watched'}
                  data-tip={watched ? 'Watched' : 'Mark watched'}
                  disabled={store.libraryAccess === 'unavailable'}
                  onClick={() => { if (store.setWatched([item.ref], !watched) === false) { toast('Could not save viewing status.'); return } toast(watched ? 'Marked as not watched' : 'Marked as watched') }}
                >
                  <Icon name="check" size={15} />
                  <span className="dock-pill-text">{watched ? 'Watched' : 'Mark'}</span>
                </button>
              )}

              {nextUp && item.kind === 'episode' && (
                <Link to={`/watch/${encodeURIComponent(nextUp.ref)}`} replace className="dock-pill-btn" aria-label={`Next episode, ${nextUp.code}`} data-tip={`Next: ${nextUp.code}`}>
                  <Icon name="skip" size={15} />
                  <span className="dock-pill-text">Next {nextUp.code}</span>
                </Link>
              )}
            </div>

            <span className="control-divider" aria-hidden="true" />

            {/* Family 4: Tracks & Advanced Presentation */}
            <div className="control-family control-family-advanced" role="group" aria-label="Tracks and presentation">

          {hasRealStream && (streamCaptionTracks.length > 0 || localSubtitles.length > 0 || externalSubTitle !== null || (!channelItem && (playback.state.status === 'playing' || playback.state.status === 'paused'))) && (
              <Menu icon="subtitles" label="Subtitles" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Subtitles" ? dockFeedback : undefined}>
                {(close) => (
                  <>
                    <p className="menu-label">Subtitles</p>
                    <MenuOption selected={playback.tracks.subtitleId < 0 && !externalSubTitle} onSelect={() => {
                      if (!clearCaptionForStreamSelection()) return
                      skipAutomaticSidecarScope.current = externalSubtitleScope
                      playback.setSubtitleTrack(-1)
                      store.setPref('subtitles', false)
                      close()
                      showControls()
                      // Off may remove the last reason this menu is mounted.
                      // Wait for that intentional render, then recover focus
                      // only while this exact player owner is still current.
                      window.requestAnimationFrame(() => {
                        if (liveFeedbackOwner.current === feedbackOwner && !intentOwner.current.invalidated && shell.current) {
                          restorePlayerSubtitleMenuFocus(shell.current)
                        }
                      })
                    }}>Off</MenuOption>
                    {streamCaptionTracks.map((t) => (
                      <MenuOption key={t.id} selected={playback.tracks.subtitleId === t.id && !externalSubTitle} onSelect={() => { if (!clearCaptionForStreamSelection()) return; skipAutomaticSidecarScope.current = externalSubtitleScope; playback.setSubtitleTrack(t.id); store.setPref('subtitles', true); close() }}>{t.label}</MenuOption>
                    ))}
                    {localSubtitles.map((sub) => (
                      <MenuOption
                        key={sub.id}
                        selected={externalSubTitle === sub.label}
                        onSelect={() => {
                          playback.setSubtitleTrack(-1)
                          void activateLocalSidecarSubtitle(sub)
                          close()
                        }}
                      >
                        {sub.label} (Sidecar)
                      </MenuOption>
                    ))}
                    {externalSubTitle && !localSubtitles.some((s) => s.label === externalSubTitle) && (
                      <MenuOption selected={true} onSelect={() => { store.setPref('subtitles', true); close() }}>{externalSubTitle} (External)</MenuOption>
                    )}

                    <div className="menu-divider" />
                    <MenuOption
                      selected={false}
                      onSelect={() => {
                        setSubtitleSearchOpen(true)
                        close()
                      }}
                    >
                      Find Subtitles (OpenSubtitles)...
                    </MenuOption>
                    <MenuOption
                      selected={false}
                      onSelect={() => {
                        localSubtitlePickerScope.current = externalSubtitleScope
                        subFileInputRef.current?.click()
                        close()
                      }}
                    >
                      Load Local Subtitles (.srt, .vtt)...
                    </MenuOption>

                    <div className="menu-divider" />
                    <p className="menu-label">Subtitle Timing Sync</p>
                    {!canSyncSubtitleTiming && <p className="menu-label">Load a .srt or .vtt file to adjust timing. Stream timing is not adjustable here.</p>}
                    {canSyncSubtitleTiming && <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 12px 8px', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => nudgeSubtitleSync(-0.25)}
                        title="Nudge earlier by 250ms (or press [)"
                      >
                        -250ms
                      </button>
                      <span className="tnum" style={{ fontWeight: 600, fontSize: '0.8125rem', minWidth: '48px', textAlign: 'center' }}>
                        {subDelaySecs === 0 ? '0.0s' : `${subDelaySecs > 0 ? `+${subDelaySecs.toFixed(2)}` : subDelaySecs.toFixed(2)}s`}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => nudgeSubtitleSync(0.25)}
                        title="Nudge later by 250ms (or press ])"
                      >
                        +250ms
                      </button>
                    </div>
                    {[-1.0, -0.5, 0.0, 0.5, 1.0, 2.0].map((sec) => (
                      <MenuOption
                        key={sec}
                        selected={subDelaySecs === sec}
                        onSelect={() => {
                          updateSubtitleSync(sec)
                          close()
                        }}
                      >
                        {sec === 0 ? '0.0s (In Sync)' : `${sec > 0 ? `+${sec}s` : `${sec}s`}`}
                      </MenuOption>
                    ))}

                    </>}
                    <div className="menu-divider" />
                    <p className="menu-label">Subtitle Size</p>
                    {[100, 125, 150].map((pct) => (
                      <MenuOption
                        key={pct}
                        selected={subStyles.fontSizePercent === pct}
                        onSelect={() => {
                          setSubStyles((s) => ({ ...s, fontSizePercent: pct }))
                          toast(`Subtitle size: ${pct}%`)
                          close()
                        }}
                      >
                        {pct === 100 ? 'Normal (100%)' : pct === 125 ? 'Large (125%)' : 'Extra Large (150%)'}
                      </MenuOption>
                    ))}
                  </>
                )}
              </Menu>
            )}

            {hasRealStream && playback.tracks.levels.length > 1 && (
              <Menu icon="layers" label="Quality" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Quality" ? dockFeedback : undefined}>
                {(close) => {
                  const currentLevel = playback.tracks.levels.find((l) => l.id === playback.tracks.levelId)
                  return (
                    <>
                      <p className="menu-label">Video Quality</p>
                      <MenuOption
                        selected={playback.tracks.levelId === -1}
                        onSelect={() => {
                          playback.setLevel(-1)
                          toast('Quality set to Auto')
                          close()
                        }}
                      >
                        Auto {currentLevel?.height ? `(${currentLevel.height}p)` : ''}
                      </MenuOption>
                      {playback.tracks.levels.map((lvl) => {
                        const bitrateMbps = lvl.bitrate ? ` (${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps)` : ''
                        const label = lvl.name || `${lvl.height}p`
                        return (
                          <MenuOption
                            key={lvl.id}
                            selected={playback.tracks.levelId === lvl.id}
                            onSelect={() => {
                              playback.setLevel(lvl.id)
                              toast(`Quality set to ${lvl.height}p`)
                              close()
                            }}
                          >
                            {label}{bitrateMbps}
                          </MenuOption>
                        )
                      })}
                    </>
                  )
                }}
              </Menu>
            )}

            {hasRealStream && playback.tracks.audio.length > 1 && (
              <Menu icon="audio" label="Audio" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Audio" ? dockFeedback : undefined}>
                {(close) => (
                  <>
                    <p className="menu-label">Audio track</p>
                    {playback.tracks.audio.map((t) => (
                      <MenuOption key={t.id} selected={playback.tracks.audioId === t.id} onSelect={() => { playback.setAudioTrack(t.id); close() }}>{t.label}</MenuOption>
                    ))}
                  </>
                )}
              </Menu>
            )}

            {!hasRealStream && (
              <>
                <Menu icon="subtitles" label="Subtitles" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Subtitles" ? dockFeedback : undefined}>
                  {(close) => (
                    <>
                      <p className="menu-label">Subtitles</p>
                      <MenuOption selected={!prefs.subtitles} onSelect={() => { store.setPref('subtitles', false); close() }}>Off</MenuOption>
                      {subtitleTracks.map((l) => (
                        <MenuOption key={l} selected={prefs.subtitles && prefs.subtitleLanguage === l} onSelect={() => { store.setPref('subtitles', true); store.setPref('subtitleLanguage', l); close() }}>{l}</MenuOption>
                      ))}
                    </>
                  )}
                </Menu>
                <Menu icon="audio" label="Audio" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Audio" ? dockFeedback : undefined}>
                  {(close) => (
                    <>
                      <p className="menu-label">Audio track</p>
                      {audioTracks.map((t, idx) => {
                        const isMatch =
                          prefs.audioLanguage === t ||
                          (!audioTracks.includes(prefs.audioLanguage) &&
                            t.startsWith(prefs.audioLanguage) &&
                            audioTracks.findIndex((x) => x.startsWith(prefs.audioLanguage)) === idx) ||
                          (!audioTracks.some((x) => x === prefs.audioLanguage || x.startsWith(prefs.audioLanguage)) && idx === 0)
                        return (
                          <MenuOption
                            key={t}
                            selected={isMatch}
                            onSelect={() => {
                              store.setPref('audioLanguage', t)
                              close()
                            }}
                          >
                            {t}
                          </MenuOption>
                        )
                      })}
                    </>
                  )}
                </Menu>
              </>
            )}

            {/* Playback & Tools Menu: Speed, Sound, Aspect, Picture, A-B Loop, Sleep, Tools & Diagnostics */}
            <Menu icon="settings" label="Playback options" onInteract={showControls} onCompactOpenChange={onCompactMenuOpenChange} compactFeedback={compactMenuLabel === "Playback options" ? dockFeedback : undefined}>
              {(close) => (
                <>
                  <p className="menu-label">Playback Speed</p>
                  {displayedSpeed===null && <p className="menu-label" role="status">Speed not confirmed for this video.</p>}
                  {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((s) => (
                    <MenuOption
                      key={s}
                      selected={displayedSpeed === s}
                      onSelect={() => {
                        choosePlaybackSpeed(s)
                        close()
                      }}
                    >
                      {s === 1.0 ? '1.0x (Normal)' : `${s}x`}
                    </MenuOption>
                  ))}

                  {hasRealStream && playback.ready && isAudioEnhancerEnabled && (
                    <>
                      <div className="menu-divider" />
                      <p className="menu-label">Audio Enhancement</p>
                      <MenuOption
                        selected={dialogueBoost}
                        onSelect={() => {
                          const next = !dialogueBoost
                          setDialogueBoost(next)
                          toast(next ? 'Dialogue Clarity Boost requested' : 'Dialogue Clarity Boost preference disabled')
                          close()
                        }}
                      >
                        Dialogue Boost {dialogueBoost ? `(${audioEnhancerApplicationLabel(dialogueBoost)})` : '(Off)'}
                      </MenuOption>
                      <MenuOption
                        selected={nightMode}
                        onSelect={() => {
                          const next = !nightMode
                          setNightMode(next)
                          toast(next ? 'Night Mode compression requested' : 'Night Mode preference disabled')
                          close()
                        }}
                      >
                        Night Mode {nightMode ? `(${audioEnhancerApplicationLabel(nightMode)})` : '(Off)'}
                      </MenuOption>
                      <MenuOption
                        selected={autoLoudness}
                        onSelect={() => {
                          const next = !autoLoudness
                          setAutoLoudness(next)
                          toast(next ? 'Dynamic-range compression requested' : 'Dynamic-range compression preference disabled')
                          close()
                        }}
                      >
                        Dynamic-range compression {autoLoudness ? `(${audioEnhancerApplicationLabel(autoLoudness)})` : '(Off)'}
                      </MenuOption>
                      <MenuOption
                        selected={eqPreset !== 'flat'}
                        onSelect={() => {
                          const nextEq = eqPreset === 'custom' ? 'flat' : EQ_PRESETS[(EQ_PRESETS.indexOf(eqPreset) + 1) % EQ_PRESETS.length]!
                          setEqSelection({ preset: nextEq })
                          toast(`Equalizer: ${EQ_PRESET_LABELS[nextEq]}`)
                          close()
                        }}
                      >
                        Equalizer: {EQ_PRESET_LABELS[eqPreset]}
                      </MenuOption>
                      <MenuOption
                        selected={volumeBoost > 1.0}
                        onSelect={() => {
                          const nextBoost = volumeBoost === 1.0 ? 1.5 : volumeBoost === 1.5 ? 2.0 : 1.0
                          setVolumeBoost(nextBoost)
                          toast(`Volume Boost: ${Math.round(nextBoost * 100)}%`)
                          close()
                        }}
                      >
                        Volume Boost: {Math.round(volumeBoost * 100)}%
                      </MenuOption>
                      <MenuOption
                        selected={audioDelayMs !== 0}
                        onSelect={() => {
                          const delays = [0, 50, 100, 150, 250, 400, 500, 750, 1000]
                          const nextDelay = delays[(delays.indexOf(audioDelayMs) + 1) % delays.length]!
                          saveOffsets(nextDelay, subDelaySecs, rememberOffsets)
                          close()
                        }}
                      >
                        Audio Lip-Sync: {audioDelayMs === 0 ? '0 ms' : `+${audioDelayMs} ms`}
                      </MenuOption>
                    </>
                  )}

                  <div className="menu-divider" />
                  <p className="menu-label">Aspect Ratio</p>
                  <MenuOption selected={aspectRatio === 'auto'} onSelect={() => { setAspectRatio('auto'); close() }}>Auto</MenuOption>
                  <MenuOption selected={aspectRatio === '16:9'} onSelect={() => { setAspectRatio('16:9'); close() }}>16:9 Widescreen</MenuOption>
                  <MenuOption selected={aspectRatio === '4:3'} onSelect={() => { setAspectRatio('4:3'); close() }}>4:3 Standard</MenuOption>
                  <MenuOption selected={aspectRatio === 'fill'} onSelect={() => { setAspectRatio('fill'); close() }}>Fill / Zoom</MenuOption>
                  <MenuOption selected={aspectRatio === 'smart-stretch'} onSelect={() => { setAspectRatio('smart-stretch'); close() }}>Smart Stretch (Non-linear)</MenuOption>
                  <MenuOption selected={aspectRatio === '21:9'} onSelect={() => { setAspectRatio('21:9'); close() }}>21:9 Ultrawide</MenuOption>

                  <div className="menu-divider" />
                  <p className="menu-label">Picture Calibration</p>
                  <MenuOption
                    selected={pictureSettings.brightness === 1.0 && pictureSettings.contrast === 1.0 && pictureSettings.saturation === 1.0}
                    onSelect={() => {
                      setPictureSettings(DEFAULT_PICTURE_SETTINGS)
                      toast('Picture settings reset to standard')
                      close()
                    }}
                  >
                    Standard (Default)
                  </MenuOption>
                  <MenuOption
                    selected={pictureSettings.brightness === 1.15 && pictureSettings.contrast === 1.1}
                    onSelect={() => {
                      setPictureSettings({ brightness: 1.15, contrast: 1.1, saturation: 1.15 })
                      toast('Picture mode: Cinema Bright')
                      close()
                    }}
                  >
                    Cinema Bright
                  </MenuOption>
                  <MenuOption
                    selected={pictureSettings.contrast === 1.25 && pictureSettings.saturation === 1.25}
                    onSelect={() => {
                      setPictureSettings({ brightness: 1.0, contrast: 1.25, saturation: 1.25 })
                      toast('Picture mode: Vivid / Sports')
                      close()
                    }}
                  >
                    Vivid / Sports
                  </MenuOption>
                  <MenuOption
                    selected={pictureSettings.saturation === 0}
                    onSelect={() => {
                      setPictureSettings({ brightness: 1.05, contrast: 1.15, saturation: 0 })
                      toast('Picture mode: Monochrome / B&W')
                      close()
                    }}
                  >
                    Classic Monochrome
                  </MenuOption>

                  <div className="menu-divider" />
                  <p className="menu-label">A-B Loop</p>
                  <MenuOption
                    selected={false}
                    onSelect={() => {
                      const pos = contextCurrentTime
                      setAbLoop({ ...abLoop, a: pos })
                      toast(`A-B Loop: Point A set at ${timecode(pos)}`)
                      close()
                    }}
                  >
                    {abLoop.a !== null ? `Point A: ${timecode(abLoop.a)} (Update)` : 'Set Point A'}
                  </MenuOption>
                  <MenuOption
                    selected={false}
                    onSelect={() => {
                      const pos = contextCurrentTime
                      setAbLoop({ ...abLoop, b: pos })
                      toast(`A-B Loop: Point B set at ${timecode(pos)}`)
                      close()
                    }}
                  >
                    {abLoop.b !== null ? `Point B: ${timecode(abLoop.b)} (Update)` : 'Set Point B'}
                  </MenuOption>
                  {(abLoop.a !== null || abLoop.b !== null) && (
                    <MenuOption
                      selected={false}
                      onSelect={() => {
                        setAbLoop(DEFAULT_AB_LOOP)
                        toast('A-B Loop cleared')
                        close()
                      }}
                    >
                      Clear A-B Loop
                    </MenuOption>
                  )}

                  <div className="menu-divider" />
                  <p className="menu-label">Sleep Timer</p>
                  <MenuOption
                    selected={!sleepTimerMinutes}
                    onSelect={() => {
                      turnOffSleepTimer()
                      close()
                    }}
                  >
                    Off
                  </MenuOption>
                  {programmeSleep && (
                    <MenuOption
                      selected={programmeSleepSelected}
                      onSelect={() => {
                        startProgrammeSleepTimer()
                        close()
                      }}
                    >
                      End of show ({programmeSleep.title})
                    </MenuOption>
                  )}
                  {[15, 30, 45, 60, 90, 120].map((m) => (
                    <MenuOption
                      key={m}
                      selected={sleepTimerMode === 'minutes' && sleepTimerMinutes === m}
                      onSelect={() => {
                        selectSleepPreset(m)
                        close()
                      }}
                    >
                      {m} minutes
                    </MenuOption>
                  ))}

                  <div className="menu-divider" />
                  <p className="menu-label">Tools & Diagnostics</p>
                  {channelItem && isLiveMosaicEnabled && (
                    <MenuOption
                      selected={mosaicOpen}
                      onSelect={() => {
                        setMosaicOpen((o) => !o)
                        close()
                      }}
                    >
                      Multi-Screen Mosaic (V)
                    </MenuOption>
                  )}
                  {hasRealStream && (
                    <MenuOption
                      selected={false}
                      onSelect={() => {
                        void takeScreenshot()
                        close()
                      }}
                    >
                      Capture Snapshot (Alt+S)
                    </MenuOption>
                  )}
                  {isSyncPlayEnabled && (
                    <MenuOption
                      selected={syncPlayOpen}
                      onSelect={() => {
                        setSyncPlayOpen(true)
                        close()
                      }}
                    >
                      SyncPlay Co-Watching...
                    </MenuOption>
                  )}
                  <MenuOption
                    selected={statsHudOpen}
                    onSelect={() => {
                      setStatsHudOpen(!statsHudOpen)
                      close()
                    }}
                  >
                    Stats for Nerds (Shift+D)
                  </MenuOption>
                  <MenuOption
                    selected={activeDrawer === 'diagnostics'}
                    onSelect={() => {
                      setActiveDrawer((d) => (d === 'diagnostics' ? 'none' : 'diagnostics'))
                      close()
                    }}
                  >
                    Stream Info & Diagnostics (D)
                  </MenuOption>

                  <div className="menu-divider" />
                  <p className="menu-label">Subtitles & Captions</p>
                  <MenuOption
                    selected={false}
                    onSelect={() => {
                      setSubtitleSearchOpen(true)
                      close()
                    }}
                  >
                    Find Subtitles (OpenSubtitles)...
                  </MenuOption>
                  <MenuOption
                    selected={false}
                    onSelect={() => {
                      subFileInputRef.current?.click()
                      close()
                    }}
                  >
                    Load Local Subtitles (.srt, .vtt)...
                  </MenuOption>
                </>
              )}
            </Menu>

            <button
              type="button"
              className={`dock-pill-btn dock-controls-pill ${activeDrawer === 'controls' ? 'is-active' : ''}`}
              onClick={() => setActiveDrawer((d) => (d === 'controls' ? 'none' : 'controls'))}
              aria-label="Playback Control Hub"
              aria-expanded={activeDrawer === 'controls'}
              data-tip={activeDrawer === 'controls' ? undefined : 'Control Centre (O)'}
              data-testid="player-control-hub-btn"
            >
              <Icon name="adjustments" size={16} />
              <span className="dock-pill-text">Controls</span>
            </button>

            <button
              type="button"
              className={`dock-icon-btn ${cinemaMode ? 'is-active' : ''}`}
              onClick={() => dispatchOverlay({ type: 'TOGGLE_CINEMA' })}
              aria-pressed={cinemaMode}
              aria-label="Toggle Cinema Mode"
              data-tip="Cinema Mode (Shift+H)"
            >
              <Icon name="eye" size={16} />
            </button>

            <button type="button" className="dock-icon-btn" onClick={toggleFullscreen} aria-pressed={fullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} data-tip={fullscreen ? 'Exit full screen (F)' : 'Full screen (F)'}>
              <Icon name="fullscreen" size={17} />
            </button>
          </div>
          </div>
          </div>
        </div>
      </div>

      {/* Unified Right-Side Tabbed Context Drawer: Control Hub (11 Categories), Servers, Info, Guide */}
      {(activeDrawer === 'controls' || activeDrawer === 'servers' || activeDrawer === 'diagnostics' || (activeDrawer === 'epg' && channelItem)) && (
        <aside
          ref={playerDrawerRef}
          className="player-drawer material-surface"
          data-player-drawer={activeDrawer}
          data-material-surface={activeDrawer === 'epg' ? 'guideInfo' : 'playerHub'}
          role="region"
          aria-label={
            activeDrawer === 'controls'
              ? 'Playback Control Hub'
              : activeDrawer === 'servers'
                ? 'Stream Server Selector'
                : activeDrawer === 'diagnostics'
                  ? 'Playback Diagnostics and Technical Info'
                  : 'Channel Broadcast Schedule'
          }
        >
          {activeDrawer !== 'controls' && (
            <div className="player-drawer-header">
              <h3>
                <Icon name={activeDrawer === 'servers' ? 'sources' : activeDrawer === 'diagnostics' ? 'activity' : 'guide'} size={20} />
                {activeDrawer === 'servers'
                  ? `Stream Servers (${streamOptions.length})`
                  : activeDrawer === 'diagnostics'
                    ? 'Stream Information'
                    : `${channelItem?.cleanName || (channelItem ? cleanChannelTitle(channelItem.name) : '')} Schedule`}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setActiveDrawer('none')}
                aria-label={
                  activeDrawer === 'servers'
                    ? 'Close server selector'
                    : activeDrawer === 'diagnostics'
                      ? 'Close diagnostics'
                      : 'Close guide'
                }
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          {drawerTabs}
          {activeDrawer === 'controls' && (
            <PlayerControlHub
              activeCategory={overlay.controlCategory}
              onSelectCategory={(cat) => dispatchOverlay({ type: 'OPEN_CONTROL_CATEGORY', category: cat })}
              onClose={() => dispatchOverlay({ type: 'CLOSE_DRAWER' })}
              isLive={Boolean(channelItem)}
              hasRealStream={hasRealStream}
              qualityLabel={
                playback.tracks.levelId >= 0
                  ? (playback.tracks.levels.find((l) => l.id === playback.tracks.levelId)?.name || `${playback.tracks.levels.find((l) => l.id === playback.tracks.levelId)?.height ?? 1080}p`)
                  : 'Auto'
              }
              qualityLevels={playback.tracks.levels.map((l) => ({
                id: l.id,
                label: l.name || `${l.height}p`,
              }))}
              activeQualityId={playback.tracks.levelId}
              onSelectQuality={(id) => {
                playback.setLevel(id)
                toast(id === -1 ? 'Quality set to Auto' : 'Quality updated')
              }}
              aspectRatio={aspectRatio}
              onSelectAspectRatio={(mode) => {
                setAspectRatio(mode)
                showTransientNotice(`Aspect Ratio: ${mode}`)
              }}
              pictureSettings={pictureSettings}
              onChangePictureSettings={(next) => setPictureSettings(next)}
              isAudioEnhancerEnabled={isAudioEnhancerEnabled}
              audioEnhancerApplication={audioEnhancerApplication}
              audioTracks={
                hasRealStream
                  ? playback.tracks.audio.map((t) => ({ id: t.id, label: t.label }))
                  : audioTracks.map((label, idx) => ({ id: idx, label }))
              }
              activeAudioTrackId={
                hasRealStream
                  ? playback.tracks.audioId
                  : Math.max(0, audioTracks.findIndex((t) => t === prefs.audioLanguage || t.startsWith(prefs.audioLanguage)))
              }
              onSelectAudioTrack={(id) => {
                if (hasRealStream) {
                  playback.setAudioTrack(id)
                } else if (audioTracks[id]) {
                  store.setPref('audioLanguage', audioTracks[id]!)
                }
              }}
              eqPreset={eqPreset}
              onSelectEqPreset={(preset) => setEqSelection({ preset })}
              eqBands={eqBands}
              onChangeEqBand={(band, val) => setEqSelection((prev) => changeEqBand(prev, band, val))}
              dialogueBoost={dialogueBoost}
              onToggleDialogueBoost={() => setDialogueBoost((v) => !v)}
              nightMode={nightMode}
              onToggleNightMode={() => setNightMode((v) => !v)}
              autoLoudness={autoLoudness}
              onToggleAutoLoudness={() => setAutoLoudness((v) => !v)}
              volumeBoost={volumeBoost}
              onChangeVolumeBoost={(val) => setVolumeBoost(val)}
              audioDelayMs={audioDelayMs}
              audioDelayCapability={delayCapability}
              actionFeedback={hubFeedback}
              onChangeAudioDelayMs={(ms) => saveOffsets(ms, subDelaySecs, rememberOffsets)}
              subtitleTracks={
                hasRealStream
                  ? streamCaptionTracks.map((t) => ({ id: t.id, label: t.label }))
                  : subtitleTracks.map((label, idx) => ({ id: idx, label }))
              }
              activeSubtitleTrackId={
                hasRealStream
                  ? playback.tracks.subtitleId
                  : (prefs.subtitles ? Math.max(0, subtitleTracks.indexOf(prefs.subtitleLanguage)) : -1)
              }
              onSelectSubtitleTrack={(id) => {
                if (hasRealStream) {
                  // Select a single caption source, as in the main Player menu.
                  if (!clearCaptionForStreamSelection()) return
                  skipAutomaticSidecarScope.current = externalSubtitleScope
                  playback.setSubtitleTrack(id)
                  store.setPref('subtitles', id >= 0)
                } else {
                  if (id < 0) {
                    store.setPref('subtitles', false)
                  } else if (subtitleTracks[id]) {
                    store.setPref('subtitles', true)
                    store.setPref('subtitleLanguage', subtitleTracks[id]!)
                  }
                }
              }}
              subtitlesFallbackOn={prefs.subtitles}
              onToggleFallbackSubtitles={() => {
                if (!prefs.subtitles) skipAutomaticSidecarScope.current = null
                store.setPref('subtitles', !prefs.subtitles)
              }}
              externalSubtitle={hasOwnedExternalSubtitle && externalSubTitle !== null
                ? { label: externalSubTitle, fileName: externalSubFileName }
                : undefined}
              onRemoveExternalSubtitle={removeOwnedExternalSubtitle}
              subStyles={subStyles}
              subtitleAppearanceMode={prefs.subtitleStyle}
              subtitleAppearanceSize={prefs.subtitleSize}
              subtitleAppearanceAvailable={subtitleAppearance.available}
              subtitleAppearanceError={subtitleAppearance.error ?? undefined}
              subtitleAppearanceLegacyNotice={subtitleAppearance.legacyNotice ?? undefined}
              onChangeSubtitleAppearance={(change)=>{subtitleAppearance.commit(change)}}
              onRetrySubtitleAppearance={subtitleAppearance.retry}
              onChangeSubStyles={(next) => {
                setSubStyles(previous=>({...previous,fontSizePercent:next.fontSizePercent,outline:next.outline}))
              }}
              subtitleSyncOffset={subDelaySecs}
              canSyncSubtitleTiming={canSyncSubtitleTiming}
              subtitlePlacement={subtitlePlacement}
              onChangeSubtitlePlacement={changeSubtitlePlacement}
              onNudgeSubtitleSync={(delta) => nudgeSubtitleSync(delta)}
              onOpenSubtitleSearch={() => setSubtitleSearchOpen(true)}
              onLoadExternalSubtitle={() => {
                localSubtitlePickerScope.current = externalSubtitleScope
                subFileInputRef.current?.click()
              }}
              playbackRate={displayedSpeed}
              onSelectPlaybackRate={choosePlaybackSpeed}
              abLoop={abLoop}
              onSetLoopA={() => {
                const t = hasRealStream ? contextCurrentTime : pos
                setAbLoop({ ...abLoop, a: t })
                toast(`A-B Loop: Point A set at ${timecode(t)}`)
              }}
              onSetLoopB={() => {
                const t = hasRealStream ? contextCurrentTime : pos
                setAbLoop({ ...abLoop, b: t })
                toast(`A-B Loop: Point B set at ${timecode(t)}`)
              }}
              onClearLoop={() => {
                setAbLoop(DEFAULT_AB_LOOP)
                toast('A-B Loop cleared')
              }}
              chapters={mediaChapters}
              onSeekTo={(secs) => {
                seek(secs)
              }}
              sleepPresetMinutes={sleepTimerMode === 'minutes' ? sleepTimerMinutes : null}
              sleepRemainingMinutes={sleepTimerRemaining === null ? null : Math.ceil(sleepTimerRemaining / 60)}
              onSelectSleepTimer={selectSleepPreset}
              programmeSleep={programmeSleep ? {
                title: programmeSleep.title,
                endLabel: clock(programmeSleep.stop, store.prefs.timeFormat),
                selected: programmeSleepSelected,
                onSelect: startProgrammeSleepTimer,
              } : undefined}
              livePlaybackStatus={
                hubStreamStatus === 'playing' && (!playback.ready || !activeStream?.isLive || activeStream.ref !== item?.ref)
                  ? 'connecting'
                  : hubStreamStatus
              }
              canJumpToLive={Boolean(liveWindow)}
              isTimeshiftDelayed={isTimeshiftDelayed}
              timeshiftOffsetSecs={timeshiftOffsetSecs}
              onJumpToLive={() => {
                if (!jumpToLiveEdge()) showTransientNotice('Could not jump to live on this stream')
              }}
              onRecallPreviousChannel={recallPreviousChannel}
              onOpenBroadcastHub={() => dispatchOverlay({ type: 'OPEN_HUB', level: 'now-next' })}
              onOpenMiniGuide={() => setActiveDrawer('epg')}
              isRecording={Boolean(activeChannelRecording)}
              onToggleRecord={channelItem && canTogglePlayerRecording(channelItem)
                ? () => void togglePlayerRecording(channelItem)
                : undefined}
              streamOptions={streamOptions}
              onOpenServersDrawer={() => setActiveDrawer('servers')}
              cinemaMode={cinemaMode}
              onToggleCinemaMode={() => dispatchOverlay({ type: 'TOGGLE_CINEMA' })}
              fullscreen={fullscreen}
              onToggleFullscreen={toggleFullscreen}
              onTogglePip={() => void togglePip()}
              isLiveMosaicEnabled={isLiveMosaicEnabled}
              onToggleMosaic={() => setMosaicOpen((o) => !o)}
              isDlnaCastingEnabled={isDlnaCastingEnabled}
              canDiscoverCastTargets={isTauri()}
              onOpenCast={() => setCastOpen(true)}
              isSyncPlayEnabled={isSyncPlayEnabled}
              onOpenSyncPlay={() => setSyncPlayOpen(true)}
              statsHudOpen={statsHudOpen}
              onToggleStatsHud={() => setStatsHudOpen((v) => !v)}
              onOpenDiagnostics={() => setActiveDrawer('diagnostics')}
              onTakeSnapshot={() => void takeScreenshot()}
              canSeek={canSeek}
              onFrameStep={(delta) => {
                const exactTime = videoRef.current?.currentTime ?? pos
                if (videoRef.current && !videoRef.current.paused) {
                  videoRef.current.pause()
                }
                const step = computeFrameStep(exactTime, durationSec, delta)
                seek(step.newTime)
                showTransientNotice(`Step: ${delta > 0 ? '+1' : '-1'} Frame (${step.newTime.toFixed(2)}s)`)
              }}
            />
          )}
          {feedbackInServers && actionFeedback && <PlayerActionFeedbackNotice feedback={actionFeedback}/>}
          {activeDrawer === 'servers' && (
          <div className="player-drawer-body">
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-2)', margin: '0 0 6px 0' }}>
              Select an alternative stream provider or broadcast feed for <strong>{channelItem?.cleanName || channelItem?.name || heading}</strong>.
            </p>

            {streamOptions.map((variant, index) => {
              const isSelected = variant.id === streamOption?.id
              const isPreferred = preferredServer?.id === variant.id
              const cachedTest = variantTestResults[variant.id]
              const isTesting = testingVariantId === variant.id
              const selectedDecoderKey=activeCalibrationKey(activeStream)
              const cardDecoderKey=calibrationOwnerKey(['real',item.ref,variant.sourceId,variant.id,variant.providerChannelId??null])
              const isPlaying = isSelected && playback.state.status === 'playing' && selectedDecoderKey===cardDecoderKey &&
                activeStream?.streamUrl === variant.streamUrl && isCalibrationOwnerCurrent(cardDecoderKey)
              const wasAttempted = attemptedServers.has(variant.id)

              return (
                <div
                  key={variant.id}
                  className={`server-card ${isSelected ? 'is-active' : ''}`}
                  onClick={() => handleSelectServer(variant)}
                >
                  <button
                    type="button"
                    className="server-card-header-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleSelectServer(variant)
                    }}
                    aria-label={`Select ${variant.name || `Server ${index + 1}`}${isPlaying ? ', playing' : ''}`}
                    aria-pressed={isSelected}
                  >
                    <div className="server-card-head">
                      <span className="server-title">{variant.name || `Server ${index + 1}`}</span>
                      <span className={`server-badge ${isPlaying ? 'playing' : isTesting ? 'testing' : wasAttempted ? 'error' : (cachedTest?.status ?? variant.availability)}`}>
                        {isPlaying ? 'Playing' : isTesting ? 'Testing...' : wasAttempted ? 'Failed' : (cachedTest?.status ?? variant.availability)}
                      </span>
                    </div>

                    <div className="server-meta">
                      {variant.sourceName && <span>Provider: {variant.sourceName}</span>}
                      {variant.country && <span>Location: {variant.country}{variant.region ? ` (${variant.region})` : ''}</span>}
                      {variant.quality && <span>Quality: {variant.quality}</span>}
                      {cachedTest && <span>Ping: {cachedTest.roundTripMs} ms</span>}
                    </div>

                    {cachedTest?.message && (
                      <div style={{ fontSize: '0.75rem', color: cachedTest.status === 'available' ? '#2ecc71' : 'var(--warn)' }}>
                        {cachedTest.message}
                      </div>
                    )}
                  </button>

                  <div className="server-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`server-preferred-btn ${isPreferred ? 'is-preferred' : ''}`}
                      onClick={() => {
                        if(liveFeedbackOwner.current!==feedbackOwner||!serverRouteOwner.admission()||!entryProfileMatches||isRestricted||!channelItem)return
                        serverPreferenceIntent.current++
                        const saved=isPreferred?store.resetPreferredServer(channelItem.id):store.setPreferredServer(channelItem.id,variant.id)
                        newerPreferenceSaved.current=saved
                        publishPlayerFeedback('server',saved?
                          isPreferred?'Reset to default server order.':`Saved ${variant.name || 'Server'} as preferred default.`
                          :store.userPreferences?.isWriteUnconfirmed?.()?'Preferred server change could not be confirmed. Reload this profile before retrying.':'Preferred server could not be saved. Last confirmed default retained. Retry this action.',!saved)
                      }}
                      title={isPreferred ? 'Reset default' : 'Set as preferred server for this channel'}
                    >
                      <Icon name="star" size={14} />
                      {isPreferred ? 'Preferred Default' : 'Set Preferred'}
                    </button>

                    <button
                      type="button"
                      className="server-test-btn"
                      disabled={isTesting}
                      onClick={() => void handleTestVariant(variant)}
                    >
                      {isTesting ? 'Testing...' : 'Test Connection'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          )}

          {activeDrawer === 'diagnostics' && diagnosticFeedback && <PlayerActionFeedbackNotice feedback={diagnosticFeedback}/>}
          {activeDrawer === 'diagnostics' && (
          <div className="player-drawer-body">
            {(() => {
              const trackVideo = videoRef.current
              const fileTrack = externalSubTrackRef.current
              const trackDiagnostics = describePlayerTrackDiagnostics({
                readyForItem: Boolean(
                  hasRealStream && playback.ready && playbackCtx.hasCurrentTrackReport && ownsExistingStream,
                ),
                audioCount: playback.tracks.audio.length,
                subtitleCount: streamCaptionTracks.length,
                subtitleFileAttached: Boolean(
                  fileTrack?.isConnected && fileTrack.parentElement === trackVideo && externalSubTitle !== null &&
                  liveExternalSubtitleScope.current === externalSubtitleScope,
                ),
              })
              const currentQuality = Boolean(hasRealStream && playback.ready && ownsExistingStream && playbackCtx.hasCurrentTrackReport)
              const decodedVideo = currentQuality && (videoRef.current?.readyState ?? 0) >= 2 ? videoRef.current : null
              const activeLevel = currentQuality ? resolveRenderedLevel(playback.tracks) : null
              const diagBadges = deriveStreamBadgeEvidence({
                videoWidth: decodedVideo?.videoWidth,
                videoHeight: decodedVideo?.videoHeight,
                tracks: currentQuality ? playback.tracks : null,
                hasRealStream: currentQuality,
              })
              const bitrateText = formatBitrate(activeLevel?.bitrate)
              const fpsText = activeLevel?.frameRate ? `${Math.round(activeLevel.frameRate)} fps` : null
              const selectedAudio = currentQuality ? playback.tracks.audio.find((track) => track.id === playback.tracks.activeAudioId) : undefined
              const manifestAudio = currentQuality && playback.tracks.audio.length ? selectedAudio?.audioCodec : activeLevel?.audioCodec
              const codecText = [activeLevel?.videoCodec, manifestAudio?.includes(',') ? undefined : manifestAudio].filter(Boolean).join(' / ')
              return (
                <>
                  {diagBadges.length > 0 ? (
                    <TechnicalBadgeGroup className="diag-badge-strip">
                      {diagBadges.map((b) => (
                        <TechnicalBadge key={b.format} format={b.format} context={b.evidence} />
                      ))}
                    </TechnicalBadgeGroup>
                  ) : (
                    <p className="faint" style={{ fontSize: '0.8125rem', marginBottom: 14 }}>
                      Quality badges appear when the current stream reports video dimensions or format metadata. They do not describe the device's output.
                    </p>
                  )}

                  <CollapsibleSection
                    id="diag-metrics"
                    title="Detected Playback Metrics"
                    defaultOpen={true}
                    persistKey="kinora.player.diag.metrics"
                  >
                    <dl className="diag-grid">
                      <dt>Status</dt>
                      <dd>{hasRealStream
                          ? currentQuality ? `${playback.state.status} (Player reported)` : 'Not reported for this stream yet'
                          : 'Simulated / Demo'}</dd>
                      <dt>Resolution</dt>
                      <dd>
                        {decodedVideo?.videoWidth && decodedVideo.videoHeight
                          ? `${decodedVideo.videoWidth} x ${decodedVideo.videoHeight} (Decoded pixels)`
                          : activeLevel?.width && activeLevel?.height
                            ? `${activeLevel.width} x ${activeLevel.height} (Manifest)`
                            : 'Not reported yet'}
                      </dd>
                      <dt>Device output</dt>
                      <dd>Not reported. Decoded pixels and manifest metadata do not establish display output or hardware certification.</dd>
                      {bitrateText && (
                        <>
                          <dt>Advertised bitrate</dt>
                          <dd>{bitrateText} (Manifest; not measured network throughput)</dd>
                        </>
                      )}
                      {fpsText && (
                        <>
                          <dt>Frame Rate</dt>
                          <dd>{fpsText} (Manifest)</dd>
                        </>
                      )}
                      {codecText && (
                        <>
                          <dt>Codecs</dt>
                          <dd>{codecText} (Manifest)</dd>
                        </>
                      )}
                      <dt>Buffer Health</dt>
                      <dd>{getBufferAhead(ownsExistingStream && playbackCtx.telemetryReady ? videoRef.current : null)}</dd>
                      <dt>Playback pipeline</dt>
                      <dd>{describeTelemetryPipeline(hasRealStream, ownsExistingStream ? playbackCtx.telemetryFormat : undefined)}</dd>
                      <dt>Audio Tracks</dt>
                      <dd>{trackDiagnostics.audio}</dd>
                      <dt>Subtitles</dt>
                      <dd>{trackDiagnostics.subtitles}</dd>
                      <dt>Volume</dt>
                      <dd>{hasRealStream ? `${Math.round(playback.volume * 100)}% (Configured)` : `${volume}% (Configured)`}</dd>
                      <dt>Sleep Timer</dt>
                      <dd>{sleepTimerRemaining !== null && sleepTimerRemaining > 0 ? `${Math.ceil(sleepTimerRemaining / 60)} min remaining` : 'Disabled'}</dd>
                    </dl>
                  </CollapsibleSection>
                  {currentQuality && playbackCtx.mediaServerSourceEvidence && <MediaServerSourceDiagnostics evidence={playbackCtx.mediaServerSourceEvidence} />}
                </>
              )
            })()}

            <div style={{ marginTop: 12 }}>
              <CollapsibleSection
                id="diag-sync"
                title="Audio & Subtitle Calibration"
                defaultOpen={true}
                persistKey="kinora.player.diag.sync"
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.8125rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="faint">Audio Delay Offset:</span>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                        disabled={audioDelayMs <= 0}
                        onClick={() => {
                          const next = Math.max(0, audioDelayMs - 50)
                          saveOffsets(next, subDelaySecs, rememberOffsets)
                        }}
                      >
                        -50ms
                      </button>
                      <strong className="tnum" style={{ minWidth: 60, textAlign: 'center' }}>{audioDelayMs} ms</strong>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                        onClick={() => {
                          const next = Math.min(1000, audioDelayMs + 50)
                          saveOffsets(next, subDelaySecs, rememberOffsets)
                        }}
                      >
                        +50ms
                      </button>
                      {audioDelayMs !== 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                          onClick={() => { saveOffsets(0, subDelaySecs, rememberOffsets) }}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  {isAudioEnhancerEnabled && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="faint">5-Band Graphic EQ</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          style={{ padding: '2px 6px', fontSize: '0.72rem' }}
                          onClick={() => setEqSelection({ preset: 'flat' })}
                        >
                          Reset Flat
                        </button>
                      </div>
                      {EQ_BAND_KEYS.map((key) => {
                        const band = EQ_BANDS[key]
                        const label = `${band.name} (${band.label})`
                        return (
                          <label key={key} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 44px', gap: 8, alignItems: 'center' }}>
                            <span className="faint" style={{ fontSize: '0.75rem' }}>{label}</span>
                            <input
                              type="range"
                              min={-12}
                              max={12}
                              step={1}
                              value={eqBands[key]}
                              onChange={(e) => {
                                const val = Number(e.target.value)
                                setEqSelection((prev) => changeEqBand(prev, key, val))
                              }}
                              aria-label={`${label} gain`}
                            />
                            <span className="tnum" style={{ fontSize: '0.75rem', textAlign: 'right' }}>
                              {eqBands[key] > 0 ? `+${eqBands[key]}` : eqBands[key]} dB
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="faint">Subtitle Offset:</span>
                    {!canSyncSubtitleTiming && <span className="faint">Load a .srt or .vtt file to adjust timing.</span>}
                    {canSyncSubtitleTiming && (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                        onClick={() => {
                          const next = Math.max(-5, Number((subDelaySecs - 0.5).toFixed(1)))
                          updateSubtitleSync(next, rememberOffsets)
                        }}
                      >
                        -0.5s
                      </button>
                      <strong className="tnum" style={{ minWidth: 60, textAlign: 'center' }}>{subDelaySecs.toFixed(1)} s</strong>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                        onClick={() => {
                          const next = Math.min(5, Number((subDelaySecs + 0.5).toFixed(1)))
                          updateSubtitleSync(next, rememberOffsets)
                        }}
                      >
                        +0.5s
                      </button>
                      {subDelaySecs !== 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          style={{ padding: '2px 6px', fontSize: '0.75rem' }}
                          onClick={() => updateSubtitleSync(0, rememberOffsets)}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    )}
                  </div>

                  <p className="faint" role="status" data-testid="calibration-effective-delay">{delayCapability}</p>
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      id="remember-stream-offsets"
                      checked={rememberOffsets}
                      disabled={offsetReadIssue || !offsetKey || !entryProfileMatches || isRestricted || (hasRealStream && (!ownsExistingStream || !playbackCtx.telemetryReady))}
                      onChange={(e) => saveOffsets(audioDelayMs, subDelaySecs, e.target.checked)}
                    />
                    <label htmlFor="remember-stream-offsets" style={{ fontSize: '0.8125rem', cursor: 'pointer' }}>
                      Remember calibration for this {channelItem ? 'channel and server' : 'title'}
                    </label>
                  </div>
                  {offsetReadIssue && <button type="button" className="btn btn-secondary" onClick={() => {
                    if (offsetActionCurrent()) {
                      restoreOffsets()
                      const receipt = readCalibration(localStorage, profileId)
                      if (receipt && offsetKey) {
                        const found = receipt.document.offsets[offsetKey]
                        setAudioDelayMs(found?.audioDelayMs ?? 0)
                        setSubDelaySecs(found?.subDelaySecs ?? 0)
                        publishPlayerFeedback('calibration','Saved calibration read successfully. Current decoder application is reported separately.')
                      }else publishPlayerFeedback('calibration','Saved calibration unavailable. Check storage and retry.',true)
                    }
                  }}>Retry saved calibration</button>}
                </div>
              </CollapsibleSection>
            </div>

            <div style={{ marginTop: 12 }}>
              <CollapsibleSection
                id="diag-metadata"
                title="Source & Provider Metadata"
                defaultOpen={true}
                persistKey="kinora.player.diag.metadata"
              >
                <dl className="diag-grid">
                  <dt>Server</dt>
                  <dd>{streamOption?.name ?? 'Primary Server'}</dd>
                  <dt>Provider</dt>
                  <dd>{fromPlaylist ? (streamOption?.sourceName ?? 'Default Playlist') : itemStreamUrl ? 'Xtream Provider' : 'Demonstration'}</dd>
                  <dt>Location</dt>
                  <dd>{streamOption?.country ? `${streamOption.country}${streamOption.region ? ` (${streamOption.region})` : ''}` : 'International / Unspecified'}</dd>
                  <dt>Advertised</dt>
                  <dd>{streamOption?.quality ?? (channelItem?.hd ? 'HD' : 'Not reported by source')}</dd>
                  <dt>Playback pipeline</dt>
                  <dd>{describeTelemetryPipeline(hasRealStream, ownsExistingStream ? playbackCtx.telemetryFormat : undefined)}</dd>
                  <dt>Alternative</dt>
                  <dd>{streamOptions.length} available servers</dd>
                </dl>
              </CollapsibleSection>
            </div>
          </div>
          )}

          {activeDrawer === 'epg' && channelItem && (
          <div className="player-drawer-body">
            {todaySchedule.length === 0 ? (
              <p style={{ color: 'var(--text-3)', fontSize: '0.875rem' }}>No programme listings available for today on this channel.</p>
            ) : (
              todaySchedule.map((prog) => {
                const isCurrent = prog.start <= now && now < prog.stop
                return (
                  <div
                    key={prog.id}
                    ref={isCurrent ? currentEpgItemRef : undefined}
                    className={`quick-epg-programme ${isCurrent ? 'is-current' : ''}`}
                  >
                    <span className="quick-epg-time">
                      {clock(prog.start, prefs.timeFormat)} - {clock(prog.stop, prefs.timeFormat)}
                      {isCurrent && <span className="live-dot" style={{ marginLeft: '8px' }}>On Now</span>}
                    </span>
                    <strong className="quick-epg-title">{prog.title}</strong>
                    {prog.desc && <span className="quick-epg-desc">{prog.desc}</span>}
                  </div>
                )
              })
            )}
          </div>
          )}
        </aside>
      )}

      {/* Drawer 4: Quick Channel Selector Drawer */}
      {activeDrawer === 'channels' && (
        <QuickChannelDrawer
          channels={store.channels}
          currentChannelId={channelItem?.id}
          headerTabs={drawerTabs}
          libraryUnavailable={membership.unavailable}
          favouriteIds={store.library.favourites.flatMap((fRef) => {
            const resolved = resolve(fRef, now, store.findChannel, store.programmeAt, store.demoTitles)
            return resolved && resolved.kind === 'channel' && 'id' in resolved.item ? [(resolved.item as { id: string }).id] : []
          })}
          onTune={(c) => {
            setActiveDrawer('none')
            dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
            navigate(`/watch/${encodeURIComponent(channelRef(c.id))}`)
          }}
          onToggleFavourite={(id) => {
            const ref = channelRef(id)
            membership.change('favourites', ref, !store.library.favourites.includes(ref))
          }}
          onClose={() => setActiveDrawer('none')}
          getProgramme={(id) => {
            const ch = store.findChannel(id)
            return ch ? (store.programmeAt(ch, now) ?? null) : null
          }}
          getNextProgramme={(id) => {
            const ch = store.findChannel(id)
            return ch ? (store.nextProgramme(ch, now) ?? null) : null
          }}
        />
      )}

      {/* Legacy ZappingOverlay retired: replaced directly by the 6-Level Transforming BroadcastHub below */}

      {/* Edge & Drag Gesture OSD HUD */}
      {allowsTransientFeedback(overlay) && gestureOsd && (
        <div className="player-gesture-hud material-surface" data-material-surface="playbackControls" role="status" aria-live="polite">
          <div className="player-gesture-icon-wrap">
            <Icon
              name={
                gestureOsd.type === 'brightness'
                  ? 'sun'
                  : gestureOsd.type === 'volume'
                    ? (gestureOsd.percent === 0 ? 'mute' : 'volume')
                    : 'skip'
              }
              size={24}
            />
          </div>
          {gestureOsd.type !== 'seek' && (
            <div className="player-gesture-meter-track">
              <div
                className="player-gesture-meter-fill"
                style={{ width: `${Math.max(0, Math.min(100, gestureOsd.percent))}%` }}
              />
            </div>
          )}
          <span className="player-gesture-label tnum">
            {gestureOsd.type === 'brightness' && `Brightness: ${gestureOsd.text}`}
            {gestureOsd.type === 'volume' && `Volume: ${gestureOsd.text}`}
            {gestureOsd.type === 'seek' && `Scrub: ${gestureOsd.text}`}
          </span>
        </div>
      )}

      {/* 6-Level Transforming Intelligent Broadcast Hub (Layer 3: replaces legacy ZappingOverlay) */}
      {overlay.hubLevel !== 'hidden' && channelItem && (!showCentralRecovery || isHubExpanded) && (
        <div ref={broadcastHubHostRef}>
          <BroadcastHub
            level={overlay.hubLevel}
            activeChannel={channelItem}
            channels={channelList}
            recentChannelIds={recallHistoryRef.current}
            favouriteIds={store.library.favourites}
            streamStatus={dockStreamStatus}
            livePositionKnown={dockPositionKnown}
            isConnecting={hasRealStream && playback.state.status === 'loading'}
            isRecording={Boolean(activeChannelRecording)}
            isDelayed={dockIsDelayed && (dockStreamStatus === 'playing' || dockStreamStatus === 'paused')}
            timeshiftOffsetLabel={dockIsDelayed ? `-${timecode(timeshiftOffsetSecs)}` : undefined}
            pinned={overlay.hubPinned}
            panelSize={prefs.broadcastHubSize}
            panelPosition={prefs.broadcastHubPosition}
            showExtras={prefs.broadcastHubShowExtras}
            showProgrammeArt={prefs.guideArt}
            showMediaRatings={prefs.showMediaRatings}
            panelDensity={prefs.broadcastHubDensity}
            compactDismissMs={prefs.broadcastHubDismissMs}
            onCompactTimeout={expireCompactBroadcastHub}
            now={now}
            timeFormat={prefs.timeFormat}
            programmeAt={(ch, at) => store.programmeAt(ch, at)}
            nextProgramme={(ch, at) => store.nextProgramme(ch, at)}
            scheduleFor={(ch, dayStart) => store.schedule(ch, dayStart)}
            hasReminder={(progId) => store.library.reminders.includes(progId)}
            onToggleReminder={membership.unavailable ? undefined : (channel, prog) => {
              const active = store.library.reminders.includes(prog.id)
              const at = Date.now()
              if (prog.channelId !== channel.id || (!active && at >= prog.start)) {
                setTimeCheck({ tick: clockTick, at })
                toast(prog.channelId !== channel.id ? 'This listing is unavailable.' :
                  at >= prog.stop ? 'This programme has ended.' : 'This programme has started.')
                return
              }
              if (store.toggleReminder(prog.id) === false) { toast('Could not save the reminder.'); return }
              toast(active ? `Removed reminder for "${prog.title}"` : `Reminder set for "${prog.title}"`)
            }}
            onToggleFavourite={membership.unavailable ? undefined : (ch) => {
              const chRef = channelRef(ch.id)
              const wasFav = store.library.favourites.includes(chRef)
              membership.change('favourites', chRef, !wasFav,
                wasFav ? `Removed ${ch.cleanName || cleanChannelTitle(ch.name)} from favourites` : `Added ${ch.cleanName || cleanChannelTitle(ch.name)} to favourites`)
            }}
            recordingActionFor={(channel) => !canTogglePlayerRecording(channel)
              ? 'unavailable'
              : playerRecordingFor(channel) ? 'stop' : 'start'}
            onToggleRecord={playerDvrAvailable
              ? (channel) => void togglePlayerRecording(channel)
              : undefined}
            onTogglePin={() => dispatchOverlay({ type: 'TOGGLE_HUB_PIN' })}
            onTuneChannel={(targetChan) => {
              dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
              navigate(`/watch/${encodeURIComponent(channelRef(targetChan.id))}`)
            }}
            onOpenFullGuide={(guideChannel, selectedProgramme, query) => {
              const params = new URLSearchParams({
                channel: channelItem.id,
                focusChannel: guideChannel.id,
                fromPlayer: '1',
              })
              if (selectedProgramme) {
                params.set('programme', selectedProgramme.id)
                // The Mini Guide can select a listing across local midnight.
                const guideDay = Math.round((startOfDay(selectedProgramme.start) - startOfDay(now)) / 86_400_000)
                if (guideDay !== 0) params.set('guideDay', String(guideDay))
              }
              if (query?.trim()) params.set('q', query.trim())
              navigate(`/live?${params.toString()}`)
            }}
            onOpenSources={() => {
              dispatchOverlay({ type: 'OPEN_DRAWER', drawer: 'servers' })
            }}
            onOpenDiagnostics={() => {
              dispatchOverlay({ type: 'OPEN_DRAWER', drawer: 'diagnostics' })
            }}
            onConfigureGuide={() => {
              navigate('/sources?tab=technical')
            }}
            onSetLevel={(nextLevel) => dispatchOverlay({ type: 'OPEN_HUB', level: nextLevel })}
            onClose={() => dispatchOverlay({ type: 'CLOSE_HUB' })}
          />
        </div>
      )}

      {/* Multi-Screen Mosaic Grid Overlay */}
      {mosaicOpen && channelItem && (
        <LiveMosaicGrid
          open={mosaicOpen}
          onClose={() => setMosaicOpen(false)}
          channels={channelList}
          initialChannel={channelItem}
          onTuneFullChannel={(targetChan) => {
            setMosaicOpen(false)
            dispatchOverlay({ type: 'OPEN_HUB', level: 'compact' })
            navigate(`/watch/${encodeURIComponent(channelRef(targetChan.id))}`)
          }}
        />
      )}

      {/* OpenSubtitles Search and Downloader Modal (portaled to body) */}
      {subtitleSearchOpen && (() => {
        const modal = (
          <div className="force-dark cinema-portal-context"><SubtitleSearchModal
            open={subtitleSearchOpen}
            onClose={() => setSubtitleSearchOpen(false)}
            mediaOwnerKey={feedbackOwner}
            mediaTitle={item?.kind === 'episode' ? (item.series && 'title' in item.series ? item.series.title : item.title) : item?.title || ''}
            season={item?.kind === 'episode' && item.item && 'season' in item.item ? (item.item as { season: number }).season : undefined}
            episode={item?.kind === 'episode' && item.item && 'episode' in item.item ? (item.item as { episode: number }).episode : undefined}
            onApplySubtitle={handleApplyExternalSubtitle}
          /></div>
        )
        return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
      })()}

      {pairedControls?.room && !syncPlayOpen && (
        <button type="button" className="syncplay-session-indicator" onClick={() => setSyncPlayOpen(true)}>
          {pairedControls.offline ? 'SyncPlay offline' : 'Paired SyncPlay'} · Manage
        </button>
      )}
      {/* SyncPlay Co-Watching Group Modal (portaled to body) */}
      {isSyncPlayEnabled && syncPlayOpen && (() => {
        const modal = (
          <div className="force-dark cinema-portal-context"><SyncPlayModal
            open={syncPlayOpen}
            onClose={() => setSyncPlayOpen(false)}
            paired={pairedControls}
            mediaRef={syncMedia}
            mediaTitle={syncMedia ? item?.title : undefined}
            isMediaCurrent={ownsSyncMedia}
            currentPositionSec={pos}
            isPlaying={playback.state.status === 'playing'}
            onSeek={(targetSec) => seek(targetSec)}
          /></div>
        )
        return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
      })()}

      {/* Device Casting Modal (portaled to body) */}
      {isDlnaCastingEnabled && castOpen && typeof document !== 'undefined' && createPortal(
        <div className="force-dark cinema-portal-context"><CastModal
          open={castOpen}
          onClose={() => setCastOpen(false)}
          media={{
            title: item?.title || activeStream?.title || 'Stream',
            subtitle: sub,
            streamUrl: channelItem?.streamUrl || itemStreamUrl || activeStream?.streamUrl || '',
            artUrl: item?.art || activeStream?.art,
            duration: durationSec > 0 ? durationSec : undefined,
            position: pos > 0 ? pos : undefined,
            live: item?.kind === 'channel',
          }}
        /></div>,
        document.body,
      )}
    </div>
  )
}
