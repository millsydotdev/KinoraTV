/**
 * Real Book Parser and Reading Progress Persistence for Kinora.
 * Parses local and fetched EPUB (.epub), Plain Text (.txt), Markdown (.md),
 * HTML/XHTML, PDF, and supported CBZ page archives with zero runtime parser dependencies.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

export interface BookChapter {
  title: string
  subtitle?: string
  content: string[]
  illustrations?: { src: string; alt: string; afterParagraph: number }[]
}

export interface ParsedBook {
  id: string
  title: string
  author: string
  series?: string
  shelfCover?: string
  format: 'epub' | 'pdf' | 'txt' | 'html' | 'md' | 'cbz'
  chapters: BookChapter[]
  /** Former title-derived key; only use after comparing a cached edition byte-for-byte. */
  legacyLocalId?: string
  /** Raw PDF bytes rendered directly to canvas via PDF.js without loosening CSP. */
  pdfBytes?: Uint8Array
  /** Legacy object URL retained only for backward compatibility with callers. */
  pdfBlobUrl?: string
}

export interface BookBookmark {
  id: string
  chapterIndex: number
  paragraphIndex?: number
  label: string
  createdAt: string
}

export interface BookReadingProgress {
  bookKey: string
  title: string
  author?: string
  format?: string
  chapterIndex: number
  paragraphIndex?: number
  totalChapters: number
  percent: number
  bookmarks: BookBookmark[]
  updatedAt: string
}

import { isSafeComicRaster } from './comicRaster'
import { htmlFragmentToText, parseInertHtml, isReadableHtmlElement } from './htmlText'
import { MAX_BOOK_FILE_BYTES, MAX_BOOK_SHELF_COVER_BYTES } from './bookLimits'

const READING_PROGRESS_PREFIX = 'kinora.reading_progress.v1'
const MAX_EPUB_ENTRIES = 4096
const MAX_EPUB_TEXT_ENTRY_BYTES = 8 * 1024 * 1024
const MAX_EPUB_TEXT_BYTES = 32 * 1024 * 1024
const MAX_EPUB_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_EPUB_IMAGE_TOTAL_BYTES = 8 * 1024 * 1024

export function readingProgressStorageKey(profileId = 'default'): string {
  return profileId === 'default' ? READING_PROGRESS_PREFIX : `${READING_PROGRESS_PREFIX}.${profileId}`
}

export type BookProgressRead =
  | { status: 'missing' | 'ready'; profileId: string; raw: string | null; entries: Record<string, BookReadingProgress> }
  | { status: 'blocked'; profileId: string }

type AdmittedBookProgress = Exclude<BookProgressRead, { status: 'blocked' }>
export type BookProgressWrite =
  | { status: 'saved'; receipt: AdmittedBookProgress }
  | { status: 'refused'; reason: 'owner' | 'changed' | 'blocked' | 'unconfirmed' }

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
const ordinal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function checkedProgressRow(key: string, value: unknown): BookReadingProgress | null {
  if (!record(value) || Object.keys(value).some((field) => !['bookKey', 'title', 'author', 'format', 'chapterIndex', 'paragraphIndex', 'totalChapters', 'percent', 'bookmarks', 'updatedAt'].includes(field)) || !text(key) || value.bookKey !== key || !text(value.title)
    || !ordinal(value.chapterIndex) || !ordinal(value.totalChapters) || value.totalChapters === 0
    || value.chapterIndex >= value.totalChapters
    || (value.paragraphIndex !== undefined && !ordinal(value.paragraphIndex))
    || typeof value.percent !== 'number' || !Number.isFinite(value.percent) || value.percent < 0 || value.percent > 100
    || !text(value.updatedAt)
    || (value.author !== undefined && typeof value.author !== 'string')
    || (value.format !== undefined && typeof value.format !== 'string')
    || (value.bookmarks !== undefined && !Array.isArray(value.bookmarks))) return null
  const bookmarks = value.bookmarks ?? []
  if (!Array.isArray(bookmarks)) return null
  const ids = new Set<string>()
  for (const bookmark of bookmarks) {
    if (!record(bookmark) || Object.keys(bookmark).some((field) => !['id', 'chapterIndex', 'paragraphIndex', 'label', 'createdAt'].includes(field)) || !text(bookmark.id) || ids.has(bookmark.id)
      || !ordinal(bookmark.chapterIndex) || bookmark.chapterIndex >= value.totalChapters
      || (bookmark.paragraphIndex !== undefined && !ordinal(bookmark.paragraphIndex))
      || !text(bookmark.label) || !text(bookmark.createdAt)) return null
    ids.add(bookmark.id)
  }
  return { ...value, bookmarks } as unknown as BookReadingProgress
}

