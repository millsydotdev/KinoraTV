import { canLinkRadioStation } from '../lib/radioStationLinks'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTauri, testSourceConnection } from '../lib/native'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import type { MediaResource, PersonalMediaLibraryState, PersonalResourceItem, VerificationStatus } from '../data/personalLibrary'
import { initialPersonalLibraryState, isSportsPublisherFeedRecord } from '../data/personalLibrary'
import { getPodcastQueue, getPodcastQueueRevision, savePodcastQueue } from './podcastSubscriptions'
import {
  moveAudioQueueOccurrence, newAudioQueueRevision, parseAudioQueueOrder, prepareAudioQueueOrder,
  publishAudioQueueOrder, restoreAudioQueueOrder, type QueueMove, type StoredAudioQueueTrack,
} from '../lib/audioQueueOrder'

import { localMusicFavouriteIds, localMusicFavouriteRef, localMusicFavouriteTrackId } from '../lib/localMusicFavourites'
import { isSportsPublisherFeed, publisherFeedUrl } from '../lib/publisherFeeds'
import { canBindRadioSchedule, importedRadioScheduleEndpoint, radioScheduleEndpoint } from '../lib/radioSchedule'
import { mergePortablePersonalMediaItems, portablePersonalMediaItems } from '../lib/portablePersonalMedia'

const STORAGE_KEY = 'kinora.personalMediaLibrary.v1'
const PORTABLE_PERSONAL_MODE = 'saved-items-without-sources'
const BUILTIN_RESOURCE_IDS = new Set(DISCOVERED_RESOURCES.map((resource) => resource.id))

function configuredResourceIds(state: PersonalMediaLibraryState): Set<string> {
  return new Set([
    ...Object.keys(state.customResources),
    ...Object.entries(state.items).filter(([, item]) => item?.customResource).map(([id]) => id),
  ])
}

function getPersonalLibraryStorageKey(profileId: string): string {
  return profileId === 'default' ? STORAGE_KEY : `${STORAGE_KEY}.${profileId}`
}

function loadPersonalLibrary(profileId: string): PersonalMediaLibraryState {
  const key = getPersonalLibraryStorageKey(profileId)
  try {
    const saved = localStorage.getItem(key)
    if (saved) {
      const parsed = JSON.parse(saved) as PersonalMediaLibraryState
      if (parsed && parsed.version === 1 && typeof parsed.items === 'object') return parsed
    }
  } catch {
    // Storage unavailable or corrupted: fallback to empty initial state
  }
  return initialPersonalLibraryState
}

export interface AudioTrackState {
  id: string
  name: string
  provider: string
  collectionTitle?: string
  streamUrl: string
  artworkUrl?: string
  accentHue?: number
  mediaType?: 'radio' | 'podcast' | 'audiobook' | 'music' | 'stream'
  lyrics?: string
}

export interface QueuedMusicReplay {
  profileId: string
  trackId: string
  streamUrl: string
}

