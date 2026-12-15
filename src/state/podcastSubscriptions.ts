/**
 * Podcast Subscription and Playback Progress Store for Kinora.
 *
 * Manages persistent podcast subscriptions, episode caches, and playback timestamps.
 * Strictly adheres to the zero em-dash typography standard.
 */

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
import { isAudioQueueRevision } from '../lib/audioQueueOrder'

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

const nativeProfiles = new Map<string, PodcastProfileData>()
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
    if (queue.some((track) => !track || typeof track.id !== 'string' || track.mediaType !== 'podcast' || !validUrl(track.streamUrl))) return null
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
    const data = { subscriptions, episodes, queue: queue.filter((track: AudioTrackState) => track?.mediaType === 'podcast') }
    return parseProfileData(JSON.stringify(data))
  } catch { return null }
}

function clearLegacyPodcastData(profileId: string): void {
  localStorage.removeItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId))
  localStorage.removeItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId))
  const queueKey = profileId === 'default' ? 'kinora.audio_queue.v1' : `kinora.audio_queue.v1.${profileId}`
  try {
    const queue = JSON.parse(localStorage.getItem(queueKey) || '[]')
    if (Array.isArray(queue)) localStorage.setItem(queueKey, JSON.stringify(queue.filter((track: AudioTrackState) => track?.mediaType !== 'podcast')))
  } catch { /* Keep unparseable legacy data for recovery. */ }
}

export async function initializePodcastStorage(): Promise<void> {
  if (!isNativePodcastStore()) return
  let profileIds = ['default']
  try {
    const profiles = JSON.parse(localStorage.getItem('kinora.profiles.v1') || '[]')
    if (Array.isArray(profiles)) profileIds = [...new Set(['default', ...profiles.map((p: { id?: unknown }) => p?.id).filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id))])]
  } catch { /* Default profile remains available. */ }
  for (const profileId of profileIds) {
    try {
      const savedRaw = await loadPodcastProfileVault(profileId)
      const saved = parseProfileData(savedRaw)
      if (savedRaw !== null && !saved) throw new Error('Saved podcast data is invalid.')
      const data = saved ?? legacyData(profileId)
      if (!data) {
        blockedProfiles.add(profileId)
        continue
      }
      if (savedRaw === null && !await savePodcastProfileVault(profileId, JSON.stringify(data))) {
        blockedProfiles.add(profileId)
        continue
      }
      nativeProfiles.set(profileId, data)
      clearLegacyPodcastData(profileId)
    } catch {
      blockedProfiles.add(profileId)
    }
  }
}

export async function reloadPodcastProfile(profileId: string): Promise<boolean> {
  if (!isNativePodcastStore()) return false
  try {
    const raw = await loadPodcastProfileVault(profileId)
    const data = parseProfileData(raw)
    if (!data) {
      if (raw === null) nativeProfiles.delete(profileId)
      return false
    }
    nativeProfiles.set(profileId, data)
    blockedProfiles.delete(profileId)
    return true
  } catch { return false }
}

async function updateNativeProfile(profileId: string, update: (current: PodcastProfileData) => PodcastProfileData): Promise<boolean> {
  const previous = nativeWrites.get(profileId) ?? Promise.resolve(true)
  const write = previous.catch(() => false).then(async () => {
    if (blockedProfiles.has(profileId)) return false
    const current = nativeProfiles.get(profileId) ?? legacyData(profileId)
    if (!current) return false
    const next = update(current)
    if (!await savePodcastProfileVault(profileId, JSON.stringify(next))) return false
    nativeProfiles.set(profileId, next)
    clearLegacyPodcastData(profileId)
    return true
  })
  nativeWrites.set(profileId, write)
  return write
}

export function getPodcastQueue(profileId = 'default'): AudioTrackState[] {
  return nativeProfiles.get(profileId)?.queue ?? legacyData(profileId)?.queue ?? []
}

export function getPodcastQueueRevision(profileId = 'default'): string | null {
  return nativeProfiles.get(profileId)?.queueRevision ?? null
}

export async function savePodcastQueue(queue: AudioTrackState[], profileId = 'default', revision?: string): Promise<void> {
  if (!isNativePodcastStore()) return
  await updateNativeProfile(profileId, (data) => ({
    ...data,
    queue: queue.filter((track) => track.mediaType === 'podcast'),
    queueRevision: isAudioQueueRevision(revision) ? revision : undefined,
  }))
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
  return true
}

export function getPodcastSubscriptions(profileId = 'default'): PodcastSubscription[] {
  if (isNativePodcastStore() && nativeProfiles.has(profileId)) return nativeProfiles.get(profileId)!.subscriptions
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

export function savePodcastSubscription(feed: PodcastFeed, episodes: PodcastEpisode[], profileId = 'default'): boolean | Promise<boolean> {
  if (isNativePodcastStore()) {
    return updateNativeProfile(profileId, (data) => {
      const existing = data.subscriptions.find((s) => s.feedUrl === feed.feedUrl)
      const aligned = alignPodcastIdentity(feed, episodes, existing, existing ? data.episodes[existing.id] ?? [] : [])
      const subscriptions = [...data.subscriptions.filter((s) => s.feedUrl !== feed.feedUrl), aligned.subscription]
      return { ...data, subscriptions, episodes: { ...data.episodes, [aligned.subscription.id]: aligned.episodes } }
    })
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
  const current = getPodcastSubscriptions(profileId)
  const removed = current.find((s) => s.id === feedId || s.feedUrl === feedId)
  const subs = current.filter((s) => s.id !== feedId && s.feedUrl !== feedId)
  try {
    localStorage.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId), JSON.stringify(subs))
    if (removed) clearPodcastEpisodesCache(removed.id, profileId)
    return true
  } catch {
    // Storage safety
    return false
  }
}

export function getPodcastEpisodes(podcastId: string, profileId = 'default'): PodcastEpisode[] {
  if (isNativePodcastStore() && nativeProfiles.has(profileId)) return nativeProfiles.get(profileId)!.episodes[podcastId] || []
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId))
    if (!raw) return []
    const map: Record<string, PodcastEpisode[]> = JSON.parse(raw)
    return map[podcastId] || []
  } catch {
    return []
  }
}

function clearPodcastEpisodesCache(podcastId: string, profileId: string): void {
  try {
    const key = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId)
    const raw = localStorage.getItem(key)
    if (!raw) return
    const map: Record<string, PodcastEpisode[]> = JSON.parse(raw)
    delete map[podcastId]
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // Storage safety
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

export async function refreshPodcastSubscription(feedUrl: string, profileId = 'default'): Promise<PodcastEpisode[]> {
  const result = await fetchPodcastFeed(feedUrl)
  if (!result.episodes.length) throw new Error('The feed returned no playable audio episodes.')
  if (!await savePodcastSubscription(result.podcast, result.episodes, profileId)) {
    throw new Error('The refreshed feed could not be saved.')
  }
  return result.episodes
}