// JSON.parse silently accepts duplicate object keys. Refuse ambiguous raw
// revisions rather than collapsing an earlier value during a later write.
export function hasDuplicateJsonKeys(raw: string): boolean {
  const stack: (Set<string> | null)[] = []
  for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:,]/gs)) {
    const value = token[0]
    if (value === '{') stack.push(new Set())
    else if (value === '[') stack.push(null)
    else if (value === '}' || value === ']') stack.pop()
    else if (value.startsWith('"')) {
      let next = token.index! + value.length
      while (next < raw.length && /\s/.test(raw[next]!)) next += 1
      if (raw[next] !== ':') continue
      const keys = stack[stack.length - 1]
      const key = JSON.parse(value) as string
      if (!keys || keys.has(key)) return true
      keys.add(key)
    }
  }
  return false
}

/** A malformed row blocks the whole document for mutation; no salvage rewrite. */
export function decodeBookProgress(raw: string | null, profileId: string): BookProgressRead {
  try {
    if (raw === null) return { status: 'missing', profileId, raw, entries: {} }
    const value: unknown = JSON.parse(raw)
    if (!record(value) || hasDuplicateJsonKeys(raw)) return { status: 'blocked', profileId }
    const entries: [string, BookReadingProgress][] = []
    for (const [key, row] of Object.entries(value)) {
      const checked = checkedProgressRow(key, row)
      if (!checked) return { status: 'blocked', profileId }
      entries.push([key, checked])
    }
    return { status: 'ready', profileId, raw, entries: Object.fromEntries(entries) }
  } catch {
    return { status: 'blocked', profileId }
  }
}

export function readBookProgress(profileId: string): BookProgressRead {
  try {
    return decodeBookProgress(localStorage.getItem(readingProgressStorageKey(profileId)), profileId)
  } catch {
    return { status: 'blocked', profileId }
  }
}

function sameProgressEntry(a: BookReadingProgress, b: BookReadingProgress): boolean {
  return a.bookKey === b.bookKey && a.title === b.title && a.author === b.author && a.format === b.format &&
    a.chapterIndex === b.chapterIndex && a.paragraphIndex === b.paragraphIndex && a.totalChapters === b.totalChapters &&
    a.percent === b.percent && a.updatedAt === b.updatedAt && a.bookmarks.length === b.bookmarks.length &&
    a.bookmarks.every((left, index) => {
      const right = b.bookmarks[index]
      return Boolean(right && left.id === right.id && left.chapterIndex === right.chapterIndex &&
        left.paragraphIndex === right.paragraphIndex && left.label === right.label && left.createdAt === right.createdAt)
    })
}

/** Explicit backup recovery merges distinct editions, never guesses between
 * contradictory checkpoints or replaces an unreadable local document. */
export function planBookProgressRestore(raw: string | null, incoming: unknown, profileId: string):
  | { status: 'ready'; raw: string | null }
  | { status: 'blocked' | 'conflict' } {
  const local = decodeBookProgress(raw, profileId)
  if (local.status === 'blocked') return { status: 'blocked' }
  try {
    const incomingRaw = JSON.stringify(incoming)
    if (typeof incomingRaw !== 'string') return { status: 'blocked' }
    const restored = decodeBookProgress(incomingRaw, profileId)
    if (restored.status === 'blocked') return { status: 'blocked' }
    const additions: Record<string, BookReadingProgress> = Object.create(null)
    for (const [id, entry] of Object.entries(restored.entries)) {
      if (Object.prototype.hasOwnProperty.call(local.entries, id)) {
        const previous = local.entries[id]
        if (!previous || !sameProgressEntry(previous, entry)) return { status: 'conflict' }
      } else {
        additions[id] = entry
      }
    }
    if (!Object.keys(additions).length) return { status: 'ready', raw }
    return { status: 'ready', raw: JSON.stringify({ ...(raw === null ? {} : JSON.parse(raw)), ...additions }) }
  } catch {
    return { status: 'blocked' }
  }
}

/** Best-effort exact localStorage compare/readback, not a cross-process CAS. */
export function saveBookProgress(
  entry: BookReadingProgress,
  profileId: string,
  editionId: string,
  expected: AdmittedBookProgress,
  ownerCurrent: () => boolean,
): BookProgressWrite {
  if (expected.profileId !== profileId || entry.bookKey !== editionId) {
    return { status: 'refused', reason: 'owner' }
  }
  if (!checkedProgressRow(editionId, entry)) return { status: 'refused', reason: 'blocked' }
  try {
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    const storage = localStorage
    const key = readingProgressStorageKey(profileId)
    const current = readBookProgress(profileId)
    if (current.status === 'blocked') return { status: 'refused', reason: 'blocked' }
    if (current.raw !== expected.raw) return { status: 'refused', reason: 'changed' }
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    const old = Object.prototype.hasOwnProperty.call(current.entries, editionId) ? current.entries[editionId] : undefined
    const nextEntry = { ...old, ...entry, updatedAt: new Date().toISOString() }
    // Page-only formats have no paragraph field; do not retain a stale one.
    if (entry.paragraphIndex === undefined) delete nextEntry.paragraphIndex
    const rawDocument = current.raw === null ? {} : JSON.parse(current.raw) as Record<string, unknown>
    const next = JSON.stringify({ ...rawDocument, [editionId]: nextEntry })
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    if (storage.getItem(key) !== expected.raw) return { status: 'refused', reason: 'changed' }
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    storage.setItem(key, next)
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    const receipt = readBookProgress(profileId)
    if (!ownerCurrent()) return { status: 'refused', reason: 'owner' }
    if (receipt.status !== 'ready' || receipt.raw !== next) return { status: 'refused', reason: 'unconfirmed' }
    return { status: 'saved', receipt }
  } catch {
    return { status: 'refused', reason: 'unconfirmed' }
  }
}

