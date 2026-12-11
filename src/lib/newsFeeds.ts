import { fetchFeedXml } from './native'

export interface NewsArticle {
  url: string
  title: string
  summary: string
  publishedAt?: string
}
export interface NewsFeed { title: string; articles: NewsArticle[] }

export function newsUrl(raw: string, base?: string): string | null {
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

export function parseNewsFeed(raw: string, sourceUrl: string): NewsFeed {
  if (!raw.trim() || raw.length > 8 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw new Error('Could not read a supported public RSS or Atom feed at this address.')
  }
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  const root = doc.documentElement
  const format = root.localName.toLowerCase()
  if (doc.querySelector('parsererror') || !['rss', 'rdf', 'feed'].includes(format)) {
    throw new Error('This address did not return a public RSS or Atom feed.')
  }
  const channel = format === 'feed' ? root : children(root, 'channel')[0]
  const entries = format === 'feed' ? children(root, 'entry') : children(format === 'rss' ? channel : root, 'item')
  const articles: NewsArticle[] = []
  const seen = new Set<string>()
  for (const item of entries.slice(0, 200)) {
    const candidate = format === 'feed'
      ? children(item, 'link').find((link) => [null, 'alternate'].includes(link.getAttribute('rel')))?.getAttribute('href')
      : field(item, 'link')
    const url = candidate && newsUrl(candidate, sourceUrl)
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

export async function loadNewsFeed(address: string): Promise<NewsFeed> {
  const url = newsUrl(address)
  if (!url) throw new Error('Enter a public HTTP or HTTPS RSS or Atom feed address without credentials.')
  const raw = await fetchFeedXml(url, 'application/rss+xml, application/atom+xml, application/xml, text/xml')
  if (!raw) throw new Error('The feed was unavailable. Check its address or retry from the desktop app.')
  return parseNewsFeed(raw, url)
}
