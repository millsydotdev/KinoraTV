/**
 * RSS 2.0, iTunes, and Atom Podcast Feed Parser for Kinora.
 *
 * Extracts podcast channels, episode audio enclosures, duration, and artwork.
 * Strictly adheres to the zero em-dash typography standard.
 */

import type { PodcastEpisode, PodcastParseResult } from './types'
import { syndicatedSummaryText } from '../htmlText'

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

// Preserve the established preference between feed text constructs without
// flattening their XML descendants into purported visible description text.
function firstDescription(...nodes: (Element | undefined)[]): Element | undefined {
  return nodes.find(node => Boolean(node?.textContent))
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

  const root = doc.documentElement
  // Preserve legacy unnamespaced Atom only when the root and all standard
  // children are also unnamespaced. A foreign namespace never supplies fields.
  if (isElement(root, 'feed', ATOM_NS) || isElement(root, 'feed', null)) {
    return parseAtomFeed(root, feedUrl)
  }
  if (isElement(root, 'rss', null)) return parseRssFeed(root, feedUrl)
  throw new Error('Unsupported podcast feed: expected RSS or Atom.')
}

const ATOM_NS = 'http://www.w3.org/2005/Atom'
const ITUNES_NS = 'http://www.itunes.com/dtds/podcast-1.0.dtd'
const CONTENT_NS = 'http://purl.org/rss/1.0/modules/content/'

function isElement(element: Element, localName: string, namespaceURI: string | null): boolean {
  return element.localName === localName && element.namespaceURI === namespaceURI
}

// Scope identity and media metadata to direct children of the correct owner.
// Prefixes are aliases for exact namespace URIs, never identity on their own.
function directChildren(parent: Element | undefined, localName: string, namespaceURI: string | null = null): Element[] {
  return parent ? Array.from(parent.children).filter(child => isElement(child, localName, namespaceURI)) : []
}

function directChild(parent: Element | undefined, localName: string, namespaceURI: string | null = null): Element | undefined {
  return directChildren(parent, localName, namespaceURI)[0]
}

function parseRssFeed(root: Element, feedUrl: string): PodcastParseResult {
  const channel = directChild(root, 'channel')
  if (!channel) {
    throw new Error('Invalid podcast feed: missing <channel> element.')
  }

  const title = directChild(channel, 'title')?.textContent?.trim() || 'Untitled Podcast'
  const description = syndicatedSummaryText(directChild(channel, 'description'), true)
  const link = directChild(channel, 'link')?.textContent?.trim() || feedUrl

  // A managingEditor is editorial/contact metadata (often an email address),
  // not a feed author or publisher. Only explicit channel-level credit owns this field.
  const author = directChild(channel, 'author', ITUNES_NS)?.textContent?.trim() || undefined

  // Resolve authored cover addresses against the feed, never against Kinora's page.
  const itunesImg = directChild(channel, 'image', ITUNES_NS)
  const artworkUrl = webUrl(itunesImg?.getAttribute('href')?.trim(), feedUrl)
    || webUrl(directChild(directChild(channel, 'image'), 'url')?.textContent?.trim(), feedUrl)
    || null

  const language = directChild(channel, 'language')?.textContent?.trim()
  const lastBuildDate = directChild(channel, 'lastBuildDate')?.textContent?.trim()

  const categories: string[] = []
  const catNodes = directChildren(channel, 'category')
  catNodes.forEach((node) => {
    const text = node.textContent?.trim()
    if (text && !categories.includes(text)) categories.push(text)
  })

  const podcastId = `pod-${identity(feedUrl)}`

  // Parse items
  const itemNodes = directChildren(channel, 'item')
  const episodes: PodcastEpisode[] = []
  const seenGuids = new Set<string>()
  const seenUrls = new Set<string>()

  let epIndex = 1
  itemNodes.forEach((item) => {
    const itemTitle = directChild(item, 'title')?.textContent?.trim() || `Episode ${epIndex}`
    const itemDesc = syndicatedSummaryText(firstDescription(
      directChild(item, 'encoded', CONTENT_NS),
      directChild(item, 'summary', ITUNES_NS),
      directChild(item, 'description'),
    ), true)
    const pubDate = directChild(item, 'pubDate')?.textContent?.trim() || ''

    const enclosure = firstAudioEnclosure(directChildren(item, 'enclosure'), 'url', feedUrl)
    if (!enclosure) return
    const { audioUrl, mimeType, fileSize } = enclosure

    // Guid for deduplication
    const guid = directChild(item, 'guid')?.textContent?.trim() || audioUrl
    const normalizedUrl = audioUrl

    if (seenGuids.has(guid) || seenUrls.has(normalizedUrl)) {
      return // Skip duplicate episode
    }
    seenGuids.add(guid)
    seenUrls.add(normalizedUrl)

    // Duration
    const itunesDur = directChild(item, 'duration', ITUNES_NS)?.textContent
    const { text: duration, ms: durationMs } = parsePodcastDuration(itunesDur)

    // Episode & Season numbers
    const itunesEp = directChild(item, 'episode', ITUNES_NS)?.textContent
    const itunesSeason = directChild(item, 'season', ITUNES_NS)?.textContent
    const episodeNumber = itunesEp ? parseInt(itunesEp, 10) : epIndex
    const seasonNumber = itunesSeason ? parseInt(itunesSeason, 10) : null

    const itemItunesImg = directChild(item, 'image', ITUNES_NS)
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
      ...(author ? { authorSource: 'itunes' as const } : {}),
      artworkUrl,
      language,
      lastBuildDate,
      categories,
      episodesCount: episodes.length,
    },
    episodes,
  }
}