/** Strips HTML/XHTML tags safely into clean paragraph arrays. */
export function extractParagraphsFromHtml(html: string): { title?: string; paragraphs: string[] } {
  const fragment = parseInertHtml(html)
  const heading = fragment && Array.from(fragment.querySelectorAll('h1')).find(isReadableHtmlElement)
  const documentTitle = fragment && Array.from(fragment.querySelectorAll('title')).find((element) =>
    element.namespaceURI === 'http://www.w3.org/1999/xhtml' && !element.parentElement)
  const title = (heading ? htmlFragmentToText(heading) : '') || documentTitle?.textContent?.trim()
  const paragraphs = (fragment ? htmlFragmentToText(fragment, true) : '')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0)

  return { title: title || undefined, paragraphs }
}

/** Splits plain text or Markdown into chapters by heading markers or readable page sizes. */
export function parsePlainTextToChapters(text: string, fallbackTitle: string): BookChapter[] {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (!normalized) {
    return [{ title: fallbackTitle, content: ['This document is empty.'] }]
  }

  // Split by Markdown headings (# / ##) or "Chapter N" lines when present
  const lines = normalized.split('\n')
  const chapters: BookChapter[] = []
  let currentTitle = fallbackTitle
  let currentLines: string[] = []

  const flush = () => {
    const body = currentLines.join('\n').trim()
    if (!body) return
    const paragraphs = body
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    if (paragraphs.length > 0) {
      chapters.push({ title: currentTitle, content: paragraphs })
    }
  }

  for (const line of lines) {
    const trimmed = line.trim()
    const mdHeading = trimmed.match(/^#{1,2}\s+(.+)$/)
    const chapterHeading = trimmed.match(/^(chapter\s+[ivxlcdm\d]+(?:[:.\-]\s*.*)?)$/i)
    if (mdHeading && mdHeading[1]) {
      flush()
      currentTitle = mdHeading[1].trim()
      currentLines = []
    } else if (chapterHeading && chapterHeading[1] && trimmed.length <= 120) {
      flush()
      currentTitle = chapterHeading[1].trim()
      currentLines = []
    } else {
      currentLines.push(line)
    }
  }
  flush()

  if (chapters.length > 1) return chapters

  // If no explicit chapter markers, paginate cleanly every ~12 paragraphs
  const allParagraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  if (allParagraphs.length <= 14) {
    return [{ title: fallbackTitle, content: allParagraphs }]
  }

  const paged: BookChapter[] = []
  const chunkSize = 12
  for (let i = 0; i < allParagraphs.length; i += chunkSize) {
    const pageNum = Math.floor(i / chunkSize) + 1
    paged.push({
      title: `${fallbackTitle} (Section ${pageNum})`,
      content: allParagraphs.slice(i, i + chunkSize),
    })
  }
  return paged
}

interface ZipEntry {
  name: string
  compressionMethod: number
  flags: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>> 0
  )
}

const ZIP_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  return crc >>> 0
})

function zipCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ ZIP_CRC_TABLE[(crc ^ byte) & 0xff]!
  return (crc ^ 0xffffffff) >>> 0
}

async function inflateRawBytes(compressed: Uint8Array, maxBytes: number, limitMessage = 'EPUB text content exceeds the supported size limit.'): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('EPUB DEFLATE decompression requires DecompressionStream support in this runtime.')
  }
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  const write = (async () => {
    await writer.write(compressed as unknown as BufferSource)
    await writer.close()
  })()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) throw new Error(limitMessage)
      chunks.push(value)
    }
    await write
  } catch (error) {
    await reader.cancel().catch(() => {})
    await writer.abort().catch(() => {})
    await write.catch(() => {})
    throw error
  }

  const output = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

