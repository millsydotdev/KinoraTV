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
import { htmlToText } from './htmlText'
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

export function loadAllBookProgress(profileId = 'default'): Record<string, BookReadingProgress> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(readingProgressStorageKey(profileId))
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).flatMap(([key, value]) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return []
      const entry = value as Record<string, unknown>
      if (typeof entry.bookKey !== 'string' || typeof entry.title !== 'string'
        || !Number.isFinite(entry.chapterIndex) || !Number.isFinite(entry.totalChapters)
        || (entry.paragraphIndex !== undefined && (!Number.isSafeInteger(entry.paragraphIndex) || (entry.paragraphIndex as number) < 0))
        || !Number.isFinite(entry.percent) || typeof entry.updatedAt !== 'string'
        || (entry.author !== undefined && typeof entry.author !== 'string')
        || (entry.format !== undefined && typeof entry.format !== 'string')
        || (entry.bookmarks !== undefined && !Array.isArray(entry.bookmarks))) return []
      const bookmarks = (entry.bookmarks as unknown[] | undefined)?.filter((bookmark) => {
        if (!bookmark || typeof bookmark !== 'object' || Array.isArray(bookmark)) return false
        const item = bookmark as Record<string, unknown>
        return typeof item.id === 'string' && Number.isFinite(item.chapterIndex)
          && (item.paragraphIndex === undefined || (Number.isSafeInteger(item.paragraphIndex) && (item.paragraphIndex as number) >= 0))
          && typeof item.label === 'string' && typeof item.createdAt === 'string'
      }) ?? []
      return [[key, { ...entry, bookmarks } as BookReadingProgress]]
    }))
  } catch {
    return {}
  }
}

export function saveBookProgress(entry: BookReadingProgress, profileId = 'default'): void {
  if (typeof localStorage === 'undefined') return
  try {
    const all = loadAllBookProgress(profileId)
    all[entry.bookKey] = {
      ...entry,
      updatedAt: new Date().toISOString(),
    }
    localStorage.setItem(readingProgressStorageKey(profileId), JSON.stringify(all))
  } catch {
    // Storage quota safety
  }
}