function getQueueStorageKey(profileId: string): string {
  return profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`
}

function getQueueOrderStorageKey(profileId: string): string {
  return `kinora.audio_queue_order.v1.${profileId}`
}

function getRecentStationsStorageKey(profileId: string): string {
  return profileId === 'default' ? 'kinora.recently_played_stations.v1' : `kinora.recently_played_stations.v1.${profileId}`
}

function loadAudioQueue(profileId: string): AudioTrackState[] {
  try {
    const raw = localStorage.getItem(getQueueStorageKey(profileId))
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAudioQueueTrack[]
      const ordinary = parsed.filter((track) => track.mediaType !== 'podcast')
      const layout = parseAudioQueueOrder(localStorage.getItem(getQueueOrderStorageKey(profileId)))
      return restoreAudioQueueOrder(ordinary, getPodcastQueue(profileId), getPodcastQueueRevision(profileId), layout)
    }
  } catch {}
  return getPodcastQueue(profileId)
}

function loadRecentStations(profileId: string): AudioTrackState[] {
  try {
    const raw = localStorage.getItem(getRecentStationsStorageKey(profileId))
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((track): track is AudioTrackState => Boolean(track && typeof track === 'object' && track.provider !== 'Custom Radio Stream' && (track.mediaType === 'radio' || track.mediaType === undefined)))
      }
    }
  } catch {}
  return []
}

export function usePersonalMediaLibrary(profileId = 'default') {
  const [libraryRecord, setLibraryRecord] = useState(() => ({ profileId, value: loadPersonalLibrary(profileId) }))
  const libraryState = libraryRecord.profileId === profileId ? libraryRecord.value : loadPersonalLibrary(profileId)
  const committedLibrary = useRef({ profileId, value: libraryState })
  useLayoutEffect(() => {
    committedLibrary.current = { profileId, value: libraryState }
  }, [libraryState, profileId])
  const setLibraryState = useCallback((updater: PersonalMediaLibraryState | ((prev: PersonalMediaLibraryState) => PersonalMediaLibraryState)) => {
    setLibraryRecord((record) => {
      const prev = record.profileId === profileId ? record.value : loadPersonalLibrary(profileId)
      return { profileId, value: typeof updater === 'function' ? updater(prev) : updater }
    })
  }, [profileId])

  // Reload when profileId changes
  useEffect(() => {
    setLibraryRecord({ profileId, value: loadPersonalLibrary(profileId) })
  }, [profileId])

  // Synchronize to localStorage
  useEffect(() => {
    if (libraryRecord.profileId !== profileId) return
    try {
      const key = getPersonalLibraryStorageKey(profileId)
      localStorage.setItem(key, JSON.stringify(libraryRecord.value))
    } catch {
      // Storage full or private mode
    }
  }, [libraryRecord, profileId])

  // Real-time verification status cache (in-memory per session)
  const [verificationOverrides, setVerificationOverrides] = useState<Record<string, { status: VerificationStatus; lastVerified: string; notes?: string }>>({})

  // Audio playback state
  const [audioStateProfileId, setAudioStateProfileId] = useState(profileId)
  const [currentAudio, setCurrentAudio] = useState<{ track: AudioTrackState; occurrence: object } | null>(null)
  const [isAudioPlayingState, setIsAudioPlaying] = useState(false)
  const isAudioPlaying = audioStateProfileId === profileId && isAudioPlayingState
  const [audioVolume, setAudioVolume] = useState(0.8)
  const [heardStation, setHeardStation] = useState<{ profileId: string; station: AudioTrackState; analyser: AnalyserNode | null } | null>(null)
  const [audioErrorState, setAudioError] = useState<string | null>(null)
  const audioError = audioStateProfileId === profileId ? audioErrorState : null
  const activeSelection = audioStateProfileId === profileId ? currentAudio : null
  const activeAudio = activeSelection?.track ?? null
  const musicHistoryOccurrence = activeAudio?.mediaType === 'music' ? activeSelection?.occurrence ?? null : null
  const currentMusicHistoryOccurrence = useRef<object | null>(null)
  const heardMusicOccurrences = useRef(new WeakSet<object>())
  useLayoutEffect(() => {
    currentMusicHistoryOccurrence.current = musicHistoryOccurrence
    return () => { currentMusicHistoryOccurrence.current = null }
  }, [musicHistoryOccurrence])
  const reportMusicHistoryPlayback = useCallback((occurrence: object) => {
    if (currentMusicHistoryOccurrence.current === occurrence) heardMusicOccurrences.current.add(occurrence)
  }, [])
  const [audioHistoryState, setAudioHistory] = useState<AudioTrackState[]>([])
  const audioHistory = audioStateProfileId === profileId ? audioHistoryState : []
  const [audioQueueState, setAudioQueueState] = useState(() => ({ profileId, tracks: loadAudioQueue(profileId) }))
  const audioQueue = audioQueueState.profileId === profileId ? audioQueueState.tracks : loadAudioQueue(profileId)
  const updateAudioQueue = useCallback((update: (tracks: AudioTrackState[]) => AudioTrackState[]) => {
    setAudioQueueState((state) => ({
      profileId,
      tracks: update(state.profileId === profileId ? state.tracks : loadAudioQueue(profileId)),
    }))
  }, [profileId])
  const [audioShuffle, setAudioShuffle] = useState(false)
  const [audioRepeatMode, setAudioRepeatMode] = useState<'off' | 'all' | 'one'>('off')
  const [queuedMusicReplay, setQueuedMusicReplay] = useState<QueuedMusicReplay | null>(null)
  const [recentlyPlayedState, setRecentlyPlayedState] = useState(() => ({ profileId, tracks: loadRecentStations(profileId) }))
  const recentlyPlayedStations = recentlyPlayedState.profileId === profileId ? recentlyPlayedState.tracks : loadRecentStations(profileId)
  const updateRecentlyPlayedStations = useCallback((update: (tracks: AudioTrackState[]) => AudioTrackState[]) => {
    setRecentlyPlayedState((state) => ({
      profileId,
      tracks: update(state.profileId === profileId ? state.tracks : loadRecentStations(profileId)),
    }))
  }, [profileId])
  const [sleepTimerState, setSleepTimerState] = useState(() => ({ profileId, remaining: null as number | null }))
  const sleepTimerRemaining = sleepTimerState.profileId === profileId ? sleepTimerState.remaining : null
  const sleepDeadline = useRef<{ profileId: string; wall: number; monotonic: number } | null>(null)
  useLayoutEffect(() => {
    return () => {
      if (sleepDeadline.current?.profileId === profileId) sleepDeadline.current = null
    }
  }, [profileId])

  useEffect(() => {
    setAudioQueueState({ profileId, tracks: loadAudioQueue(profileId) })
    setQueuedMusicReplay(null)
    setRecentlyPlayedState({ profileId, tracks: loadRecentStations(profileId) })
    setCurrentAudio(null)
    setHeardStation(null)
    setIsAudioPlaying(false)
    setAudioError(null)
    setAudioHistory([])
    setSleepTimerState({ profileId, remaining: null })
    setAudioStateProfileId(profileId)
  }, [profileId])

  useEffect(() => {
    try {
      if (audioQueueState.profileId !== profileId) return
      const ordinaryKey = getQueueStorageKey(profileId)
      const orderKey = getQueueOrderStorageKey(profileId)
      const { tracks } = audioQueueState
      const mixed = tracks.some((track) => track.mediaType === 'podcast') && tracks.some((track) => track.mediaType !== 'podcast')
      const snapshot = prepareAudioQueueOrder(tracks, mixed && isTauri() ? newAudioQueueRevision() : undefined)
      localStorage.setItem(ordinaryKey, JSON.stringify(snapshot.ordinary))
      if (!snapshot.layout) localStorage.removeItem(orderKey)
      void savePodcastQueue(tracks, profileId, snapshot.layout?.revision).then(() => {
        if (snapshot.layout) publishAudioQueueOrder(localStorage, ordinaryKey, orderKey, snapshot.layout, getPodcastQueueRevision(profileId))
      }).catch(() => { /* A partial save must not publish a mixed order. */ })
    } catch {}
  }, [audioQueueState, profileId])

  useEffect(() => {
    if (recentlyPlayedState.profileId !== profileId) return
    try {
      localStorage.setItem(getRecentStationsStorageKey(profileId), JSON.stringify(recentlyPlayedState.tracks.filter((track) => track.provider !== 'Custom Radio Stream' && (track.mediaType === 'radio' || track.mediaType === undefined))))
    } catch {}
  }, [recentlyPlayedState, profileId])

  const stopAudio = useCallback(() => {
    const stoppedDeadline = sleepDeadline.current
    if (stoppedDeadline) {
      sleepDeadline.current = null
      setSleepTimerState((state) => state.profileId === stoppedDeadline.profileId && state.remaining !== null
        ? { ...state, remaining: null } : state)
    }
    setQueuedMusicReplay(null)
    setIsAudioPlaying(false)
    setHeardStation(null)
    setCurrentAudio(null)
    setAudioError(null)
  }, [])

  const sleepTimerActive = sleepTimerRemaining !== null
  useEffect(() => {
    if (!sleepTimerActive) return
    const checkDeadline = () => {
      const deadline = sleepDeadline.current
      if (!deadline || deadline.profileId !== profileId) return
      const remainingMs = Math.min(deadline.wall - Date.now(), deadline.monotonic - performance.now())
      if (remainingMs <= 0) {
        sleepDeadline.current = null
        setSleepTimerState({ profileId, remaining: null })
        stopAudio()
        return
      }
      const remaining = Math.ceil(remainingMs / 1000)
      setSleepTimerState((state) => state.profileId === profileId && state.remaining === remaining
        ? state : { profileId, remaining })
    }
    const interval = window.setInterval(checkDeadline, 1000)
    document.addEventListener('visibilitychange', checkDeadline)
    window.addEventListener('focus', checkDeadline)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', checkDeadline)
      window.removeEventListener('focus', checkDeadline)
    }
  }, [sleepTimerActive, profileId, stopAudio])

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) {
      sleepDeadline.current = null
      setSleepTimerState({ profileId, remaining: null })
      return
    }
    const elapsed = minutes * 60_000
    sleepDeadline.current = { profileId, wall: Date.now() + elapsed, monotonic: performance.now() + elapsed }
    setSleepTimerState({ profileId, remaining: Math.ceil(elapsed / 1000) })
  }, [profileId])

  const addToQueue = useCallback((track: AudioTrackState) => {
    updateAudioQueue((prev) => [...prev, track])
  }, [updateAudioQueue])

  const removeFromQueue = useCallback((index: number) => {
    updateAudioQueue((prev) => prev.filter((_, i) => i !== index))
  }, [updateAudioQueue])

  const moveInQueue = useCallback((snapshot: readonly AudioTrackState[], index: number, direction: QueueMove) => {
    // A stale row cannot move another occurrence or entry in a newer profile view.
    updateAudioQueue((current) => current === snapshot ? moveAudioQueueOccurrence(current, index, direction) : current)
  }, [updateAudioQueue])

  const clearQueue = useCallback(() => {
    updateAudioQueue(() => [])
  }, [updateAudioQueue])

  const updateAudioLyrics = useCallback((lyrics: string) => {
    setCurrentAudio((prev) => (prev ? { ...prev, track: { ...prev.track, lyrics } } : null))
  }, [])

  const selectAudio = useCallback((track: AudioTrackState, queuedReplay = false) => {
    const occurrence = {}
    setQueuedMusicReplay(queuedReplay ? { profileId, trackId: track.id, streamUrl: track.streamUrl } : null)
    setCurrentAudio((prev) => {
      const previous = prev?.track
      if (prev && previous && previous.id !== track.id &&
          (previous.mediaType !== 'music' || heardMusicOccurrences.current.has(prev.occurrence))) {
        setAudioHistory((hist) => [previous, ...hist.filter((h) => h.id !== previous.id)].slice(0, 25))
      }
      // An explicit duplicate queue occurrence can reuse the same active decoder.
      if (prev && previous?.mediaType === 'music' && track.mediaType === 'music' &&
          previous.id === track.id && previous.streamUrl === track.streamUrl) {
        return { track, occurrence: prev.occurrence }
      }
      return { track, occurrence }
    })
    setHeardStation((previous) => previous?.station.id === track.id && previous.station.streamUrl === track.streamUrl ? previous : null)
    setIsAudioPlaying(true)
    setAudioError(null)
  }, [profileId])

  const playAudio = useCallback((track: AudioTrackState) => selectAudio(track), [selectAudio])

  // Promote the selected object, not every queued entry with the same ID.
  const promoteQueuedAudio = useCallback((track: AudioTrackState) => {
    updateAudioQueue((previous) => {
      const selected = previous.indexOf(track)
      if (selected < 0) return previous
      return previous.filter((_, index) => index !== selected)
    })
    playAudio(track)
  }, [playAudio, updateAudioQueue])

  const reportRadioPlayback = useCallback((station: AudioTrackState, playbackStarted: boolean, analyser?: AnalyserNode) => {
    if (!activeAudio || activeAudio.id !== station.id || activeAudio.streamUrl !== station.streamUrl ||
      (station.mediaType !== 'radio' && station.mediaType !== undefined)) return
    setHeardStation((previous) => {
      if (!playbackStarted) return previous ? null : previous
      const liveAnalyser = analyser ?? null
      if (previous?.station === station && previous.profileId === profileId && previous.analyser === liveAnalyser) return previous
      return { profileId, station, analyser: liveAnalyser }
    })
    if (playbackStarted) {
      updateRecentlyPlayedStations((prev) => {
        if (prev[0] === station) return prev
        return [station, ...prev.filter((t) => t.id !== station.id && t.streamUrl !== station.streamUrl)].slice(0, 10)
      })
    }
  }, [activeAudio, profileId, updateRecentlyPlayedStations])
  const radioPlaybackConfirmed = Boolean(isAudioPlaying && heardStation?.profileId === profileId &&
    heardStation.station.id === activeAudio?.id && heardStation.station.streamUrl === activeAudio?.streamUrl)

  const playAudioSequence = useCallback((sequence: readonly AudioTrackState[]) => {
    const [first, ...remaining] = sequence
    if (!first) return
    // Put the selected album first without discarding unrelated upcoming media.
    const sequenceIds = new Set(sequence.map((track) => track.id))
    updateAudioQueue((queue) => [...remaining, ...queue.filter((track) => !sequenceIds.has(track.id))])
    playAudio(first)
  }, [playAudio, updateAudioQueue])

  const playNextInQueue = useCallback(() => {
    updateAudioQueue((prev) => {
      if (prev.length === 0) return prev
      const pickIdx = audioShuffle && prev.length > 1 ? Math.floor(Math.random() * prev.length) : 0
      const nextTrack = prev[pickIdx]
      const rest = prev.filter((_, i) => i !== pickIdx)
      if (nextTrack) {
        if (audioRepeatMode === 'all' && activeAudio) {
          rest.push(activeAudio)
        }
        // Identical source identity is not the same as this selected queue occurrence.
        const sameMusicSource = activeAudio?.mediaType === 'music' && nextTrack.mediaType === 'music' &&
          activeAudio.id === nextTrack.id && activeAudio.streamUrl === nextTrack.streamUrl
        selectAudio(nextTrack, sameMusicSource)
      }
      return rest
    })
  }, [audioShuffle, audioRepeatMode, activeAudio, selectAudio, updateAudioQueue])

  const playPreviousTrack = useCallback(() => {
    setAudioHistory((hist) => {
      if (hist.length === 0) return hist
      const [prevTrack, ...rest] = hist
      if (prevTrack) {
        setQueuedMusicReplay(null)
        const occurrence = {}
        setCurrentAudio((selection) => {
          const cur = selection?.track
          if (cur && cur.id !== prevTrack.id) {
            updateAudioQueue((q) => [cur, ...q.filter((item) => item.id !== cur.id)])
          }
          return { track: prevTrack, occurrence }
        })
        setIsAudioPlaying(true)
        setAudioError(null)
      }
      return rest
    })
  }, [updateAudioQueue])

  const toggleAudioShuffle = useCallback(() => {
    setAudioShuffle((s) => !s)
  }, [])

  const cycleAudioRepeatMode = useCallback(() => {
    setAudioRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
  }, [])

  const toggleAudioPlay = useCallback(() => {
    setIsAudioPlaying((prev) => !prev)
  }, [])

  const toggleResourcePlayback = useCallback((resource: MediaResource) => {
    if (isSportsPublisherFeedRecord(resource)) return
    if (resource.category === 'radio') {
      const owner = committedLibrary.current
      if (owner.profileId !== profileId) return
      const current = DISCOVERED_RESOURCES.find((entry) => entry.id === resource.id) ??
        owner.value.customResources[resource.id] ?? owner.value.items[resource.id]?.customResource
      if (!current || resource.playbackUrl !== current.playbackUrl || !canLinkRadioStation(current, (id) => owner.value.items[id]?.enabled !== false)) return
    }
    const streamUrl = resource.playbackUrl
    if (!streamUrl) return
    if (activeAudio?.id === resource.id && activeAudio.streamUrl === streamUrl) {
      toggleAudioPlay()
      return
    }
    const mediaType = resource.category === 'radio' ? 'radio'
      : resource.category === 'podcasts' ? 'podcast'
      : resource.category === 'audiobooks' ? 'audiobook'
      : resource.category === 'music' ? 'music'
      : 'stream'
    playAudio({
      id: resource.id,
      name: resource.name,
      provider: resource.provider,
      streamUrl,
      artworkUrl: resource.artworkUrl,
      accentHue: resource.accentHue,
      mediaType,
    })
  }, [activeAudio, playAudio, profileId, toggleAudioPlay])

  const isResourcePlaying = useCallback((resource: MediaResource) =>
    isAudioPlaying && activeAudio?.id === resource.id && activeAudio.streamUrl === resource.playbackUrl,
  [activeAudio, isAudioPlaying])

  // Merged view of all available resources (discovered + custom user additions)
  const allResources = useMemo(() => {
    const list: MediaResource[] = [...DISCOVERED_RESOURCES]
    for (const custom of Object.values(libraryState.customResources)) {
      if (!list.some((r) => r.id === custom.id)) {
        list.push(custom)
      }
    }
    // Apply runtime verification overrides if any
    return list.map((res) => {
      const override = isSportsPublisherFeedRecord(res) ? undefined : verificationOverrides[res.id]
      if (override) {
        return {
          ...res,
          verificationStatus: override.status,
          lastVerified: override.lastVerified,
          compatibilityNotes: override.notes ? `${res.compatibilityNotes ?? ''} (Recent check: ${override.notes})` : res.compatibilityNotes,
        }
      }
      return res
    })
  }, [libraryState.customResources, verificationOverrides])

  // Resolve personal library items with full resource details
  const mySources = useMemo(() => {
    return Object.values(libraryState.items).filter((item) => !localMusicFavouriteTrackId(item.resourceId)).map((item) => {
      const resource = allResources.find((r) => r.id === item.resourceId) ?? item.customResource
      return {
        ...item,
        resource,
      }
    }).filter((item): item is PersonalResourceItem & { resource: MediaResource } => !!item.resource)
  }, [libraryState.items, allResources])

  const localMusicFavourites = useMemo(() => localMusicFavouriteIds(libraryState.items), [libraryState.items])

  const setLocalMusicFavourite = useCallback((trackId: string, favourite: boolean): boolean => {
    const ref = localMusicFavouriteRef(trackId)
    if (!ref || committedLibrary.current.profileId !== profileId) return false
    const changedAt = Date.now()
    const apply = (current: PersonalMediaLibraryState) => {
      const existing = current.items[ref]
      if (favourite && existing?.resourceId === ref && existing.isFavourite) return current
      if (!favourite && !Object.hasOwn(current.items, ref)) return current
      const items = { ...current.items }
      if (favourite) items[ref] = { resourceId: ref, isFavourite: true, addedAt: changedAt }
      else delete items[ref]
      return { ...current, items, lastUpdated: changedAt }
    }
    const previous = committedLibrary.current.value
    const next = apply(previous)
    if (next === previous) return true
    try {
      localStorage.setItem(getPersonalLibraryStorageKey(profileId), JSON.stringify(next))
    } catch {
      return false
    }
    committedLibrary.current = { profileId, value: next }
    setLibraryState(apply)
    return true
  }, [profileId, setLibraryState])

  const isInPersonalLibrary = useCallback((resourceId: string): boolean => {
    return !!libraryState.items[resourceId]
  }, [libraryState.items])

  const isResourceFavourite = useCallback((resourceId: string): boolean => {
    return !!libraryState.items[resourceId]?.isFavourite
  }, [libraryState.items])

  const getResourceNotes = useCallback((resourceId: string): string => {
    return libraryState.items[resourceId]?.notes ?? ''
  }, [libraryState.items])

  const addToPersonalLibrary = useCallback((resourceId: string, notes?: string) => {
    setLibraryState((prev) => {
      if (prev.items[resourceId]) {
        if (notes !== undefined) {
          return {
            ...prev,
            items: {
              ...prev.items,
              [resourceId]: { ...prev.items[resourceId], notes },
            },
            lastUpdated: Date.now(),
          }
        }
        return prev
      }
      const newItem: PersonalResourceItem = {
        resourceId,
        addedAt: Date.now(),
        notes: notes ?? '',
        isFavourite: false,
      }
      return {
        ...prev,
        items: { ...prev.items, [resourceId]: newItem },
        lastUpdated: Date.now(),
      }
    })
  }, [setLibraryState])

  const removeFromPersonalLibrary = useCallback((resourceId: string) => {
    setLibraryState((prev) => {
      const nextItems = { ...prev.items }
      delete nextItems[resourceId]
      const nextCustom = { ...prev.customResources }
      // If it was a custom resource, remove it as well
      delete nextCustom[resourceId]
      return {
        ...prev,
        items: nextItems,
        customResources: nextCustom,
        lastUpdated: Date.now(),
      }
    })
  }, [setLibraryState])

  const toggleResourceFavourite = useCallback((resourceId: string) => {
    setLibraryState((prev) => {
      const existing = prev.items[resourceId]
      if (existing) {
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: { ...existing, isFavourite: !existing.isFavourite },
          },
          lastUpdated: Date.now(),
        }
      }
      // If not yet in personal library, add it directly as favourite
      return {
        ...prev,
        items: {
          ...prev.items,
          [resourceId]: {
            resourceId,
            addedAt: Date.now(),
            isFavourite: true,
            notes: '',
          },
        },
        lastUpdated: Date.now(),
      }
    })
  }, [setLibraryState])

  const updateResourceNotes = useCallback((resourceId: string, notes: string) => {
    setLibraryState((prev) => {
      const existing = prev.items[resourceId]
      if (existing) {
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: { ...existing, notes },
          },
          lastUpdated: Date.now(),
        }
      }
      return {
        ...prev,
        items: {
          ...prev.items,
          [resourceId]: {
            resourceId,
            addedAt: Date.now(),
            notes,
            isFavourite: false,
          },
        },
        lastUpdated: Date.now(),
      }
    })
  }, [])

  const addCustomResource = useCallback((resource: Omit<MediaResource, 'id'>, notes?: string): string => {
    const id = `custom-res-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const fullResource: MediaResource = {
      ...resource,
      id,
      dateDiscovered: new Date().toISOString().slice(0, 10),
      lastVerified: new Date().toISOString().slice(0, 10),
    }

    setLibraryState((prev) => ({
      ...prev,
      customResources: { ...prev.customResources, [id]: fullResource },
      items: {
        ...prev.items,
        [id]: {
          resourceId: id,
          addedAt: Date.now(),
          notes: notes ?? '',
          isFavourite: false,
          customResource: fullResource,
        },
      },
      lastUpdated: Date.now(),
    }))
    return id
  }, [])

  const saveSportsPublisherFeed = useCallback((resource: Omit<MediaResource, 'id'>, notes?: string): 'saved' | 'exists' | 'failed' => {
    const url = publisherFeedUrl(resource.url)
    if (!url || !isSportsPublisherFeed(resource) || committedLibrary.current.profileId !== profileId) return 'failed'
    const previous = committedLibrary.current.value
    const duplicate = Object.values(previous.items).some((item) => {
      const saved = previous.customResources[item.resourceId] ?? item.customResource
      return saved && isSportsPublisherFeed(saved) && publisherFeedUrl(saved.url) === url
    })
    if (duplicate) return 'exists'
    const timestamp = Date.now()
    const id = `custom-res-${timestamp.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const saved = { ...resource, id, url, discoveryUrl: url }
    const item = { resourceId: id, addedAt: timestamp, notes: notes ?? '', isFavourite: false, customResource: saved }
    const merge = (current: PersonalMediaLibraryState) => ({
      ...current, items: { ...current.items, [id]: item },
      customResources: { ...current.customResources, [id]: saved }, lastUpdated: timestamp,
    })
    const next = merge(previous)
    try {
      localStorage.setItem(getPersonalLibraryStorageKey(profileId), JSON.stringify(next))
    } catch {
      return 'failed'
    }
    committedLibrary.current = { profileId, value: next }
    setLibraryState(merge)
    return 'saved'
  }, [profileId, setLibraryState])

  const toggleSourceEnabled = useCallback((resourceId: string) => {
    setLibraryState((prev) => {
      const item = prev.items[resourceId]
      if (!item) return prev
      const current = item.enabled !== false
      return {
        ...prev,
        items: {
          ...prev.items,
          [resourceId]: {
            ...item,
            enabled: !current,
          },
        },
        lastUpdated: Date.now(),
      }
    })
  }, [setLibraryState])

  const isSourceEnabled = useCallback((resourceId: string): boolean => {
    const item = libraryState.items[resourceId]
    return item ? item.enabled !== false : true
  }, [libraryState.items])

  const setRadioScheduleBinding = useCallback((resourceId: string, address: string | null): 'saved' | 'duplicate' | 'failed' => {
    if (committedLibrary.current.profileId !== profileId) return 'failed'
    const current = committedLibrary.current.value
    const item = current.items[resourceId]
    const resource = current.customResources[resourceId] ?? item?.customResource
    if (!item?.customResource || item.enabled === false || resource?.id !== resourceId || !canBindRadioSchedule(resource)) return 'failed'
    const endpoint = address === null ? undefined : radioScheduleEndpoint(address)
    if (endpoint === null) return 'failed'
    if (endpoint && Object.values(current.items).some(other => other.resourceId !== resourceId &&
      radioScheduleEndpoint(other.radioScheduleUrl) === endpoint)) return 'duplicate'
    if (endpoint === item.radioScheduleUrl) return 'saved'
    const now = Date.now()
    const merge = (state: PersonalMediaLibraryState): PersonalMediaLibraryState => {
      const target = state.items[resourceId]
      const source = state.customResources[resourceId] ?? target?.customResource
      if (!target?.customResource || target.enabled === false || source?.playbackUrl !== resource.playbackUrl ||
          source?.url !== resource.url || !canBindRadioSchedule(source)) return state
      return { ...state, items: { ...state.items, [resourceId]: { ...target, radioScheduleUrl: endpoint } }, lastUpdated: now }
    }
    const next = merge(current)
    try {
      localStorage.setItem(getPersonalLibraryStorageKey(profileId), JSON.stringify(next))
    } catch {
      return 'failed'
    }
    committedLibrary.current = { profileId, value: next }
    setLibraryState(merge)
    return 'saved'
  }, [profileId, setLibraryState])

  const updateSourceConfig = useCallback((resourceId: string, updates: Partial<MediaResource>, notes?: string) => {
    if (committedLibrary.current.profileId !== profileId) return false
    const current = committedLibrary.current.value
    const previousResource = current.customResources[resourceId] ?? current.items[resourceId]?.customResource
    if (previousResource && isSportsPublisherFeedRecord(previousResource)) {
      const item = current.items[resourceId]
      if (!item) return false
      const replacement = updates.url?.trim() ? publisherFeedUrl(updates.url) : previousResource.url
      if (!replacement) return false
      const changedEndpoint = replacement !== previousResource.url
      if (changedEndpoint && Object.values(current.items).some((other) => {
        const resource = current.customResources[other.resourceId] ?? other.customResource
        return other.resourceId !== resourceId && resource && isSportsPublisherFeedRecord(resource) &&
          publisherFeedUrl(resource.url) === replacement
      })) return false
      const nextResource: MediaResource = {
        ...previousResource, name: updates.name?.trim() || previousResource.name,
        provider: updates.provider?.trim() || previousResource.provider,
        url: replacement, discoveryUrl: replacement, playbackUrl: undefined, playbackType: undefined,
        ...(changedEndpoint ? { verificationStatus: 'discovered', lastVerified: 'Not checked' } : {}),
      }
      const nextItem = {
        ...item, customResource: nextResource, notes: notes ?? item.notes,
        ...(changedEndpoint ? { checkStatus: undefined, lastChecked: undefined } : {}),
      }
      const now = Date.now()
      const merge = (previous: PersonalMediaLibraryState): PersonalMediaLibraryState => ({
        ...previous, items: { ...previous.items, [resourceId]: nextItem },
        customResources: { ...previous.customResources, [resourceId]: nextResource }, lastUpdated: now,
      })
      const next = merge(current)
      try {
        localStorage.setItem(getPersonalLibraryStorageKey(profileId), JSON.stringify(next))
      } catch {
        return false
      }
      committedLibrary.current = { profileId, value: next }
      setLibraryState(merge)
      return true
    }
    setLibraryState((prev) => {
      const nextCustom = { ...prev.customResources }
      const custom = nextCustom[resourceId]
      if (custom) {
        nextCustom[resourceId] = { ...custom, ...updates }
      }

      const item = prev.items[resourceId]
      const nextItems = { ...prev.items }
      if (item) {
        const edited = custom ? nextCustom[resourceId] : item.customResource
        const previous = custom ?? item.customResource
        const invalidatesSchedule = item.radioScheduleUrl !== undefined && (
          !canBindRadioSchedule(edited) || edited?.playbackUrl !== previous?.playbackUrl || edited?.url !== previous?.url
        )
        nextItems[resourceId] = {
          ...item,
          notes: notes !== undefined ? notes : item.notes,
          customResource: edited,
          ...(invalidatesSchedule ? { radioScheduleUrl: undefined } : {}),
        }
      }

      return {
        ...prev,
        customResources: nextCustom,
        items: nextItems,
        lastUpdated: Date.now(),
      }
    })
  }, [profileId, setLibraryState])

  const verifyResourceNow = useCallback(async (resourceId: string) => {
    const res = allResources.find((r) => r.id === resourceId)
    if (!res || isSportsPublisherFeedRecord(res)) return

    if (!isTauri()) {
      setVerificationOverrides((prev) => ({
        ...prev,
        [resourceId]: {
          status: 'unsupported',
          lastVerified: 'Not checked',
          notes: 'Availability checks require Kinora desktop; no browser request was sent.',
        },
      }))
      return
    }

    setVerificationOverrides((prev) => ({
      ...prev,
      [resourceId]: {
        status: 'discovered',
        lastVerified: 'Verifying...',
        notes: 'Checking endpoint availability...',
      },
    }))

    let ok = false
    let status: VerificationStatus = res.verificationStatus

    try {
      const targetUrl = res.playbackUrl ?? res.url
      try {
        const testRes = await testSourceConnection(targetUrl)
        if (testRes && testRes.ok) {
          ok = true
          status = res.playbackUrl ? 'working' : 'verified'
        } else {
          ok = false
          status = 'unavailable'
        }
      } catch {
        ok = false
        status = 'unavailable'
      }
      const today = new Date().toISOString().slice(0, 10)
      setVerificationOverrides((prev) => ({
        ...prev,
        [resourceId]: {
          status,
          lastVerified: today,
          notes: ok ? 'Endpoint responded successfully.' : 'Connection timed out or unreachable.',
        },
      }))

      setLibraryState((prev) => {
        const item = prev.items[resourceId]
        if (!item) return prev
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: {
              ...item,
              lastChecked: Date.now(),
              checkStatus: ok ? 'online' : 'offline',
            },
          },
          lastUpdated: Date.now(),
        }
      })
    } catch {
      const today = new Date().toISOString().slice(0, 10)
      setVerificationOverrides((prev) => ({
        ...prev,
        [resourceId]: {
          status: 'unavailable',
          lastVerified: today,
          notes: 'Probe failed to reach destination server.',
        },
      }))

      setLibraryState((prev) => {
        const item = prev.items[resourceId]
        if (!item) return prev
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: {
              ...item,
              lastChecked: Date.now(),
              checkStatus: 'offline',
            },
          },
          lastUpdated: Date.now(),
        }
      })
    }
  }, [allResources])

  const exportPersonalLibrary = useCallback((): string => {
    const exportData = {
      app: 'Kinora',
      version: 1,
      exportedAt: new Date().toISOString(),
      items: libraryState.items,
      customResources: libraryState.customResources,
    }
    return JSON.stringify(exportData, null, 2)
  }, [libraryState])

  const exportPortablePersonalLibrary = useCallback((): string => JSON.stringify({
    app: 'Kinora',
    version: 1,
    mode: PORTABLE_PERSONAL_MODE,
    exportedAt: new Date().toISOString(),
    items: portablePersonalMediaItems(libraryState.items, configuredResourceIds(libraryState), BUILTIN_RESOURCE_IDS),
    customResources: {},
  }, null, 2), [libraryState])

  const importPersonalLibrary = useCallback((jsonString: string): { success: boolean; count: number; error?: string } => {
    let data: unknown
    try {
      data = JSON.parse(jsonString)
    } catch {
      return { success: false, count: 0, error: 'Invalid JSON file format.' }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { success: false, count: 0, error: 'Invalid JSON file format.' }
    }
    const backup = data as Record<string, unknown>
    const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
    if (backup.app !== 'Kinora' || backup.version !== 1 || !isRecord(backup.items) || !isRecord(backup.customResources)) {
      return { success: false, count: 0, error: 'Invalid personal library backup format.' }
    }
    const importedItems = backup.items as Record<string, PersonalResourceItem>
    const importedCustom = backup.customResources as Record<string, MediaResource>
    if (Object.entries(importedItems).some(([id, item]) =>
      !isRecord(item) || item.resourceId !== id || typeof item.addedAt !== 'number' || !Number.isFinite(item.addedAt) || typeof item.isFavourite !== 'boolean' ||
      (item.notes !== undefined && typeof item.notes !== 'string') || (item.tags !== undefined && (!Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== 'string')))
    ) || Object.entries(importedCustom).some(([id, resource]) =>
      !isRecord(resource) || resource.id !== id || typeof resource.name !== 'string' || typeof resource.description !== 'string' ||
      typeof resource.category !== 'string' || typeof resource.subcategory !== 'string' || typeof resource.url !== 'string' ||
      typeof resource.provider !== 'string' || typeof resource.discoveryUrl !== 'string' || !Array.isArray(resource.tags) ||
      resource.tags.some((tag) => typeof tag !== 'string')
    )) {
      return { success: false, count: 0, error: 'Invalid personal library backup format.' }
    }
    const current = libraryState
    const portable = backup.mode === PORTABLE_PERSONAL_MODE
    if (portable && Object.keys(importedCustom).length > 0) {
      return { success: false, count: 0, error: 'Invalid personal library backup format.' }
    }
    const safeImported = portable
      ? portablePersonalMediaItems(importedItems, configuredResourceIds(current), BUILTIN_RESOURCE_IDS)
      : importedItems
    const count = Object.keys(safeImported).length
    const items = portable ? mergePortablePersonalMediaItems(current.items, safeImported) : { ...current.items, ...safeImported }
    const customResources = { ...current.customResources, ...importedCustom }
    for (const id of portable ? [] : new Set([...Object.keys(safeImported), ...Object.keys(importedCustom)])) {
      const item = items[id]
      if (!item || item.radioScheduleUrl === undefined) continue
      const previous = current.customResources[id] ?? current.items[id]?.customResource
      const canonical = customResources[id]
      const endpoint = importedRadioScheduleEndpoint(item, canonical, previous)
      if (endpoint !== item.radioScheduleUrl) {
        // Reconcile the saved station's mirror only after validating the original binding.
        // That lets an explicit future link round-trip for the newly imported stream.
        items[id] = {
          ...item, radioScheduleUrl: endpoint,
          ...(item.customResource?.id === id && canBindRadioSchedule(canonical) ? { customResource: canonical } : {}),
        }
      }
    }
    const next = { ...current, items, customResources, lastUpdated: Date.now() }
    try {
      localStorage.setItem(getPersonalLibraryStorageKey(profileId), JSON.stringify(next))
    } catch {
      return { success: false, count: 0, error: 'Could not save the imported personal library.' }
    }
    setLibraryState(next)
    return { success: true, count }
  }, [libraryState, profileId, setLibraryState])

  return {
    allResources,
    mySources,
    localMusicFavourites,
    setLocalMusicFavourite,
    isInPersonalLibrary,
    isResourceFavourite,
    getResourceNotes,
    addToPersonalLibrary,
    removeFromPersonalLibrary,
    toggleResourceFavourite,
    updateResourceNotes,
    toggleSourceEnabled,
    isSourceEnabled,
    updateSourceConfig,
    setRadioScheduleBinding,
    addCustomResource,
    saveSportsPublisherFeed,
    verifyResourceNow,
    exportPersonalLibrary,
    exportPortablePersonalLibrary,
    importPersonalLibrary,
    // Audio Player controls
    currentAudio: activeAudio,
    isAudioPlaying,
    audioVolume,
    audioError,
    audioQueue,
    audioHistory,
    musicHistoryOccurrence,
    reportMusicHistoryPlayback,
    audioShuffle,
    audioRepeatMode,
    queuedMusicReplay: queuedMusicReplay?.profileId === profileId ? queuedMusicReplay : null,
    recentlyPlayedStations,
    radioPlaybackConfirmed,
    radioAnalyser: radioPlaybackConfirmed ? heardStation?.analyser ?? null : null,
    reportRadioPlayback,
    sleepTimerRemaining,
    playAudio,
    promoteQueuedAudio,
    playAudioSequence,
    stopAudio,
    toggleAudioPlay,
    toggleResourcePlayback,
    isResourcePlaying,
    setAudioVolume,
    setAudioError,
    addToQueue,
    removeFromQueue,
    moveInQueue,
    clearQueue,
    playNextInQueue,
    playPreviousTrack,
    toggleAudioShuffle,
    cycleAudioRepeatMode,
    setSleepTimer,
    updateAudioLyrics,
  }
}

export type PersonalMediaLibrary = ReturnType<typeof usePersonalMediaLibrary>
