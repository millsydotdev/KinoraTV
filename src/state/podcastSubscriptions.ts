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
import { canonicalPodcastAddress, verifiedPodcastAuthor, type PodcastEpisode, type PodcastFeed, type PodcastSubscription } from '../lib/podcast/types'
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
    if (queue.some((track) => !track || typeof track.id !== 'string' || isImportedRadio(track) || track.mediaType !== 'podcast' || track.podcastPreview===true || !validUrl(track.streamUrl))) return null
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
if(typeof window!=='undefined')window.addEventListener('storage',event=>{
  for(const profileId of podcastSourceEpochs.keys())if(event.key===null ||
    event.key===podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId) ||
    event.key===podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId))podcastSourceEpochs.set(profileId,{})
})

function notifyPodcastSourceReceipt(profileId:string){
  const epoch={}
  podcastSourceEpochs.set(profileId,epoch)
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PODCAST_SOURCE_RECEIPT_EVENT,{detail:profileId}))
  return epoch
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

async function updateNativeProfile(profileId: string, update: (current: PodcastProfileData) => PodcastProfileData | null, ownerCurrent: () => boolean = () => true, committed?: (epoch:object)=>void): Promise<boolean> {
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
      const next=update(current)
      if(!next || !ownerCurrent())return false
      const raw=JSON.stringify(next)
      // Once this IPC is issued the effect is unknown on refusal or owner retirement.
      if(!await savePodcastProfileVault(profileId,raw) || !ownerCurrent()){
        quarantineNativeProfile(profileId);return false
      }
      nativeProfiles.set(profileId,next);nativeProfileRaw.set(profileId,raw)
      if(next.subscriptions!==current.subscriptions || next.episodes!==current.episodes){
        const epoch=notifyPodcastSourceReceipt(profileId)
        if(podcastSourceEpochs.get(profileId)!==epoch)return false
        committed?.(epoch)
      }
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
  if (!isNativePodcastStore() || queue.some(track=>isImportedRadio(track)||track.podcastPreview)) return false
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

export type PodcastSourceReceipt = {status:'ready';subscriptions:readonly PodcastSubscription[];current:()=>boolean} | {status:'unavailable';subscriptions:readonly []}

/** A read of the one actual source index; absence is not evidence of emptiness when native storage was refused. */
export function readPodcastSourceReceipt(profileId:string):PodcastSourceReceipt {
  const unavailable:PodcastSourceReceipt={status:'unavailable',subscriptions:[]}
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId))return unavailable
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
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
  if (!validSubscriptionOwners(data.subscriptions)) return unavailable
  const exact=JSON.stringify(data.subscriptions)
  if(podcastSourceEpochs.get(profileId)!==epoch)return unavailable
  return {status:'ready',subscriptions:data.subscriptions,current:()=>{
    if(podcastSourceEpochs.get(profileId)!==epoch)return false
    const current=readPodcastSourceReceipt(profileId)
    return current.status==='ready'&&JSON.stringify(current.subscriptions)===exact&&podcastSourceEpochs.get(profileId)===epoch
  }}
}

function validSubscriptionOwners(rows: readonly PodcastSubscription[]): boolean {
  const ids=new Set<string>(), urls=new Set<string>()
  for(const row of rows){
    const address=canonicalPodcastAddress(row?.feedUrl)
    if(!row || typeof row.id!=='string' || !row.id || typeof row.title!=='string' || !address ||
      ids.has(row.id) || urls.has(address)) return false
    ids.add(row.id);urls.add(address)
  }
  return true
}

function checkedOwnedEpisodes(rows: unknown, ownerId: string): PodcastEpisode[] | null {
  if(!Array.isArray(rows)) return null
  const ids=new Set<string>(), urls=new Set<string>(), guids=new Set<string>()
  for(const row of rows){
    const url=canonicalPodcastAddress(row?.audioUrl)
    if(!row || typeof row!=='object' || row.podcastId!==ownerId || !url ||
      !['id','guid','title','description','publishedDate','duration','mimeType'].every(key=>typeof row[key]==='string') ||
      !row.id || !row.guid || ids.has(row.id) || urls.has(url) || guids.has(row.guid))return null
    ids.add(row.id);urls.add(url);guids.add(row.guid)
  }
  return rows as PodcastEpisode[]
}

/** A refresh may replace only the exact subscribed source which admitted
 * that request. Removal/re-add, cache recovery and owner retirement cannot
 * turn an earlier fetch into a fresh subscription. */
