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

export { PODCAST_EPISODES_STORAGE_KEY, PODCAST_PROGRESS_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY, podcastStorageKey }

export interface EpisodeProgress {
  positionMs: number
  isFinished: boolean
  updatedAt: string
}

export function getPodcastSubscriptions(profileId = 'default'): PodcastSubscription[] {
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

export function savePodcastSubscription(feed: PodcastFeed, episodes: PodcastEpisode[], profileId = 'default'): boolean {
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
  const now = new Date().toISOString()

  const existingIdx = subs.findIndex((s) => s.id === feed.id || s.feedUrl === feed.feedUrl)
  const subData: PodcastSubscription = {
    id: feed.id,
    feedUrl: feed.feedUrl,
    title: feed.title,
    author: feed.author,
    artworkUrl: feed.artworkUrl,
    subscribedAt: existingIdx >= 0 && subs[existingIdx] ? subs[existingIdx]!.subscribedAt : now,
    lastRefreshedAt: now,
    episodesCount: episodes.length,
  }

  if (existingIdx >= 0) {
    subs[existingIdx] = subData
  } else {
    subs.push(subData)
  }
  episodeMap[feed.id] = episodes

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

export function removePodcastSubscription(feedId: string, profileId = 'default'): void {
  const subs = getPodcastSubscriptions(profileId).filter((s) => s.id !== feedId && s.feedUrl !== feedId)
  try {
    localStorage.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId), JSON.stringify(subs))
    clearPodcastEpisodesCache(feedId, profileId)
  } catch {
    // Storage safety
  }
}

export function getPodcastEpisodes(podcastId: string, profileId = 'default'): PodcastEpisode[] {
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

export function saveEpisodePlaybackProgress(episodeId: string, positionMs: number, isFinished = false, profileId = 'default'): void {
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId))
    const map: Record<string, EpisodeProgress> = raw ? JSON.parse(raw) : {}
    map[episodeId] = {
      positionMs,
      isFinished,
      updatedAt: new Date().toISOString(),
    }
    localStorage.setItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId), JSON.stringify(map))
  } catch {
    // Storage safety
  }
}

export function getEpisodePlaybackProgress(episodeId: string, profileId = 'default'): EpisodeProgress | null {
  try {
    const raw = localStorage.getItem(podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, profileId))
    if (!raw) return null
    const map: Record<string, EpisodeProgress> = JSON.parse(raw)
    return map[episodeId] || null
  } catch {
    return null
  }
}

export async function refreshPodcastSubscription(feedUrl: string, profileId = 'default'): Promise<PodcastEpisode[]> {
  const result = await fetchPodcastFeed(feedUrl)
  savePodcastSubscription(result.podcast, result.episodes, profileId)
  return result.episodes
}
