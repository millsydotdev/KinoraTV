/**
 * OPDS 1.2 (Atom) and OPDS 2.0 (JSON) Catalogue Parser for Kinora.
 *
 * Extracts publication entries, navigation hierarchies, covers, and acquisition links.
 * Strictly adheres to the zero em-dash typography standard.
 */

import type {
  EbookFormat,
  OpdsEntry,
  OpdsFeedResult,
  OpdsLink,
  OpdsNavigation,
} from './types'
import { htmlToText, syndicatedSummaryText } from '../htmlText'
import { downloadAdmissionNotice } from '../downloadAdmission'

export function classifyEbookFormat(mimeType?: string, href?: string): EbookFormat {
  const mime = (mimeType || '').toLowerCase()
  const cleanHref = ((href || '').split('?')[0] ?? '').toLowerCase()

  if (mime.includes('epub') || cleanHref.endsWith('.epub')) {
    return 'epub'
  }
  if (mime.includes('pdf') || cleanHref.endsWith('.pdf')) {
    return 'pdf'
  }
  if (mime.includes('html') || /\.(html?|xhtml)$/.test(cleanHref)) {
    return 'html'
  }
  if (mime.includes('text/plain') || mime.includes('text/markdown') || /\.(txt|md)$/.test(cleanHref)) {
    return 'txt'
  }
  return 'other'
}

// Only links advertised as direct full files can use Kinora's Reader/download workflow.
export function opdsAcquisitionNotice(link: OpdsLink): string | null {
  if (link.protectedAcquisition) return 'Protected or indirect acquisitions are not supported in Kinora. Use the catalogue provider.'
  const rel = link.rel.split(/\s+/)
  const acquisition = 'http://opds-spec.org/acquisition'
  if (rel.includes(`${acquisition}/sample`) || rel.includes(`${acquisition}/preview`)) {
    return 'Only a sample is offered by the catalogue.'
  }
  if (rel.includes(`${acquisition}/borrow`)) {
    return 'Borrowing is not supported in Kinora. Use the catalogue provider.'
  }
  if (rel.includes(`${acquisition}/buy`) || rel.includes(`${acquisition}/subscribe`)) {
    return 'This edition requires access from the catalogue provider.'
  }
  if (!rel.some((item) => [acquisition, `${acquisition}/open-access`, 'enclosure'].includes(item))) {
    return 'This edition is not offered as a direct acquisition.'
  }
  if (classifyEbookFormat(link.type, link.href) === 'other') {
    return 'Kinora Reader does not support this format yet.'
  }
  return downloadAdmissionNotice(link.href, 'provider-file', link.type)
}

function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).href
  } catch {
    return href
  }
}

function cleanHtmlText(raw: string): string {
  return htmlToText(raw, true).replace(/\s+/g, ' ').trim()
}

function ownTextConstruct(parent: Element, name: string): Element | undefined {
  return Array.from(parent.children).find(child => child.localName === name && child.namespaceURI === parent.namespaceURI)
}

export function parseOpdsCatalog(rawText: string, feedUrl: string): OpdsFeedResult {
  const trimmed = rawText.trim()
  if (trimmed.startsWith('{')) {
    return parseOpds2Json(trimmed, feedUrl)
  }
  return parseOpds1Atom(trimmed, feedUrl)
}

