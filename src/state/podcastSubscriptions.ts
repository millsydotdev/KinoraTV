/**
 * Podcast Subscription and Playback Progress Store for Kinora.
 *
 * Manages persistent podcast subscriptions, episode caches, and playback timestamps.
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useEffect, useMemo, useState } from 'react'
import { fetchPodcastFeed } from '../lib/podcast/client'
import {
  PODCAST_EPISODES_STORAGE_KEY,
  PODCAST_PROGRESS_STORAGE_KEY,
  PODCAST_SUBSCRIPTIONS_STORAGE_KEY,
  podcastStorageKey,
} from '../lib/podcast/storage'
import type { PodcastEpisode, PodcastFeed, PodcastSubscription } from '../lib/podcast/types'
import { clearPodcastProfileVault, inNativeShell, loadPodcastProfileVault, savePodcastProfileVault } from '../lib/native'
import type { AudioTrackState } from './mediaLibrary'
import { PLAYLIST_RADIO_ID_PREFIX } from './playlists'

const isImportedRadio = (track: unknown): boolean => Boolean(track && typeof track === 'object' &&
  'id' in track && typeof track.id === 'string' && track.id.startsWith(PLAYLIST_RADIO_ID_PREFIX))
import { isAudioQueueRevision } from '../lib/audioQueueOrder'
import { readStoredProfileRegistry, sameProfileRegistryReceipt, type ProfileRegistryRead } from './profileRegistry'

export { PODCAST_EPISODES_STORAGE_KEY, PODCAST_PROGRESS_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY, podcastStorageKey }

export interface EpisodeProgress {
  positionMs: number
  isFinished: boolean
  updatedAt: string
}

function loadEpisodeProgress(profileId: string): Record<string, EpisodeProgress> {
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId))
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const progress = value as Record<string, unknown>
      return typeof progress.positionMs === 'number' && Number.isFinite(progress.positionMs) && progress.positionMs >= 0
        && typeof progress.isFinished === 'boolean' && typeof progress.updatedAt === 'string'
    })) as Record<string, EpisodeProgress>
  } catch {
    return {}
  }
}

interface PodcastProfileData {
  subscriptions: PodcastSubscription[]
  episodes: Record<string, PodcastEpisode[]>
  queue: AudioTrackState[]
  queueRevision?: string
}

// Owner-specific durable admission marker. An intentionally absent vault is
// authoritative and must never be replaced by older plaintext on cold start.
const confirmedEmptyKey = (profileId: string) => podcastStorageKey('kinora.podcast.confirmed_empty.v1', profileId)
const emptyProfile = (): PodcastProfileData => ({ subscriptions: [], episodes: {}, queue: [] })
function suppressLegacy(profileId: string): boolean {
  if (!isNativePodcastStore()) return false
  try { return localStorage.getItem(confirmedEmptyKey(profileId)) !== null }
  catch { return true } // Unreadable admission state must not resurrect plaintext.
}
const nativeProfiles = new Map<string, PodcastProfileData>()
const nativeProfileRaw = new Map<string, string | null>()
const blockedProfiles = new Set<string>()
const nativeWrites = new Map<string, Promise<boolean>>()
const isNativePodcastStore = () => {
  try { return typeof inNativeShell === 'function' && inNativeShell() } catch { return false }
}

function parseProfileData(raw: string | null): PodcastProfileData | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<PodcastProfileData>
    if (!Array.isArray(value.subscriptions) || !value.episodes || typeof value.episodes !== 'object' || Array.isArray(value.episodes)) return null
    const validUrl = (url: unknown) => typeof url === 'string' && /^https?:\/\//i.test(url)
    if (value.subscriptions.some((item) => !item || typeof item !== 'object' ||
      typeof item.id !== 'string' || typeof item.title !== 'string' || !validUrl(item.feedUrl))) return null
    if (Object.values(value.episodes).some((list) => !Array.isArray(list) || list.some((item) => !item || typeof item !== 'object' ||
      typeof item.id !== 'string' || !validUrl(item.audioUrl)))) return null
    const queue = Array.isArray(value.queue) ? value.queue : []
    if (queue.some((track) => !track || typeof track.id !== 'string' || isImportedRadio(track) || track.mediaType !== 'podcast' || !validUrl(track.streamUrl))) return null
    return { subscriptions: value.subscriptions, episodes: value.episodes, queue,
      queueRevision: isAudioQueueRevision(value.queueRevision) ? value.queueRevision : undefined }
  } catch { return null }
}

function legacyData(profileId: string): PodcastProfileData | null {
  try {
    const subscriptionsRaw = localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId))
    const episodesRaw = localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId))
    const queueKey = profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`
    const queueRaw = localStorage.getItem(queueKey)
    const subscriptions = subscriptionsRaw ? JSON.parse(subscriptionsRaw) : []
    const episodes = episodesRaw ? JSON.parse(episodesRaw) : {}
    const queue = queueRaw ? JSON.parse(queueRaw) : []
    if (!Array.isArray(subscriptions) || !episodes || typeof episodes !== 'object' || Array.isArray(episodes) || !Array.isArray(queue)) return null
    const data = { subscriptions, episodes, queue: queue.filter((track: AudioTrackState) => !isImportedRadio(track) && track?.mediaType === 'podcast') }
    return parseProfileData(JSON.stringify(data))
  } catch { return null }
}

function clearLegacyPodcastData(profileId: string, before: readonly (string | null)[]): boolean {
  const keys = [podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId),
    podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId),
    profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`]
  try {
    if (keys.some((key,index)=>localStorage.getItem(key)!==before[index])) return false
    for (let i=0;i<2;i++) {
      if (localStorage.getItem(keys[i]!)!==before[i]) return false
      localStorage.removeItem(keys[i]!)
      if(localStorage.getItem(keys[i]!)!==null)return false
    }
    const queueKey=keys[2]!
    if(localStorage.getItem(queueKey)!==before[2]) return false
    const raw=before[2]
    if(raw!==null){
      const queue:unknown=JSON.parse(raw)
      if(!Array.isArray(queue))return false
      // Unknown imported-radio ownership quarantines the entire exact ordinary
      // snapshot. Legitimate podcast records may migrate, but never rewrite
      // this raw queue or move its private station address into the vault.
      if(queue.some(isImportedRadio))return true
      // Do not rewrite an already ordinary-only exact receipt.
      if(queue.some((track:AudioTrackState)=>track?.mediaType==='podcast')){
        const next=JSON.stringify(queue.filter((track:AudioTrackState)=>track?.mediaType!=='podcast'))
        localStorage.setItem(queueKey,next)
        if(localStorage.getItem(queueKey)!==next)return false
      }
    }
    return true
  }catch{return false}
}

const PODCAST_SOURCE_RECEIPT_EVENT='kinora:podcast-source-receipt-changed'
const podcastSourceEpochs=new Map<string,object>()
function notifyPodcastSourceReceipt(profileId:string){
  podcastSourceEpochs.set(profileId,{})
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PODCAST_SOURCE_RECEIPT_EVENT,{detail:profileId}))
}

function quarantineNativeProfile(profileId:string):void {
  blockedProfiles.add(profileId)
  nativeProfiles.delete(profileId)
  nativeProfileRaw.delete(profileId)
  notifyPodcastSourceReceipt(profileId)
}

type ReadyRegistry = Extract<ProfileRegistryRead, { status: 'ready' }>

function currentRegistryReceipt(): ReadyRegistry | null {
  try {
    const current = readStoredProfileRegistry(localStorage)
    return current.status === 'ready' ? current : null
  } catch { return null }
}

function legacySnapshot(profileId: string): [string | null, string | null, string | null] {
  return [
    localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId)),
    localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId)),
    localStorage.getItem(profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`),
  ]
}

/** Never infer a default owner or migrate profile data before registry admission. */
export async function initializePodcastStorage(expected?: ReadyRegistry): Promise<boolean> {
  if (!isNativePodcastStore()) return true
  const receipt = expected ?? currentRegistryReceipt()
  if (!receipt) return false
  const isCurrent = () => {
    const current = currentRegistryReceipt()
    return current !== null && sameProfileRegistryReceipt(receipt, current)
  }
  if (!isCurrent()) return false
  for (const { id: profileId } of receipt.profiles) {
    if (!isCurrent()) return false
    try {
      const before = legacySnapshot(profileId)
      const savedRaw = await loadPodcastProfileVault(profileId)
      if (!isCurrent()) return false
      const saved = parseProfileData(savedRaw)
      if (savedRaw !== null && !saved) throw new Error('Saved podcast data is invalid.')
      const marker = localStorage.getItem(confirmedEmptyKey(profileId))
      if (marker !== null && marker !== '1') throw new Error('Podcast storage admission is invalid.')
      if (savedRaw === null && marker === '1') {
        nativeProfiles.set(profileId, emptyProfile())
        nativeProfileRaw.set(profileId, null)
        blockedProfiles.delete(profileId)
        notifyPodcastSourceReceipt(profileId)
        continue // Preserve existing plaintext bytes, including nonpodcast queue.
      }
      const sameLegacy = () => legacySnapshot(profileId).every((raw, index) => raw === before[index])
        && localStorage.getItem(confirmedEmptyKey(profileId)) === marker
      if (!sameLegacy()) { quarantineNativeProfile(profileId); continue }
      const data = saved ?? legacyData(profileId)
      if (!data) { quarantineNativeProfile(profileId); continue }
      if (savedRaw === null) {
        if (!isCurrent()) return false
        if (!sameLegacy()) { quarantineNativeProfile(profileId); continue }
        if (!await savePodcastProfileVault(profileId, JSON.stringify(data))) {
          if (!isCurrent()) { quarantineNativeProfile(profileId); return false }
          quarantineNativeProfile(profileId)
          continue
        }
      }
      // The IPC already validates its exact readback. A registry change while
      // native work was pending cannot retract that work, but must never
      // publish stale state or clear plaintext in the changed household.
      if (!isCurrent()) { quarantineNativeProfile(profileId); return false }
      if (!sameLegacy()) { quarantineNativeProfile(profileId); continue }
      if (marker !== '1') {
        // On an existing native vault, plaintext is safe to retire only if its
        // nonempty owned records exactly match the admitted data. A newer or
        // unrelated plaintext record is a conflict, not a cleanup target.
        const legacy=legacyData(profileId)
        if(!legacy || (savedRaw!==null && (
          (legacy.subscriptions.length>0 && JSON.stringify(legacy.subscriptions)!==JSON.stringify(data.subscriptions)) ||
          (Object.keys(legacy.episodes).length>0 && JSON.stringify(legacy.episodes)!==JSON.stringify(data.episodes)) ||
          (legacy.queue.length>0 && JSON.stringify(legacy.queue)!==JSON.stringify(data.queue))
        ))) { quarantineNativeProfile(profileId); continue }
        if (!clearLegacyPodcastData(profileId,before)) { quarantineNativeProfile(profileId); continue }
      }
      nativeProfiles.set(profileId, data)
      nativeProfileRaw.set(profileId, savedRaw ?? JSON.stringify(data))
      blockedProfiles.delete(profileId)
      notifyPodcastSourceReceipt(profileId)
    } catch {
      if (!isCurrent()) return false
      quarantineNativeProfile(profileId)
    }
  }
  return isCurrent()
}