/** Bounded ZIP extraction for EPUB documents and supported comic page archives. */
export async function extractZipEntries(buffer: ArrayBuffer, purpose: 'epub' | 'comic' = 'epub'): Promise<Map<string, Uint8Array>> {
  const strictComic = purpose === 'comic'
  const bytes = new Uint8Array(buffer)
  const decoder = new TextDecoder('utf-8')

  // Locate End of Central Directory signature (0x06054b50)
  let eocdOffset = -1
  const minOffset = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06 && i + 22 + readU16LE(bytes, i + 20) === bytes.length
    ) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid EPUB archive: ZIP directory header not found.')
  }

  const cdEntries = readU16LE(bytes, eocdOffset + 10)
  if (cdEntries > MAX_EPUB_ENTRIES) {
    throw new Error('EPUB archive contains too many entries to read safely.')
  }
  const cdOffset = readU32LE(bytes, eocdOffset + 16)
  const cdSize = readU32LE(bytes, eocdOffset + 12)
  if (readU16LE(bytes, eocdOffset + 4) !== 0 || readU16LE(bytes, eocdOffset + 6) !== 0 ||
      readU16LE(bytes, eocdOffset + 8) !== cdEntries || cdOffset + cdSize !== eocdOffset) {
    throw new Error('Invalid book archive: unsupported or incomplete ZIP directory.')
  }
  const names = new Set<string>()
  const entries: ZipEntry[] = []

  let cursor = cdOffset
  for (let i = 0; i < cdEntries && cursor + 46 <= eocdOffset; i++) {
    if (readU32LE(bytes, cursor) !== 0x02014b50) break
    const flags = readU16LE(bytes, cursor + 8)
    const compressionMethod = readU16LE(bytes, cursor + 10)
    const crc32 = readU32LE(bytes, cursor + 16)
    const compressedSize = readU32LE(bytes, cursor + 20)
    const uncompressedSize = readU32LE(bytes, cursor + 24)
    const nameLen = readU16LE(bytes, cursor + 28)
    const extraLen = readU16LE(bytes, cursor + 30)
    const commentLen = readU16LE(bytes, cursor + 32)
    const localHeaderOffset = readU32LE(bytes, cursor + 42)
    const end = cursor + 46 + nameLen + extraLen + commentLen
    if (end > eocdOffset) throw new Error('Invalid book archive: incomplete ZIP entry.')
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    const parts = name.replace(/\/$/, '').split('/')
    if (!name || /[\\\u0000-\u001f\u007f]/.test(name) || parts.some((part) => !part || part === '.' || part === '..') || names.has(name)) {
      throw new Error('Invalid book archive: duplicate or unsafe entry path.')
    }
    names.add(name)
    entries.push({ name, compressionMethod, flags, crc32, compressedSize, uncompressedSize, localHeaderOffset })
    cursor = end
  }

  if (entries.length !== cdEntries || cursor !== eocdOffset) {
    throw new Error('Invalid book archive: incomplete ZIP directory.')
  }

  const files = new Map<string, Uint8Array>()
  let declaredTextBytes = 0
  let expandedTextBytes = 0
  let expandedImageBytes = 0
  let imageCount = 0
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue
    if (strictComic && entry.name.split(/[/\\]/).some((part) => part === '__MACOSX' || part.startsWith('.'))) continue
    if (strictComic && /\.(gif|webp|avif|bmp|tiff?|svg)$/i.test(entry.name)) {
      throw new Error('This CBZ has unsupported page images. Kinora supports PNG and JPEG comics.')
    }
    const isText = !strictComic && /\.(xml|opf|xhtml|html?|htm)$/i.test(entry.name)
    const isImage = (strictComic ? /\.(png|jpe?g)$/i : /\.(png|jpe?g|gif|webp)$/i).test(entry.name)
    if (!isText && !isImage) continue
    if (isText && (entry.uncompressedSize > MAX_EPUB_TEXT_ENTRY_BYTES || declaredTextBytes + entry.uncompressedSize > MAX_EPUB_TEXT_BYTES)) {
      throw new Error('EPUB text content exceeds the supported size limit.')
    }
    if (isImage && (imageCount >= 64 || entry.uncompressedSize > MAX_EPUB_IMAGE_BYTES || expandedImageBytes + entry.uncompressedSize > MAX_EPUB_IMAGE_TOTAL_BYTES)) {
      if (strictComic) throw new Error('Comic pages exceed the supported archive limits (64 pages, 2 MiB per page, 8 MiB total).')
      continue
    }
    if (isText) declaredTextBytes += entry.uncompressedSize
    const lh = entry.localHeaderOffset
    if (lh + 30 > cdOffset || readU32LE(bytes, lh) !== 0x04034b50 ||
        (entry.flags & 1) !== 0 || readU16LE(bytes, lh + 6) !== entry.flags ||
        readU16LE(bytes, lh + 8) !== entry.compressionMethod) {
      throw new Error('Invalid book archive: unreadable, encrypted, or inconsistent ZIP entry.')
    }
    const hasDescriptor = (entry.flags & 8) !== 0
    const localFields = [readU32LE(bytes, lh + 14), readU32LE(bytes, lh + 18), readU32LE(bytes, lh + 22)]
    const expectedFields = [entry.crc32, entry.compressedSize, entry.uncompressedSize]
    if (localFields.some((actual, index) => actual !== expectedFields[index] && (!hasDescriptor || actual !== 0))) {
      throw new Error('Invalid book archive: local ZIP checksum or sizes disagree with its directory.')
    }
    const lhNameLen = readU16LE(bytes, lh + 26)
    const lhExtraLen = readU16LE(bytes, lh + 28)
    const dataStart = lh + 30 + lhNameLen + lhExtraLen
    if (dataStart > cdOffset || decoder.decode(bytes.subarray(lh + 30, lh + 30 + lhNameLen)) !== entry.name) {
      throw new Error('Invalid book archive: inconsistent ZIP entry name.')
    }
    if (dataStart + entry.compressedSize > cdOffset) {
      throw new Error('Invalid EPUB archive: entry extends beyond the ZIP data.')
    }
    const dataEnd = dataStart + entry.compressedSize
    if (hasDescriptor) {
      const matchesDescriptor = (start: number) => start + 12 <= cdOffset &&
        expectedFields.every((value, index) => readU32LE(bytes, start + index * 4) === value)
      // The optional descriptor signature is not part of the CRC. Accept either
      // classic layout only if the exact central values agree. ZIP64 is unsupported.
      const signed = readU32LE(bytes, dataEnd) === 0x08074b50 && matchesDescriptor(dataEnd + 4)
      if (!signed && !matchesDescriptor(dataEnd)) throw new Error('Invalid book archive: inconsistent ZIP data descriptor.')
    }
    const slice = bytes.subarray(dataStart, dataEnd)

    let content: Uint8Array | null = null
    if (entry.compressionMethod === 0) {
      content = slice
    } else if (entry.compressionMethod === 8) {
      content = await inflateRawBytes(slice, isText
        ? Math.min(MAX_EPUB_TEXT_ENTRY_BYTES, MAX_EPUB_TEXT_BYTES - expandedTextBytes)
        : Math.min(MAX_EPUB_IMAGE_BYTES, MAX_EPUB_IMAGE_TOTAL_BYTES - expandedImageBytes),
      isText ? undefined : 'EPUB illustration exceeds the supported size limit.')
    }
    if (!content) {
      if (strictComic) throw new Error('The CBZ uses unsupported ZIP compression for a page.')
      // The presence of unreadable package declarations must never be mistaken
      // for the legacy undeclared loose-HTML case.
      if (entry.name === 'META-INF/container.xml' || /\.opf$/i.test(entry.name)) {
        throw new Error('EPUB package declaration uses unsupported ZIP compression.')
      }
      continue
    }
    if (strictComic && (files.has(entry.name) || !isSafeComicRaster(content, entry.name))) {
      throw new Error('The CBZ contains a duplicate, invalid, or oversized raster page.')
    }
    if (content.byteLength !== entry.uncompressedSize) throw new Error('Invalid EPUB archive: entry size does not match its ZIP directory.')
    if (zipCrc32(content) !== entry.crc32) throw new Error('Invalid book archive: ZIP payload checksum does not match its directory.')
    if (isText && expandedTextBytes + content.byteLength > MAX_EPUB_TEXT_BYTES) {
      throw new Error('EPUB text content exceeds the supported size limit.')
    }
    if (isText) expandedTextBytes += content.byteLength
    else expandedImageBytes += content.byteLength
    if (isImage) imageCount += 1
    files.set(entry.name, content)
  }

  return files
}

function resolveRelativeZipPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0] ?? href)
  if (!cleanHref || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(cleanHref) || /[?#\\\u0000-\u001f\u007f]/.test(cleanHref)) {
    throw new Error('Invalid book resource path.')
  }
  const parts = `${baseDir}/${cleanHref}`.split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (resolved.length === 0) throw new Error('Book resource path escapes its archive.')
      resolved.pop()
    } else resolved.push(part)
  }
  return resolved.join('/')
}

function epubRasterDataUrl(bytes: Uint8Array): string | null {
  const type = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
      : bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 ? 'image/gif'
        : bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
          && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 ? 'image/webp'
          : null
  if (!type) return null
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return `data:${type};base64,${btoa(binary)}`
}

function epubIllustrations(html: string, chapterPath: string, files: Map<string, Uint8Array>, imageUrls: Map<string, string>, paragraphCount: number): { src: string; alt: string; afterParagraph: number }[] {
  const doc = parseInertHtml(html)
  if (!doc) return []
  const chapterDir = chapterPath.includes('/') ? chapterPath.slice(0, chapterPath.lastIndexOf('/')) : ''
  const illustrations: { src: string; alt: string; afterParagraph: number }[] = []
  const paragraphs = Array.from(doc.querySelectorAll('p')).filter(isReadableHtmlElement)
  for (const image of Array.from(doc.querySelectorAll('img[src]')).filter(isReadableHtmlElement).slice(0, 8)) {
    const href = image.getAttribute('src')?.trim() ?? ''
    if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(href) || /[?#\\]/.test(href)) continue
    let path: string
    try {
      path = resolveRelativeZipPath(chapterDir, href)
    } catch {
      continue
    }
    const bytes = files.get(path)
    if (!bytes) continue
    let src = imageUrls.get(path)
    if (!src) {
      const dataUrl = epubRasterDataUrl(bytes)
      if (!dataUrl) continue
      src = dataUrl
      imageUrls.set(path, src)
    }
    const alt = (image.getAttribute('alt') ?? image.getAttribute('title') ?? 'Book illustration').trim().slice(0, 240)
    const afterParagraph = paragraphs.filter((paragraph) =>
      Boolean(paragraph.compareDocumentPosition(image) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).length
    illustrations.push({ src, alt, afterParagraph: Math.min(afterParagraph, paragraphCount) })
  }
  return illustrations
}

async function createShelfCover(bytes: Uint8Array, path: string): Promise<string | undefined> {
  const maxInputBytes = 2 * 1024 * 1024
  if (bytes.length > maxInputBytes || !isSafeComicRaster(bytes, path)) return
  const png = /\.png$/i.test(path)
  const withinByteLimit = bytes.length <= MAX_BOOK_SHELF_COVER_BYTES
  if (png && withinByteLimit) {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (header.getUint32(16) <= 112 && header.getUint32(20) <= 168) return epubRasterDataUrl(bytes) ?? undefined
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return
  const type = png ? 'image/png' : 'image/jpeg'
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type }))
    if (bitmap.width < 1 || bitmap.height < 1 || bitmap.width * bitmap.height > 12_000_000) return
    const scale = Math.min(1, 112 / bitmap.width, 168 / bitmap.height)
    if (scale === 1 && withinByteLimit) return epubRasterDataUrl(bytes) ?? undefined
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const thumbnail = canvas.toDataURL('image/jpeg', 0.78)
    const base64Limit = 4 * Math.ceil(MAX_BOOK_SHELF_COVER_BYTES / 3)
    return thumbnail.startsWith('data:image/jpeg;base64,') && thumbnail.slice(23).length <= base64Limit ? thumbnail : undefined
  } catch { return undefined }
  finally { bitmap?.close() }
}

