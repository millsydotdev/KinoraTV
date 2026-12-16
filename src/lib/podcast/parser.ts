/**
 * RSS 2.0, iTunes, and Atom Podcast Feed Parser for Kinora.
 *
 * Extracts podcast channels, episode audio enclosures, duration, and artwork.
 * Strictly adheres to the zero em-dash typography standard.
 */

import type { PodcastEpisode, PodcastParseResult } from './types'
import { htmlToText } from '../htmlText'

export function parsePodcastDuration(raw: string | null | undefined): { text: string; ms: number | null } {
  if (!raw || !raw.trim()) {
    return { text: 'Unknown duration', ms: null }
  }

  const trimmed = raw.trim()

  // Pure integer seconds (e.g. "3600")
  if (/^\d+$/.test(trimmed)) {
    const totalSec = parseInt(trimmed, 10)
    const totalMs = totalSec * 1000
    const mins = Math.round(totalSec / 60)
    return { text: `${mins} min`, ms: totalMs }
  }

  // Time format: HH:MM:SS or MM:SS
  const parts = trimmed.split(':').map((p) => parseInt(p, 10))
  if (parts.some(isNaN)) {
    return { text: trimmed, ms: null }
  }

  let totalSec = 0
  if (parts.length === 3) {
    totalSec = (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0)
  } else if (parts.length === 2) {
    totalSec = (parts[0] ?? 0) * 60 + (parts[1] ?? 0)
  } else {
    totalSec = parts[0] ?? 0
  }

  const mins = Math.round(totalSec / 60)
  return { text: `${mins} min`, ms: totalSec * 1000 }
}

export function isAudioEnclosure(mimeType: string, url: string): boolean {
  const mime = mimeType.toLowerCase()
  if (
    mime.startsWith('audio/') ||
    mime === 'application/ogg' ||
    mime === 'application/x-mpegurl'
  ) {
    return true
  }
  const cleanUrl = (url.split('?')[0] ?? '').toLowerCase()
  return (
    cleanUrl.endsWith('.mp3') ||
    cleanUrl.endsWith('.m4a') ||
    cleanUrl.endsWith('.aac') ||
    cleanUrl.endsWith('.ogg') ||
    cleanUrl.endsWith('.wav') ||
    cleanUrl.endsWith('.opus')
  )
}

function cleanHtmlText(raw: string): string {
  return htmlToText(raw).replace(/\s+/g, ' ').trim()
}

function identity(value: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(value)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return hash.toString(36)
}

function webUrl(value: string | undefined, base: string): string {
  if (!value) return ''
  try {
    const url = new URL(value, base)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return ''
    url.hash = ''
    return url.href
  } catch {
    return ''
  }
}

function firstAudioEnclosure(nodes: Iterable<Element>, address: 'url' | 'href', feedUrl: string) {
  for (const node of nodes) {
    const audioUrl = webUrl(node.getAttribute(address)?.trim(), feedUrl)
    const mimeType = node.getAttribute('type')?.trim() || ''
    if (!audioUrl || !isAudioEnclosure(mimeType, audioUrl)) continue
    const length = node.getAttribute('length')?.trim() ?? ''
    const size = /^\d+$/.test(length) ? Number(length) : NaN
    return { audioUrl, mimeType, fileSize: Number.isSafeInteger(size) && size >= 0 ? size : null }
  }
  return null
}

export function parsePodcastXml(xmlText: string, feedUrl: string): PodcastParseResult {
  feedUrl = webUrl(feedUrl, feedUrl)
  if (!feedUrl) throw new Error('Enter a valid HTTP or HTTPS podcast feed address.')
  const parser = new DOMParser()
  const doc = parser.parseFromString(xmlText, 'text/xml')

  const parserError = doc.querySelector('parsererror')
  if (parserError) {
    throw new Error('Malformed XML document received from podcast feed.')
  }

  // Detect Atom vs RSS
  const isAtom = doc.documentElement.nodeName.toLowerCase() === 'feed'
  if (isAtom) {
    return parseAtomFeed(doc, feedUrl)
  }
  return parseRssFeed(doc, feedUrl)
}