export async function reloadPodcastProfile(profileId: string, expectedRaw?: string | null, isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!isNativePodcastStore() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) || !isCurrent()) return false
  const previous = nativeWrites.get(profileId) ?? Promise.resolve(true)
  const read = previous.catch(()=>false).then(async()=>{
    try {
      if(!isCurrent())return false
      const raw = await loadPodcastProfileVault(profileId)
      if (!isCurrent()) return false
      if (expectedRaw !== undefined && raw !== expectedRaw) {
        if (!nativeProfileRaw.has(profileId) || nativeProfileRaw.get(profileId)!==raw) quarantineNativeProfile(profileId)
        return false
      }
      if (raw === null && (expectedRaw === null || (expectedRaw === undefined && localStorage.getItem(confirmedEmptyKey(profileId))==='1'))) {
        quarantineNativeProfile(profileId)
        if(expectedRaw===null){
          const key=confirmedEmptyKey(profileId)
          localStorage.setItem(key,'1')
          if(localStorage.getItem(key)!=='1')return false
        }
        nativeProfiles.set(profileId,emptyProfile())
        nativeProfileRaw.set(profileId,null)
        blockedProfiles.delete(profileId)
        notifyPodcastSourceReceipt(profileId)
        return true
      }
      const data = parseProfileData(raw)
      if (!data) { quarantineNativeProfile(profileId); return false }
      nativeProfiles.set(profileId,data)
      nativeProfileRaw.set(profileId,raw)
      blockedProfiles.delete(profileId)
      notifyPodcastSourceReceipt(profileId)
      return true
    }catch{quarantineNativeProfile(profileId);return false}
  })
  nativeWrites.set(profileId,read)
  return read
}

