import { isSportsPublisherFeedRecord, type MediaResource } from '../data/personalLibrary'
export { SPORTS_PUBLISHER_FEED } from '../data/personalLibrary'
import { fetchFeedXml } from './native'

export interface PublisherArticle {
  url: string
  title: string
  summary: string
  publishedAt?: string
}
export interface PublisherFeed { title: string; articles: PublisherArticle[] }

export function publisherFeedUrl(raw: string, base?: string): string | null {
  try {
    if (!raw.trim() || raw.length > 2048) return null
    const url = new URL(raw.trim(), base)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch { return null }
}

const children = (node: Element | undefined, name: string) =>
  Array.from(node?.children ?? []).filter((child) => child.localName.toLowerCase() === name)
const field = (node: Element | undefined, name: string) => children(node, name)[0]?.textContent?.trim()

function articleSummary(raw: string) {
  // Detached template contents are inert: no script, frame, image or link is inserted into the page.
  const template = document.createElement('template')
  template.innerHTML = raw.slice(0, 4096)
  template.content.querySelectorAll('script, style, iframe, object, template').forEach((node) => node.remove())
  const description = (template.content.textContent || '').replace(/\s+/g, ' ').trim()
  return description.length > 320 ? description.slice(0, 319).trimEnd() + '…' : description
}

export function parsePublisherFeed(raw: string, sourceUrl: string): PublisherFeed {
  if (!raw.trim() || raw.length > 8 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw new Error('Could not read a supported public RSS or Atom feed at this address.')
  }
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  const root = doc.documentElement
  const format = root?.localName.toLowerCase() ?? ''
  if (!root || doc.querySelector('parsererror') || !['rss', 'rdf', 'feed'].includes(format)) {
    throw new Error('This address did not return a public RSS or Atom feed.')
  }
  const channel = format === 'feed' ? root : children(root, 'channel')[0]
  // Missing RSS/RDF structure is a failed read, not an empty publication.
  // Do not replace the last usable snapshot with content from a partial response.
  if (!channel) throw new Error('This RSS feed did not contain a channel.')
  const entries = format === 'feed' ? children(root, 'entry') : children(format === 'rss' ? channel : root, 'item')
  const articles: PublisherArticle[] = []
  const seen = new Set<string>()
  for (const item of entries.slice(0, 200)) {
    const candidate = format === 'feed'
      ? children(item, 'link').find((link) => [null, 'alternate'].includes(link.getAttribute('rel')))?.getAttribute('href')
      : field(item, 'link')
    const url = candidate && publisherFeedUrl(candidate, sourceUrl)
    const title = field(item, 'title')?.slice(0, 220)
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    const date = field(item, 'published') || field(item, 'pubdate') || field(item, 'updated')
    const millis = date ? Date.parse(date) : NaN
    const summary = field(item, 'summary') || field(item, 'description') || ''
    articles.push({ url, title, summary: articleSummary(summary), ...(Number.isFinite(millis) ? { publishedAt: new Date(millis).toISOString() } : {}) })
    if (articles.length >= 80) break
  }
  return { title: field(channel, 'title')?.slice(0, 140) || new URL(sourceUrl).hostname, articles }
}

export async function loadPublisherFeed(address: string, signal?: AbortSignal): Promise<PublisherFeed> {
  const url = publisherFeedUrl(address)
  if (!url) throw new Error('Enter a public HTTP or HTTPS RSS or Atom feed address without credentials.')
  // This stops waiting and prevents stale UI. The existing native IPC still completes under its own bounded timeout.
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const accept = 'application/rss+xml, application/atom+xml, application/xml, text/xml'
  const raw = await (signal ? new Promise<string | null>((resolve, reject) => {
    const abort = () => reject(new DOMException('Cancelled', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    void fetchFeedXml(url, accept).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  }) : fetchFeedXml(url, accept))
  if (!raw) throw new Error('The feed was unavailable. Check its address or retry from the desktop app.')
  return parsePublisherFeed(raw, url)
}

export function isSportsPublisherFeed(resource: Pick<MediaResource, 'category' | 'resourceType' | 'tags' | 'playbackUrl' | 'playbackType'>): boolean {
  return isSportsPublisherFeedRecord(resource)
    && !resource.playbackUrl && !resource.playbackType
}

/** Intentionally does not include the path, query, fragment, or authentication material. */
export function publisherFeedHostname(address: string): string {
  const current = publisherFeedUrl(address)
  return current ? new URL(current).hostname : ''
}