function parseAtomFeed(feed: Element, feedUrl: string): PodcastParseResult {
  const ns = feed.namespaceURI
  const title = directChild(feed, 'title', ns)?.textContent?.trim() || 'Atom Feed'
  const description = syndicatedSummaryText(directChild(feed, 'subtitle', ns), ns === null, 'atom')
  const link = directChildren(feed, 'link', ns).find(link => link.getAttribute('rel') === 'alternate')?.getAttribute('href') || feedUrl
  const author = directChild(directChild(feed, 'author', ns), 'name', ns)?.textContent?.trim() || undefined
  const artworkUrl = webUrl(directChild(feed, 'logo', ns)?.textContent?.trim(), feedUrl)
    || webUrl(directChild(feed, 'icon', ns)?.textContent?.trim(), feedUrl)
    || null

  const podcastId = `pod-${identity(feedUrl)}`
  const entryNodes = directChildren(feed, 'entry', ns)
  const episodes: PodcastEpisode[] = []
  const seenGuids = new Set<string>()
  const seenUrls = new Set<string>()

  let index = 1
  entryNodes.forEach((entry) => {
    const entryTitle = directChild(entry, 'title', ns)?.textContent?.trim() || `Entry ${index}`
    const entryDesc = syndicatedSummaryText(firstDescription(
      directChild(entry, 'summary', ns),
      directChild(entry, 'content', ns),
    ), ns === null, 'atom')
    const pubDate = directChild(entry, 'published', ns)?.textContent?.trim() || directChild(entry, 'updated', ns)?.textContent?.trim() || ''

    const enclosure = firstAudioEnclosure(directChildren(entry, 'link', ns).filter(link => link.getAttribute('rel') === 'enclosure'), 'href', feedUrl)
    if (!enclosure) return
    const { audioUrl, mimeType, fileSize } = enclosure
    const epArt = webUrl(directChild(entry, 'image', ITUNES_NS)?.getAttribute('href')?.trim(), feedUrl)

    const guid = directChild(entry, 'id', ns)?.textContent?.trim() || audioUrl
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
      ...(author ? { authorSource: 'atom' as const } : {}),
      artworkUrl,
      categories: ['Atom'],
      episodesCount: episodes.length,
    },
    episodes,
  }
}