async function updateNativeProfile(profileId: string, update: (current: PodcastProfileData) => PodcastProfileData, ownerCurrent: () => boolean = () => true): Promise<boolean> {
  const previous = nativeWrites.get(profileId) ?? Promise.resolve(true)
  const write = previous.catch(() => false).then(async () => {
    if (!ownerCurrent() || blockedProfiles.has(profileId) || !nativeProfileRaw.has(profileId)) return false
    try {
      const current=nativeProfiles.get(profileId),expected=nativeProfileRaw.get(profileId)
      if(!current)return false
      const fresh=await loadPodcastProfileVault(profileId)
      if(!ownerCurrent())return false
      if(fresh!==expected || (expected===null && localStorage.getItem(confirmedEmptyKey(profileId))!=='1')){
        quarantineNativeProfile(profileId);return false
      }
      const next=update(current),raw=JSON.stringify(next)
      // Once this IPC is issued the effect is unknown on refusal or owner retirement.
      if(!await savePodcastProfileVault(profileId,raw) || !ownerCurrent()){
        quarantineNativeProfile(profileId);return false
      }
      nativeProfiles.set(profileId,next);nativeProfileRaw.set(profileId,raw)
      if(next.subscriptions!==current.subscriptions || next.episodes!==current.episodes)notifyPodcastSourceReceipt(profileId)
      // Legacy cleanup belongs ONLY to checked startup migration, not queue or subscription updates.
      return true
    }catch{quarantineNativeProfile(profileId);return false}
  })
  nativeWrites.set(profileId, write)
  return write
}