function parseOpds1Atom(xmlText: string, feedUrl: string): OpdsFeedResult {
  const parser = new DOMParser()
  const doc = parser.parseFromString(xmlText, 'text/xml')

  const parserError = doc.querySelector('parsererror')
  if (parserError) {
    throw new Error('Malformed XML document received from OPDS feed.')
  }

  const feed = doc.documentElement
  if (feed?.localName !== 'feed' || (feed.namespaceURI && feed.namespaceURI !== 'http://www.w3.org/2005/Atom')) {
    throw new Error('Expected an Atom OPDS feed.')
  }
  const title = feed.querySelector('title')?.textContent?.trim() || 'OPDS Catalogue'
  const subtitle = syndicatedSummaryText(ownTextConstruct(feed, 'subtitle'), feed.namespaceURI === null, 'atom-subtitle') || undefined
  const feedId = feed.querySelector('id')?.textContent?.trim() || feedUrl
  const icon = feed.querySelector('icon')?.textContent?.trim() || undefined

  let searchUrl: string | null = null
  let nextPageUrl: string | null = null
  let prevPageUrl: string | null = null
  const navigation: OpdsNavigation[] = []

  // Top-level feed links
  const feedLinks = feed.querySelectorAll(':scope > link')
  feedLinks.forEach((link) => {
    const rel = link.getAttribute('rel') || ''
    const href = link.getAttribute('href') || ''
    const linkTitle = link.getAttribute('title') || 'Subsection'
    const type = link.getAttribute('type') || ''
    if (!href) return

    const absoluteHref = resolveUrl(href, feedUrl)

    if (rel === 'search') {
      searchUrl = absoluteHref
    } else if (rel === 'next') {
      nextPageUrl = absoluteHref
    } else if (rel === 'previous' || rel === 'prev') {
      prevPageUrl = absoluteHref
    } else if (rel === 'subsection' || rel === 'collection' || rel === 'start') {
      navigation.push({
        title: linkTitle,
        href: absoluteHref,
        rel,
        type,
      })
    }
  })

  // Parse entries
  const entryNodes = feed.querySelectorAll('entry')
  const entries: OpdsEntry[] = []

  entryNodes.forEach((entry) => {
    const entryId = entry.querySelector('id')?.textContent?.trim() || `entry-${entries.length + 1}`
    const entryTitle = entry.querySelector('title')?.textContent?.trim() || 'Untitled Document'
    // Select a direct owned Atom text construct before extracting prose.
    // XHTML text must retain its element boundaries through sanitation.
    const summaryNode = ownTextConstruct(entry, 'summary')
    const contentNode = ownTextConstruct(entry, 'content')
    const summary = syndicatedSummaryText(summaryNode?.textContent ? summaryNode : contentNode, entry.namespaceURI === null, 'atom')
    const published = entry.querySelector('published')?.textContent?.trim() || undefined
    const updated = entry.querySelector('updated')?.textContent?.trim() || undefined

    const authors: string[] = []
    const authorNodes = entry.querySelectorAll('author > name')
    authorNodes.forEach((a) => {
      const name = a.textContent?.trim()
      if (name && !authors.includes(name)) authors.push(name)
    })

    let coverUrl: string | null = null
    let thumbnailUrl: string | null = null
    const acquisitionLinks: OpdsLink[] = []
    const formatsSet = new Set<EbookFormat>()

    const links = entry.querySelectorAll('link')
    links.forEach((l) => {
      const rel = l.getAttribute('rel') || ''
      const href = l.getAttribute('href') || ''
      const type = l.getAttribute('type') || ''
      const linkTitle = l.getAttribute('title') || undefined
      if (!href) return

      const absoluteHref = resolveUrl(href, feedUrl)

      // Image & Cover
      if (
        rel === 'http://opds-spec.org/image' ||
        rel === 'http://opds-spec.org/cover' ||
        rel === 'x-cover'
      ) {
        coverUrl = absoluteHref
      } else if (
        rel === 'http://opds-spec.org/image/thumbnail' ||
        rel === 'http://opds-spec.org/thumbnail' ||
        rel === 'thumbnail'
      ) {
        thumbnailUrl = absoluteHref
      } else if (rel.startsWith('http://opds-spec.org/acquisition') || rel === 'enclosure') {
        const fmt = classifyEbookFormat(type, absoluteHref)
        formatsSet.add(fmt)
        acquisitionLinks.push({
          rel,
          href: absoluteHref,
          type,
          title: linkTitle || fmt.toUpperCase(),
          protectedAcquisition: Array.from(l.getElementsByTagName('*')).some(node => ['indirectacquisition','encryption','encrypted'].includes(node.localName.toLowerCase())) || undefined,
        })
      } else if (rel === 'subsection' || rel === 'collection') {
        // Navigation entry (subcatalogue)
        navigation.push({
          title: entryTitle,
          href: absoluteHref,
          rel,
          type,
        })
      }
    })

    // If entry is a publication (has title and acquisitions/summary)
    if (acquisitionLinks.length > 0 || !links.length) {
      entries.push({
        id: entryId,
        title: entryTitle,
        authors: authors.length > 0 ? authors : ['Unknown Author'],
        summary,
        published,
        updated,
        coverUrl: coverUrl || thumbnailUrl,
        thumbnailUrl: thumbnailUrl || coverUrl,
        acquisitionLinks,
        supportedFormats: Array.from(formatsSet),
      })
    }
  })

  return {
    id: feedId,
    title,
    subtitle,
    icon,
    navigation,
    entries,
    searchUrl,
    nextPageUrl,
    prevPageUrl,
  }
}