async function readEpubShelfMetadata(opf: string, opfDir: string, files: ReadonlyMap<string, Uint8Array>): Promise<Pick<ParsedBook, 'series' | 'shelfCover'>> {
  if (typeof DOMParser === 'undefined' || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(opf)) return {}
  const doc = new DOMParser().parseFromString(opf, 'application/xml')
  if (doc.querySelector('parsererror')) return {}
  const metadata = Array.from(doc.getElementsByTagNameNS('*', 'metadata'))[0]
  const manifest = Array.from(doc.getElementsByTagNameNS('*', 'manifest'))[0]
  const metas = metadata ? Array.from(metadata.children).filter((node) => node.localName === 'meta') : []
  const collection = metas.find((meta) => {
    const id = meta.getAttribute('id')
    return Boolean(id && meta.getAttribute('property') === 'belongs-to-collection' &&
      metas.some((refinement) => refinement.getAttribute('property') === 'collection-type' &&
        refinement.getAttribute('refines') === '#' + id && refinement.textContent?.trim() === 'series'))
  })
  const legacySeries = metas.find((meta) => meta.getAttribute('name') === 'calibre:series')
  const candidateSeries = (collection?.textContent || legacySeries?.getAttribute('content') || '').trim()
  const series = candidateSeries && candidateSeries.length <= 160 ? candidateSeries : undefined

  const legacyId = metas.find((meta) => meta.getAttribute('name') === 'cover')?.getAttribute('content')
  const items = manifest ? Array.from(manifest.children).filter((node) => node.localName === 'item') : []
  const cover = items.find((item) => item.getAttribute('properties')?.split(/\s+/).includes('cover-image')) ??
    (legacyId ? items.find((item) => item.getAttribute('id') === legacyId) : undefined)
  const href = cover?.getAttribute('href')?.trim() ?? ''
  let shelfCover: string | undefined
  if (href && !/^([a-z][a-z0-9+.-]*:|\/|\\)/i.test(href)) {
    try {
      const path = resolveRelativeZipPath(opfDir, href)
      const bytes = files.get(path)
      if (bytes) shelfCover = await createShelfCover(bytes, path)
    } catch { /* Invalid cover must not block a readable book. */ }
  }
  return { series, shelfCover }
}

