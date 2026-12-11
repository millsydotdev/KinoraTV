import { extractParagraphsFromHtml, parsePlainTextToChapters, type ParsedBook } from '../bookParser'
import { fetchFeedXml } from '../native'
import type { OpdsEntry } from './types'

export interface OpdsEditionSource {
  url: string
  label: string
}

const editionAddress = (address: string): string => {
  const url = new URL(address)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('OPDS editions require a public HTTP or HTTPS address without credentials.')
  }
  url.hash = ''
  return url.href
}

export async function opdsTextEditionKey(catalogueUrl: string, entryId: string, acquisitionUrl: string) {
  const edition = JSON.stringify([editionAddress(catalogueUrl), entryId, editionAddress(acquisitionUrl)])
  // Keep URLs and any query parameters out of shelf/progress keys and exported metadata.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(edition))
  return 'opds-v2-' + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function readOpdsTextEdition(
  source: OpdsEditionSource,
  entry: Pick<OpdsEntry, 'id' | 'title' | 'authors'>,
  href: string,
  format: 'html' | 'txt' | 'md',
): Promise<{ book: ParsedBook; file: File }> {
  const id = await opdsTextEditionKey(source.url, entry.id, href)
  const type = format === 'html' ? 'text/html' : format === 'md' ? 'text/markdown' : 'text/plain'
  // Use the bounded public feed client, not the metadata-provider host allowlist.
  const raw = await fetchFeedXml(href, type)
  if (!raw?.trim()) throw new Error('The source returned an empty text edition.')
  const parsed = format === 'html' ? extractParagraphsFromHtml(raw) : null
  const chapters = parsed
    ? (parsed.paragraphs.length ? [{ title: parsed.title || entry.title, content: parsed.paragraphs }] : [])
    : parsePlainTextToChapters(raw, entry.title)
  if (!chapters.length) throw new Error('No readable content was found in the edition.')
  return {
    book: { id, title: entry.title, author: entry.authors.join(', ') || 'OPDS Catalogue', format, chapters },
    file: new File([raw], `${entry.title}.${format}`, { type }),
  }
}
