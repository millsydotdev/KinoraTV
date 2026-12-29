import { cataloguePublisherLabel, cataloguePublisherName } from '../data/cataloguePublisher'
import { canProbeResourceEndpoint, hasDirectResourcePlayback } from '../data/provenance'
import { canLinkRadioStation } from '../lib/radioStationLinks'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTauri, testSourceConnection } from '../lib/native'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import type { MediaResource, PersonalMediaLibraryState, PersonalResourceItem, ResourceEndpointCheck } from '../data/personalLibrary'
import { initialPersonalLibraryState, isNewsPublisherFeedRecord, isSportsPublisherFeedRecord } from '../data/personalLibrary'
import { canSavePodcastQueue, hasConfirmedRetiredPodcastLegacy, getPodcastQueue, getPodcastQueueRevision, reloadPodcastProfile, savePodcastQueue } from './podcastSubscriptions'
import {
  hasConfirmedAudioQueueOrder, moveAudioQueueOccurrence, newAudioQueueRevision, parseAudioQueueOrder, prepareAudioQueueOrder,
  publishAudioQueueOrder, restoreAudioQueueOrder, type QueueMove, type StoredAudioQueueTrack,
} from '../lib/audioQueueOrder'

import {
  localMusicFavouriteIds,
  localMusicFavouriteRef,
  localMusicFavouriteTrackId,
  serverMusicFavouriteIds,
  serverMusicFavouriteRef,
  serverMusicFavouriteTrackId,
} from '../lib/localMusicFavourites'
import {
  getMusicHistoryStorage,
  isPersistableMusicHistoryTrack,
  musicHistoryStorageKey,
  readMusicHistory,
  recordMusicHistoryEntry,
  writeMusicHistory,
  type MusicHistoryEntry,
} from '../lib/musicHistory'
import { isPublisherFeed, publisherFeedUrl, readPublisherSourceReceipt } from '../lib/publisherFeeds'
import { canBindRadioSchedule, importedRadioScheduleEndpoint, radioScheduleEndpoint } from '../lib/radioSchedule'
import { mergePortablePersonalMediaItems, portablePersonalMediaItems } from '../lib/portablePersonalMedia'
import { PLAYLIST_RADIO_ID_PREFIX } from './playlists'
import { presentResourceArtwork } from '../lib/resourceArtwork'

const STORAGE_KEY = 'kinora.personalMediaLibrary.v1'
const PORTABLE_PERSONAL_MODE = 'saved-items-without-sources'
const BUILTIN_RESOURCE_IDS = new Set(DISCOVERED_RESOURCES.map((resource) => resource.id))
const resourceEndpointIdentity = (resource: MediaResource) => JSON.stringify([resource.id, resource.url, resource.playbackUrl ?? null, resource.resourceType, resource.playbackType ?? null])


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
  if (typeof window === 'undefined') return initialPersonalLibraryState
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
  podcastCreditSource?: 'itunes' | 'atom' | 'catalogue'
  /** Modal-selected transient podcast audition; never persisted or queued. */
  podcastPreview?: true
  collectionTitle?: string
  streamUrl: string
  artworkUrl?: string
  accentHue?: number
  mediaType?: 'radio' | 'podcast' | 'audiobook' | 'music' | 'stream'
  lyrics?: string
}

// Music track provider labels are display credit, not an owner identifier.
// Use the exact source identity already used by decoder replay (id + address)
// for history/queue membership, not a bare catalogue ID. These private keys
// are transient comparisons only; never publish or persist them separately.
function audioMembershipKey(track: AudioTrackState): string {
  return track.mediaType === 'music'
    ? JSON.stringify(['music', track.id, track.streamUrl])
    : JSON.stringify(['other', track.id])
}

function sameAudioMembership(a: AudioTrackState, b: AudioTrackState): boolean {
  return audioMembershipKey(a) === audioMembershipKey(b)
}

export interface QueuedMusicReplay {
  profileId: string
  trackId: string
  streamUrl: string
}

// Imported source URLs may carry credentials. Never serialize, admit legacy
// bytes into playback, or infer their current owner from a bare ID.
const isImportedRadio = (track: unknown): boolean => Boolean(track && typeof track === 'object' &&
  'id' in track && typeof track.id === 'string' && track.id.startsWith(PLAYLIST_RADIO_ID_PREFIX))
const refuseImportedRadio = (_track: AudioTrackState) => false