/** Strips HTML/XHTML tags safely into clean paragraph arrays. */
export function extractParagraphsFromHtml(html: string): { title?: string; paragraphs: string[] } {
  const doc = typeof DOMParser === 'undefined' ? null : new DOMParser().parseFromString(html, 'text/html')
  const title = doc?.querySelector('h1')?.textContent?.trim() || doc?.title?.trim()
  const paragraphs = htmlToText(html, true)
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
      bytes[i + 3] === 0x06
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
  const entries: ZipEntry[] = []

  let cursor = cdOffset
  for (let i = 0; i < cdEntries && cursor + 46 <= bytes.length; i++) {
    if (readU32LE(bytes, cursor) !== 0x02014b50) break
    const compressionMethod = readU16LE(bytes, cursor + 10)
    const compressedSize = readU32LE(bytes, cursor + 20)
    const uncompressedSize = readU32LE(bytes, cursor + 24)
    const nameLen = readU16LE(bytes, cursor + 28)
    const extraLen = readU16LE(bytes, cursor + 30)
    const commentLen = readU16LE(bytes, cursor + 32)
    const localHeaderOffset = readU32LE(bytes, cursor + 42)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    entries.push({ name, compressionMethod, compressedSize, uncompressedSize, localHeaderOffset })
    cursor += 46 + nameLen + extraLen + commentLen
  }

  if (strictComic && (entries.length !== cdEntries || cursor > eocdOffset)) {
    throw new Error('Invalid CBZ archive: incomplete ZIP directory.')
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
    if (lh + 30 > bytes.length || readU32LE(bytes, lh) !== 0x04034b50) {
      if (strictComic) throw new Error('The CBZ contains an unreadable page entry.')
      continue
    }
    const lhNameLen = readU16LE(bytes, lh + 26)
    const lhExtraLen = readU16LE(bytes, lh + 28)
    const dataStart = lh + 30 + lhNameLen + lhExtraLen
    if (dataStart + entry.compressedSize > bytes.length) {
      throw new Error('Invalid EPUB archive: entry extends beyond the ZIP data.')
    }
    const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize)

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
      continue
    }
    if (strictComic && (files.has(entry.name) || !isSafeComicRaster(content, entry.name))) {
      throw new Error('The CBZ contains a duplicate, invalid, or oversized raster page.')
    }
    if (content.byteLength !== entry.uncompressedSize) throw new Error('Invalid EPUB archive: entry size does not match its ZIP directory.')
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
  if (!baseDir) return cleanHref.replace(/^\/+/, '')
  const parts = `${baseDir}/${cleanHref}`.split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') resolved.pop()
    else resolved.push(part)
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
  if (typeof DOMParser === 'undefined') return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const chapterDir = chapterPath.includes('/') ? chapterPath.slice(0, chapterPath.lastIndexOf('/')) : ''
  const illustrations: { src: string; alt: string; afterParagraph: number }[] = []
  for (const image of Array.from(doc.querySelectorAll('img[src]')).slice(0, 8)) {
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
    const afterParagraph = Array.from(doc.querySelectorAll('p')).filter((paragraph) =>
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
  if (containerBytes) {
    const containerXml = decoder.decode(containerBytes)
    const opfMatch = containerXml.match(/full-path=["']([^"']+)["']/i)
    if (opfMatch && opfMatch[1]) {
      const opfPath = opfMatch[1]
      const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : ''
      const opfBytes = files.get(opfPath)
      if (opfBytes) {
        const opfXml = decoder.decode(opfBytes)
        shelfMetadata = await readEpubShelfMetadata(opfXml, opfDir, files)
        const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)
        if (titleMatch?.[1]) title = htmlToText(titleMatch[1]).trim() || title
        const creatorMatch = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)
        if (creatorMatch?.[1]) author = htmlToText(creatorMatch[1]).trim() || author

        // Build manifest id -> href map
        const manifest = new Map<string, string>()
        const itemRegex = /<item\s+([^>]+)\/?>/gi
        let m: RegExpExecArray | null
        while ((m = itemRegex.exec(opfXml)) !== null) {
          const attrs = m[1] ?? ''
          const idMatch = attrs.match(/\bid=["']([^"']+)["']/i)
          const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i)
          if (idMatch?.[1] && hrefMatch?.[1]) {
            manifest.set(idMatch[1], resolveRelativeZipPath(opfDir, hrefMatch[1]))
          }
        }

        // Read spine order
        const spineRegex = /<itemref\s+[^>]*idref=["']([^"']+)["'][^>]*\/?>/gi
        while ((m = spineRegex.exec(opfXml)) !== null) {
          const idref = m[1]
          const resolved = idref ? manifest.get(idref) : undefined
          if (resolved) chapterPaths.push(resolved)
        }
      }
    }
  }

  // Fallback if OPF spine was empty: pick sorted xhtml/html files
  if (chapterPaths.length === 0) {
    for (const name of Array.from(files.keys()).sort()) {
      if (/\.(xhtml|html|htm)$/i.test(name)) {
        chapterPaths.push(name)
      }
    }
  }

  const chapters: BookChapter[] = []
  const imageUrls = new Map<string, string>()
  for (let idx = 0; idx < chapterPaths.length; idx++) {
    const path = chapterPaths[idx]!
    const bytes = files.get(path)
    if (!bytes) continue
    const html = decoder.decode(bytes)
    const extracted = extractParagraphsFromHtml(html)
    const illustrations = epubIllustrations(html, path, files, imageUrls, extracted.paragraphs.length)
    if (extracted.paragraphs.length > 0 || illustrations.length > 0) {
      chapters.push({
        title: extracted.title || `Section ${chapters.length + 1}`,
        content: extracted.paragraphs,
        illustrations,
      })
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
