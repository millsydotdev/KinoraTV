/**
 * Safe OPML 2.0 parser and exporter for podcast subscriptions.
 * Validates http(s) feed URLs without embedded credentials and refuses DTD/entity declarations.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

export interface OpmlFeedEntry {
  title: string
  feedUrl: string
}

const MAX_OPML_BYTES = 2 * 1024 * 1024
const MAX_OPML_FEEDS = 1000

export class OpmlFeedLimitError extends Error {}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function unescapeXml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function isSafeFeedUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false
    return Boolean(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Extracts validated RSS/Atom podcast feed entries from an OPML XML string.
 */
export function parseOpmlFeeds(xml: string): OpmlFeedEntry[] {
  if (!xml || xml.length > MAX_OPML_BYTES) return []
  if (/<!DOCTYPE\s+[^\[]*\[/i.test(xml) || /<!ENTITY\s+/i.test(xml)) {
    return []
  }

  const results: OpmlFeedEntry[] = []
  const seen = new Set<string>()
  const outlineRegex = /<outline\b([^>]*?)\/?>/gi
  let match: RegExpExecArray | null

  while ((match = outlineRegex.exec(xml)) !== null) {
    const attrs = match[1] ?? ''
    const urlMatch = /\bxmlUrl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs)
    const rawUrl = unescapeXml((urlMatch?.[1] ?? urlMatch?.[2] ?? '').trim())
    if (!isSafeFeedUrl(rawUrl) || seen.has(rawUrl)) continue

    const titleMatch = /\b(?:title|text)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs)
    const rawTitle = unescapeXml((titleMatch?.[1] ?? titleMatch?.[2] ?? '').trim())

    if (results.length >= MAX_OPML_FEEDS) throw new OpmlFeedLimitError('This OPML file contains more than 1,000 feeds. Split it into smaller files and retry.')
    seen.add(rawUrl)
    results.push({
      title: rawTitle || rawUrl,
      feedUrl: rawUrl,
    })
  }

  return results
}

/**
 * Serializes podcast subscriptions into a standard OPML 2.0 XML document.
 */
export function exportOpmlFeeds(
  feeds: Array<{ title: string; feedUrl: string }>,
  documentTitle = 'Kinora Podcast Subscriptions',
): string {
  const safeFeeds = feeds.filter((f) => isSafeFeedUrl(f.feedUrl))
  const outlines = safeFeeds
    .map(
      (f) =>
        `    <outline type="rss" text="${escapeXml(f.title)}" title="${escapeXml(f.title)}" xmlUrl="${escapeXml(f.feedUrl)}" />`,
    )
    .join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(documentTitle)}</title>`,
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
    outlines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}