function getQueueStorageKey(profileId: string): string {
  return profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`
}

function getQueueOrderStorageKey(profileId: string): string {
  return `kinora.audio_queue_order.v1.${profileId}`
}

function getRecentStationsStorageKey(profileId: string): string {
  return profileId === 'default' ? 'kinora.recently_played_stations.v1' : `kinora.recently_played_stations.v1.${profileId}`
}

function getAudioShuffleStorageKey(profileId: string): string {
  return `kinora.audio_shuffle.v1.${profileId}`
}

function getAudioRepeatStorageKey(profileId: string): string {
  return `kinora.audio_repeat.v1.${profileId}`
}

function readAudioShuffle(profileId: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(getAudioShuffleStorageKey(profileId)) === '1'
  } catch {
    return false
  }
}

function readAudioRepeatMode(profileId: string): 'off' | 'all' | 'one' {
  if (typeof window === 'undefined') return 'off'
  try {
    const raw = localStorage.getItem(getAudioRepeatStorageKey(profileId))
    return raw === 'all' || raw === 'one' ? raw : 'off'
  } catch {
    return 'off'
  }
}

export type AudioQueueSaveStatus = 'idle' | 'saving' | 'saved' | 'unconfirmed' | 'session-only' | 'unavailable' | 'order-unavailable' | 'conflict' | 'retired-legacy' | 'retired-legacy-reviewed'
type NativeQueueIdentity = { queue: string; revision: string | null }
type QueueAuthority = { ordinaryRaw:string|null; layoutRaw:string|null; native:NativeQueueIdentity|null; attempted:NativeQueueIdentity|null; retiredLegacy:boolean; reviewedLegacy:boolean }
const nativeQueueIdentity=(profileId:string):NativeQueueIdentity=>({queue:JSON.stringify(getPodcastQueue(profileId)),revision:getPodcastQueueRevision(profileId)})
const sameQueueIdentity=(a:NativeQueueIdentity|null,b:NativeQueueIdentity|null)=>Boolean(a&&b&&a.queue===b.queue&&a.revision===b.revision)

function readOrdinaryQueue(profileId: string): { raw:string|null; tracks:StoredAudioQueueTrack[] } | null {
  const raw = localStorage.getItem(getQueueStorageKey(profileId))
  if (raw === null) return {raw,tracks:[]}
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some(track => !track || typeof track !== 'object' ||
    typeof track.id !== 'string' || typeof track.name !== 'string' || typeof track.provider !== 'string' || typeof track.streamUrl !== 'string' || track.podcastPreview===true)) return null
  return {raw,tracks:parsed as StoredAudioQueueTrack[]}
}

function loadAudioQueue(profileId: string): { tracks: AudioTrackState[]; available: boolean; initialStatus: AudioQueueSaveStatus; authority:QueueAuthority|null } {
  const unavailable={tracks:[],available:false,initialStatus:'unavailable' as const,authority:null}
  if (typeof window === 'undefined') return unavailable
  try {
    const parsed = readOrdinaryQueue(profileId)
    if (!parsed) return unavailable
    // Preserve legacy bytes and unrelated tracks for inspection, but do not
    // admit a mixed snapshot whose private owner/order cannot be established.
    if (parsed.tracks.some(isImportedRadio)) return {
      ...unavailable, tracks: parsed.tracks.filter(track => !isImportedRadio(track))
        .map(({_kinoraQueueRevision: _revision, ...track}) => track),
    }
    const layoutRaw=localStorage.getItem(getQueueOrderStorageKey(profileId))
    const authority:QueueAuthority={ordinaryRaw:parsed.raw,layoutRaw,native:null,attempted:null,retiredLegacy:false,reviewedLegacy:false}
    // Preview reads existing legacy queue without new private plaintext.
    if (!isTauri()) return { tracks: parsed.tracks.map(({_kinoraQueueRevision: _revision, ...track}) => track), available: true, initialStatus: 'idle',authority }
    if(!canSavePodcastQueue(profileId))return unavailable
    const legacy=parsed.tracks.some(track=>track.mediaType==='podcast')
    // A confirmed-empty retirement marker intentionally preserves prior bytes
    // while making them ineligible for playback/migration. Any other legacy
    // ownership is unresolved and remains unavailable.
    if(legacy&&!hasConfirmedRetiredPodcastLegacy(profileId))return unavailable
    authority.retiredLegacy=legacy
    const ordinary = parsed.tracks.filter(track => track.mediaType !== 'podcast')
    const layout = parseAudioQueueOrder(layoutRaw)
    const podcast = getPodcastQueue(profileId), revision = getPodcastQueueRevision(profileId)
    if (podcast.some(isImportedRadio)) return unavailable
    authority.native=nativeQueueIdentity(profileId)
    const mixed = ordinary.length > 0 && podcast.length > 0
    const initialStatus = legacy ? 'retired-legacy' : mixed && !hasConfirmedAudioQueueOrder(ordinary, podcast, revision, layout) ? 'order-unavailable' : 'idle'
    return { tracks: restoreAudioQueueOrder(ordinary, podcast, revision, legacy?null:layout), available: true, initialStatus,authority }
  } catch { return unavailable }
}

const newQueueState = (profileId: string,owner:object) => ({ profileId,owner, ...loadAudioQueue(profileId), request: null as object | null })
const unadmittedQueueState=(profileId:string,owner:object):ReturnType<typeof newQueueState>=>({
  profileId,owner,tracks:[],available:false,initialStatus:'unavailable',authority:null,request:null,
})

async function persistAudioQueue(tracks: AudioTrackState[], profileId: string, authority:QueueAuthority, current: () => boolean): Promise<AudioQueueSaveStatus> {
  try {
    if (!current() || tracks.some(track=>isImportedRadio(track)||track.podcastPreview)) return 'unconfirmed'
    const admitted=readOrdinaryQueue(profileId)
    const ordinaryKey=getQueueStorageKey(profileId),orderKey=getQueueOrderStorageKey(profileId)
    if(!admitted || admitted.tracks.some(isImportedRadio) || admitted.raw!==authority.ordinaryRaw || localStorage.getItem(orderKey)!==authority.layoutRaw)return 'conflict'
    const native = isTauri()
    const hasPodcast = tracks.some(track => track.mediaType === 'podcast')
    if (!native && hasPodcast) return 'session-only'
    if (native && (!canSavePodcastQueue(profileId) || !sameQueueIdentity(nativeQueueIdentity(profileId),authority.native)))return 'conflict'
    if(authority.retiredLegacy&&(!authority.reviewedLegacy||!hasConfirmedRetiredPodcastLegacy(profileId)))return 'conflict'
    const mixed = hasPodcast && tracks.some(track => track.mediaType !== 'podcast')
    const snapshot = prepareAudioQueueOrder(tracks, mixed && native ? newAudioQueueRevision() : undefined)
    if (native && mixed && !snapshot.layout) return 'unconfirmed'
    const raw = JSON.stringify(snapshot.ordinary)
    if (!current()) return 'unconfirmed'
    localStorage.setItem(ordinaryKey, raw)
    if (localStorage.getItem(ordinaryKey) !== raw) return 'unconfirmed'
    authority.ordinaryRaw=raw
    authority.retiredLegacy=false;authority.reviewedLegacy=false
    if (native) {
      const attempted={queue:JSON.stringify(tracks.filter(track=>track.mediaType==='podcast')),revision:snapshot.layout?.revision??null}
      authority.attempted=attempted
      if (!await savePodcastQueue(tracks, profileId, snapshot.layout?.revision, current) || !current()) return 'unconfirmed'
      if (!sameQueueIdentity(nativeQueueIdentity(profileId),attempted)) return 'unconfirmed'
      authority.native=attempted;authority.attempted=null
    }
    if (!current()) return 'unconfirmed'
    if(localStorage.getItem(ordinaryKey)!==raw || localStorage.getItem(orderKey)!==authority.layoutRaw)return 'conflict'
    if (snapshot.layout) {
      if (!publishAudioQueueOrder(localStorage, ordinaryKey, orderKey, snapshot.layout, getPodcastQueueRevision(profileId))) return 'unconfirmed'
      authority.layoutRaw=JSON.stringify(snapshot.layout)
    } else {
      localStorage.removeItem(orderKey)
      if (localStorage.getItem(orderKey) !== null) return 'unconfirmed'
      authority.layoutRaw=null
    }
    return current() && localStorage.getItem(ordinaryKey) === raw ? 'saved' : 'unconfirmed'
  } catch { return 'unconfirmed' }
}

function loadRecentStations(profileId: string): AudioTrackState[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(getRecentStationsStorageKey(profileId))
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((track): track is AudioTrackState => Boolean(track && typeof track === 'object' && track.provider !== 'Custom Radio Stream' && !isImportedRadio(track) && (track.mediaType === 'radio' || track.mediaType === undefined)))
      }
    }
  } catch {}
  return []
}

const standaloneOwnerCurrent = () => true

export function usePersonalMediaLibrary(profileId = 'default', ownerCurrent: () => boolean = standaloneOwnerCurrent, admittedOwner?:object, importedRadioCurrent: (track: AudioTrackState) => boolean = refuseImportedRadio) {
  const localOwner=useMemo(()=>({profileId}),[profileId])
  const queueOwner=admittedOwner??localOwner
  const [libraryRecord, setLibraryRecord] = useState(() => ({ profileId, value: loadPersonalLibrary(profileId) }))
  const libraryState = libraryRecord.profileId === profileId ? libraryRecord.value : loadPersonalLibrary(profileId)
  const committedLibrary = useRef({ profileId, value: libraryState })
  useLayoutEffect(() => {
    committedLibrary.current = { profileId, value: libraryState }
  }, [libraryState, profileId])
  const setLibraryState = useCallback((updater: PersonalMediaLibraryState | ((prev: PersonalMediaLibraryState) => PersonalMediaLibraryState)) => {
    if (!ownerCurrent()) return
    setLibraryRecord((record) => {
      if (!ownerCurrent()) return record
      const prev = record.profileId === profileId ? record.value : loadPersonalLibrary(profileId)
      return { profileId, value: typeof updater === 'function' ? updater(prev) : updater }
    })
  }, [profileId, ownerCurrent])

  // Reload when profileId changes
  useEffect(() => {
    setLibraryRecord({ profileId, value: loadPersonalLibrary(profileId) })
  }, [profileId])

  // Synchronize to localStorage
  useEffect(() => {
    if (!ownerCurrent() || libraryRecord.profileId !== profileId) return
    try {
      const key = getPersonalLibraryStorageKey(profileId)
      const next = JSON.stringify(libraryRecord.value)
      const existing = localStorage.getItem(key)
      // A display projection is not a storage migration. Do not rewrite a
      // semantically unchanged saved record (including original whitespace).
      // A malformed receipt is outside this display-only correction; retain
      // it rather than overwrite unknown source data during hydration.
      if (existing !== null && JSON.stringify(JSON.parse(existing)) === next) return
      localStorage.setItem(key, next)
    } catch {
      // Storage full or private mode
    }
  }, [libraryRecord, profileId, ownerCurrent])

  // A session observation is scoped to this profile, resource endpoint and request.
  // Historical directory claims and persisted legacy check labels are never rewritten.
  const endpointOwner = useRef({ profileId })
  const renderedEndpointOwner = endpointOwner.current
  const endpointRequests = useRef(new Map<string, object>())
  const [endpointChecks, setEndpointChecks] = useState<Record<string, { owner: { profileId: string }; identity: string; check: ResourceEndpointCheck }>>({})
  useLayoutEffect(() => {
    if (endpointOwner.current.profileId === profileId) return
    endpointOwner.current = { profileId }
    endpointRequests.current.clear()
    setEndpointChecks({})
  }, [profileId])
  const invalidateEndpointCheck = useCallback((resourceId: string) => {
    endpointRequests.current.delete(resourceId)
    setEndpointChecks((previous) => {
      if (!Object.hasOwn(previous, resourceId)) return previous
      const next = { ...previous }; delete next[resourceId]; return next
    })
  }, [])

  // Audio playback state
  const [audioStateProfileId, setAudioStateProfileId] = useState(profileId)
  const [currentAudio, setCurrentAudio] = useState<{ track: AudioTrackState; occurrence: object } | null>(null)
  // Synchronous occurrence fence for late decoder callbacks, including a
  // same-source/same-address selection before React's next commit.
  const importedAudioOccurrence = useRef<AudioTrackState | null>(null)
  const selectedImportedGrants = useRef(new WeakSet<AudioTrackState>())
  const [isAudioPlayingState, setIsAudioPlaying] = useState(false)
  const [audioVolume, setAudioVolume] = useState(0.8)
  const [heardStation, setHeardStation] = useState<{ profileId: string; station: AudioTrackState; analyser: AnalyserNode | null } | null>(null)
  const [audioErrorState, setAudioError] = useState<string | null>(null)
  const audioError = audioStateProfileId === profileId ? audioErrorState : null
  const mayPlay = useCallback((track: AudioTrackState) =>
    !isImportedRadio(track) || (ownerCurrent() && importedRadioCurrent(track)),
    [ownerCurrent, importedRadioCurrent])
  const activeSelection = audioStateProfileId === profileId && (!currentAudio || mayPlay(currentAudio.track)) ? currentAudio : null
  const isAudioPlaying = audioStateProfileId === profileId && isAudioPlayingState && (!currentAudio || activeSelection !== null)
  const activeAudio = activeSelection?.track ?? null
  const activeAudioRef = useRef(activeAudio)
  activeAudioRef.current = activeAudio
  const musicHistoryOccurrence = activeAudio?.mediaType === 'music' ? activeSelection?.occurrence ?? null : null
  const currentMusicHistoryOccurrence = useRef<object | null>(null)
  const heardMusicOccurrences = useRef(new WeakSet<object>())
  const recordedMusicHistoryOccurrences = useRef(new WeakSet<object>())
  useLayoutEffect(() => {
    currentMusicHistoryOccurrence.current = musicHistoryOccurrence
    return () => { currentMusicHistoryOccurrence.current = null }
  }, [musicHistoryOccurrence])
  const [musicHistoryRecord, setMusicHistoryRecord] = useState<{
    profileId: string
    entries: MusicHistoryEntry[]
    unavailable: boolean
    saveError: boolean
  }>(() => {
    const loaded = readMusicHistory(getMusicHistoryStorage(), profileId)
    return { profileId, entries: loaded.entries, unavailable: loaded.unavailable, saveError: false }
  })
  const musicHistoryView = useMemo(() => {
    if (musicHistoryRecord.profileId === profileId) return musicHistoryRecord
    const loaded = readMusicHistory(getMusicHistoryStorage(), profileId)
    return { profileId, entries: loaded.entries, unavailable: loaded.unavailable, saveError: false }
  }, [musicHistoryRecord, profileId])
  const committedMusicHistory = useRef(musicHistoryView)
  useLayoutEffect(() => {
    committedMusicHistory.current = musicHistoryView
  }, [musicHistoryView])
  const reportMusicHistoryPlayback = useCallback((occurrence: object) => {
    if (currentMusicHistoryOccurrence.current !== occurrence) return
    heardMusicOccurrences.current.add(occurrence)
    if (!ownerCurrent() || recordedMusicHistoryOccurrences.current.has(occurrence)) return
    const active = activeAudioRef.current
    const currentHistory = committedMusicHistory.current
    if (!active || !isPersistableMusicHistoryTrack(active) || currentHistory.profileId !== profileId || currentHistory.unavailable) return
    recordedMusicHistoryOccurrences.current.add(occurrence)
    const nextEntries = recordMusicHistoryEntry(currentHistory.entries, active, Date.now())
    const saved = writeMusicHistory(getMusicHistoryStorage(), profileId, nextEntries)
    const nextState = saved
      ? { profileId, entries: nextEntries, unavailable: false, saveError: false }
      : { ...currentHistory, saveError: true }
    committedMusicHistory.current = nextState
    setMusicHistoryRecord(nextState)
  }, [ownerCurrent, profileId])
  const reloadMusicHistory = useCallback(() => {
    if (!ownerCurrent()) return
    const loaded = readMusicHistory(getMusicHistoryStorage(), profileId)
    const next = { profileId, entries: loaded.entries, unavailable: loaded.unavailable, saveError: false }
    committedMusicHistory.current = next
    setMusicHistoryRecord(next)
  }, [ownerCurrent, profileId])
  const clearMusicHistory = useCallback((): boolean => {
    if (!ownerCurrent() || committedMusicHistory.current.profileId !== profileId) return false
    const fail = () => {
      const failed = { ...committedMusicHistory.current, saveError: true }
      committedMusicHistory.current = failed
      setMusicHistoryRecord(failed)
      return false
    }
    try {
      const storage = getMusicHistoryStorage()
      if (!storage) return fail()
      storage.removeItem(musicHistoryStorageKey(profileId))
      if (storage.getItem(musicHistoryStorageKey(profileId)) !== null) return fail()
    } catch {
      return fail()
    }
    const next = { profileId, entries: [], unavailable: false, saveError: false }
    committedMusicHistory.current = next
    setMusicHistoryRecord(next)
    return true
  }, [ownerCurrent, profileId])
  const removeMusicHistoryEntry = useCallback((track: AudioTrackState): boolean => {
    const currentHistory = committedMusicHistory.current
    if (!ownerCurrent() || currentHistory.profileId !== profileId || currentHistory.unavailable) return false
    const nextEntries = currentHistory.entries.filter(
      (entry) => !(entry.track.id === track.id && entry.track.streamUrl === track.streamUrl),
    )
    if (nextEntries.length === currentHistory.entries.length) return true
    if (!writeMusicHistory(getMusicHistoryStorage(), profileId, nextEntries)) {
      const failed = { ...currentHistory, saveError: true }
      committedMusicHistory.current = failed
      setMusicHistoryRecord(failed)
      return false
    }
    const next = { profileId, entries: nextEntries, unavailable: false, saveError: false }
    committedMusicHistory.current = next
    setMusicHistoryRecord(next)
    return true
  }, [ownerCurrent, profileId])
  const [audioHistoryState, setAudioHistory] = useState<AudioTrackState[]>([])
  const audioHistory = audioStateProfileId === profileId ? audioHistoryState : []
  const [audioQueueState, setAudioQueueState] = useState(() => newQueueState(profileId,queueOwner))
  const queueView = audioQueueState.owner===queueOwner ? audioQueueState : isTauri()?unadmittedQueueState(profileId,queueOwner):newQueueState(profileId,queueOwner)
  const audioQueue = queueView.tracks
  const currentQueueView=useRef(queueView);currentQueueView.current=queueView
  const [queueReceipt, setQueueReceipt] = useState<{ owner:object; request: object; status: AudioQueueSaveStatus } | null>(null)
  const audioQueueStatus: AudioQueueSaveStatus = !queueView.available ? 'unavailable' :
    !queueView.request ? queueView.initialStatus : queueReceipt?.owner===queueOwner && queueReceipt.request === queueView.request
      ? queueReceipt.status : 'saving'
  const currentQueueStatus=useRef(audioQueueStatus);currentQueueStatus.current=audioQueueStatus
  const updateAudioQueue = useCallback((update: (tracks: AudioTrackState[]) => AudioTrackState[],explicit=false) => {
    if (!ownerCurrent()) return
    setAudioQueueState(state => {
      if (!ownerCurrent() || currentQueueView.current.owner!==queueOwner || (currentQueueStatus.current==='conflict'||currentQueueStatus.current==='retired-legacy')) return state
      const next = state.owner===queueOwner ? state : isTauri()?unadmittedQueueState(profileId,queueOwner):newQueueState(profileId,queueOwner)
      if (!next.available || (next.authority?.retiredLegacy && !explicit)) return next
      const tracks = update(next.tracks)
      if (tracks.some(isImportedRadio)) return next
      return tracks === next.tracks ? next : { ...next, tracks, request: {} }
    })
  }, [profileId, ownerCurrent,queueOwner])
  const retryAudioQueue = useCallback(() => {
    if (!ownerCurrent()) return
    // Legacy imported-radio bytes require explicit recovery; Retry cannot
    // re-admit them or write through a quarantined authority.
    try { if(readOrdinaryQueue(profileId)?.tracks.some(isImportedRadio)) return } catch { return }
    const expected=currentQueueView.current
    if(expected.owner!==queueOwner)return
    const reloadOnly=!expected.available || audioQueueStatus==='order-unavailable' || audioQueueStatus==='conflict'
    const stillCurrent=()=>ownerCurrent()&&currentQueueView.current.owner===queueOwner&&currentQueueView.current.request===expected.request
    const retry=async()=>{
      if(audioQueueStatus==='retired-legacy'){
        // Explicit review grants only session permission to edit the current
        // projection. No write occurs until a separate actual queue mutation.
        if(!await reloadPodcastProfile(profileId,undefined,stillCurrent)||!stillCurrent())return
        const fresh=newQueueState(profileId,queueOwner),authority=fresh.authority,old=expected.authority
        if(fresh.initialStatus!=='retired-legacy'||!authority||!old||authority.ordinaryRaw!==old.ordinaryRaw||authority.layoutRaw!==old.layoutRaw||!sameQueueIdentity(authority.native,old.native)){
          setAudioQueueState(state=>state.owner===queueOwner&&state.request===expected.request?fresh:state)
          return
        }
        authority.reviewedLegacy=true
        setAudioQueueState(state=>state.owner===queueOwner&&state.request===expected.request?{...fresh,initialStatus:'retired-legacy-reviewed'}:state)
        return
      }
      if(isTauri()){
        if(!await reloadPodcastProfile(profileId,undefined,stillCurrent)||!stillCurrent())return
      }
      if(!stillCurrent())return
      if(reloadOnly){
        setAudioQueueState(state=>state.owner===queueOwner&&state.request===expected.request?newQueueState(profileId,queueOwner):state)
        return
      }
      const authority=expected.authority
      if(!authority)return
      if(isTauri()){
        const observed=nativeQueueIdentity(profileId)
        if(!sameQueueIdentity(observed,authority.native)&&!sameQueueIdentity(observed,authority.attempted)){
          if(expected.request)setQueueReceipt({owner:queueOwner,request:expected.request,status:'conflict'})
          return
        }
        authority.native=observed;authority.attempted=null
      }
      setAudioQueueState(state=>state.owner===queueOwner&&state.request===expected.request?{...state,request:{}}:state)
    }
    void retry()
  }, [profileId, ownerCurrent,queueOwner,audioQueueStatus])
  const [audioShuffleRecord, setAudioShuffleRecord] = useState(() => ({ profileId, value: readAudioShuffle(profileId) }))
  const audioShuffle = audioShuffleRecord.profileId === profileId ? audioShuffleRecord.value : readAudioShuffle(profileId)
  const [audioRepeatRecord, setAudioRepeatRecord] = useState(() => ({ profileId, value: readAudioRepeatMode(profileId) }))
  const audioRepeatMode = audioRepeatRecord.profileId === profileId ? audioRepeatRecord.value : readAudioRepeatMode(profileId)
  const [queuedMusicReplay, setQueuedMusicReplay] = useState<QueuedMusicReplay | null>(null)
  const [recentlyPlayedState, setRecentlyPlayedState] = useState(() => ({ profileId, tracks: loadRecentStations(profileId) }))
  const recentlyPlayedStations = (recentlyPlayedState.profileId === profileId ? recentlyPlayedState.tracks : loadRecentStations(profileId)).filter(mayPlay)
  const updateRecentlyPlayedStations = useCallback((update: (tracks: AudioTrackState[]) => AudioTrackState[]) => {
    if (!ownerCurrent()) return
    setRecentlyPlayedState((state) => ownerCurrent() ? ({
      profileId,
      tracks: update(state.profileId === profileId ? state.tracks : loadRecentStations(profileId)),
    }) : state)
  }, [profileId, ownerCurrent])
  const [sleepTimerState, setSleepTimerState] = useState(() => ({ owner: queueOwner, remaining: null as number | null }))
  const sleepTimerRemaining = sleepTimerState.owner === queueOwner && sleepTimerState.remaining !== null && ownerCurrent()
    ? sleepTimerState.remaining : null
  const sleepDeadline = useRef<{ owner: object; monotonic: number } | null>(null)
  const liveSleepOwner = useRef<object | null>(null)
  useLayoutEffect(() => {
    liveSleepOwner.current = queueOwner
    return () => {
      if (liveSleepOwner.current === queueOwner) liveSleepOwner.current = null
      if (sleepDeadline.current?.owner === queueOwner) sleepDeadline.current = null
    }
  }, [queueOwner])

  useEffect(() => {
    // On an ownership transition, do not admit a previous generation's cached
    // native queue, even if the visible profile ID returns to the same value.
    if(currentQueueView.current.owner!==queueOwner)return
    if(!isTauri()){
      setAudioQueueState(state=>state.owner===queueOwner?state:newQueueState(profileId,queueOwner))
      return
    }
    let retired=false
    const current=()=>!retired&&ownerCurrent()&&currentQueueView.current.owner===queueOwner
    if(audioQueueState.owner!==queueOwner){
      setAudioQueueState(unadmittedQueueState(profileId,queueOwner))
      void reloadPodcastProfile(profileId,undefined,current).then(ok=>{
        if(ok&&current())setAudioQueueState(state=>state.owner===queueOwner&&!state.available?newQueueState(profileId,queueOwner):state)
      })
    }
    return()=>{retired=true}
    // Exact owner token changes trigger one admission; request changes do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[profileId,queueOwner])

  useEffect(() => {
    importedAudioOccurrence.current = null
    setQueuedMusicReplay(null)
    setRecentlyPlayedState({ profileId, tracks: loadRecentStations(profileId) })
    const loadedHistory = readMusicHistory(getMusicHistoryStorage(), profileId)
    setMusicHistoryRecord({ profileId, entries: loadedHistory.entries, unavailable: loadedHistory.unavailable, saveError: false })
    setAudioShuffleRecord({ profileId, value: readAudioShuffle(profileId) })
    setAudioRepeatRecord({ profileId, value: readAudioRepeatMode(profileId) })
    setCurrentAudio(null)
    setHeardStation(null)
    setIsAudioPlaying(false)
    setAudioError(null)
    setAudioHistory([])
    setSleepTimerState({ owner: queueOwner, remaining: null })
    setAudioStateProfileId(profileId)
  }, [profileId, queueOwner])

  useEffect(() => {
    if (!ownerCurrent() || audioQueueState.owner!==queueOwner || !audioQueueState.available || !audioQueueState.request || !audioQueueState.authority) return
    const { request, tracks, authority } = audioQueueState
    let retired = false
    const current = () => !retired && ownerCurrent() && currentQueueView.current.owner===queueOwner && currentQueueView.current.request===request
    void persistAudioQueue(tracks, profileId, authority,current).then(status => {
      if (current()) setQueueReceipt({ owner:queueOwner, request, status })
    })
    return () => { retired = true }
  }, [audioQueueState, profileId, ownerCurrent,queueOwner])

  useEffect(() => {
    if (!ownerCurrent() || recentlyPlayedState.profileId !== profileId) return
    try {
      const key = getRecentStationsStorageKey(profileId)
      const raw = localStorage.getItem(key)
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed) || parsed.some(isImportedRadio)) return
      }
      localStorage.setItem(key, JSON.stringify(recentlyPlayedState.tracks.filter((track) => track.provider !== 'Custom Radio Stream' && !isImportedRadio(track) && (track.mediaType === 'radio' || track.mediaType === undefined))))
    } catch {}
  }, [recentlyPlayedState, profileId, ownerCurrent])

  const stopAudio = useCallback(() => {
    importedAudioOccurrence.current = null
    const stoppedDeadline = sleepDeadline.current
    if (stoppedDeadline) {
      sleepDeadline.current = null
      setSleepTimerState((state) => state.owner === stoppedDeadline.owner && state.remaining !== null
        ? { ...state, remaining: null } : state)
    }
    setQueuedMusicReplay(null)
    setIsAudioPlaying(false)
    setHeardStation(null)
    setCurrentAudio(null)
    setAudioError(null)
  }, [])

  useEffect(() => {
    if (currentAudio && isImportedRadio(currentAudio.track) && !mayPlay(currentAudio.track)) stopAudio()
  }, [currentAudio, mayPlay, stopAudio])

  const sleepTimerActive = sleepTimerState.owner === queueOwner && sleepTimerState.remaining !== null
  useEffect(() => {
    if (!sleepTimerActive) return
    const checkDeadline = () => {
      const deadline = sleepDeadline.current
      if (!deadline || deadline.owner !== queueOwner || liveSleepOwner.current !== queueOwner || currentQueueView.current.owner !== queueOwner) return
      if (!ownerCurrent()) {
        // Revocation while a view is still mounted cannot leave a timer that
        // may stop a later admission of the same profile.
        sleepDeadline.current = null
        setSleepTimerState(state => state.owner === queueOwner ? { ...state, remaining: null } : state)
        return
      }
      const remainingMs = deadline.monotonic - performance.now()
      if (remainingMs <= 0) {
        sleepDeadline.current = null
        setSleepTimerState({ owner: queueOwner, remaining: null })
        stopAudio()
        return
      }
      const remaining = Math.ceil(remainingMs / 1000)
      setSleepTimerState((state) => state.owner !== queueOwner || state.remaining === remaining
        ? state : { owner: queueOwner, remaining })
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') checkDeadline() }
    checkDeadline()
    if (sleepDeadline.current?.owner !== queueOwner) return
    const interval = window.setInterval(checkDeadline, 1000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', checkDeadline)
    window.addEventListener('pageshow', checkDeadline)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', checkDeadline)
      window.removeEventListener('pageshow', checkDeadline)
    }
  }, [sleepTimerActive, queueOwner, ownerCurrent, stopAudio])

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (!ownerCurrent() || liveSleepOwner.current !== queueOwner || currentQueueView.current.owner !== queueOwner) return
    if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) {
      if (sleepDeadline.current?.owner === queueOwner) sleepDeadline.current = null
      setSleepTimerState({ owner: queueOwner, remaining: null })
      return
    }
    const elapsed = minutes * 60_000
    // Duration timers follow elapsed monotonic time, not civil-clock changes.
    if (!Number.isFinite(elapsed)) return
    sleepDeadline.current = { owner: queueOwner, monotonic: performance.now() + elapsed }
    setSleepTimerState({ owner: queueOwner, remaining: Math.ceil(elapsed / 1000) })
  }, [queueOwner, ownerCurrent])

  const addToQueue = useCallback((track: AudioTrackState): boolean => {
    if (isImportedRadio(track) || track.podcastPreview || !ownerCurrent() || currentQueueView.current.owner!==queueOwner || !queueView.available || currentQueueStatus.current==='conflict' || currentQueueStatus.current==='retired-legacy') return false
    updateAudioQueue((prev) => [...prev, track],true)
    return true
  }, [updateAudioQueue, ownerCurrent, queueView.available,queueOwner,audioQueueStatus])

  const addAllToQueue = useCallback((tracks: readonly AudioTrackState[]): boolean => {
    const valid = tracks.filter((track) => !isImportedRadio(track) && !track.podcastPreview)
    if (!valid.length || !ownerCurrent() || currentQueueView.current.owner !== queueOwner || !queueView.available ||
      currentQueueStatus.current === 'conflict' || currentQueueStatus.current === 'retired-legacy') return false
    updateAudioQueue((prev) => [...prev, ...valid], true)
    return true
  }, [updateAudioQueue, ownerCurrent, queueView.available, queueOwner, audioQueueStatus])

  const removeFromQueue = useCallback((snapshot: readonly AudioTrackState[], index: number) => {
    // Bind the selected occurrence to the exact current render, just as a
    // move is bound. A stale index or owner cannot remove its replacement.
    updateAudioQueue((current) => current !== snapshot || !Number.isSafeInteger(index) || index < 0 || index >= current.length
      ? current : current.filter((_, i) => i !== index), true)
  }, [updateAudioQueue])

  const moveInQueue = useCallback((snapshot: readonly AudioTrackState[], index: number, direction: QueueMove) => {
    // A stale row cannot move another occurrence or entry in a newer profile view.
    updateAudioQueue((current) => current === snapshot ? moveAudioQueueOccurrence(current, index, direction) : current,true)
  }, [updateAudioQueue])

  const clearQueue = useCallback(() => {
    updateAudioQueue(() => [],true)
  }, [updateAudioQueue])

  const updateAudioLyrics = useCallback((lyrics: string) => {
    setCurrentAudio((prev) => (prev && !isImportedRadio(prev.track) ? { ...prev, track: { ...prev.track, lyrics } } : prev))
  }, [])

  const selectAudio = useCallback((track: AudioTrackState, queuedReplay = false) => {
    if (!mayPlay(track)) return
    const imported = isImportedRadio(track)
    if (imported) {
      // Each exact grant is single-use. The source UI mints a new track for
      // replay, so an older callback cannot become current again.
      if (selectedImportedGrants.current.has(track)) return
      selectedImportedGrants.current.add(track)
    }
    importedAudioOccurrence.current = imported ? track : null
    const occurrence = {}
    setQueuedMusicReplay(queuedReplay ? { profileId, trackId: track.id, streamUrl: track.streamUrl } : null)
    setCurrentAudio((prev) => {
      if (!mayPlay(track) || (imported && importedAudioOccurrence.current !== track)) return prev
      const previous = prev?.track
      if (prev && previous && !isImportedRadio(previous) && !previous.podcastPreview && !sameAudioMembership(previous, track) &&
          (previous.mediaType !== 'music' || heardMusicOccurrences.current.has(prev.occurrence))) {
        setAudioHistory((hist) => [previous, ...hist.filter((h) => !sameAudioMembership(h, previous))].slice(0, 25))
      }
      // An explicit duplicate queue occurrence can reuse the same active decoder.
      if (prev && previous?.mediaType === 'music' && track.mediaType === 'music' &&
          sameAudioMembership(previous, track)) {
        return { track, occurrence: prev.occurrence }
      }
      return { track, occurrence }
    })
    setHeardStation((previous) => previous?.station.id === track.id && previous.station.streamUrl === track.streamUrl &&
      (!imported || previous.station === track) ? previous : null)
    setIsAudioPlaying(true)
    setAudioError(null)
  }, [profileId, mayPlay])

  const playAudio = useCallback((track: AudioTrackState) => {
    if (!ownerCurrent()) return
    selectAudio(track)
  }, [ownerCurrent, selectAudio])

  // Promote the selected object, not every queued entry with the same ID.
  const promoteQueuedAudio = useCallback((track: AudioTrackState) => {
    if (!ownerCurrent() || isImportedRadio(track)||track.podcastPreview) return
    updateAudioQueue((previous) => {
      const selected = previous.indexOf(track)
      if (selected < 0) return previous
      return previous.filter((_, index) => index !== selected)
    },true)
    playAudio(track)
  }, [ownerCurrent, playAudio, updateAudioQueue])

  // Jump directly to a specific queue slot occurrence, retiring only that slot.
  const playQueuedTrack = useCallback((snapshot: readonly AudioTrackState[], index: number): boolean => {
    if (!ownerCurrent() || currentQueueView.current.owner !== queueOwner || !queueView.available ||
        currentQueueStatus.current === 'conflict' || currentQueueStatus.current === 'retired-legacy') return false
    if (currentQueueView.current.tracks !== snapshot || !Number.isSafeInteger(index) || index < 0 || index >= snapshot.length) {
      return false
    }
    const target = snapshot[index]
    if (!target || isImportedRadio(target) || target.podcastPreview) return false
    updateAudioQueue((current) => current !== snapshot ? current : current.filter((_, i) => i !== index), true)
    const sameMusicSource = activeAudio?.mediaType === 'music' && target.mediaType === 'music' && sameAudioMembership(activeAudio, target)
    selectAudio(target, sameMusicSource)
    return true
  }, [ownerCurrent, queueOwner, queueView.available, updateAudioQueue, activeAudio, selectAudio])

  const reportRadioPlayback = useCallback((station: AudioTrackState, playbackStarted: boolean, analyser?: AnalyserNode) => {
    const imported = isImportedRadio(station)
    const stillOwnsImportedOccurrence = () => !imported ||
      importedAudioOccurrence.current === station && activeAudio === station && mayPlay(station)
    if (!stillOwnsImportedOccurrence() || !mayPlay(station) || !activeAudio || activeAudio.id !== station.id || activeAudio.streamUrl !== station.streamUrl ||
      (station.mediaType !== 'radio' && station.mediaType !== undefined)) return
    setHeardStation((previous) => {
      if (!stillOwnsImportedOccurrence()) return previous
      if (!playbackStarted) return previous ? null : previous
      const liveAnalyser = analyser ?? null
      if (previous?.station === station && previous.profileId === profileId && previous.analyser === liveAnalyser) return previous
      return { profileId, station, analyser: liveAnalyser }
    })
    if (playbackStarted) {
      updateRecentlyPlayedStations((prev) => {
        if (!stillOwnsImportedOccurrence() || prev[0] === station) return prev
        return [station, ...prev.filter((t) => t.id !== station.id && t.streamUrl !== station.streamUrl)].slice(0, 10)
      })
    }
  }, [activeAudio, profileId, updateRecentlyPlayedStations, mayPlay])
  const radioPlaybackConfirmed = Boolean(isAudioPlaying && heardStation?.profileId === profileId &&
    heardStation.station.id === activeAudio?.id && heardStation.station.streamUrl === activeAudio?.streamUrl &&
    (!isImportedRadio(heardStation.station) || heardStation.station === activeAudio && importedAudioOccurrence.current === activeAudio))

  const playAudioSequence = useCallback((sequence: readonly AudioTrackState[]) => {
    const [first, ...remaining] = sequence
    if (!first || sequence.some(track=>isImportedRadio(track)||track.podcastPreview)) return
    // Put the selected album first without discarding unrelated upcoming media.
    const sequenceKeys = new Set(sequence.map(audioMembershipKey))
    updateAudioQueue((queue) => [...remaining, ...queue.filter((track) => !sequenceKeys.has(audioMembershipKey(track)))],true)
    playAudio(first)
  }, [playAudio, updateAudioQueue])

  const playNextInQueue = useCallback(() => {
    updateAudioQueue((prev) => {
      if (prev.length === 0) return prev
      const pickIdx = audioShuffle && prev.length > 1 ? Math.floor(Math.random() * prev.length) : 0
      const nextTrack = prev[pickIdx]
      const rest = prev.filter((_, i) => i !== pickIdx)
      if (nextTrack && !isImportedRadio(nextTrack)) {
        if (audioRepeatMode === 'all' && activeAudio && !isImportedRadio(activeAudio)) {
          rest.push(activeAudio)
        }
        // Identical source identity is not the same as this selected queue occurrence.
        const sameMusicSource = activeAudio?.mediaType === 'music' && nextTrack.mediaType === 'music' &&
          sameAudioMembership(activeAudio, nextTrack)
        selectAudio(nextTrack, sameMusicSource)
      }
      return rest
    })
  }, [audioShuffle, audioRepeatMode, activeAudio, selectAudio, updateAudioQueue])

  const playPreviousTrack = useCallback(() => {
    setAudioHistory((hist) => {
      if (hist.length === 0) return hist
      const [prevTrack, ...rest] = hist
      if (prevTrack && !isImportedRadio(prevTrack)) {
        importedAudioOccurrence.current = null
        setQueuedMusicReplay(null)
        const occurrence = {}
        setCurrentAudio((selection) => {
          const cur = selection?.track
          if (cur && !isImportedRadio(cur) && !sameAudioMembership(cur, prevTrack)) {
            updateAudioQueue((q) => [cur, ...q.filter((item) => !sameAudioMembership(item, cur))])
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
    if (!ownerCurrent()) return
    setAudioShuffleRecord((prev) => {
      if (!ownerCurrent()) return prev
      const current = prev.profileId === profileId ? prev.value : readAudioShuffle(profileId)
      const next = !current
      try {
        localStorage.setItem(getAudioShuffleStorageKey(profileId), next ? '1' : '0')
      } catch {}
      return { profileId, value: next }
    })
  }, [ownerCurrent, profileId])

  const cycleAudioRepeatMode = useCallback(() => {
    if (!ownerCurrent()) return
    setAudioRepeatRecord((prev) => {
      if (!ownerCurrent()) return prev
      const current = prev.profileId === profileId ? prev.value : readAudioRepeatMode(profileId)
      const next = current === 'off' ? 'all' : current === 'all' ? 'one' : 'off'
      try {
        localStorage.setItem(getAudioRepeatStorageKey(profileId), next)
      } catch {}
      return { profileId, value: next }
    })
  }, [ownerCurrent, profileId])

  const toggleAudioPlay = useCallback(() => {
    setIsAudioPlaying((prev) => !prev)
  }, [])

  const toggleResourcePlayback = useCallback((resource: MediaResource) => {
    if (isSportsPublisherFeedRecord(resource) || isNewsPublisherFeedRecord(resource)) return
    const owner = committedLibrary.current
    if (owner.profileId !== profileId || owner.value.items[resource.id]?.enabled === false) return
    if (resource.category === 'radio') {
      const current = DISCOVERED_RESOURCES.find((entry) => entry.id === resource.id) ??
        owner.value.customResources[resource.id] ?? owner.value.items[resource.id]?.customResource
      if (!current || resource.playbackUrl !== current.playbackUrl || !canLinkRadioStation(current, (id) => owner.value.items[id]?.enabled !== false)) return
    }
    // Direct Home/Library podcast playback must derive its source credit
    // from the exact current saved/catalogue occurrence, not caller prose.
    const currentPodcast = resource.category === 'podcasts'
      ? DISCOVERED_RESOURCES.find(entry => entry.id === resource.id) ??
        owner.value.customResources[resource.id] ?? owner.value.items[resource.id]?.customResource
      : undefined
    if (resource.category === 'podcasts' && (!currentPodcast || currentPodcast.category !== 'podcasts' ||
        resourceEndpointIdentity(currentPodcast) !== resourceEndpointIdentity(resource))) return
    const candidatePodcastPublisher = currentPodcast && typeof currentPodcast.provider === 'string'
      ? cataloguePublisherName(currentPodcast) : undefined
    const podcastPublisher = candidatePodcastPublisher && currentPodcast &&
      ![currentPodcast.description, currentPodcast.provides].some(value =>
        typeof value === 'string' && value.trim() === candidatePodcastPublisher)
      ? candidatePodcastPublisher : undefined
    const streamUrl = currentPodcast?.playbackUrl ?? resource.playbackUrl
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
      name: currentPodcast?.name ?? resource.name,
      provider: mediaType === 'podcast' ? podcastPublisher ?? 'RSS Feed' : cataloguePublisherLabel(resource),
      ...(mediaType === 'podcast' && podcastPublisher ? { podcastCreditSource: 'catalogue' as const } : {}),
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
    return list.map(presentResourceArtwork)
  }, [libraryState.customResources])

  const getEndpointCheck = useCallback((resourceId: string): ResourceEndpointCheck | undefined => {
    const source = allResources.find(item => item.id === resourceId) ?? libraryState.items[resourceId]?.customResource
    const observed = endpointChecks[resourceId]
    if (!source || !observed || observed.owner !== endpointOwner.current ||
        observed.owner.profileId !== profileId || observed.identity !== resourceEndpointIdentity(source)) return undefined
    return observed.check
  }, [allResources, endpointChecks, profileId, libraryState.items])

  // Resolve personal library items with full resource details
  const mySources = useMemo(() => {
    return Object.values(libraryState.items)
      .filter((item) => !localMusicFavouriteTrackId(item.resourceId) && !serverMusicFavouriteTrackId(item.resourceId))
      .map((item) => {
      const resolved = allResources.find((r) => r.id === item.resourceId)
      const resource = resolved ?? (item.customResource ? presentResourceArtwork(item.customResource) : undefined)
      return {
        ...item,
        resource,
      }
    }).filter((item): item is PersonalResourceItem & { resource: MediaResource } => !!item.resource)
  }, [libraryState.items, allResources])

  const localMusicFavourites = useMemo(() => localMusicFavouriteIds(libraryState.items), [libraryState.items])
  const serverMusicFavourites = useMemo(() => serverMusicFavouriteIds(libraryState.items), [libraryState.items])

  const commitMusicFavouriteRef = useCallback((ref: string | null, favourite: boolean): boolean => {
    if (!ownerCurrent() || !ref || committedLibrary.current.profileId !== profileId) return false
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
  }, [profileId, setLibraryState, ownerCurrent])

  const setLocalMusicFavourite = useCallback((trackId: string, favourite: boolean): boolean =>
    commitMusicFavouriteRef(localMusicFavouriteRef(trackId), favourite), [commitMusicFavouriteRef])

  const setServerMusicFavourite = useCallback((trackId: string, favourite: boolean): boolean =>
    commitMusicFavouriteRef(serverMusicFavouriteRef(trackId), favourite), [commitMusicFavouriteRef])

  const isInPersonalLibrary = useCallback((resourceId: string): boolean => {
    return !!libraryState.items[resourceId]
  }, [libraryState.items])

  const isResourceFavourite = useCallback((resourceId: string): boolean => {
    return !!libraryState.items[resourceId]?.isFavourite
  }, [libraryState.items])

  const getResourceNotes = useCallback((resourceId: string): string => {
    return libraryState.items[resourceId]?.notes ?? ''
  }, [libraryState.items])

  // Explicit saved-resource changes must be durable before showing a saved
  // state. Use the same committed profile boundary as local music favourites.
  const commitPersonalResourceChange = useCallback((apply: (current: PersonalMediaLibraryState) => PersonalMediaLibraryState): boolean => {
    if (!ownerCurrent() || committedLibrary.current.profileId !== profileId) return false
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
  }, [profileId, setLibraryState, ownerCurrent])

  const addToPersonalLibrary = useCallback((resourceId: string, notes?: string) => {
    const changedAt = Date.now()
    return commitPersonalResourceChange((prev) => {
      if (prev.items[resourceId]) {
        if (notes !== undefined) {
          return {
            ...prev,
            items: {
              ...prev.items,
              [resourceId]: { ...prev.items[resourceId], notes },
            },
            lastUpdated: changedAt,
          }
        }
        return prev
      }
      const newItem: PersonalResourceItem = {
        resourceId,
        addedAt: changedAt,
        notes: notes ?? '',
        isFavourite: false,
      }
      return {
        ...prev,
        items: { ...prev.items, [resourceId]: newItem },
        lastUpdated: changedAt,
      }
    })
  }, [commitPersonalResourceChange])

  const removeFromPersonalLibrary = useCallback((resourceId: string) => {
    const changedAt = Date.now()
    const removed = commitPersonalResourceChange((prev) => {
      if (!Object.hasOwn(prev.items, resourceId) && !Object.hasOwn(prev.customResources, resourceId)) return prev
      const nextItems = { ...prev.items }
      delete nextItems[resourceId]
      const nextCustom = { ...prev.customResources }
      // If it was a custom resource, remove it as well
      delete nextCustom[resourceId]
      return {
        ...prev,
        items: nextItems,
        customResources: nextCustom,
        lastUpdated: changedAt,
      }
    })
    if (removed) invalidateEndpointCheck(resourceId)
    return removed
  }, [commitPersonalResourceChange, invalidateEndpointCheck])

  const toggleResourceFavourite = useCallback((resourceId: string) => {
    const changedAt = Date.now()
    return commitPersonalResourceChange((prev) => {
      const existing = prev.items[resourceId]
      if (existing) {
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: { ...existing, isFavourite: !existing.isFavourite },
          },
          lastUpdated: changedAt,
        }
      }
      // If not yet in personal library, add it directly as favourite
      return {
        ...prev,
        items: {
          ...prev.items,
          [resourceId]: {
            resourceId,
            addedAt: changedAt,
            isFavourite: true,
            notes: '',
          },
        },
        lastUpdated: changedAt,
      }
    })
  }, [commitPersonalResourceChange])

  const updateResourceNotes = useCallback((resourceId: string, notes: string) => {
    const changedAt = Date.now()
    return commitPersonalResourceChange((prev) => {
      const existing = prev.items[resourceId]
      if (existing) {
        if ((existing.notes ?? '') === notes) return prev
        return {
          ...prev,
          items: {
            ...prev.items,
            [resourceId]: { ...existing, notes },
          },
          lastUpdated: changedAt,
        }
      }
      return {
        ...prev,
        items: {
          ...prev.items,
          [resourceId]: {
            resourceId,
            addedAt: changedAt,
            notes,
            isFavourite: false,
          },
        },
        lastUpdated: changedAt,
      }
    })
  }, [commitPersonalResourceChange])

  const addCustomResource = useCallback((resource: Omit<MediaResource, 'id'>, notes?: string): string | null => {
    const timestamp = Date.now()
    const id = `custom-res-${timestamp.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    const current = committedLibrary.current
    if (current.profileId !== profileId || current.value.items[id] || current.value.customResources[id]) return null
    const fullResource: MediaResource = {
      ...resource,
      id,
      dateDiscovered: resource.dateDiscovered || new Date(timestamp).toISOString().slice(0, 10),
    }

    const saved = commitPersonalResourceChange((prev) => ({
      ...prev,
      customResources: { ...prev.customResources, [id]: fullResource },
      items: {
        ...prev.items,
        [id]: {
          resourceId: id,
          addedAt: timestamp,
          notes: notes ?? '',
          isFavourite: false,
          customResource: fullResource,
        },
      },
      lastUpdated: timestamp,
    }))
    return saved ? id : null
  }, [profileId, commitPersonalResourceChange])

  const savePublisherFeed = useCallback((resource: Omit<MediaResource, 'id'>, notes?: string): 'saved' | 'exists' | 'failed' => {
    const url = publisherFeedUrl(resource.url)
    if (!ownerCurrent() || !url || !isPublisherFeed(resource) || committedLibrary.current.profileId !== profileId) return 'failed'
    const previous = committedLibrary.current.value
    const receipt=readPublisherSourceReceipt(profileId)
    if(receipt.status!=='ready')return 'failed'
    if(receipt.sources.some(source=>source.url===url))return 'exists'
    // A stale profile snapshot must not overwrite unrelated current rows.
    try{
      const raw=localStorage.getItem(getPersonalLibraryStorageKey(profileId))
      if(raw===null){if(Object.keys(previous.items).length||Object.keys(previous.customResources).length)return 'failed'}
      else if(JSON.stringify(JSON.parse(raw))!==JSON.stringify(previous))return 'failed'
    }catch{return 'failed'}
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
  }, [profileId, setLibraryState, ownerCurrent])

  const toggleSourceEnabled = useCallback((resourceId: string) => {
    const changedAt = Date.now()
    return commitPersonalResourceChange((prev) => {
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
        lastUpdated: changedAt,
      }
    })
  }, [commitPersonalResourceChange])

  const isSourceEnabled = useCallback((resourceId: string): boolean => {
    const item = libraryState.items[resourceId]
    return item ? item.enabled !== false : true
  }, [libraryState.items])

  const setRadioScheduleBinding = useCallback((resourceId: string, address: string | null): 'saved' | 'duplicate' | 'failed' => {
    if (!ownerCurrent() || committedLibrary.current.profileId !== profileId) return 'failed'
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
  }, [profileId, setLibraryState, ownerCurrent])

  const updateSourceConfig = useCallback((resourceId: string, updates: Partial<MediaResource>, notes?: string) => {
    if (!ownerCurrent() || committedLibrary.current.profileId !== profileId) return false
    const current = committedLibrary.current.value
    const previousResource = current.customResources[resourceId] ?? current.items[resourceId]?.customResource
    if (previousResource && (isSportsPublisherFeedRecord(previousResource) || isNewsPublisherFeedRecord(previousResource))) {
      try { const raw=localStorage.getItem(getPersonalLibraryStorageKey(profileId)); if(raw===null||JSON.stringify(JSON.parse(raw))!==JSON.stringify(current))return false } catch {return false}
      const item = current.items[resourceId]
      if (!item) return false
      const replacement = publisherFeedUrl(updates.url?.trim() || previousResource.url)
      if (!replacement) return false
      const changedEndpoint = replacement !== previousResource.url
      if (changedEndpoint && Object.values(current.items).some((other) => {
        const resource = current.customResources[other.resourceId] ?? other.customResource
        return other.resourceId !== resourceId && resource && (isSportsPublisherFeedRecord(resource) || isNewsPublisherFeedRecord(resource)) &&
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
      if (changedEndpoint) invalidateEndpointCheck(resourceId)
      return true
    }
    if (!current.items[resourceId] || !previousResource || previousResource.id !== resourceId) return false
    const changedAt = Date.now()
    const changesEndpoint = resourceEndpointIdentity({ ...previousResource, ...updates, id: resourceId }) !== resourceEndpointIdentity(previousResource)
    const saved = commitPersonalResourceChange((prev) => {
      const item = prev.items[resourceId]
      const prior = prev.customResources[resourceId] ?? item?.customResource
      if (!item || !prior || prior.id !== resourceId) return prev
      const edited: MediaResource = { ...prior, ...updates, id: resourceId,
        ...(updates.url !== undefined && prior.discoveryUrl === prior.url ? { discoveryUrl: updates.url } : {}),
        ...(changesEndpoint ? { verificationStatus: 'discovered', lastVerified: 'Not checked' } : {}),
      }
      const invalidatesSchedule = item.radioScheduleUrl !== undefined && (
        !canBindRadioSchedule(edited) || edited.playbackUrl !== prior.playbackUrl || edited.url !== prior.url
      )
      return {
        ...prev,
        customResources: { ...prev.customResources, [resourceId]: edited },
        items: { ...prev.items, [resourceId]: {
          ...item, notes: notes !== undefined ? notes : item.notes, customResource: edited,
          ...(invalidatesSchedule ? { radioScheduleUrl: undefined } : {}),
          ...(changesEndpoint ? { checkStatus: undefined, lastChecked: undefined } : {}),
        } },
        lastUpdated: changedAt,
      }
    })
    if (saved && changesEndpoint) invalidateEndpointCheck(resourceId)
    return saved
  }, [profileId, setLibraryState, commitPersonalResourceChange, invalidateEndpointCheck, ownerCurrent])

  const verifyResourceNow = useCallback(async (resourceId: string) => {
    if (!ownerCurrent()) return
    const resource = allResources.find(item => item.id === resourceId) ?? committedLibrary.current.value.items[resourceId]?.customResource
    if (!resource || !canProbeResourceEndpoint(resource)) return
    const owner = renderedEndpointOwner
    const current = committedLibrary.current
    if (owner !== endpointOwner.current || owner.profileId !== profileId || current.profileId !== profileId) return
    const identity = resourceEndpointIdentity(resource)
    const liveResource = DISCOVERED_RESOURCES.find(item => item.id === resourceId) ??
      current.value.customResources[resourceId] ?? current.value.items[resourceId]?.customResource
    if (!liveResource || !canProbeResourceEndpoint(liveResource) || resourceEndpointIdentity(liveResource) !== identity) return
    const request = {}
    endpointRequests.current.set(resourceId, request)
    const isCurrent = () => {
      if (!ownerCurrent()) return false
      const current = committedLibrary.current
      if (owner !== endpointOwner.current || current.profileId !== profileId || endpointRequests.current.get(resourceId) !== request) return false
      const live = DISCOVERED_RESOURCES.find(item => item.id === resourceId) ?? current.value.customResources[resourceId] ?? current.value.items[resourceId]?.customResource
      return !!live && resourceEndpointIdentity(live) === identity
    }
    const publish = (check: ResourceEndpointCheck) => {
      if (!isCurrent()) return
      setEndpointChecks(previous => ({ ...previous, [resourceId]: { owner, identity, check } }))
    }
    if (!isTauri()) {
      publish({ status: 'desktop-required' })
      return
    }
    publish({ status: 'checking' })
    try {
      const url = hasDirectResourcePlayback(liveResource) ? liveResource.playbackUrl ?? liveResource.url : liveResource.url
      const result = await testSourceConnection(url)
      let status: ResourceEndpointCheck['status'] = 'unknown'
      if (result?.ok && result.category === 'success') status = 'responded'
      else if (result?.category === 'auth-required') status = 'auth-required'
      else if (result?.category === 'invalid-url' || result?.category === 'security-blocked') status = 'blocked'
      else if (result && ['http-error', 'dns-failure', 'connection-refused', 'timeout', 'network-unavailable'].includes(result.category)) status = 'failed'
      // This records bounded endpoint response only, not decoding or account entitlement.
      publish({ status, checkedAt: Date.now() })
    } catch {
      publish({ status: 'unknown', checkedAt: Date.now() })
    }
  }, [allResources, profileId, renderedEndpointOwner, ownerCurrent])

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
    if (!ownerCurrent() || renderedEndpointOwner !== endpointOwner.current || renderedEndpointOwner.profileId !== profileId ||
        committedLibrary.current.profileId !== profileId) {
      return { success: false, count: 0, error: 'The selected profile changed. Reopen the import in the current profile.' }
    }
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
    const current = committedLibrary.current.value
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
    endpointRequests.current.clear()
    setEndpointChecks({})
    committedLibrary.current = { profileId, value: next }
    setLibraryState(next)
    return { success: true, count }
  }, [profileId, renderedEndpointOwner, setLibraryState, ownerCurrent])

  return {
    allResources,
    mySources,
    localMusicFavourites,
    setLocalMusicFavourite,
    serverMusicFavourites,
    setServerMusicFavourite,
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
    savePublisherFeed,
    saveSportsPublisherFeed: savePublisherFeed,
    verifyResourceNow,
    getEndpointCheck,
    exportPersonalLibrary,
    exportPortablePersonalLibrary,
    importPersonalLibrary,
    // Audio Player controls
    currentAudio: activeAudio,
    isAudioPlaying,
    audioVolume,
    audioError,
    audioQueue,
    audioQueueStatus,
    retryAudioQueue,
    audioHistory,
    musicHistory: musicHistoryView.entries,
    musicHistoryUnavailable: musicHistoryView.unavailable,
    musicHistorySaveError: musicHistoryView.saveError,
    reloadMusicHistory,
    clearMusicHistory,
    removeMusicHistoryEntry,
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
    playQueuedTrack,
    playAudioSequence,
    stopAudio,
    toggleAudioPlay,
    toggleResourcePlayback,
    isResourcePlaying,
    setAudioVolume,
    setAudioError,
    addToQueue,
    addAllToQueue,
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