/** Parses an EPUB ArrayBuffer into structured chapters using container.xml and OPF spine. */
export async function parseEpubBuffer(buffer: ArrayBuffer, fallbackTitle: string): Promise<ParsedBook> {
  const decoder = new TextDecoder('utf-8')
  const files = await extractZipEntries(buffer)

  let title = fallbackTitle
  let author = 'Local EPUB'
  let shelfMetadata: Pick<ParsedBook, 'series' | 'shelfCover'> = {}
  const chapterPaths: string[] = []

  const containerBytes = files.get('META-INF/container.xml')
  const readXml = (bytes: Uint8Array, expectedRoot: string, namespace: string): Element => {
    const xml = decoder.decode(bytes)
    if (typeof DOMParser === 'undefined' || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error('Invalid EPUB package XML.')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const root = doc.documentElement
    if (doc.querySelector('parsererror') || root.localName !== expectedRoot ||
        (root.namespaceURI && root.namespaceURI !== namespace)) throw new Error('Invalid EPUB package XML.')
    return root
  }
  const children = (node: Element, localName: string): Element[] => Array.from(node.children).filter((child) =>
    child.localName === localName && child.namespaceURI === node.namespaceURI)

  if (containerBytes) {
    const container = readXml(containerBytes, 'container', 'urn:oasis:names:tc:opendocument:xmlns:container')
    const rootfiles = children(container, 'rootfiles')
    const roots = rootfiles.length === 1 ? children(rootfiles[0]!, 'rootfile') : []
    const rootHref = roots.find((root) => root.getAttribute('media-type') === 'application/oebps-package+xml')?.getAttribute('full-path') ?? roots[0]?.getAttribute('full-path')
    // Resolve a root-relative package path only within the archive.
    if (!rootHref) throw new Error('Invalid EPUB package path.')
    const opfPath = resolveRelativeZipPath('', rootHref)
    if (!/\.opf$/i.test(opfPath)) throw new Error('Invalid EPUB package path.')
    const opfBytes = files.get(opfPath)
    if (!opfBytes) throw new Error('EPUB package file is missing or unreadable.')
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
    const packageElement = readXml(opfBytes, 'package', 'http://www.idpf.org/2007/opf')
    shelfMetadata = await readEpubShelfMetadata(decoder.decode(opfBytes), opfDir, files)
    const metadata = children(packageElement, 'metadata')[0]
    const dcNamespace = 'http://purl.org/dc/elements/1.1/'
    const metadataText = (name: string) => metadata && Array.from(metadata.children).find((element) =>
      element.namespaceURI === dcNamespace && element.localName === name)?.textContent?.trim()
    title = metadataText('title') || title
    author = metadataText('creator') || author
    const manifests = children(packageElement, 'manifest')
    const spines = children(packageElement, 'spine')
    if (manifests.length !== 1 || spines.length !== 1) throw new Error('EPUB package must declare one manifest and reading spine.')
    const manifest = new Map<string, string | null>()
    for (const item of children(manifests[0]!, 'item')) {
      const id = item.getAttribute('id')
      const href = item.getAttribute('href')
      if (!id || !href || manifest.has(id)) throw new Error('Invalid or duplicate EPUB manifest identity.')
      let resolved: string | null = null
      try { resolved = resolveRelativeZipPath(opfDir, href) } catch { /* Invalid unused resources are never opened. */ }
      manifest.set(id, resolved)
    }
    const spineItems = children(spines[0]!, 'itemref')
    if (!spineItems.length) throw new Error('EPUB declares an empty reading spine.')
    for (const item of spineItems) {
      const id = item.getAttribute('idref')
      const resolved = id ? manifest.get(id) : null
      if (!resolved || !/\.(?:xhtml|html?|htm)$/i.test(resolved) || !files.has(resolved)) {
        throw new Error('EPUB reading spine contains a missing, external, or unsupported section.')
      }
      chapterPaths.push(resolved)
    }
  } else {
    // Preserve the historical loose HTML archive behavior only when no package
    // was declared. Never replace a declared broken reading order with a guess.
    if (Array.from(files.keys()).some((name) => /\.opf$/i.test(name))) throw new Error('EPUB package has no readable container.')
    for (const name of Array.from(files.keys()).sort()) {
      if (/\.(xhtml|html|htm)$/i.test(name)) chapterPaths.push(name)
    }
  }

  const chapters: BookChapter[] = []
  const imageUrls = new Map<string, string>()
  for (let idx = 0; idx < chapterPaths.length; idx++) {
    const path = chapterPaths[idx]!
    const bytes = files.get(path)
    if (!bytes) throw new Error('EPUB reading section is unavailable.')
    const html = decoder.decode(bytes)
    const extracted = extractParagraphsFromHtml(html)
    const illustrations = epubIllustrations(html, path, files, imageUrls, extracted.paragraphs.length)
    if (extracted.paragraphs.length > 0 || illustrations.length > 0) {
      chapters.push({
        title: extracted.title || `Section ${chapters.length + 1}`,
        content: extracted.paragraphs,
        illustrations,
      })
    } else if (containerBytes) {
      // A valid blank or unsupported-only section still occupies its declared
      // place in the spine. Do not present a fabricated passage or skip it.
      chapters.push({ title: extracted.title || `Section ${chapters.length + 1}`,
        content: ['This section has no readable text or supported local illustrations.'] })
    }
  }

  if (chapters.length === 0) {
    throw new Error('No readable chapters were found inside this EPUB archive.')
  }

  return {
    id: `epub:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title,
    author,
    format: 'epub',
    chapters,
    ...shelfMetadata,
  }
}

function localBookFormat(name: string): ParsedBook['format'] | null {
  const extension = name.toLowerCase().match(/\.([a-z]+)$/)?.[1]
  if (extension === 'epub' || extension === 'pdf' || extension === 'txt' || extension === 'md' || extension === 'cbz') return extension
  return extension === 'html' || extension === 'xhtml' || extension === 'htm' ? 'html' : null
}

async function localBookEditionId(buffer: ArrayBuffer, format: ParsedBook['format']): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return `${format}:v2:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export async function cachedFileMatchesEdition(file: File, book: Pick<ParsedBook, 'id' | 'format'>): Promise<boolean> {
  if (!file.size || file.size > MAX_BOOK_FILE_BYTES || localBookFormat(file.name) !== book.format) return false
  return await localBookEditionId(await file.arrayBuffer(), book.format) === book.id
}

async function parseCbzBuffer(buffer: ArrayBuffer, title: string): Promise<ParsedBook> {
  const files = [...await extractZipEntries(buffer, 'comic')]
  if (files.length === 0) throw new Error('No readable PNG or JPEG pages were found in this CBZ.')
  const byPageNumber = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  files.sort(([left], [right]) => byPageNumber.compare(left, right) || left.localeCompare(right))
  const chapters: BookChapter[] = files.map(([_, bytes], index) => {
    const src = epubRasterDataUrl(bytes)
    if (!src) throw new Error('A comic page could not be decoded.')
    const label = `Page ${index + 1}`
    return { title: label, content: [], illustrations: [{ src, alt: `Comic page ${index + 1} of ${files.length}`, afterParagraph: 0 }] }
  })
  return { id: await localBookEditionId(buffer, 'cbz'), title, author: 'Local Comic Archive', format: 'cbz', chapters }
}

/** Loads a user-selected File (.cbz, .epub, .pdf, .txt, .md, .html, .xhtml) into a ParsedBook. */
export async function parseLocalBookFile(file: File): Promise<ParsedBook> {
  const cleanTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.name
  const format = localBookFormat(file.name)
  if (!format) {
    throw new Error('Kinora Reader does not support this file format.')
  }
  if (file.size > MAX_BOOK_FILE_BYTES) {
    throw new Error('Selected file exceeds the 25 MiB Reader limit.')
  }

  // A local path or a publisher title is not an edition identity. Use the
  // bytes already needed for parsing so same-named files cannot replace each other.
  const buffer = await file.arrayBuffer()
  if (format === 'cbz') {
    try { return await parseCbzBuffer(buffer, cleanTitle) } catch (error) {
      throw new Error(`Could not open this comic: ${error instanceof Error ? error.message.replaceAll('EPUB', 'CBZ') : 'unreadable archive'}`)
    }
  }
  if (format === 'epub') {
    const book = await parseEpubBuffer(buffer, cleanTitle)
    return { ...book, id: await localBookEditionId(buffer, 'epub'), legacyLocalId: book.id }
  }

  if (format === 'pdf') {
    const pdfBytes = new Uint8Array(buffer)
    const isPdfHeader =
      pdfBytes.length >= 5 &&
      pdfBytes[0] === 0x25 && // %
      pdfBytes[1] === 0x50 && // P
      pdfBytes[2] === 0x44 && // D
      pdfBytes[3] === 0x46 && // F
      pdfBytes[4] === 0x2d // -
    if (!isPdfHeader) {
      throw new Error('Selected file is not a valid PDF document (missing %PDF- header).')
    }
    return {
      id: await localBookEditionId(buffer, 'pdf'),
      legacyLocalId: `pdf:${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: cleanTitle,
      author: 'Local PDF Document',
      format: 'pdf',
      chapters: [{ title: cleanTitle, content: ['PDF document loaded in canvas reader.'] }],
      pdfBytes,
    }
  }

  if (format === 'html') {
    const text = new TextDecoder().decode(buffer)
    const extracted = extractParagraphsFromHtml(text)
    return {
      id: await localBookEditionId(buffer, 'html'),
      legacyLocalId: `html:${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: extracted.title || cleanTitle,
      author: 'Local HTML Document',
      format: 'html',
      chapters: [
        {
          title: extracted.title || cleanTitle,
          content: extracted.paragraphs.length > 0 ? extracted.paragraphs : ['Document contains no readable text.'],
        },
      ],
    }
  }

  const text = new TextDecoder().decode(buffer)
  return {
    id: await localBookEditionId(buffer, format),
    legacyLocalId: `${format}:${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title: cleanTitle,
    author: format === 'md' ? 'Local Markdown Document' : 'Local Text Document',
    format,
    chapters: parsePlainTextToChapters(text, cleanTitle),
  }
}