export function capturePodcastSourceOwner(profileId:string,feedUrl:string):()=>boolean {
  const receipt=readPodcastSourceReceipt(profileId)
  const source=receipt.status==='ready'&&canonicalPodcastAddress(feedUrl)?receipt.subscriptions.find(row=>canonicalPodcastAddress(row.feedUrl)===canonicalPodcastAddress(feedUrl)):undefined
  if(!source)return ()=>false
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
  const exact=JSON.stringify(source)
  return ()=>{
    if(podcastSourceEpochs.get(profileId)!==epoch)return false
    const current=readPodcastSourceReceipt(profileId)
    return current.status==='ready'&&current.subscriptions.some(row=>row.id===source.id&&canonicalPodcastAddress(row.feedUrl)===canonicalPodcastAddress(feedUrl)&&JSON.stringify(row)===exact)
  }
}

/** React views read the same receipt, never create a second source list. */
export function usePodcastSourceReceipt(profileId:string, retryRevision=0):PodcastSourceReceipt {
  const [revision,bump]=useState(0)
  useEffect(()=>{
    const changed=(event:Event)=>{if((event as CustomEvent<string>).detail===profileId)bump(v=>v+1)}
    const storage=(event:StorageEvent)=>{if(event.key===null || event.key===podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId)||event.key===podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId)){podcastSourceEpochs.set(profileId,{});bump(v=>v+1)}}
    window.addEventListener(PODCAST_SOURCE_RECEIPT_EVENT,changed);window.addEventListener('storage',storage)
    bump(v=>v+1)
    return()=>{window.removeEventListener(PODCAST_SOURCE_RECEIPT_EVENT,changed);window.removeEventListener('storage',storage)}
  },[profileId])
  return useMemo(()=>readPodcastSourceReceipt(profileId),[profileId,revision,retryRevision])
}

export function getPodcastSubscriptions(profileId = 'default'): PodcastSubscription[] {
  const receipt=readPodcastSourceReceipt(profileId)
  return receipt.status==='ready'?[...receipt.subscriptions]:[]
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
      id, feedUrl: feed.feedUrl, title: feed.title, author: verifiedPodcastAuthor(feed),
      ...(verifiedPodcastAuthor(feed) ? {authorSource:feed.authorSource} : {}), artworkUrl: feed.artworkUrl,
      subscribedAt: existing?.subscribedAt ?? now, lastRefreshedAt: now, episodesCount: episodes.length,
    },
    episodes: episodes.map((episode) => ({ ...episode, id: oldIds.get(episode.guid) ?? episode.id, podcastId: id })),
  }
}

/** Browser localStorage has no cross-process transaction/CAS. Compare exact
 * observed values at each synchronous boundary and restore only our own
 * attempted bytes if the pair still matches the expected intermediate state. */
function writeBrowserPodcastPair(profileId:string, prior:readonly [string|null,string|null],
  next:readonly [string|null,string|null], ownerCurrent:()=>boolean, episodesFirst=false, viewCurrent:()=>boolean=()=>true, committed?:(epoch:object)=>void):boolean {
  const keys=[podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId),podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId)] as const
  const epoch=podcastSourceEpochs.get(profileId)
  const expected:[string|null,string|null]=[...prior]
  const attempted:number[]=[]
  const exact=()=>viewCurrent()&&podcastSourceEpochs.get(profileId)===epoch&&keys.every((key,index)=>localStorage.getItem(key)===expected[index])
  try {
    if(!ownerCurrent()||!exact())return false
    for(const i of episodesFirst?[1,0]:[0,1]){
      if(!exact())throw Error('Podcast storage changed.')
      if(expected[i]===next[i])continue
      attempted.push(i)
      if(next[i]===null)localStorage.removeItem(keys[i]!)
      else localStorage.setItem(keys[i]!,next[i]!)
      expected[i]=next[i]!
      if(!exact())throw Error('Podcast write could not be confirmed.')
    }
    const done=notifyPodcastSourceReceipt(profileId)
    if(!viewCurrent()||podcastSourceEpochs.get(profileId)!==done||keys.some((key,i)=>localStorage.getItem(key)!==next[i]))return false
    committed?.(done)
    return true
  } catch {
    // A throwing setter may have committed; recognize only its exact attempted
    // value. If either key or the observed epoch is foreign, leave both alone.
    try{
      for(const i of attempted)if(localStorage.getItem(keys[i]!)===next[i])expected[i]=next[i]!
      if(!exact())return false
      for(const i of attempted.reverse()){
        if(!exact())return false
        if(expected[i]===prior[i])continue
        if(prior[i]===null)localStorage.removeItem(keys[i]!)
        else localStorage.setItem(keys[i]!,prior[i]!)
        expected[i]=prior[i]!
      }
    }catch{/* No success or atomic rollback claim. */}
    return false
  }
}