export function getPodcastQueue(profileId = 'default'): AudioTrackState[] {
  if(isNativePodcastStore() && (blockedProfiles.has(profileId)||!nativeProfileRaw.has(profileId)))return []
  return nativeProfiles.get(profileId)?.queue ?? (suppressLegacy(profileId) ? [] : legacyData(profileId)?.queue ?? [])
}

export function getPodcastQueueRevision(profileId = 'default'): string | null {
  if(isNativePodcastStore() && (blockedProfiles.has(profileId)||!nativeProfileRaw.has(profileId)))return null
  return nativeProfiles.get(profileId)?.queueRevision ?? null
}

export function canSavePodcastQueue(profileId = 'default'): boolean {
  if (!isNativePodcastStore()) return false
  return !blockedProfiles.has(profileId) && nativeProfileRaw.has(profileId) && nativeProfiles.has(profileId)
}

/** A verified native admission plus the exact durable marker proves old
 * plaintext podcast queue rows were deliberately retired, never current. */
export function hasConfirmedRetiredPodcastLegacy(profileId = 'default'): boolean {
  if(!canSavePodcastQueue(profileId))return false
  try {
    if(localStorage.getItem(confirmedEmptyKey(profileId))!=='1')return false
    const admitted=nativeProfiles.get(profileId)
    return Boolean(admitted && (nativeProfileRaw.get(profileId)!==null ||
      (!admitted.queue.length && !admitted.subscriptions.length && !Object.keys(admitted.episodes).length)))
  }catch{return false}
}

export async function savePodcastQueue(queue: AudioTrackState[], profileId = 'default', revision?: string, ownerCurrent?: () => boolean): Promise<boolean> {
  if (!isNativePodcastStore() || queue.some(isImportedRadio)) return false
  return updateNativeProfile(profileId, (data) => ({
    ...data,
    queue: queue.filter((track) => track.mediaType === 'podcast'),
    queueRevision: isAudioQueueRevision(revision) ? revision : undefined,
  }), ownerCurrent)
}