function parseOpds2Json(jsonText: string, feedUrl: string): OpdsFeedResult {
  const data = JSON.parse(jsonText)
  if (!data || typeof data !== 'object' ||
      !['publications', 'navigation'].some((key) => Array.isArray(data[key]))) {
    throw new Error('Expected an OPDS 2 publications or navigation feed.')
  }
  const meta = data.metadata || {}
  const title = meta.title || 'OPDS 2.0 Catalogue'
  const subtitle = typeof meta.description === 'string' ? cleanHtmlText(meta.description) || undefined : undefined
  const feedId = meta.identifier || feedUrl

  const navigation: OpdsNavigation[] = []
  const entries: OpdsEntry[] = []

  // Links
  let searchUrl: string | null = null
  let nextPageUrl: string | null = null
  let prevPageUrl: string | null = null

  const links = Array.isArray(data.links) ? data.links : []
  links.forEach((l: Record<string, string>) => {
    const rel = l.rel || ''
    const href = resolveUrl(l.href || '', feedUrl)
    if (rel === 'search') searchUrl = href
    else if (rel === 'next') nextPageUrl = href
    else if (rel === 'previous') prevPageUrl = href
  })

  // Navigation
  const navList = Array.isArray(data.navigation) ? data.navigation : []
  navList.forEach((n: Record<string, unknown>) => {
    navigation.push({
      title: String(n.title || 'Subsection'),
      href: resolveUrl(String(n.href || ''), feedUrl),
      rel: String(n.rel || 'subsection'),
      type: typeof n.type === 'string' ? n.type : undefined,
    })
  })

  // Publications
  const pubs = Array.isArray(data.publications) ? data.publications : []
  pubs.forEach((p: Record<string, unknown>) => {
    const pMeta = (p.metadata as Record<string, unknown>) || {}
    const pTitle = String(pMeta.title || 'Untitled Publication')
    const summary = cleanHtmlText(String(pMeta.description || ''))

    const authors: string[] = []
    if (Array.isArray(pMeta.author)) {
      pMeta.author.forEach((a: unknown) => {
        if (typeof a === 'string') authors.push(a)
        else if (typeof a === 'object' && a !== null && 'name' in a) {
          authors.push(String((a as { name: string }).name))
        }
      })
    }

    let coverUrl: string | null = null
    const images = Array.isArray(p.images) ? p.images : []
    images.forEach((img: Record<string, string>) => {
      if (img.href) coverUrl = resolveUrl(img.href, feedUrl)
    })

    const acquisitionLinks: OpdsLink[] = []
    const formatsSet = new Set<EbookFormat>()

    const pLinks = Array.isArray(p.links) ? p.links : []
    pLinks.forEach((l: Record<string, unknown>) => {
      const rel = typeof l.rel === 'string' ? l.rel : Array.isArray(l.rel) ? l.rel.filter((item):item is string => typeof item === 'string').join(' ') : ''
      const href = resolveUrl(typeof l.href === 'string' ? l.href : '', feedUrl)
      const type = typeof l.type === 'string' ? l.type : ''
      const props = l.properties && typeof l.properties === 'object' ? l.properties as Record<string,unknown> : {}
      if (rel.includes('acquisition')) {
        const fmt = classifyEbookFormat(type, href)
        formatsSet.add(fmt)
        acquisitionLinks.push({
          rel,
          href,
          type,
          title: typeof l.title === 'string' ? l.title : fmt.toUpperCase(),
          protectedAcquisition: ['indirectAcquisition','encryption','encrypted'].some(key => Object.hasOwn(props,key) || Object.hasOwn(l,key)) || undefined,
        })
      }
    })

    entries.push({
      id: String(pMeta.identifier || pTitle),
      title: pTitle,
      authors: authors.length > 0 ? authors : ['Unknown Author'],
      summary,
      coverUrl,
      thumbnailUrl: coverUrl,
      acquisitionLinks,
      supportedFormats: Array.from(formatsSet),
    })
  })

  return {
    id: feedId,
    title,
    subtitle,
    navigation,
    entries,
    searchUrl,
    nextPageUrl,
    prevPageUrl,
  }
}