export function savePodcastSubscription(feed: PodcastFeed, episodes: PodcastEpisode[], profileId = 'default', ownerCurrent:()=>boolean=()=>true, committed?:(epoch:object)=>void, viewCurrent:()=>boolean=()=>true): boolean | Promise<boolean> {
  if(!viewCurrent()||!ownerCurrent() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId) || !feed.id || !canonicalPodcastAddress(feed.feedUrl) ||
      !checkedOwnedEpisodes(episodes,feed.id))return false
  const prepare=(data:PodcastProfileData):PodcastProfileData|null=>{
    if(!validSubscriptionOwners(data.subscriptions))return null
    const address=canonicalPodcastAddress(feed.feedUrl)
    const existing=data.subscriptions.find(s=>canonicalPodcastAddress(s.feedUrl)===address)
    if(data.subscriptions.some(s=>s.id===feed.id && s!==existing))return null
    const cached=existing && Object.hasOwn(data.episodes,existing.id) ? checkedOwnedEpisodes(data.episodes[existing.id],existing.id) : []
    if(!cached)return null
    if(!existing && Object.hasOwn(data.episodes,feed.id))return null
    const aligned=alignPodcastIdentity(feed,episodes,existing,cached)
    if(!checkedOwnedEpisodes(aligned.episodes,aligned.subscription.id))return null
    const ids=new Set(aligned.episodes.map(ep=>ep.id))
    if(data.subscriptions.some(peer=>peer!==existing&&Array.isArray(data.episodes[peer.id])&&data.episodes[peer.id]!.some(ep=>ids.has(ep?.id))))return null
    return {...data, subscriptions:[...data.subscriptions.filter(s=>s!==existing),aligned.subscription],
      episodes:{...data.episodes,[aligned.subscription.id]:aligned.episodes}}
  }
  if (isNativePodcastStore()) {
    return updateNativeProfile(profileId,prepare,()=>viewCurrent()&&ownerCurrent(),committed)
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
  const prepared=prepare({subscriptions:subs,episodes:episodeMap,queue:[]})
  if(!prepared || !ownerCurrent())return false
  subs=prepared.subscriptions
  episodeMap=prepared.episodes

  return writeBrowserPodcastPair(profileId,[previousSubscriptions,previousEpisodes],[JSON.stringify(subs),JSON.stringify(episodeMap)],ownerCurrent,false,viewCurrent,committed)

}

export function removePodcastSubscription(feedId: string, profileId = 'default', ownerCurrent:()=>boolean=()=>true,viewCurrent:()=>boolean=()=>true): boolean | Promise<boolean> {
  if(!viewCurrent()||!ownerCurrent() || !/^[a-zA-Z0-9_-]{1,80}$/.test(profileId))return false
  const matches=(s:PodcastSubscription)=>s.id===feedId || (canonicalPodcastAddress(feedId)!==undefined && canonicalPodcastAddress(s.feedUrl)===canonicalPodcastAddress(feedId))
  if (isNativePodcastStore()) {
    return updateNativeProfile(profileId, (data) => {
      const candidates=data.subscriptions.filter(matches)
      if(!validSubscriptionOwners(data.subscriptions)||candidates.length!==1)return null
      const removed=candidates[0]
      const subscriptions=data.subscriptions.filter(s=>s!==removed)
      const episodes = { ...data.episodes }
      if (removed) delete episodes[removed.id]
      return { ...data, subscriptions, episodes }
    },()=>viewCurrent()&&ownerCurrent())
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
    if (!parsed || !validSubscriptionOwners(parsed.subscriptions) || !ownerCurrent()) return false
    const removed = parsed.subscriptions.filter(matches)
    if (removed.length !== 1) return false
    const remaining = parsed.subscriptions.filter(subscription => !matches(subscription))
    const episodes = { ...parsed.episodes }
    for (const subscription of removed) {
      if (!remaining.some(peer => peer.id === subscription.id) && Object.hasOwn(episodes, subscription.id)) {
        delete episodes[subscription.id]
        episodesChanged = true
      }
    }
    return writeBrowserPodcastPair(profileId,[rawSubscriptions,previousEpisodes],[JSON.stringify(remaining),episodesChanged?JSON.stringify(episodes):previousEpisodes],ownerCurrent,true,viewCurrent)

  } catch {
    return false
  }
}

