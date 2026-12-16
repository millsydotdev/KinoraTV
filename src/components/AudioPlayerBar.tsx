import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IngestError, isTauri, isKstreamUrl, kstreamOrigin, openStream, closeStream } from '../lib/native'
import { attachHlsMedia } from '../lib/playback'
import { attachDashAudio, isDashAudioManifest, isLocalDashPreview } from '../lib/dashAudio'
import { clearMediaSessionPositionState, updateMediaSessionPositionState } from '../lib/mediaSession'
import { useUniversalPlayback } from '../state/playbackContext'
import { useOptionalUIState } from '../state/uiState'
import { Icon } from './Icon'
import { Art } from './ui'
import { AudioNowPlayingModal, type EqualizerPreset, EQ_PRESETS } from './AudioNowPlayingModal'
import type { AudioTrackState, QueuedMusicReplay } from '../state/mediaLibrary'
import { moveAudioQueueOccurrence, type QueueMove } from '../lib/audioQueueOrder'
import { isNativeSavedWav, readNativeSavedWav, SavedWavOpenError } from '../lib/downloadPlayback'
import { getEpisodePlaybackProgress, saveEpisodePlaybackProgress } from '../state/podcastSubscriptions'
import { isAudiobookPositionSeekable } from '../lib/audiobookBookmarks'
import { useAudioTrackArtwork } from '../lib/audioTrackArtwork'
import { OPEN_AUDIO_NOW_PLAYING, type AudioNowPlayingRequest } from '../lib/audioNowPlaying'
import './AudioPlayerBar.css'

const AUDIO_OPEN_FALLBACK = 'Stream playback unavailable or blocked by network.'

function audioOpenRefusal(error: unknown): string | undefined {
  // The native response can include part of the stream address; use only known codes.
  if (!(error instanceof IngestError)) return undefined
  if (error.code === 'blocked') return 'This stream address is not allowed. Try a different audio link.'
  if (error.code === 'unsupported-stream') return 'This kind of audio stream isn’t supported. Try a direct audio link.'
  if (error.code === 'timeout') return 'The audio source took too long to respond. Try again.'
  if (error.code === 'network') return 'Could not reach the audio source. Check your connection and try again.'
  if (error.code === 'http-status' && /\bHTTP (?:401|403)\b/.test(error.message)) {
    return 'This audio source requires sign-in or permission. Check the connected source.'
  }
  return undefined
}

function audioDecodeRefusal(error: MediaError): string {
  // Expose only the standard code, not platform messages containing stream addresses.
  switch (error.code) {
    case 3: return 'The audio decoder could not read this stream.'
    case 4: return 'This audio format or source isn’t supported.'
    default: return 'Unable to connect to audio stream.'
  }
}

const AUDIO_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const audioPreferenceKey = (name: 'speed' | 'eq_preset', profileId: string) => `kinora.audio_${name}.v1.${profileId}`

function readAudioSpeed(profileId: string): number {
  try {
    const saved = Number(localStorage.getItem(audioPreferenceKey('speed', profileId)) ?? (profileId === 'default' ? localStorage.getItem('kinora.audio_speed.v1') : null))
    if (AUDIO_SPEEDS.includes(saved as (typeof AUDIO_SPEEDS)[number])) return saved
  } catch {}
  return 1
}

function readEqPreset(profileId: string): EqualizerPreset {
  try {
    const saved = localStorage.getItem(audioPreferenceKey('eq_preset', profileId)) ?? (profileId === 'default' ? localStorage.getItem('kinora.audio_eq_preset.v1') : null)
    if (saved && EQ_PRESETS.includes(saved as EqualizerPreset)) return saved as EqualizerPreset
  } catch {}
  return 'Flat'
}

function formatAudioClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const rem = total % 60
  const ss = String(rem).padStart(2, '0')
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${ss}`
  return `${mins}:${ss}`
}

function progressTrackId(track: AudioTrackState): string {
  return track.mediaType === 'audiobook' ? `audiobook:${track.id}` : track.id
}

export interface EqGains {
  bass: number
  mid: number
  treble: number
}

export function getEqPresetGains(preset: EqualizerPreset): EqGains {
  switch (preset) {
    case 'Bass Boost':
      return { bass: 6, mid: 0, treble: -1 }
    case 'Treble Boost':
      return { bass: -2, mid: 0, treble: 6 }
    case 'Vocal':
      return { bass: -3, mid: 4, treble: 2 }
    case 'Spoken Word':
      return { bass: -5, mid: 5, treble: 1 }
    case 'Acoustic':
      return { bass: 2, mid: 1, treble: 3 }
    case 'Club':
      return { bass: 5, mid: 2, treble: 4 }
    case 'Flat':
    default:
      return { bass: 0, mid: 0, treble: 0 }
  }
}

type AttachedAudio = { profileId: string; id: string; streamUrl: string; element: HTMLAudioElement }

interface AudioPlayerBarProps {
  profileId?: string
  tvMode?: boolean
  track: AudioTrackState | null
  isPlaying: boolean
  volume: number
  onTogglePlay: () => void
  onStop: () => void
  onVolumeChange: (vol: number) => void
  queue?: AudioTrackState[]
  canPlayPrevious?: boolean
  onPlayPrevious?: () => void
  onPlayNext?: () => void
  queuedMusicReplay?: QueuedMusicReplay | null
  shuffle?: boolean
  onToggleShuffle?: () => void
  repeatMode?: 'off' | 'all' | 'one'
  onCycleRepeatMode?: () => void
  onRemoveFromQueue?: (index: number) => void
  onMoveInQueue?: (snapshot: readonly AudioTrackState[], index: number, direction: QueueMove) => void
  onClearQueue?: () => void
  sleepTimerRemaining?: number | null
  onSetSleepTimer?: (mins: number | null) => void
  onRadioPlayback?: (track: AudioTrackState, confirmed: boolean, analyser?: AnalyserNode) => void
  musicHistoryOccurrence?: object | null
  onMusicHistoryPlayback?: (occurrence: object) => void
  onUpdateLyrics?: (lyrics: string) => void
}

function visibleNowPlayingOpener(preferred: HTMLButtonElement | null, alternate: HTMLButtonElement | null) {
  return [preferred, alternate].find((button) => button?.isConnected && !button.disabled && button.getClientRects().length > 0) ?? null
}

export function AudioPlayerBar({
  profileId = 'default',
  tvMode = false,
  track,
  isPlaying,
  volume,
  onTogglePlay,
  onStop,
  onVolumeChange,
  queue = [],
  canPlayPrevious = false,
  onPlayPrevious,
  onPlayNext,
  queuedMusicReplay = null,
  shuffle = false,
  onToggleShuffle,
  repeatMode = 'off',
  onCycleRepeatMode,
  onRemoveFromQueue,
  onMoveInQueue,
  onClearQueue,
  sleepTimerRemaining = null,
  onSetSleepTimer,
  onUpdateLyrics,
  onRadioPlayback,
  musicHistoryOccurrence = null,
  onMusicHistoryPlayback,
}: AudioPlayerBarProps) {
  const { activeStream, stopPlayback } = useUniversalPlayback()
  const cover = useAudioTrackArtwork(track)
  const activeVideoRef = useRef(activeStream)
  activeVideoRef.current = activeStream
  const stopVideoRef = useRef(stopPlayback)
  stopVideoRef.current = stopPlayback

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const sourceReadyRef = useRef<AttachedAudio | null>(null)
  const [compactSeekOwner, setCompactSeekOwner] = useState<AttachedAudio | null>(null)
  const startedAudioRef = useRef<{ ready: AttachedAudio; occurrence: QueuedMusicReplay | null } | null>(null)
  const barRef = useRef<HTMLElement | null>(null)
  const sessionRef = useRef<number | null>(null)
  const engineCleanupRef = useRef<(() => void) | null>(null)
  const dashPlaybackRef = useRef(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmedAudio, setConfirmedAudio] = useState<AudioTrackState | null>(null)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [playbackPhase, setPlaybackPhase] = useState<'resolving' | 'connecting' | 'buffering' | 'ended' | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)
  const queueDrawerId = useId()
  const queueDrawerRef = useRef<HTMLDivElement>(null)
  const queueTriggerRef = useRef<HTMLButtonElement>(null)
  const queueMoveFocus = useRef<{ before: AudioTrackState[]; expected: AudioTrackState[]; index: number; direction: QueueMove } | null>(null)
  const [queueAnnouncement, setQueueAnnouncement] = useState('')
  const [timerOpen, setTimerOpen] = useState(false)
  const timerPaneRef = useRef<HTMLDivElement>(null)
  const timerTriggerRef = useRef<HTMLButtonElement>(null)
  const [nowPlayingExpanded, setNowPlayingExpanded] = useState(false)
  const phoneQuery = '(max-width: 640px), (max-width: 950px) and (max-height: 500px) and (pointer: coarse)'
  const [phoneWidth, setPhoneWidth] = useState(() => typeof window !== 'undefined' && (window.matchMedia?.(phoneQuery)?.matches ?? false))
  const phone = phoneWidth && !tvMode
  const [phoneMenu, setPhoneMenu] = useState(false)
  const phoneMoreRef = useRef<HTMLButtonElement>(null)
  const phoneMenuRef = useRef<HTMLDivElement>(null)
  const phoneOpenerRef = useRef<HTMLButtonElement | null>(null)
  const pageOpenerRef = useRef<HTMLButtonElement | null>(null)
  const nowPlayingFocusEpoch = useRef(0)
  const nowPlayingFocusFrame = useRef<number | null>(null)
  const cancelDeferredNowPlayingFocus = useCallback(() => {
    nowPlayingFocusEpoch.current += 1
    if (nowPlayingFocusFrame.current !== null) cancelAnimationFrame(nowPlayingFocusFrame.current)
    nowPlayingFocusFrame.current = null
  }, [])
  useLayoutEffect(() => () => {
    // A different profile, track or URL must not inherit the prior control's return focus.
    cancelDeferredNowPlayingFocus()
    phoneOpenerRef.current = null
    pageOpenerRef.current = null
  }, [cancelDeferredNowPlayingFocus, profileId, track?.id, track?.streamUrl])
  useEffect(() => {
    const openFromPage = (event: Event) => {
      const request = (event as CustomEvent<AudioNowPlayingRequest>).detail
      if (!track || (track.mediaType && track.mediaType !== 'radio') || request?.trackId !== track.id ||
        !(request.opener instanceof HTMLButtonElement) || !request.opener.isConnected) return
      setPhoneMenu(false)
      setQueueOpen(false)
      setTimerOpen(false)
      cancelDeferredNowPlayingFocus()
      phoneOpenerRef.current = phone ? request.opener : null
      pageOpenerRef.current = phone ? null : request.opener
      setNowPlayingExpanded(true)
    }
    window.addEventListener(OPEN_AUDIO_NOW_PLAYING, openFromPage)
    return () => window.removeEventListener(OPEN_AUDIO_NOW_PLAYING, openFromPage)
  }, [cancelDeferredNowPlayingFocus, track, phone])
  const phoneActionRef = useRef<HTMLButtonElement | null>(null)
  const phoneMenuId = useId()
  useEffect(() => {
    const query = window.matchMedia?.(phoneQuery)
    if (!query) return
    const update = () => setPhoneWidth(query.matches)
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [phoneQuery])
  const phoneProfileRef = useRef(profileId)
  useEffect(() => {
    const changed = phoneProfileRef.current !== profileId
    phoneProfileRef.current = profileId
    if (!changed) return
    setPhoneMenu(false)
    if (phone) setNowPlayingExpanded(false)
    setQueueOpen(false)
    setTimerOpen(false)
    phoneOpenerRef.current = null
    pageOpenerRef.current = null
    phoneActionRef.current = null
  }, [profileId, phone])
  const previousPhonePresentation = useRef(phone)
  useLayoutEffect(() => {
    const wasPhone = previousPhonePresentation.current
    previousPhonePresentation.current = phone
    if (wasPhone === phone) return
    setPhoneMenu(false)
    phoneActionRef.current = null
    if (phone) {
      // On return to a compact sheet, its old utility button may no longer exist.
      if (queueOpen || timerOpen) phoneOpenerRef.current = phoneMoreRef.current
      return
    }
    // The same open pane changes presentation (native phone sheet -> anchored desktop).
    // If the old node was removed, focus the destination trigger, not the document body.
    if (!queueOpen && !timerOpen) return
    const handle = requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement?.isConnected) return
      const pane = queueOpen ? queueDrawerRef.current : timerPaneRef.current
      const trigger = queueOpen ? queueTriggerRef.current : timerTriggerRef.current
      ;(pane?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? trigger)?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(handle)
  }, [phone, queueOpen, timerOpen])
  useEffect(() => {
    if (!phone || !phoneMenu) return
    const menu = phoneMenuRef.current
    if (!menu) return
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    items[0]?.focus()
    const pointer = (e: PointerEvent) => {
      if (e.target instanceof Node && !menu.contains(e.target) && !phoneMoreRef.current?.contains(e.target)) setPhoneMenu(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'BrowserBack' || e.key === 'GoBack') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setPhoneMenu(false)
        phoneMoreRef.current?.focus()
      }
      if (!menu.contains(document.activeElement)) return
      if (e.key === 'Tab') {
        // Close first and let the browser continue from the trigger in tab order.
        setPhoneMenu(false)
        phoneMoreRef.current?.focus()
        return
      }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const index = items.findIndex((item) => item === document.activeElement)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
        (index + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
      items[next]?.focus()
    }
    document.addEventListener('pointerdown', pointer, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [phone, phoneMenu])

  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [savedPlaybackRate, setSavedPlaybackRate] = useState(() => ({ profileId, value: readAudioSpeed(profileId) }))
  const playbackRate = savedPlaybackRate.profileId === profileId ? savedPlaybackRate.value : readAudioSpeed(profileId)
  const lastProgressSaveRef = useRef<number>(0)
  const resumedTrackIdRef = useRef<string | null>(null)
  const acknowledgedQueueReplay = useRef(queuedMusicReplay)
  const playIntentRef = useRef(isPlaying)
  playIntentRef.current = isPlaying
  const volumeRef = useRef(volume)
  volumeRef.current = sleepTimerRemaining && sleepTimerRemaining <= 60 && sleepTimerRemaining > 0
    ? volume * Math.max(0, sleepTimerRemaining / 60)
    : volume
  const togglePlayRef = useRef(onTogglePlay)
  togglePlayRef.current = onTogglePlay
  const handleTogglePlay = () => {
    if (!isPlaying && !sourceReadyRef.current && !loading) setRetryAttempt((attempt) => attempt + 1)
    onTogglePlay()
  }
  const transportToggleRef = useRef(handleTogglePlay)
  transportToggleRef.current = handleTogglePlay

  const clearPlaybackIntent = useCallback(() => {
    if (!playIntentRef.current) return
    playIntentRef.current = false
    togglePlayRef.current()
  }, [])

  const handlePlayFailure = useCallback((message = AUDIO_OPEN_FALLBACK) => {
    setConfirmedAudio(null)
    setLoading(false)
    setPlaybackPhase(null)
    if (playIntentRef.current) {
      setError(message)
      clearPlaybackIntent()
    }
  }, [clearPlaybackIntent])

  const podcastResumeKey = track?.mediaType === 'podcast' ? `${profileId}:podcast:${track.id}` : null
  const audiobookResumeKey = track?.mediaType === 'audiobook' ? `${profileId}:audiobook:${track.id}` : null
  const restoreAudiobookPosition = (el: HTMLAudioElement) => {
    if (!audiobookResumeKey || !track || resumedTrackIdRef.current === audiobookResumeKey) return
    const saved = getEpisodePlaybackProgress(progressTrackId(track), profileId)
    if (!saved || saved.isFinished || !Number.isFinite(saved.positionMs) || saved.positionMs <= 0) {
      resumedTrackIdRef.current = audiobookResumeKey
      return
    }

    const target = saved.positionMs / 1000
    // Metadata can arrive before seekable ranges, so retry when the decoder can play.
    if (!Number.isFinite(el.duration) || el.duration <= 0) return
    if (target >= el.duration) {
      resumedTrackIdRef.current = audiobookResumeKey
      return
    }
    for (let index = 0; index < el.seekable.length; index += 1) {
      if (target >= el.seekable.start(index) && target < el.seekable.end(index)) {
        el.currentTime = target
        resumedTrackIdRef.current = audiobookResumeKey
        setCurrentTime(target)
        return
      }
    }
  }
  const savePausedAudiobookPosition = (el: HTMLAudioElement) => {
    if (track?.mediaType !== 'audiobook' || !audiobookResumeKey ||
        resumedTrackIdRef.current !== audiobookResumeKey || !sourceReadyRef.current ||
        el.ended || !Number.isFinite(el.currentTime) || el.currentTime <= 0) return
    saveEpisodePlaybackProgress(progressTrackId(track), Math.round(el.currentTime * 1000), false, profileId)
  }

  const isCurrentAudioSource = (el: HTMLAudioElement) => {
    const ready = sourceReadyRef.current
    return Boolean(track && ready && ready.element === el &&
      ready.profileId === profileId && ready.id === track.id && ready.streamUrl === track.streamUrl)
  }
  const isCurrentPodcastSource = (el: HTMLAudioElement) => Boolean(podcastResumeKey && isCurrentAudioSource(el))
  const reportAudioBuffering = (el: HTMLAudioElement) => {
    if (!playIntentRef.current || !isCurrentAudioSource(el) || el.error) return
    setConfirmedAudio(null)
    setLoading(true)
    setPlaybackPhase('buffering')
  }
  const restorePodcastPosition = (el: HTMLAudioElement) => {
    if (!track || !podcastResumeKey || resumedTrackIdRef.current === podcastResumeKey ||
        !isCurrentPodcastSource(el)) return
    const saved = getEpisodePlaybackProgress(progressTrackId(track), profileId)
    const target = (saved?.positionMs ?? 0) / 1000
    // Natural completion, not proximity to the end, decides whether to start over.
    if (!saved || saved.isFinished || !Number.isFinite(target) || target <= 2 ||
        (Number.isFinite(el.duration) && el.duration > 0 && target >= el.duration)) {
      resumedTrackIdRef.current = podcastResumeKey
      return
    }
    // Some decoders report metadata before the saved offset is actually seekable.
    // Do not start saving progress until the current source can honour that saved position.
    if (!readCompactSeekOwner(el, target)) return
    try {
      el.currentTime = target
      resumedTrackIdRef.current = podcastResumeKey
      setCurrentTime(target)
    } catch {
      // A seekable range can move while assigning currentTime. Keep the previous checkpoint.
    }
  }
  const savePausedPodcastPosition = (el: HTMLAudioElement) => {
    if (!track || !podcastResumeKey || resumedTrackIdRef.current !== podcastResumeKey ||
        !isCurrentPodcastSource(el) || el.ended || el.seeking ||
        !Number.isFinite(el.currentTime) || el.currentTime <= 0 ||
        (Number.isFinite(el.duration) && el.currentTime >= el.duration)) return
    saveEpisodePlaybackProgress(progressTrackId(track), Math.round(el.currentTime * 1000), false, profileId)
  }

  const commitAudioSeek = (element: HTMLAudioElement, position: number) => {
    element.currentTime = position
    setCurrentTime(position)
    if (podcastResumeKey && isCurrentPodcastSource(element)) resumedTrackIdRef.current = podcastResumeKey
    if (track?.mediaType === 'podcast' || track?.mediaType === 'audiobook') {
      saveEpisodePlaybackProgress(progressTrackId(track), Math.round(position * 1000), false, profileId)
    }
  }

  const activeSeekOwner = (element: HTMLAudioElement) => {
    const ready = sourceReadyRef.current
    if (!ready || element !== audioRef.current || ready.element !== element ||
        ready.profileId !== profileId || ready.id !== track?.id || ready.streamUrl !== track?.streamUrl ||
        track?.mediaType === 'radio' || element.error ||
        !Number.isFinite(element.duration) || element.duration <= 0) return null
    return ready
  }

  const readCompactSeekOwner = (element: HTMLAudioElement, target?: number) => {
    const ready = activeSeekOwner(element)
    if (!ready) return null
    try {
      // Use one snapshot; the decoder can publish a different range on a later read.
      const ranges = element.seekable
      for (let i = 0; i < ranges.length; i += 1) {
        const first = Math.max(0, ranges.start(i))
        const last = Math.min(element.duration, ranges.end(i))
        if (Number.isFinite(first) && Number.isFinite(last) && last > first &&
            (target === undefined || (first <= target && target <= last))) return ready
      }
    } catch {
      // An invalid or disappearing range is not a usable seek target.
    }
    return null
  }

  const refreshCompactSeek = (element: HTMLAudioElement) => setCompactSeekOwner(readCompactSeekOwner(element))

  const handleCompactSeek = (target: number) => {
    const element = audioRef.current
    if (!element || !Number.isFinite(target) || !readCompactSeekOwner(element, target)) return
    try {
      commitAudioSeek(element, target)
    } catch {
      setCompactSeekOwner(null)
    }
  }

  const handleSeek = (targetSec: number) => {
    if (audioRef.current && Number.isFinite(targetSec)) {
      const clamped = duration > 0 ? Math.max(0, Math.min(duration, targetSec)) : Math.max(0, targetSec)
      commitAudioSeek(audioRef.current, clamped)
    }
  }

  const audiobookBookmarkElement = () => {
    const audio = audioRef.current
    return audio && audiobookResumeKey && resumedTrackIdRef.current === audiobookResumeKey &&
      sourceReadyRef.current ? audio : null
  }
  const readAudiobookBookmarkPosition = () => {
    const audio = audiobookBookmarkElement()
    return audio && !audio.ended && isAudiobookPositionSeekable(audio, audio.currentTime)
      ? Math.floor(audio.currentTime * 1000)
      : null
  }
  const jumpToAudiobookBookmark = (seconds: number) => {
    const audio = audiobookBookmarkElement()
    if (!audio || !isAudiobookPositionSeekable(audio, seconds)) return false
    try {
      handleSeek(seconds)
      return true
    } catch { return false }
  }

  const handleSkip = (deltaSec: number) => {
    const base = audioRef.current ? audioRef.current.currentTime : currentTime
    handleSeek(base + deltaSec)
  }

  const handlePrevious = useCallback(() => {
    const el = audioRef.current
    if (el && el.currentTime > 3 && track?.mediaType !== 'radio') {
      el.currentTime = 0
      setCurrentTime(0)
      return
    }
    if (canPlayPrevious && onPlayPrevious) {
      onPlayPrevious()
    } else if (el && track?.mediaType !== 'radio') {
      el.currentTime = 0
      setCurrentTime(0)
    }
  }, [canPlayPrevious, onPlayPrevious, track?.mediaType])

  // Wire OS Media Session metadata and media keys when supported by the browser/webview.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) return
    const ms = navigator.mediaSession
    // An empty audio bar must not clear the Media Session owned by docked video.
    if (!track) return
    let ownsRelativeSeek = true
    const seekRelative = (direction: -1 | 1, offset: number | undefined) => {
      const seconds = offset === undefined ? (direction === -1 ? 15 : 30) : offset
      if (!ownsRelativeSeek || !Number.isFinite(seconds) || seconds <= 0) return
      const element = audioRef.current
      const attached = sourceReadyRef.current
      if (!element || !attached || attached.element !== element || attached.profileId !== profileId ||
          attached.id !== track.id || attached.streamUrl !== track.streamUrl || element.error ||
          !Number.isFinite(element.duration) || element.duration <= 0 || !Number.isFinite(element.currentTime)) return
      const current = element.currentTime
      const ranges = element.seekable
      // A relative action should stop at the edge of this range, not jump across an unseekable gap.
      for (let i = 0; i < ranges.length; i += 1) {
        const start = ranges.start(i)
        const end = Math.min(element.duration, ranges.end(i))
        if (start > current || end < current) continue
        const target = Math.max(start, Math.min(end, current + direction * seconds))
        if (target !== current) commitAudioSeek(element, target)
        return
      }
    }
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: track.name,
          artist: track.provider,
          album: track.mediaType === 'podcast' ? 'Podcast' : track.mediaType === 'audiobook' ? 'Audiobook' : 'Kinora Audio',
        })
      }
      ms.playbackState = isPlaying ? 'playing' : 'paused'
      ms.setActionHandler('play', () => {
        if (!playIntentRef.current) transportToggleRef.current()
      })
      ms.setActionHandler('pause', () => {
        if (playIntentRef.current) transportToggleRef.current()
      })
      ms.setActionHandler('previoustrack', canPlayPrevious || track.mediaType !== 'radio' ? () => handlePrevious() : null)
      ms.setActionHandler('nexttrack', queue.length > 0 && onPlayNext ? () => onPlayNext() : null)
      ms.setActionHandler('seekbackward', track.mediaType !== 'radio' ? ({ seekOffset }) => seekRelative(-1, seekOffset) : null)
      ms.setActionHandler('seekforward', track.mediaType !== 'radio' ? ({ seekOffset }) => seekRelative(1, seekOffset) : null)
      ms.setActionHandler('seekto', track.mediaType !== 'radio' ? (details) => {
        if (typeof details.seekTime === 'number') handleSeek(details.seekTime)
      } : null)
    } catch {
      // Safe ignore on platforms without full MediaSession support
    }
    return () => {
      ownsRelativeSeek = false
      try {
        ms.metadata = null
        ms.playbackState = 'none'
      } catch {}
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto'] as MediaSessionAction[]) {
        try { ms.setActionHandler(action, null) } catch {}
      }
    }
  }, [track, profileId, isPlaying, canPlayPrevious, queue.length, onPlayNext, handlePrevious])

  const handleCycleSpeed = () => {
    const idx = AUDIO_SPEEDS.indexOf(playbackRate as (typeof AUDIO_SPEEDS)[number])
    const next = AUDIO_SPEEDS[(idx + 1) % AUDIO_SPEEDS.length] ?? 1
    setSavedPlaybackRate({ profileId, value: next })
    try {
      localStorage.setItem(audioPreferenceKey('speed', profileId), String(next))
    } catch {}
  }

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = track?.mediaType === 'radio' ? 1 : playbackRate
    }
  }, [playbackRate, track?.id, track?.mediaType])

  useEffect(() => {
    resumedTrackIdRef.current = null
    lastProgressSaveRef.current = 0
    setCurrentTime(0)
    setDuration(0)
  }, [track?.id, track?.streamUrl, profileId])

  // Web Audio Equalizer & Analyser DSP Nodes
  const [savedEqPreset, setSavedEqPreset] = useState(() => ({ profileId, value: readEqPreset(profileId) }))
  const eqPreset = savedEqPreset.profileId === profileId ? savedEqPreset.value : readEqPreset(profileId)

  const audioCtxRef = useRef<AudioContext | null>(null)
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null)
  const sourceElementRef = useRef<HTMLAudioElement | null>(null)
  const bassFilterRef = useRef<BiquadFilterNode | null>(null)
  const midFilterRef = useRef<BiquadFilterNode | null>(null)
  const trebleFilterRef = useRef<BiquadFilterNode | null>(null)
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null)
  const [sampleRate, setSampleRate] = useState<number | null>(null)
  const [runningAnalysisContext, setRunningAnalysisContext] = useState<BaseAudioContext | null>(null)

  useEffect(() => {
    const context = analyserNode?.context
    if (!context) {
      setRunningAnalysisContext(null)
      return
    }
    const syncAnalysisState = () => setRunningAnalysisContext(context.state === 'running' ? context : null)
    syncAnalysisState()
    context.addEventListener('statechange', syncAnalysisState)
    return () => context.removeEventListener('statechange', syncAnalysisState)
  }, [analyserNode])

  const radioTrack = track && (track.mediaType === 'radio' || track.mediaType === undefined) ? track : null
  const inlineAnalyser = analyserNode && analyserNode.context === runningAnalysisContext && !nowPlayingExpanded
    ? analyserNode
    : undefined
  const playbackConfirmed = Boolean(isPlaying && track && confirmedAudio?.id === track.id && confirmedAudio.streamUrl === track.streamUrl)
  useEffect(() => {
    if (!radioTrack) return
    if (playbackConfirmed && inlineAnalyser) onRadioPlayback?.(radioTrack, true, inlineAnalyser)
    else onRadioPlayback?.(radioTrack, playbackConfirmed)
  }, [radioTrack, playbackConfirmed, inlineAnalyser, onRadioPlayback])

  const releaseActiveSession = useCallback(() => {
    if (engineCleanupRef.current) {
      engineCleanupRef.current()
      engineCleanupRef.current = null
    }
    if (sessionRef.current !== null && sessionRef.current > 0) {
      const sid = sessionRef.current
      sessionRef.current = null
      closeStream(sid).catch(() => {})
    } else {
      sessionRef.current = null
    }
  }, [])

  // Initialize Web Audio graph once the <audio> element actually mounts (when track is non-null).
  // Previous mount-only effect ran while track was null and left EQ/Analyser permanently dead.
  const hasTrack = Boolean(track)
  useEffect(() => {
    const el = audioRef.current
    if (!hasTrack || !el || typeof window === 'undefined') return
    if (sourceElementRef.current === el && audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      return
    }
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextClass) return

    try {
      // If a previous AudioContext existed for an unmounted <audio>, close it cleanly
      if (audioCtxRef.current && sourceElementRef.current !== el) {
        if (audioCtxRef.current.state !== 'closed') {
          void audioCtxRef.current.close().catch(() => {})
        }
        audioCtxRef.current = null
        sourceNodeRef.current = null
        sourceElementRef.current = null
      }

      const ctx = audioCtxRef.current ?? new AudioContextClass()
      audioCtxRef.current = ctx

      const bass = ctx.createBiquadFilter()
      bass.type = 'lowshelf'
      bass.frequency.value = 150

      const mid = ctx.createBiquadFilter()
      mid.type = 'peaking'
      mid.frequency.value = 1000
      mid.Q.value = 1

      const treble = ctx.createBiquadFilter()
      treble.type = 'highshelf'
      treble.frequency.value = 4000

      const analyser = ctx.createAnalyser()
      analyser.fftSize = 64

      const gains = getEqPresetGains(eqPreset)
      bass.gain.value = gains.bass
      mid.gain.value = gains.mid
      treble.gain.value = gains.treble

      const src = ctx.createMediaElementSource(el)
      sourceNodeRef.current = src
      sourceElementRef.current = el
      bassFilterRef.current = bass
      midFilterRef.current = mid
      trebleFilterRef.current = treble

      src.connect(bass)
      bass.connect(mid)
      mid.connect(treble)
      treble.connect(analyser)
      analyser.connect(ctx.destination)

      setAnalyserNode(analyser)
      setSampleRate(ctx.sampleRate ?? null)
    } catch {
      // Gracefully fall back if Web Audio cannot capture media element
    }
  }, [hasTrack, eqPreset])

  // Apply EQ gains in decibels whenever preset or play state changes
  useEffect(() => {
    try {
      localStorage.setItem(audioPreferenceKey('eq_preset', profileId), eqPreset)
    } catch {}

    const ctx = audioCtxRef.current
    const bass = bassFilterRef.current
    const mid = midFilterRef.current
    const treble = trebleFilterRef.current
    if (!ctx || !bass || !mid || !treble) return

    if (ctx.state === 'suspended' && isPlaying) {
      ctx.resume().catch(() => {})
    }

    const gains = getEqPresetGains(eqPreset)
    bass.gain.value = gains.bass
    mid.gain.value = gains.mid
    treble.gain.value = gains.treble
  }, [eqPreset, isPlaying, profileId])

  // Close Web Audio context and Rust session on full component unmount
  useEffect(() => {
    return () => {
      releaseActiveSession()
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {})
      }
      audioCtxRef.current = null
      sourceNodeRef.current = null
      sourceElementRef.current = null
    }
  }, [releaseActiveSession])

  const moveQueueRow = (index: number, direction: QueueMove) => {
    const expected = moveAudioQueueOccurrence(queue, index, direction)
    if (!onMoveInQueue || expected === queue) return
    queueMoveFocus.current = { before: queue, expected, index: index + direction, direction }
    onMoveInQueue(queue, index, direction)
  }

  useLayoutEffect(() => {
    const move = queueMoveFocus.current
    if (!queueOpen) {
      queueMoveFocus.current = null
      setQueueAnnouncement('')
      return
    }
    if (!move || move.before === queue) return
    queueMoveFocus.current = null
    if (queue.length !== move.expected.length || !queue.every((item, index) => item === move.expected[index])) return
    const row = queueDrawerRef.current?.querySelector(`[data-queue-position="${move.index}"]`)
    const same = row?.querySelector<HTMLButtonElement>(`[data-queue-move="${move.direction}"]:not(:disabled)`)
    const fallback = row?.querySelector<HTMLButtonElement>('[data-queue-move]:not(:disabled)')
    ;(same ?? fallback)?.focus()
    setQueueAnnouncement(`Moved ${queue[move.index]?.name} to position ${move.index + 1} of ${queue.length}.`)
  }, [queue, queueOpen])

  const handleQueueEscape = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!queueOpen || event.key !== 'Escape') return
    // Own Escape only inside Up Next (including its trigger), before window Back can leave the route.
    event.preventDefault()
    event.stopPropagation()
    setQueueOpen(false)
    queueTriggerRef.current?.focus()
  }

  // Close open popovers on Escape
  useEffect(() => {
    if (phone || (!queueOpen && !timerOpen)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (queueOpen && queueDrawerRef.current?.contains(document.activeElement)) queueTriggerRef.current?.focus()
        setQueueOpen(false)
        setTimerOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [queueOpen, timerOpen, phone])

  // Load audio track and enforce audio/video mutual exclusion
  useEffect(() => {
    sourceReadyRef.current = null
    startedAudioRef.current = null
    setConfirmedAudio(null)
    if (!track) {
      releaseActiveSession()
      setError(null)
      setLoading(false)
      setPlaybackPhase(null)
      setNowPlayingExpanded(false)
      setQueueOpen(false)
      setTimerOpen(false)
      setCurrentTime(0)
      setDuration(0)
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {})
      }
      audioCtxRef.current = null
      sourceNodeRef.current = null
      sourceElementRef.current = null
      bassFilterRef.current = null
      midFilterRef.current = null
      trebleFilterRef.current = null
      setAnalyserNode(null)
      setSampleRate(null)
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      }
      return
    }

    // Stop any active video stream so audio and video never contend for Rust's single stream session
    if (activeVideoRef.current) {
      stopVideoRef.current()
    }

    if (!audioRef.current) return

    let active = true
    let ownedSavedWavUrl: string | null = null
    const currentTrack = track
    releaseActiveSession()
    const previousElement = audioRef.current
    // Do not let a prior direct source keep playing while a new manifest opens or imports its engine.
    if (previousElement.hasAttribute('src')) {
      previousElement.pause()
      previousElement.removeAttribute('src')
      previousElement.load()
    }
    dashPlaybackRef.current = false
    setError(null)
    setLoading(true)
    setPlaybackPhase('connecting')

    const failDash = (message: string) => {
      if (!active) return
      sourceReadyRef.current = null
      setConfirmedAudio(null)
      setLoading(false)
      setPlaybackPhase(null)
      setError(message)
      clearPlaybackIntent()
      releaseActiveSession()
    }

    async function loadAudio() {
      let src = currentTrack.streamUrl
      let transport: 'dash' | 'hls' | 'direct' = isDashAudioManifest(src) ? 'dash' : /\.m3u8(\?|$)/i.test(src) ? 'hls' : 'direct'
      try {
        const native = isTauri()
        const localTrack = currentTrack.mediaType === 'music' && /^la_[A-Za-z0-9]{1,32}$/.test(currentTrack.id)
          && src === `${kstreamOrigin()}/local/${currentTrack.id}/stream`
        if (native && !localTrack && !isKstreamUrl(src) && !src.startsWith('blob:')) {
          setPlaybackPhase('resolving')
          const opened = await openStream(src)
          if (!active) {
            if (opened && opened.session > 0) closeStream(opened.session).catch(() => {})
            return
          }
          if (opened) {
            if (opened.session > 0) sessionRef.current = opened.session
            src = opened.url
            transport = opened.format ?? (transport === 'dash' ? 'dash' : 'direct')
          }
        }

        if (!active || !audioRef.current) return
        setPlaybackPhase('connecting')
        const el = audioRef.current
        el.volume = volumeRef.current

        if (transport === 'dash') {
          dashPlaybackRef.current = true
          if (native ? !isKstreamUrl(src) : !isLocalDashPreview(src)) {
            failDash(native ? 'The MPEG-DASH audio could not open through Kinora’s protected stream player.'
              : 'Use the Kinora app to play MPEG-DASH audio from an external source.')
            return
          }
          const controller = new AbortController()
          engineCleanupRef.current = () => controller.abort()
          const ready = await attachDashAudio(el, src, controller.signal, failDash)
          if (!active || !ready) return
        } else if (transport === 'hls') {
          const controller = new AbortController()
          engineCleanupRef.current = () => controller.abort()
          const destroyHls = await attachHlsMedia(el, src, (msg) => {
            if (active) {
              sourceReadyRef.current = null
              setConfirmedAudio(null)
              setLoading(false)
              setPlaybackPhase(null)
              setError(msg)
              clearPlaybackIntent()
              releaseActiveSession()
            }
          }, controller.signal)
          if (!active || controller.signal.aborted) {
            destroyHls?.()
            return
          }
          if (destroyHls) {
            engineCleanupRef.current = destroyHls
          } else {
            el.src = src
          }
        } else {
          if (native && /\bLinux\b/i.test(navigator.userAgent) && isNativeSavedWav(currentTrack)) {
            const controller = new AbortController()
            let readTimedOut = false
            const timeout = window.setTimeout(() => {
              readTimedOut = true
              controller.abort()
            }, 12000)
            engineCleanupRef.current = () => {
              window.clearTimeout(timeout)
              controller.abort()
              if (ownedSavedWavUrl) URL.revokeObjectURL(ownedSavedWavUrl)
              ownedSavedWavUrl = null
            }
            try {
              const bytes = await readNativeSavedWav(currentTrack, controller.signal)
              if (!active || controller.signal.aborted) return
              ownedSavedWavUrl = URL.createObjectURL(bytes)
              src = ownedSavedWavUrl
            } catch (error) {
              if (readTimedOut) throw new SavedWavOpenError('The saved audio took too long to open. Check your download storage, then try again.')
              throw error
            } finally {
              window.clearTimeout(timeout)
            }
          }
          el.src = src
        }

        sourceReadyRef.current = { profileId, id: currentTrack.id, streamUrl: currentTrack.streamUrl, element: el }
        if (playIntentRef.current) {
          try {
            if (audioCtxRef.current?.state === 'suspended') {
              await audioCtxRef.current.resume().catch(() => {})
            }
            await el.play()
            if (!playIntentRef.current) el.pause()
            if (active) setLoading(false)
          } catch {
            if (active && sourceReadyRef.current?.element === el) {
              const refusal = el.error ? audioDecodeRefusal(el.error) : undefined
              if (ownedSavedWavUrl) {
                sourceReadyRef.current = null
                if (el.getAttribute('src') === ownedSavedWavUrl) {
                  el.removeAttribute('src')
                  el.load()
                }
                releaseActiveSession()
              }
              handlePlayFailure(refusal)
            }
          }
        } else {
          el.pause()
          if (active) {
            setLoading(false)
            setPlaybackPhase(null)
          }
        }
      } catch (error) {
        if (active) {
          const refusal = error instanceof SavedWavOpenError ? error.message : audioOpenRefusal(error)
          setLoading(false)
          setPlaybackPhase(null)
          if (transport === 'dash') failDash(refusal ?? 'The MPEG-DASH audio could not open through Kinora’s protected stream player.')
          else if (playIntentRef.current) handlePlayFailure(refusal)
          else setError(refusal ?? AUDIO_OPEN_FALLBACK)
        }
      }
    }

    void loadAudio()

    return () => {
      active = false
      sourceReadyRef.current = null
      releaseActiveSession()
    }
  }, [profileId, track?.id, track?.streamUrl, releaseActiveSession, handlePlayFailure, clearPlaybackIntent, retryAttempt])

  useEffect(() => {
    if (acknowledgedQueueReplay.current === queuedMusicReplay) return
    acknowledgedQueueReplay.current = queuedMusicReplay
    const ready = sourceReadyRef.current
    const el = audioRef.current
    if (!queuedMusicReplay || !isPlaying || !el || !ready || track?.mediaType !== 'music' ||
        queuedMusicReplay.profileId !== profileId || queuedMusicReplay.trackId !== track.id ||
        queuedMusicReplay.streamUrl !== track.streamUrl || ready.element !== el ||
        ready.profileId !== profileId || ready.id !== track.id || ready.streamUrl !== track.streamUrl) return
    // The queue selected another occurrence of the current source. Reuse its decoder.
    let active = true
    const failCurrentReplay = () => {
      if (active && sourceReadyRef.current === ready && playIntentRef.current) handlePlayFailure()
    }
    try {
      el.currentTime = 0
      setCurrentTime(0)
      if (el.paused) void el.play().catch(failCurrentReplay)
    } catch {
      failCurrentReplay()
    }
    return () => { active = false }
  }, [queuedMusicReplay, isPlaying, profileId, track?.mediaType, track?.id, track?.streamUrl, handlePlayFailure])

  useEffect(() => {
    const el = audioRef.current
    if (!el || error || !track?.mediaType || track.mediaType === 'radio' || typeof navigator === 'undefined' ||
        typeof navigator.mediaSession?.setPositionState !== 'function') return
    let published = false
    const clearPosition = () => {
      if (!published) return
      published = false
      clearMediaSessionPositionState()
    }
    const updatePosition = () => {
      const ready = sourceReadyRef.current
      if (!ready || ready.element !== el || ready.profileId !== profileId || ready.id !== track.id ||
          ready.streamUrl !== track.streamUrl || el.error || !el.seekable?.length ||
          !Number.isFinite(el.duration) || el.duration <= 0 || !Number.isFinite(el.currentTime) ||
          !Number.isFinite(el.playbackRate) || el.playbackRate <= 0) {
        clearPosition()
        return
      }
      updateMediaSessionPositionState(el.currentTime, el.duration, el.playbackRate)
      published = true
    }
    const positionEvents = ['loadedmetadata', 'durationchange', 'canplay', 'timeupdate', 'ratechange', 'seeked', 'pause']
    const clearEvents = ['emptied', 'error']
    positionEvents.forEach((event) => el.addEventListener(event, updatePosition))
    clearEvents.forEach((event) => el.addEventListener(event, clearPosition))
    updatePosition()
    return () => {
      positionEvents.forEach((event) => el.removeEventListener(event, updatePosition))
      clearEvents.forEach((event) => el.removeEventListener(event, clearPosition))
      // Do not clear another player's timeline when audio never published this one.
      clearPosition()
    }
  }, [error, profileId, track?.id, track?.streamUrl, track?.mediaType])

  // Synchronise play and pause without reloading stream session
  useEffect(() => {
    const el = audioRef.current
    if (!el || !sourceReadyRef.current || loading) return
    let active = true
    if (isPlaying) {
      if (audioCtxRef.current?.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {})
      }
      if (el.paused) {
        el.play().catch(() => {
          // A replaced track or newer transport intent owns any subsequent errors.
          if (active && sourceReadyRef.current?.element === el) {
            handlePlayFailure(el.error ? audioDecodeRefusal(el.error) : undefined)
          }
        })
      }
    } else {
      if (!el.paused) {
        el.pause()
      }
    }
    return () => { active = false }
  }, [isPlaying, track?.id, track?.streamUrl, loading, handlePlayFailure])

  // Synchronise volume level and smooth sleep-timer ramp-down
  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    if (sleepTimerRemaining && sleepTimerRemaining <= 60 && sleepTimerRemaining > 0) {
      const rampFactor = Math.max(0, sleepTimerRemaining / 60)
      el.volume = volume * rampFactor
    } else {
      el.volume = volume
    }
  }, [volume, sleepTimerRemaining])

  const uiState = useOptionalUIState()
  const registerWidget = uiState?.registerWidget
  const unregisterWidget = uiState?.unregisterWidget

  useEffect(() => {
    const bar = barRef.current
    if (!track || !bar) {
      if (unregisterWidget) unregisterWidget('audio-bar')
      else document.documentElement.style.setProperty('--audio-bar-height', '0px')
      return
    }

    const updateHeight = () => {
      const rect = bar.getBoundingClientRect()
      const bottom = Number.parseFloat(window.getComputedStyle(bar).bottom) || 0
      const reservedHeight = Math.ceil(rect.height + bottom)
      if (registerWidget) {
        registerWidget({
          id: 'audio-bar',
          kind: 'bar',
          visible: true,
          mode: 'docked',
          reservesLayout: true,
          width: Math.ceil(rect.width),
          height: reservedHeight,
        })
      } else {
        document.documentElement.style.setProperty('--audio-bar-height', `${reservedHeight}px`)
      }
    }

    updateHeight()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateHeight)
      observer.observe(bar)
      return () => {
        observer.disconnect()
        if (unregisterWidget) unregisterWidget('audio-bar')
        else document.documentElement.style.setProperty('--audio-bar-height', '0px')
      }
    }

    window.addEventListener('resize', updateHeight)
    return () => {
      window.removeEventListener('resize', updateHeight)
      if (unregisterWidget) unregisterWidget('audio-bar')
      else document.documentElement.style.setProperty('--audio-bar-height', '0px')
    }
  }, [track, registerWidget, unregisterWidget])

  const handleStop = () => {
    startedAudioRef.current = null
    releaseActiveSession()
    setPlaybackPhase(null)
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.removeAttribute('src')
      audioRef.current.load()
    }
    setNowPlayingExpanded(false)
    setPhoneMenu(false)
    setQueueOpen(false)
    setTimerOpen(false)
    onStop()
  }

  if (!track) return null

  const status = error ? 'Unavailable'
    : playbackConfirmed ? 'Playing'
    : !isPlaying ? playbackPhase === 'ended' ? 'Ended' : 'Paused'
    : playbackPhase === 'buffering' ? 'Buffering' : playbackPhase === 'resolving' ? 'Resolving' : 'Connecting'
  const spokenTrack = track.mediaType === 'podcast' || track.mediaType === 'audiobook'
  const embeddedSpokenQueue = !phone && nowPlayingExpanded && spokenTrack
  const spokenSeekable = !spokenTrack || !!audioRef.current?.seekable?.length
  const mediaKind = track.mediaType === 'radio' ? 'Live radio'
    : track.mediaType === 'audiobook' ? 'Audiobook' : track.mediaType === 'podcast' ? 'Podcast'
    : track.mediaType === 'music' ? 'Music' : 'Audio'
  const spokenTitle = track.collectionTitle?.trim()
  const displayCredit = spokenTitle || track.provider
  const phonePane = phone ? queueOpen ? 'queue' : timerOpen ? 'timer' : null : null
  const restoreNowPlayingOpener = (preferCompact: boolean) => {
    const compact = phoneOpenerRef.current
    const page = pageOpenerRef.current
    phoneOpenerRef.current = null
    pageOpenerRef.current = null
    if (!compact && !page) return
    cancelDeferredNowPlayingFocus()
    const epoch = nowPlayingFocusEpoch.current
    nowPlayingFocusFrame.current = requestAnimationFrame(() => {
      if (epoch !== nowPlayingFocusEpoch.current) return
      nowPlayingFocusFrame.current = null
      const opener = preferCompact ? visibleNowPlayingOpener(compact, page) : visibleNowPlayingOpener(page, compact)
      const active = document.activeElement
      if (!opener || (active?.isConnected && active !== opener && active !== document.body && active !== document.documentElement)) return
      opener.focus({ preventScroll: true })
    })
  }
  const closePhoneSheet = () => {
    if (phonePane) {
      setQueueOpen(false)
      setTimerOpen(false)
      if (nowPlayingExpanded) return
    }
    setNowPlayingExpanded(false)
    restoreNowPlayingOpener(true)
  }
  const openPhonePane = (pane: 'queue' | 'timer', opener: HTMLButtonElement) => {
    cancelDeferredNowPlayingFocus()
    if (!nowPlayingExpanded) phoneOpenerRef.current = phoneMoreRef.current
    else phoneActionRef.current = opener
    setPhoneMenu(false)
    setQueueOpen(pane === 'queue')
    setTimerOpen(pane === 'timer')
  }
  const timerContent = (
    <div ref={timerPaneRef} className={phone ? "audio-phone-timer-content" : "audio-timer-popover"} role={phone ? "group" : "menu"} aria-label={phone ? "Sleep timer options" : undefined}>
      {!phone && <p style={{ margin: '4px 8px', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-3)' }}>Sleep Timer</p>}
      {[15, 30, 45, 60].map((mins) => (
        <button
          key={mins}
          type="button"
          className={`audio-timer-option ${sleepTimerRemaining && Math.round(sleepTimerRemaining / 60) === mins ? 'is-active' : ''}`}
          onClick={() => {
            onSetSleepTimer?.(mins)
            phone ? closePhoneSheet() : setTimerOpen(false)
          }}
        >
          {mins} minutes
        </button>
      ))}
      <button
        type="button"
        className="audio-timer-option"
        onClick={() => {
          onSetSleepTimer?.(null)
          phone ? closePhoneSheet() : setTimerOpen(false)
        }}
      >
        Turn off timer
      </button>
    </div>
  )
  const queueContent = (
    <div id={queueDrawerId} ref={queueDrawerRef} className={phone || embeddedSpokenQueue ? "audio-phone-queue-content" : "audio-queue-drawer"} role={phone || embeddedSpokenQueue ? "group" : "dialog"} aria-label="Audio Queue">
      <span className="sr-only" role="status">{queueAnnouncement}</span>
      <div className="audio-queue-header">
        <span className="audio-queue-title">Up Next ({queue.length})</span>
        {queue.length > 0 && onClearQueue && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={onClearQueue}
          >
            Clear
          </button>
        )}
      </div>
      {queue.length === 0 ? (
        <p className="faint" style={{ padding: '16px', margin: 0, textAlign: 'center', fontSize: '0.8125rem' }}>
          Queue is empty. Add audio from your library or catalogue.
        </p>
      ) : (
        <ul className="audio-queue-list">
          {queue.map((item, idx) => (
            <li key={`${item.id}-${idx}`} className="audio-queue-item" data-queue-position={idx}>
              <div className="audio-queue-item-info">
                <span className="audio-queue-item-title">{item.name}</span>
                <span className="audio-queue-item-provider">{item.collectionTitle || item.provider}</span>
              </div>
              <div className="audio-queue-item-actions">
                {onMoveInQueue && queue.length > 1 && ([-1, 1] as const).map((direction) => (
                  <button key={direction} type="button" className="icon-btn" data-queue-move={direction}
                    disabled={idx + direction < 0 || idx + direction >= queue.length}
                    title={direction < 0 ? 'Move earlier' : 'Move later'}
                    aria-label={`Move ${item.name} ${direction < 0 ? 'earlier' : 'later'} (queue item ${idx + 1})`}
                    onClick={() => moveQueueRow(idx, direction)}>
                    <Icon name={direction < 0 ? 'up' : 'down'} size={16} />
                  </button>
                ))}
                {onRemoveFromQueue && (
                  <button type="button" className="icon-btn" onClick={() => onRemoveFromQueue(idx)}
                    aria-label={`Remove ${item.name} from queue`}>
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
  const modalNode = nowPlayingExpanded || phonePane ? (
    <AudioNowPlayingModal
      isOpen
      onClose={phone ? closePhoneSheet : () => {
        setNowPlayingExpanded(false)
        if (embeddedSpokenQueue) setQueueOpen(false)
        restoreNowPlayingOpener(false)
      }}
      focusDesktopClose={!phone && (pageOpenerRef.current !== null || phoneOpenerRef.current !== null)}
      phone={phone}
      phonePane={phonePane}
      phonePaneContent={phonePane === 'queue' ? queueContent : phonePane === 'timer' ? timerContent : undefined}
      spokenQueue={embeddedSpokenQueue ? queueContent : undefined}
      queueCount={queue.length}
      onToggleSpokenQueue={setQueueOpen}
      phoneTimerRemaining={sleepTimerRemaining}
      phoneSeekable={track.mediaType !== 'radio' && !!audioRef.current?.seekable?.length}
      canSetPhoneTimer={!!onSetSleepTimer}
      onOpenPhonePane={openPhonePane}
      phoneReturnActionRef={phoneActionRef}
      onPhoneStop={handleStop}
      onToggleShuffle={onToggleShuffle}
      shuffle={shuffle}
      onCycleRepeatMode={onCycleRepeatMode}
      repeatMode={repeatMode}
      onPrevious={canPlayPrevious || track.mediaType !== 'radio' ? handlePrevious : undefined}
      track={track}
      isPlaying={isPlaying}
      playbackStatus={status}
      volume={volume}
      onTogglePlay={handleTogglePlay}
      onVolumeChange={onVolumeChange}
      onPlayNext={onPlayNext}
      hasQueue={queue.length > 0}
      eqPreset={eqPreset}
      onSelectEqPreset={(value) => setSavedEqPreset({ profileId, value })}
      analyserNode={analyserNode}
      sampleRate={sampleRate}
      currentTime={currentTime}
      duration={duration}
      onSeek={spokenSeekable ? handleSeek : undefined}
      onSkip={spokenSeekable ? handleSkip : undefined}
      playbackRate={playbackRate}
      onCycleSpeed={handleCycleSpeed}
      onUpdateLyrics={onUpdateLyrics}
      audiobookBookmarks={track.mediaType === 'audiobook' ? {
        profileId, readPosition: readAudiobookBookmarkPosition, jumpTo: jumpToAudiobookBookmark,
      } : undefined}
    />
  ) : null

  const isOnDemandAudio = track.mediaType !== 'radio'
  const isSeekable = isOnDemandAudio && Number.isFinite(duration) && duration > 0 &&
    !!compactSeekOwner && compactSeekOwner === sourceReadyRef.current &&
    compactSeekOwner.profileId === profileId && compactSeekOwner.id === track.id &&
    compactSeekOwner.streamUrl === track.streamUrl

  return (
    <>
      <aside ref={barRef} className={`audio-player-bar material-surface${phone ? " audio-player-quiet" : ""}`} data-material-surface="audioBar" aria-label="Audio Playback Bar">
        <audio
          ref={audioRef}
          onProgress={(event) => {
            refreshCompactSeek(event.currentTarget)
            restorePodcastPosition(event.currentTarget)
          }}
          onEmptied={() => setCompactSeekOwner(null)}
          onSeeking={(event) => {
            if (isCurrentAudioSource(event.currentTarget) && !event.currentTarget.ended) {
              setPlaybackPhase(phase => phase === 'ended' ? null : phase)
            }
          }}
          onWaiting={(event) => reportAudioBuffering(event.currentTarget)}
          onStalled={(event) => reportAudioBuffering(event.currentTarget)}
          onPlaying={(event) => {
            const ready = sourceReadyRef.current
            if (!ready || ready.element !== event.currentTarget || ready.profileId !== profileId ||
                ready.id !== track.id || ready.streamUrl !== track.streamUrl) return
            if (playIntentRef.current) {
              startedAudioRef.current = { ready, occurrence: queuedMusicReplay }
              setConfirmedAudio(track)
              const el = event.currentTarget
              if (track.mediaType === 'music' && musicHistoryOccurrence && event.nativeEvent.isTrusted &&
                  !el.paused && !el.ended && !el.error && el.currentSrc && el.readyState >= el.HAVE_CURRENT_DATA) {
                onMusicHistoryPlayback?.(musicHistoryOccurrence)
              }
            }
            setLoading(false)
            setPlaybackPhase(null)
            setError(null)
            refreshCompactSeek(event.currentTarget)
            event.currentTarget.playbackRate = isOnDemandAudio ? playbackRate : 1
          }}
          onError={(event) => {
            const el = event.currentTarget
            // DASH owns its own safe decoder and manifest errors. A cancelled or retired decoder
            // must not paint an error over a different track, nor close that track's native handle.
            if (dashPlaybackRef.current || !isCurrentAudioSource(el) || !el.error || el.error.code === 1) return
            setCompactSeekOwner(null)
            startedAudioRef.current = null
            setConfirmedAudio(null)
            sourceReadyRef.current = null
            setLoading(false)
            setPlaybackPhase(null)
            setError(audioDecodeRefusal(el.error))
            clearPlaybackIntent()
            releaseActiveSession()
          }}
          onPause={(event) => {
            const el = event.currentTarget
            const ready = sourceReadyRef.current
            if (el.ended || !el.paused || !ready || ready.element !== el || ready.profileId !== profileId ||
                ready.id !== track.id || ready.streamUrl !== track.streamUrl) return

            const started = startedAudioRef.current
            startedAudioRef.current = null
            setConfirmedAudio(null)
            if (playIntentRef.current) {
              // An already playing decoder can pause without a Kinora action. Don't mistake an
              // old occurrence, an opening stream, or the pause before natural completion for it.
              if (!started || started.ready !== ready || started.occurrence !== queuedMusicReplay || el.ended || el.error) return
              setLoading(false)
              clearPlaybackIntent()
            }
            savePausedAudiobookPosition(el)
            savePausedPodcastPosition(el)
            setPlaybackPhase(null)
          }}
          onTimeUpdate={() => {
            if (audioRef.current) {
              const nowSec = audioRef.current.currentTime
              setCurrentTime(nowSec)
              const canSaveProgress = (podcastResumeKey && resumedTrackIdRef.current === podcastResumeKey &&
                isCurrentPodcastSource(audioRef.current) && !audioRef.current.seeking) ||
                (track.mediaType === 'audiobook' && resumedTrackIdRef.current === audiobookResumeKey)
              if (canSaveProgress && nowSec > 0 && !audioRef.current.ended) {
                const nowMs = Date.now()
                if (nowMs - lastProgressSaveRef.current >= 5000) {
                  lastProgressSaveRef.current = nowMs
                  saveEpisodePlaybackProgress(progressTrackId(track), Math.round(nowSec * 1000), false, profileId)
                }
              }
            }
          }}
          onDurationChange={(event) => {
            refreshCompactSeek(event.currentTarget)
            if (audioRef.current) {
              setDuration(Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0)
            }
          }}
          onLoadedMetadata={(event) => {
            refreshCompactSeek(event.currentTarget)
            if (audioRef.current) {
              const dur = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : 0
              setDuration(dur)
              audioRef.current.playbackRate = isOnDemandAudio ? playbackRate : 1
              restoreAudiobookPosition(audioRef.current)
              restorePodcastPosition(audioRef.current)
            }
          }}
          onCanPlay={(event) => {
            refreshCompactSeek(event.currentTarget)
            restoreAudiobookPosition(event.currentTarget)
            restorePodcastPosition(event.currentTarget)
          }}
          onEnded={(event) => {
            if (!isCurrentAudioSource(event.currentTarget) || !event.currentTarget.ended) return
            startedAudioRef.current = null
            setConfirmedAudio(null)
            if (playIntentRef.current && repeatMode === 'one' && audioRef.current) {
              audioRef.current.currentTime = 0
              setCurrentTime(0)
              if (track.mediaType === 'podcast' || track.mediaType === 'audiobook') {
                saveEpisodePlaybackProgress(progressTrackId(track), 0, false, profileId)
              }
              void audioRef.current.play().catch(() => {})
              return
            }
            // A lone Music item is the whole repeat-all set. Reuse only this decoder
            // and only if its current finite seekable range still includes the beginning.
            const el = event.currentTarget
            if (playIntentRef.current && repeatMode === 'all' && queue.length === 0 && track.mediaType === 'music') {
              const owner = readCompactSeekOwner(el, 0)
              if (owner) {
                try {
                  el.currentTime = 0
                  setCurrentTime(0)
                  setPlaybackPhase('connecting')
                  void el.play().catch(() => {
                    if (sourceReadyRef.current === owner && el.paused) {
                      handlePlayFailure('Kinora could not repeat this track.')
                    }
                  })
                  return
                } catch {
                  // A lost seek range falls through to the usual end behaviour.
                }
              }
            }
            if (track.mediaType === 'podcast' || track.mediaType === 'audiobook') {
              saveEpisodePlaybackProgress(progressTrackId(track), 0, true, profileId)
            }
            if (playIntentRef.current && queue.length > 0 && onPlayNext) {
              onPlayNext()
            } else {
              setLoading(false)
              setPlaybackPhase('ended')
              clearPlaybackIntent()
            }
          }}
        />
        <div className="audio-player-container">
          {/* Track identity */}
          <button
            type="button"
            className="audio-player-info"
            onClick={(event) => {
              if (phone) {
                setPhoneMenu(false)
                phoneOpenerRef.current = event.currentTarget
              }
              cancelDeferredNowPlayingFocus()
              pageOpenerRef.current = null
              setNowPlayingExpanded(true)
            }}
            style={{ cursor: 'pointer' }}
            title={phone ? 'Open Now Playing' : 'Click to expand Now Playing Visualizer'}
            aria-label={phone ? `Open Now Playing: ${track.name}` : 'Expand Now Playing Visualizer'}
            aria-haspopup={phone ? 'dialog' : undefined}
          >
            <div className="audio-player-avatar" style={{ '--track-hue': track.accentHue ?? 210 } as React.CSSProperties}>
              {cover.src ? (
                <Art key={cover.imageKey} src={cover.src} candidateSrcs={cover.candidateSrcs} alt={track.name} contentId={cover.contentId}
                  className="audio-player-avatar-img" fallbackIcon={track.mediaType === 'podcast' ? 'podcast' : track.mediaType === 'audiobook' ? 'book' : track.mediaType === 'music' ? 'music' : 'radio'} />
              ) : (
                <Icon name={track.mediaType === 'podcast' ? 'podcast' : track.mediaType === 'audiobook' ? 'book' : track.mediaType === 'music' ? 'music' : 'radio'} size={18} />
              )}
            </div>
            <div className="audio-player-text">
              <div className="audio-player-title-row">
                <span className="audio-player-name">{track.name}</span>
                {!phone && <span className={`audio-player-live-badge${track.mediaType === 'radio' ? '' : ' is-media-kind'}`}>{mediaKind}</span>}
              </div>
              <span className="audio-player-provider">{phone
                ? track.mediaType === 'radio' ? (status === 'Playing' ? 'Live radio' : status)
                  : status === 'Playing' || status === 'Paused' ? displayCredit || mediaKind : status
                : displayCredit}</span>
            </div>
          </button>

          {phone ? <>
            <button type="button" className="audio-player-btn audio-player-btn-main audio-quiet-play"
              onClick={handleTogglePlay} aria-label={isPlaying ? 'Pause audio' : 'Play audio'}>
              <Icon name={isPlaying ? 'pause' : 'play'} size={22} />
            </button>
            <button type="button" className="audio-quiet-more" ref={phoneMoreRef}
              aria-label="More audio controls" aria-haspopup="menu" aria-expanded={phoneMenu}
              aria-controls={phoneMenu ? phoneMenuId : undefined}
              onClick={() => setPhoneMenu((open) => !open)}>
              <Icon name="more" size={22} />
            </button>
            {phoneMenu && <div id={phoneMenuId} className="audio-quiet-menu material-surface"
              data-material-surface="menu" ref={phoneMenuRef} role="menu" aria-label="More audio controls">
              <button type="button" role="menuitem" tabIndex={-1} onClick={(event) => openPhonePane('queue', event.currentTarget)}>
                <Icon name="queue" size={20} /> <span>Up Next</span>
              </button>
              {onSetSleepTimer && <button type="button" role="menuitem" tabIndex={-1} onClick={(event) => openPhonePane('timer', event.currentTarget)}>
                <Icon name="moon" size={20} /> <span>Sleep timer</span>
                {sleepTimerRemaining !== null && <small>{Math.ceil(sleepTimerRemaining / 60)} min</small>}
              </button>}
              <button type="button" role="menuitem" tabIndex={-1} className="audio-quiet-danger" onClick={handleStop}>
                <span className="audio-stop-mark" aria-hidden="true" /> <span>Stop playback</span>
              </button>
            </div>}
          </> : <>
          {/* Playback Controls */}
          <div className="audio-player-center">
            <div className="audio-player-controls">
              {onToggleShuffle && (
                <button
                  type="button"
                  className={`audio-player-btn audio-player-btn-secondary ${shuffle ? 'is-active' : ''}`}
                  onClick={onToggleShuffle}
                  aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                  aria-pressed={shuffle}
                  title={shuffle ? 'Shuffle On' : 'Shuffle Off'}
                >
                  <Icon name="swap" size={14} />
                </button>
              )}
              {(canPlayPrevious || isOnDemandAudio) && (
                <button
                  type="button"
                  className="audio-player-btn audio-player-btn-secondary"
                  onClick={handlePrevious}
                  aria-label="Previous track or restart"
                  title="Previous track"
                >
                  <Icon name="left" size={15} />
                </button>
              )}
              {isOnDemandAudio && (
                <button
                  type="button"
                  className="audio-player-btn audio-player-btn-secondary audio-skip-btn"
                  onClick={() => handleSkip(-15)}
                  aria-label="Rewind 15 seconds"
                  title="Back 15s"
                >
                  -15s
                </button>
              )}
              <button
                type="button"
                className="audio-player-btn audio-player-btn-main"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {loading ? (
                  <span className="audio-player-spinner" aria-hidden="true" />
                ) : (
                  <Icon name={isPlaying ? 'pause' : 'play'} size={20} />
                )}
              </button>
              {isOnDemandAudio && (
                <button
                  type="button"
                  className="audio-player-btn audio-player-btn-secondary audio-skip-btn"
                  onClick={() => handleSkip(30)}
                  aria-label="Skip forward 30 seconds"
                  title="Forward 30s"
                >
                  +30s
                </button>
              )}
              {isOnDemandAudio && (
                <button
                  type="button"
                  className="audio-player-btn audio-player-btn-secondary audio-speed-btn"
                  onClick={handleCycleSpeed}
                  aria-label={`Playback speed ${playbackRate}x`}
                  title="Change playback speed"
                >
                  {playbackRate}x
                </button>
              )}
              {queue.length > 0 && onPlayNext && (
                <button
                  type="button"
                  className="audio-player-btn audio-player-btn-secondary"
                  onClick={onPlayNext}
                  aria-label="Play next track in queue"
                  title="Next track"
                >
                  <Icon name="skip" size={16} />
                </button>
              )}
              {onCycleRepeatMode && (
                <button
                  type="button"
                  className={`audio-player-btn audio-player-btn-secondary ${repeatMode !== 'off' ? 'is-active' : ''}`}
                  onClick={onCycleRepeatMode}
                  aria-label={`Repeat mode: ${repeatMode}`}
                  aria-pressed={repeatMode !== 'off'}
                  title={repeatMode === 'one' ? 'Repeat One' : repeatMode === 'all' ? 'Repeat All' : 'Repeat Off'}
                >
                  <Icon name="refresh" size={14} />
                  {repeatMode === 'one' && <span style={{ fontSize: '0.62rem', fontWeight: 700, marginLeft: 1 }}>1</span>}
                </button>
              )}
            </div>
            {isSeekable && (
              <div className="audio-player-seek-row">
                <span className="audio-player-time">{formatAudioClock(currentTime)}</span>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={1}
                  value={Math.min(currentTime, duration)}
                  onChange={(e) => handleCompactSeek(parseFloat(e.target.value))}
                  data-native-range-keys="true"
                  aria-label="Seek audio position"
                  className="audio-player-seek-slider"
                />
                <span className="audio-player-time">{formatAudioClock(duration)}</span>
              </div>
            )}
          </div>

          {/* Volume, Sleep Timer, Queue & Close */}
          <div className="audio-player-side">
            {/* Sleep Timer */}
            <div className="audio-player-timer-control">
              <button
                type="button"
                className={`audio-player-btn audio-player-btn-secondary ${sleepTimerRemaining ? 'is-active' : ''}`}
                onClick={() => {
                  setTimerOpen(!timerOpen)
                  setQueueOpen(false)
                }}
                ref={timerTriggerRef}
                aria-label="Sleep timer"
                aria-expanded={timerOpen}
                title="Sleep timer"
              >
                <Icon name="timer" size={16} />
                {sleepTimerRemaining !== null && (
                  <span className="audio-timer-countdown">
                    {Math.floor(sleepTimerRemaining / 60)}m
                  </span>
                )}
              </button>
              {timerOpen && timerContent}
            </div>

            {/* Queue Drawer Button */}
            <div className="audio-player-queue-control" onKeyDown={handleQueueEscape}>
              <button
                type="button"
                className={`audio-player-btn audio-player-btn-secondary ${queueOpen ? 'is-active' : ''}`}
                ref={queueTriggerRef}
                aria-expanded={queueOpen}
                aria-controls={queueOpen ? queueDrawerId : undefined}
                onClick={() => {
                  setQueueOpen(!queueOpen)
                  setTimerOpen(false)
                }}
                aria-label="Audio queue"
                title="Playback queue"
              >
                <Icon name="queue" size={16} />
                {queue.length > 0 && <span className="audio-badge-counter">{queue.length}</span>}
              </button>
              {queueOpen && !embeddedSpokenQueue && queueContent}
            </div>

            <div className="audio-player-volume-group">
              <Icon name={volume === 0 ? 'mute' : 'volume'} size={18} />
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                aria-label="Audio volume"
                className="audio-player-volume-slider"
              />
            </div>
            <button
              type="button"
              className="audio-player-btn audio-player-btn-secondary audio-player-expand"
              onClick={() => {
                cancelDeferredNowPlayingFocus()
                pageOpenerRef.current = null
                phoneOpenerRef.current = null
                setNowPlayingExpanded(true)
              }}
              aria-label="Expand Now Playing visualizer"
              title="Expand visualizer"
            >
              <Icon name="fullscreen" size={16} />
            </button>
            <button
              type="button"
              className="audio-player-btn audio-player-btn-close"
              onClick={handleStop}
              aria-label="Stop playback"
              title="Close player"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          </>}
        </div>
        {error && (
          <div className="audio-player-status-row">
            <div className="audio-player-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="audio-player-error-dismiss"
                aria-label="Dismiss audio playback error"
                onClick={() => setError(null)}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          </div>
        )}
        {!error && playbackPhase && (
          <div className="audio-player-status-row">
            <span className="faint" role="status">
              {playbackPhase === 'buffering' ? 'Buffering audio…' : playbackPhase === 'resolving' ? 'Resolving audio source…' : playbackPhase === 'ended' ? 'Audio playback ended.' : 'Connecting to audio stream…'}
            </span>
          </div>
        )}
      </aside>
      {modalNode && typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode}
    </>
  )
}