function parseRssFeed(doc: Document, feedUrl: string): PodcastParseResult {
  const channel = doc.querySelector('channel')
  if (!channel) {
    throw new Error('Invalid podcast feed: missing <channel> element.')
  }

  const title = channel.querySelector('title')?.textContent?.trim() || 'Untitled Podcast'
  const description = cleanHtmlText(channel.querySelector('description')?.textContent || '')
  const link = channel.querySelector('link')?.textContent?.trim() || feedUrl

  // Channel author
  const itunesAuthor = channel.getElementsByTagName('itunes:author')[0]?.textContent?.trim()
  const author = itunesAuthor || channel.querySelector('managingEditor')?.textContent?.trim() || undefined

  // Resolve authored cover addresses against the feed, never against Kinora's page.
  const itunesImg = channel.getElementsByTagName('itunes:image')[0]
  const artworkUrl = webUrl(itunesImg?.getAttribute('href')?.trim(), feedUrl)
    || webUrl(channel.querySelector('image > url')?.textContent?.trim(), feedUrl)
    || null

  const language = channel.querySelector('language')?.textContent?.trim()
  const lastBuildDate = channel.querySelector('lastBuildDate')?.textContent?.trim()

  const categories: string[] = []
  const catNodes = channel.querySelectorAll('category')
  catNodes.forEach((node) => {
    const text = node.textContent?.trim()
    if (text && !categories.includes(text)) categories.push(text)
  })

  const podcastId = `pod-${identity(feedUrl)}`

  // Parse items
  const itemNodes = channel.querySelectorAll('item')
  const episodes: PodcastEpisode[] = []
  const seenGuids = new Set<string>()
  const seenUrls = new Set<string>()

  let epIndex = 1
  itemNodes.forEach((item) => {
    const itemTitle = item.querySelector('title')?.textContent?.trim() || `Episode ${epIndex}`
    const itemDesc = cleanHtmlText(
      item.getElementsByTagName('content:encoded')[0]?.textContent ||
        item.getElementsByTagName('itunes:summary')[0]?.textContent ||
        item.querySelector('description')?.textContent ||
        '',
    )
    const pubDate = item.querySelector('pubDate')?.textContent?.trim() || ''

    const enclosure = firstAudioEnclosure(item.querySelectorAll('enclosure'), 'url', feedUrl)
    if (!enclosure) return
    const { audioUrl, mimeType, fileSize } = enclosure

    // Guid for deduplication
    const guid = item.querySelector('guid')?.textContent?.trim() || audioUrl
    const normalizedUrl = audioUrl

    if (seenGuids.has(guid) || seenUrls.has(normalizedUrl)) {
      return // Skip duplicate episode
    }
    seenGuids.add(guid)
    seenUrls.add(normalizedUrl)

    // Duration
    const itunesDur = item.getElementsByTagName('itunes:duration')[0]?.textContent
    const { text: duration, ms: durationMs } = parsePodcastDuration(itunesDur)

    // Episode & Season numbers
    const itunesEp = item.getElementsByTagName('itunes:episode')[0]?.textContent
    const itunesSeason = item.getElementsByTagName('itunes:season')[0]?.textContent
    const episodeNumber = itunesEp ? parseInt(itunesEp, 10) : epIndex
    const seasonNumber = itunesSeason ? parseInt(itunesSeason, 10) : null

    const itemItunesImg = item.getElementsByTagName('itunes:image')[0]
    const epArt = webUrl(itemItunesImg?.getAttribute('href')?.trim(), feedUrl)

    episodes.push({
      id: `${podcastId}-ep-${identity(guid)}`,
      podcastId,
      guid,
      title: itemTitle,
      description: itemDesc,
      publishedDate: pubDate,
      duration,
      durationMs,
      audioUrl,
      mimeType: mimeType || 'application/octet-stream',
      fileSize,
      episodeNumber,
      seasonNumber,
      artworkUrl: epArt || artworkUrl,
    })

    epIndex++
  })

  return {
    podcast: {
      id: podcastId,
      feedUrl,
      title,
      description,
      link,
      author,
      artworkUrl,
      language,
      lastBuildDate,
      categories,
      episodesCount: episodes.length,
    },
    episodes,
  }
}

function parseAtomFeed(doc: Document, feedUrl: string): PodcastParseResult {
  const feed = doc.documentElement
  const title = feed.querySelector('title')?.textContent?.trim() || 'Atom Feed'
  const description = cleanHtmlText(feed.querySelector('subtitle')?.textContent || '')
  const link = feed.querySelector('link[rel="alternate"]')?.getAttribute('href') || feedUrl
  const author = feed.querySelector('author > name')?.textContent?.trim() || undefined
  const artworkUrl = webUrl(feed.querySelector('logo')?.textContent?.trim(), feedUrl)
    || webUrl(feed.querySelector('icon')?.textContent?.trim(), feedUrl)
    || null

  const podcastId = `pod-${identity(feedUrl)}`
  const entryNodes = feed.querySelectorAll('entry')
  const episodes: PodcastEpisode[] = []
  const seenGuids = new Set<string>()
  const seenUrls = new Set<string>()

  let index = 1
  entryNodes.forEach((entry) => {
    const entryTitle = entry.querySelector('title')?.textContent?.trim() || `Entry ${index}`
    const entryDesc = cleanHtmlText(entry.querySelector('summary')?.textContent || entry.querySelector('content')?.textContent || '')
    const pubDate = entry.querySelector('published')?.textContent?.trim() || entry.querySelector('updated')?.textContent?.trim() || ''

    const enclosure = firstAudioEnclosure(entry.querySelectorAll('link[rel="enclosure"]'), 'href', feedUrl)
    if (!enclosure) return
    const { audioUrl, mimeType, fileSize } = enclosure
    const epArt = webUrl(entry.getElementsByTagName('itunes:image')[0]?.getAttribute('href')?.trim(), feedUrl)

    const guid = entry.querySelector('id')?.textContent?.trim() || audioUrl
    if (seenGuids.has(guid) || seenUrls.has(audioUrl)) return
    seenGuids.add(guid)
    seenUrls.add(audioUrl)

    episodes.push({
      id: `${podcastId}-ep-${identity(guid)}`,
      podcastId,
      guid,
      title: entryTitle,
      description: entryDesc,
      publishedDate: pubDate,
      duration: 'Standard',
      durationMs: null,
      audioUrl,
      mimeType: mimeType || 'application/octet-stream',
      fileSize,
      episodeNumber: index,
      artworkUrl: epArt || artworkUrl,
    })
    index++
  })

  return {
    podcast: {
      id: podcastId,
      feedUrl,
      title,
      description,
      link,
      author,
      artworkUrl,
      categories: ['Atom'],
      episodesCount: episodes.length,
    },
    episodes,
  }
}