function readCheckedEpisodeSlot(podcastId:string,profileId:string):PodcastEpisode[]|null {
  const source=readPodcastSourceReceipt(profileId)
  if(source.status!=='ready'||!source.subscriptions.some(s=>s.id===podcastId))return null
  try {
    let map:Record<string,unknown>
    if(isNativePodcastStore()){
      const data=nativeProfiles.get(profileId)
      if(!data)return null
      map=data.episodes
    }else{
      const raw=localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId))
      map=raw===null?{}:JSON.parse(raw)
    }
    const owned=checkedOwnedEpisodes(map[podcastId]??[],podcastId)
    if(!owned)return null
    // Existing playback progress is keyed by episode ID within this profile.
    // An ambiguous ID across subscriptions must not read or overwrite peer progress.
    const ids=new Set(owned.map(ep=>ep.id))
    for(const peer of source.subscriptions){
      if(peer.id===podcastId)continue
      const rows=map[peer.id]
      if(Array.isArray(rows)&&rows.some(row=>row&&typeof row==='object'&&ids.has(row.id)))return null
    }
    return owned
  } catch {return null}
}

export function getPodcastEpisodes(podcastId: string, profileId = 'default'): PodcastEpisode[] {
  return readCheckedEpisodeSlot(podcastId,profileId)??[]
}

export function capturePodcastEpisodeReceipt(profileId:string,feedUrl:string) {
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
  const index=readPodcastSourceReceipt(profileId)
  const address=canonicalPodcastAddress(feedUrl)
  if(index.status!=='ready'||!address)return null
  const subscription=index.subscriptions.find(s=>canonicalPodcastAddress(s.feedUrl)===address)
  if(!subscription)return null
  const exactSubscription=JSON.stringify(subscription)
  const episodes=readCheckedEpisodeSlot(subscription.id,profileId)
  if(episodes===null)return null
  const exact=JSON.stringify(episodes)
  const current=()=>{
    if(podcastSourceEpochs.get(profileId)!==epoch)return false
    const index=readPodcastSourceReceipt(profileId)
    return index.status==='ready'&&index.subscriptions.some(row=>row.id===subscription.id&&JSON.stringify(row)===exactSubscription)&&
      JSON.stringify(readCheckedEpisodeSlot(subscription.id,profileId))===exact&&podcastSourceEpochs.get(profileId)===epoch
  }
  return current()?{subscription,episodes,current}:null

}

/** Tie the post-write view to the exact admitted parse rather than whatever
 * happens to occupy the same URL after another owner or refresh arrives. */
export function captureSavedPodcastResult(profileId:string,feed:PodcastFeed,episodes:PodcastEpisode[],previous:ReturnType<typeof capturePodcastEpisodeReceipt>|undefined,committed:object|undefined) {
  if(!committed||podcastSourceEpochs.get(profileId)!==committed)return null
  const receipt=capturePodcastEpisodeReceipt(profileId,feed.feedUrl)
  if(!receipt?.current() || receipt.subscription.id!==(previous?.subscription.id??feed.id) || receipt.subscription.title!==feed.title ||
    receipt.subscription.author!==verifiedPodcastAuthor(feed) ||
    receipt.subscription.authorSource!==(verifiedPodcastAuthor(feed)?feed.authorSource:undefined) ||
    receipt.subscription.artworkUrl!==feed.artworkUrl || receipt.episodes.length!==episodes.length)return null
  const exact=(ep:PodcastEpisode)=>JSON.stringify({...ep,id:'',podcastId:''})
  const oldIds=new Map(previous?.episodes.map(ep=>[ep.guid,ep.id])??[])
  if(receipt.episodes.some((ep,index)=>exact(ep)!==exact(episodes[index]!)||ep.id!==(oldIds.get(episodes[index]!.guid)??episodes[index]!.id)))return null
  return receipt
}

