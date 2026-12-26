/**
 * Podcast and RSS/Atom Feed Types for Kinora.
 *
 * Supports open RSS 2.0, iTunes Podcast namespace, and Atom feeds:
 * - Feed discovery and persistent subscription
 * - Channel metadata, author, and high-resolution artwork
 * - Episode media enclosures, duration, and publication dates
 * - Duplicate episode detection and playback progress tracking
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

export type PodcastAuthorSource = 'itunes' | 'atom'

export function verifiedPodcastAuthor(record: {author?: string; authorSource?: PodcastAuthorSource} | undefined): string | undefined {
  return record && (record.authorSource === 'itunes' || record.authorSource === 'atom') && typeof record.author === 'string' ? record.author.trim() || undefined : undefined
}

export function canonicalPodcastAddress(value: unknown): string | undefined {
  if(typeof value !== 'string') return undefined
  try {
    const url = new URL(value.trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined
    url.hash = ''
    return url.href
  } catch { return undefined }
}

export interface PodcastFeed {
  id: string
  feedUrl: string
  title: string
  description: string
  link?: string
  author?: string
  authorSource?: PodcastAuthorSource
  artworkUrl?: string | null
  language?: string
  lastBuildDate?: string
  categories: string[]
  episodesCount: number
}

export interface PodcastEpisode {
  id: string
  podcastId: string
  guid: string
  title: string
  description: string
  publishedDate: string
  duration: string
  durationMs?: number | null
  audioUrl: string
  mimeType: string
  fileSize?: number | null
  episodeNumber?: number | null
  seasonNumber?: number | null
  artworkUrl?: string | null
  playbackPositionMs?: number
  isFinished?: boolean
}

export interface PodcastSubscription {
  id: string
  feedUrl: string
  title: string
  author?: string
  authorSource?: PodcastAuthorSource
  artworkUrl?: string | null
  subscribedAt: string
  lastRefreshedAt: string
  episodesCount: number
}

export interface PodcastParseResult {
  podcast: PodcastFeed
  episodes: PodcastEpisode[]
}