export async function clearPodcastProfile(profileId: string): Promise<boolean> {
  if (isNativePodcastStore()) {
    blockedProfiles.add(profileId)
    await nativeWrites.get(profileId)?.catch(() => false)
    if (!await clearPodcastProfileVault(profileId)) {
      blockedProfiles.delete(profileId)
      return false
    }
  }
  nativeProfiles.delete(profileId)
  nativeProfileRaw.delete(profileId)
  notifyPodcastSourceReceipt(profileId)
  return true
}

export type PodcastSourceReceipt = {status:'ready';subscriptions:readonly PodcastSubscription[]} | {status:'unavailable';subscriptions:readonly []}

/** A read of the one actual source index; absence is not evidence of emptiness when native storage was refused. */
export function readPodcastSourceReceipt(profileId:string):PodcastSourceReceipt {
  const unavailable:PodcastSourceReceipt={status:'unavailable',subscriptions:[]}
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId))return unavailable
  let data:PodcastProfileData|null|undefined
  if(isNativePodcastStore()){
    if(blockedProfiles.has(profileId)||!nativeProfileRaw.has(profileId))return unavailable
    data=nativeProfiles.get(profileId)
  }else{
    try{
      const raw=localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId))
      const episodes=localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId))
      data=parseProfileData(JSON.stringify({subscriptions:raw===null?[]:JSON.parse(raw),episodes:episodes===null?{}:JSON.parse(episodes),queue:[]}))
    }catch{return unavailable}
  }
  if(!data)return unavailable
  const ids=new Set<string>(),urls=new Set<string>()
  for(const row of data.subscriptions){
    if(!row.id || ids.has(row.id) || urls.has(row.feedUrl))return unavailable
    ids.add(row.id);urls.add(row.feedUrl)
  }
  return {status:'ready',subscriptions:data.subscriptions}
}

/** A refresh may replace only the exact subscribed source which admitted
 * that request. Removal/re-add, cache recovery and owner retirement cannot
 * turn an earlier fetch into a fresh subscription. */
export function capturePodcastSourceOwner(profileId:string,feedUrl:string):()=>boolean {
  const receipt=readPodcastSourceReceipt(profileId)
  const source=receipt.status==='ready'?receipt.subscriptions.find(row=>row.feedUrl===feedUrl):undefined
  if(!source)return ()=>false
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
  const exact=JSON.stringify(source)
  return ()=>{
    if(podcastSourceEpochs.get(profileId)!==epoch)return false
    const current=readPodcastSourceReceipt(profileId)
    return current.status==='ready'&&current.subscriptions.some(row=>row.id===source.id&&row.feedUrl===feedUrl&&JSON.stringify(row)===exact)
  }
}

/** React views read the same receipt, never create a second source list. */
export function usePodcastSourceReceipt(profileId:string):PodcastSourceReceipt {
  const [revision,bump]=useState(0)
  useEffect(()=>{
    const changed=(event:Event)=>{if((event as CustomEvent<string>).detail===profileId)bump(v=>v+1)}
    const storage=(event:StorageEvent)=>{if(event.key===null || event.key===podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId)||event.key===podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId))bump(v=>v+1)}
    window.addEventListener(PODCAST_SOURCE_RECEIPT_EVENT,changed);window.addEventListener('storage',storage)
    bump(v=>v+1)
    return()=>{window.removeEventListener(PODCAST_SOURCE_RECEIPT_EVENT,changed);window.removeEventListener('storage',storage)}
  },[profileId])
  return useMemo(()=>readPodcastSourceReceipt(profileId),[profileId,revision])
}