const podcastRouteEpochs=new WeakMap<object,string>()
function routeEpoch(profileId:string):string {
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
  let token=podcastRouteEpochs.get(epoch)
  if(!token){token=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');podcastRouteEpochs.set(epoch,token)}
  return token
}

/** Session-local owner receipt only: no URL, credentials or profile data in
 * the route beyond the explicit opaque IDs and generation. */
export function podcastEpisodeRoute(profileId:string,podcastId:string,episodeId:string,profileEpoch:number|null):string {
  const matches=getPodcastEpisodes(podcastId,profileId).filter(ep=>ep.id===episodeId)
  if(matches.length!==1)return '/podcasts'
  return '/podcasts?'+new URLSearchParams({play:episodeId,profile:profileId,subscription:podcastId,
    profileEpoch:String(profileEpoch),sourceEpoch:routeEpoch(profileId)}).toString()
}
export function podcastEpisodeRouteCurrent(profileId:string,profileEpoch:number|null,query:URLSearchParams):boolean {
  const epoch=podcastSourceEpochs.get(profileId)
  return Boolean(epoch&&query.get('profile')===profileId&&query.get('profileEpoch')===String(profileEpoch)&&
    query.get('sourceEpoch')===podcastRouteEpochs.get(epoch))
}

export function captureUnsavedPodcastSource(profileId:string,feedUrl:string):()=>boolean {
  const address=canonicalPodcastAddress(feedUrl)
  const index=readPodcastSourceReceipt(profileId)
  if(!address||index.status!=='ready'||index.subscriptions.some(s=>canonicalPodcastAddress(s.feedUrl)===address))return ()=>false
  const epoch=podcastSourceEpochs.get(profileId)??{}
  podcastSourceEpochs.set(profileId,epoch)
  return ()=>{
    const current=readPodcastSourceReceipt(profileId)
    return podcastSourceEpochs.get(profileId)===epoch&&current.status==='ready'&&!current.subscriptions.some(s=>canonicalPodcastAddress(s.feedUrl)===address)
  }
}

/** Unsaved episodes cannot borrow progress or an episode ID from an indexed
 * or retired source. Historical progress has no feed provenance, so preserve
 * it and refuse speculative ownership instead of attaching it to a preview. */
export function unsavedPodcastEpisodeAvailable(profileId:string,feedId:string,episodes:PodcastEpisode[],episode:PodcastEpisode):boolean {
  const receipt=readPodcastSourceReceipt(profileId)
  if(receipt.status!=='ready'||!receipt.current()||!checkedOwnedEpisodes(episodes,feedId)||
    !episodes.some(item=>JSON.stringify(item)===JSON.stringify(episode)))return false
  try{
    const progressRaw=localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY,profileId))
    const progress=progressRaw===null?{}:JSON.parse(progressRaw)
    if(!progress||typeof progress!=='object'||Array.isArray(progress)||Object.hasOwn(progress,episode.id))return false
    const raw=isNativePodcastStore()?nativeProfiles.get(profileId)?.episodes:
      JSON.parse(localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId))??'{}')
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return false
    return !Object.values(raw).some(rows=>!Array.isArray(rows)||rows.some(row=>row?.id===episode.id))&&receipt.current()
  }catch{return false}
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

export async function refreshPodcastSubscription(feedUrl: string, profileId = 'default', viewCurrent:()=>boolean=()=>true,requestedOwner:()=>boolean=()=>true): Promise<PodcastEpisode[]> {
  const source=capturePodcastEpisodeReceipt(profileId,feedUrl)
  const ownerCurrent=()=>viewCurrent()&&requestedOwner()&&Boolean(source?.current())
  if(!ownerCurrent())throw Error('The saved feed changed. Reopen the current source before refreshing.')
  const canonical=canonicalPodcastAddress(feedUrl)!
  const result = await fetchPodcastFeed(canonical)
  if (!result.episodes.length) throw new Error('The feed returned no playable audio episodes.')
  if(result.podcast.feedUrl!==canonical||!ownerCurrent())throw Error('The saved feed changed before refresh completed.')
  let committed:object|undefined
  if (!await savePodcastSubscription(result.podcast, result.episodes, profileId,ownerCurrent,epoch=>{committed=epoch},viewCurrent)) {
    throw new Error('The refreshed feed could not be saved.')
  }
  const saved=captureSavedPodcastResult(profileId,result.podcast,result.episodes,source,committed)
  if(!saved)throw Error('The saved feed could not be confirmed after refresh.')
  return saved.episodes
}