export function getPodcastSubscriptions(profileId = 'default'): PodcastSubscription[] {
  if(isNativePodcastStore() && (blockedProfiles.has(profileId)||!nativeProfileRaw.has(profileId)))return []
  if (isNativePodcastStore() && nativeProfiles.has(profileId)) return nativeProfiles.get(profileId)!.subscriptions
  if (suppressLegacy(profileId)) return []
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function isPodcastSubscribed(feedUrlOrId: string, profileId = 'default'): boolean {
  const subs = getPodcastSubscriptions(profileId)
  return subs.some((s) => s.id === feedUrlOrId || s.feedUrl === feedUrlOrId)
}

function alignPodcastIdentity(
  feed: PodcastFeed,
  episodes: PodcastEpisode[],
  existing: PodcastSubscription | undefined,
  cached: PodcastEpisode[],
): { subscription: PodcastSubscription; episodes: PodcastEpisode[] } {
  const now = new Date().toISOString()
  const id = existing?.id ?? feed.id
  const oldIds = new Map(cached.map((episode) => [episode.guid, episode.id]))
  return {
    subscription: {
      id, feedUrl: feed.feedUrl, title: feed.title, author: feed.author, artworkUrl: feed.artworkUrl,
      subscribedAt: existing?.subscribedAt ?? now, lastRefreshedAt: now, episodesCount: episodes.length,
    },
    episodes: episodes.map((episode) => ({ ...episode, id: oldIds.get(episode.guid) ?? episode.id, podcastId: id })),
  }
}

export function savePodcastSubscription(feed: PodcastFeed, episodes: PodcastEpisode[], profileId = 'default', ownerCurrent:()=>boolean=()=>true): boolean | Promise<boolean> {
  if(!ownerCurrent())return false
  if (isNativePodcastStore()) {
    return updateNativeProfile(profileId, (data) => {
      const existing = data.subscriptions.find((s) => s.feedUrl === feed.feedUrl)
      const aligned = alignPodcastIdentity(feed, episodes, existing, existing ? data.episodes[existing.id] ?? [] : [])
      const subscriptions = [...data.subscriptions.filter((s) => s.feedUrl !== feed.feedUrl), aligned.subscription]
      return { ...data, subscriptions, episodes: { ...data.episodes, [aligned.subscription.id]: aligned.episodes } }
    }, ownerCurrent)
  }
  const subscriptionsKey = podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId)
  const episodesKey = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId)
  let previousSubscriptions: string | null = null
  let previousEpisodes: string | null = null
  let subs: PodcastSubscription[]
  let episodeMap: Record<string, PodcastEpisode[]>
  try {
    previousSubscriptions = localStorage.getItem(subscriptionsKey)
    previousEpisodes = localStorage.getItem(episodesKey)
    const parsedSubscriptions = previousSubscriptions ? JSON.parse(previousSubscriptions) : []
    const parsedEpisodes = previousEpisodes ? JSON.parse(previousEpisodes) : {}
    if (!Array.isArray(parsedSubscriptions) || !parsedEpisodes || typeof parsedEpisodes !== 'object' || Array.isArray(parsedEpisodes)) return false
    subs = parsedSubscriptions
    episodeMap = parsedEpisodes
  } catch {
    return false
  }
  const existingIdx = subs.findIndex((s) => s.feedUrl === feed.feedUrl)
  const existing = subs[existingIdx]
  const aligned = alignPodcastIdentity(feed, episodes, existing, existing ? episodeMap[existing.id] ?? [] : [])
  if (existingIdx >= 0) subs[existingIdx] = aligned.subscription
  else subs.push(aligned.subscription)
  episodeMap[aligned.subscription.id] = aligned.episodes

  try {
    localStorage.setItem(subscriptionsKey, JSON.stringify(subs))
    localStorage.setItem(episodesKey, JSON.stringify(episodeMap))
    notifyPodcastSourceReceipt(profileId)
    return true
  } catch {
    for (const [key, previous] of [[subscriptionsKey, previousSubscriptions], [episodesKey, previousEpisodes]] as const) {
      try {
        if (previous === null) localStorage.removeItem(key)
        else localStorage.setItem(key, previous)
      } catch { /* Keep the original failure result if storage cannot roll back. */ }
    }
    return false
  }
}

export function removePodcastSubscription(feedId: string, profileId = 'default'): boolean | Promise<boolean> {
  if (isNativePodcastStore()) {
    return updateNativeProfile(profileId, (data) => {
      const removed = data.subscriptions.find((s) => s.id === feedId || s.feedUrl === feedId)
      const subscriptions = data.subscriptions.filter((s) => s.id !== feedId && s.feedUrl !== feedId)
      const episodes = { ...data.episodes }
      if (removed) delete episodes[removed.id]
      return { ...data, subscriptions, episodes }
    })
  }
  const subscriptionsKey = podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId)
  const episodesKey = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId)
  let previousEpisodes: string | null = null
  let episodesChanged = false
  try {
    const rawSubscriptions = localStorage.getItem(subscriptionsKey)
    previousEpisodes = localStorage.getItem(episodesKey)
    const parsed = parseProfileData(JSON.stringify({
      subscriptions: rawSubscriptions === null ? [] : JSON.parse(rawSubscriptions),
      episodes: previousEpisodes === null ? {} : JSON.parse(previousEpisodes),
      queue: [],
    }))
    if (!parsed) return false
    const matches = (subscription: PodcastSubscription) => subscription.id === feedId || subscription.feedUrl === feedId
    const removed = parsed.subscriptions.filter(matches)
    if (removed.length === 0) return false
    const remaining = parsed.subscriptions.filter(subscription => !matches(subscription))
    const episodes = { ...parsed.episodes }
    for (const subscription of removed) {
      if (!remaining.some(peer => peer.id === subscription.id) && Object.hasOwn(episodes, subscription.id)) {
        delete episodes[subscription.id]
        episodesChanged = true
      }
    }
    // If removing the indexed episodes fails, the subscription stays intact.
    // If the second write fails, restore the exact prior episode cache.
    if (episodesChanged) localStorage.setItem(episodesKey, JSON.stringify(episodes))
    try {
      localStorage.setItem(subscriptionsKey, JSON.stringify(remaining))
    } catch {
      if (episodesChanged) {
        try {
          if (previousEpisodes === null) localStorage.removeItem(episodesKey)
          else localStorage.setItem(episodesKey, previousEpisodes)
        } catch { /* Do not claim success if storage cannot roll back. */ }
      }
      return false
    }
    notifyPodcastSourceReceipt(profileId)
    return true
  } catch {
    return false
  }
}

export function getPodcastEpisodes(podcastId: string, profileId = 'default'): PodcastEpisode[] {
  if(isNativePodcastStore() && (blockedProfiles.has(profileId)||!nativeProfileRaw.has(profileId)))return []
  if (isNativePodcastStore() && nativeProfiles.has(profileId)) return nativeProfiles.get(profileId)!.episodes[podcastId] || []
  if (suppressLegacy(profileId)) return []
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId))
    if (!raw) return []
    const map: Record<string, PodcastEpisode[]> = JSON.parse(raw)
    return map[podcastId] || []
  } catch {
    return []
  }
}

export function saveEpisodePlaybackProgress(episodeId: string, positionMs: number, isFinished = false, profileId = 'default'): boolean {
  try {
    if (!Number.isFinite(positionMs) || positionMs < 0) return false
    const map = loadEpisodeProgress(profileId)
    map[episodeId] = {
      positionMs,
      isFinished,
      updatedAt: new Date().toISOString(),
    }
    localStorage.setItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId), JSON.stringify(map))
    return true
  } catch {
    return false
  }
}

export function getEpisodePlaybackProgress(episodeId: string, profileId = 'default'): EpisodeProgress | null {
  return loadEpisodeProgress(profileId)[episodeId] ?? null
}

export async function refreshPodcastSubscription(feedUrl: string, profileId = 'default', viewCurrent:()=>boolean=()=>true): Promise<PodcastEpisode[]> {
  const sourceCurrent=capturePodcastSourceOwner(profileId,feedUrl)
  const ownerCurrent=()=>viewCurrent()&&sourceCurrent()
  if(!ownerCurrent())throw Error('The saved feed changed. Reopen the current source before refreshing.')
  const result = await fetchPodcastFeed(feedUrl)
  if (!result.episodes.length) throw new Error('The feed returned no playable audio episodes.')
  if(result.podcast.feedUrl!==feedUrl||!ownerCurrent())throw Error('The saved feed changed before refresh completed.')
  if (!await savePodcastSubscription(result.podcast, result.episodes, profileId,ownerCurrent)) {
    throw new Error('The refreshed feed could not be saved.')
  }
  return result.episodes
}
