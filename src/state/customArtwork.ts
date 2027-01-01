/**
 * Persistent Personal Artwork Library and Custom Artwork Management for Kinora.
 *
 * Implements:
 * - Local persistence of user-assigned custom artwork.
 * - Validation of image MIME types (PNG, JPEG, WebP, GIF), dimensions, and file size (< 5MB).
 * - Priority-based resolution (User custom artwork > Metadata provider > Source metadata > Placeholder).
 * - Reactive state updates across the UI when artwork is assigned, replaced, or restored.
 * - Association with Channels, Movies, TV Series, Episodes, and EPG Programmes.
 *
 * Typography standard: Zero em-dashes across all comments and code.
 */

export type CustomArtworkType =
  | 'channel-logo'
  | 'movie-poster'
  | 'movie-backdrop'
  | 'series-poster'
  | 'series-backdrop'
  | 'episode-still'
  | 'epg-programme-artwork'
  | 'podcast-artwork'
  | 'audiobook-cover'
  | 'album-artwork'
  | 'artist-artwork'
  | 'book-cover'
  | 'title-logo'
  | 'documentary-artwork'
  // Diagnostics historically accepts the engine's exact artwork roles.
  | 'movie-logo' | 'series-logo' | 'season-artwork' | 'programme-still' | 'programme-logo'
  | 'cinematic-backdrop' | 'fanart' | 'clearart' | 'banner' | 'collection-poster' | 'collection-backdrop'
  | 'channel-icon' | 'radio-station-artwork' | 'radio-programme-artwork' | 'artist-image'
  | 'podcast-episode-artwork' | 'genre-artwork' | 'custom-artwork' | 'embedded-artwork' | 'sidecar-artwork'

export type CustomArtworkAspectRatio = '2:3' | '16:9' | '1:1' | 'custom'

export interface CustomArtworkRecord {
  id: string
  contentId: string
  title: string
  artworkType: CustomArtworkType
  aspectRatio: CustomArtworkAspectRatio
  dataUrl: string
  fileName: string
  fileSize: number
  width: number
  height: number
  mimeType: string
  assignedAt: number
  updatedAt: number
}

const STORAGE_KEY = 'kinora.custom_artwork.v1'
const MAX_IMAGE_FILE_SIZE = 5 * 1024 * 1024 // 5 MB cap
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

type ArtworkRecords = Record<string, CustomArtworkRecord>
type ArtworkStorageStatus = 'ready' | 'checking' | 'legacy-recovery' | 'unavailable' | 'uncertain'
type ArtworkWriteOptions = { isCurrent?: () => boolean; expected?: CustomArtworkRecord | null }
type CanonicalReceipt = { ok: true; raw: string | null; records: ArtworkRecords } | { ok: false; reason: 'missing' | 'invalid' | 'storage' }
type CommitResult = { ok: true } | { ok: false; reason: 'quota' | 'storage' | 'owner' | 'uncertain' }

let memoryArtwork: ArtworkRecords = Object.create(null)
let canonicalSeen = false
let uncertainWrite = false
let legacyGeneration = 0
function legacyCapability(): 'available'|'absent'|'unavailable' {
  try { return typeof window !== 'undefined' && window.indexedDB ? 'available' : 'absent' } catch { return 'unavailable' }
}
let legacyStatus: 'checking' | 'none' | 'available' | 'unavailable' = legacyCapability() === 'absent' ? 'none' : 'checking'
let legacyArtwork: ArtworkRecords = Object.create(null)
const IDB_NAME = 'kinora_artwork_db'
const IDB_STORE = 'custom_artwork'
const IDB_VERSION = 1
const LEGACY_READ_TIMEOUT = 2500

const own = (records: ArtworkRecords, id: string) => Object.hasOwn(records, id) ? records[id] : undefined
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const validRoles = new Set<CustomArtworkType>(['channel-logo','movie-poster','movie-backdrop','series-poster','series-backdrop','episode-still','epg-programme-artwork','podcast-artwork','audiobook-cover','album-artwork','artist-artwork','book-cover','title-logo','documentary-artwork','movie-logo','series-logo','season-artwork','programme-still','programme-logo','cinematic-backdrop','fanart','clearart','banner','collection-poster','collection-backdrop','channel-icon','radio-station-artwork','radio-programme-artwork','artist-image','podcast-episode-artwork','genre-artwork','custom-artwork','embedded-artwork','sidecar-artwork'])
function checkedRecord(value: unknown, id: string): value is CustomArtworkRecord {
  if (!object(value)) return false
  return typeof value.id === 'string' && value.id.trim().length > 0 && value.contentId === id && Boolean(id.trim()) &&
    typeof value.title === 'string' && typeof value.dataUrl === 'string' && value.dataUrl.trim().length > 0 &&
    typeof value.fileName === 'string' && typeof value.mimeType === 'string' &&
    validRoles.has(value.artworkType as CustomArtworkType) &&
    ['2:3','16:9','1:1','custom'].includes(String(value.aspectRatio)) &&
    ['fileSize','width','height','assignedAt','updatedAt'].every(key => typeof value[key] === 'number' && Number.isFinite(value[key]) && Number(value[key]) >= 0)
}
export function parseCustomArtworkRecords(value: unknown): ArtworkRecords | null {
  if (!object(value)) return null
  const records: ArtworkRecords = Object.create(null)
  for (const [id, entry] of Object.entries(value)) {
    if (!checkedRecord(entry, id)) return null
    records[id] = entry
  }
  return records
}
function checkedCanonical(): CanonicalReceipt {
  if (typeof window === 'undefined') return { ok: false, reason:'storage' }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return canonicalSeen ? { ok: false, reason:'missing' } : { ok: true, raw, records: Object.create(null) }
    // Observe physical presence even when corrupt; removal cannot turn that
    // known record into a fresh empty authority.
    canonicalSeen = true
    const records = parseCustomArtworkRecords(JSON.parse(raw))
    return records ? { ok: true, raw, records } : { ok: false, reason:'invalid' }
  } catch { return { ok: false, reason:'storage' } }
}
function changed() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed'))
}

/** The old IndexedDB store is historical recovery material, not a second
 * authority. Never merge it into a current canonical record or silently
 * recreate a deleted assignment. Read only after transaction completion. */
export async function hydrateCustomArtworkFromIDB(): Promise<void> {
  if (typeof window === 'undefined') return
  const before = checkedCanonical()
  if (!before.ok || before.raw !== null) {
    if (before.ok && !uncertainWrite) memoryArtwork = before.records
    legacyGeneration++
    legacyStatus = 'none'
    changed()
    return
  }
  const generation = ++legacyGeneration
  legacyStatus = 'checking'
  changed()
  const capability = legacyCapability()
  if (capability !== 'available') {
    legacyStatus = capability === 'absent' ? 'none' : 'unavailable'
    changed()
    return
  }
  const result = await new Promise<ArtworkRecords | null>(resolve => {
    let done = false, db: IDBDatabase | null = null, tx: IDBTransaction | null = null
    const finish = (records: ArtworkRecords | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { db?.close() } catch {}
      resolve(records)
    }
    const timer = setTimeout(() => { try { tx?.abort() } catch {}; finish(null) }, LEGACY_READ_TIMEOUT)
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION)
      req.onupgradeneeded = event => {
        if (done) { try { req.transaction?.abort() } catch {}; return }
        const opened = (event.target as IDBOpenDBRequest).result
        if (!opened.objectStoreNames.contains(IDB_STORE)) opened.createObjectStore(IDB_STORE, { keyPath: 'contentId' })
      }
      req.onblocked = () => finish(null)
      req.onerror = () => finish(null)
      req.onsuccess = () => {
        db = req.result
        if (done) { db.close(); return }
        try {
          tx = db.transaction(IDB_STORE, 'readonly')
          const read = tx.objectStore(IDB_STORE).getAll()
          let candidate: ArtworkRecords | null = null
          read.onsuccess = () => {
            const rows = read.result
            if (!Array.isArray(rows)) return
            const records: ArtworkRecords = Object.create(null)
            for (const row of rows) {
              if (!object(row) || typeof row.contentId !== 'string' || own(records, row.contentId) || !checkedRecord(row, row.contentId)) return
              records[row.contentId] = row
            }
            candidate = records
          }
          read.onerror = () => finish(null)
          tx.onabort = () => finish(null)
          tx.onerror = () => finish(null)
          tx.oncomplete = () => finish(candidate)
        } catch { finish(null) }
      }
    } catch { finish(null) }
  })
  if (generation !== legacyGeneration) return
  // Once another owner has published canonical data, never let a late legacy
  // response override it. The legacy database is kept intact for recovery.
  const after = checkedCanonical()
  if (!after.ok || after.raw !== null) {
    if (after.ok && !uncertainWrite) memoryArtwork = after.records
    legacyStatus = 'none'
  } else if (result === null) legacyStatus = 'unavailable'
  else {
    legacyArtwork = result
    legacyStatus = Object.keys(result).length ? 'available' : 'none'
  }
  changed()
}

export function readCustomArtworkStorage(): { status: ArtworkStorageStatus; records: ArtworkRecords; legacyCount: number } {
  if (uncertainWrite) return { status: 'uncertain', records: memoryArtwork, legacyCount: 0 }
  const canonical = checkedCanonical()
  if (!canonical.ok) return { status: 'unavailable', records: canonical.reason === 'missing' ? Object.create(null) : memoryArtwork, legacyCount: 0 }
  if (canonical.raw !== null) {
    memoryArtwork = canonical.records
    return { status: 'ready', records: memoryArtwork, legacyCount: 0 }
  }
  if (legacyStatus === 'checking') return { status: 'checking', records: memoryArtwork, legacyCount: 0 }
  if (legacyStatus === 'unavailable') return { status: 'unavailable', records: memoryArtwork, legacyCount: 0 }
  if (legacyStatus === 'available') return { status: 'legacy-recovery', records: memoryArtwork, legacyCount: Object.keys(legacyArtwork).length }
  memoryArtwork = canonical.records
  return { status: 'ready', records: memoryArtwork, legacyCount: 0 }
}

if (typeof window !== 'undefined') {
  void hydrateCustomArtworkFromIDB()
  window.addEventListener('storage', event => { if (event.key === null || event.key === STORAGE_KEY) changed() })
}

export function loadCustomArtworks(): ArtworkRecords {
  return readCustomArtworkStorage().records
}

/** Explicitly re-read after an unconfirmed write. A valid current canonical
 * record can be inspected, but it is not a retrospective Saved receipt. */
export async function recheckCustomArtworkStorage(): Promise<void> {
  const canonical = checkedCanonical()
  if (canonical.ok && (canonical.raw !== null || !canonicalSeen)) uncertainWrite = false
  if (canonical.ok && canonical.raw !== null) {
    memoryArtwork = canonical.records
    changed()
  } else if (canonical.ok && legacyStatus !== 'available') await hydrateCustomArtworkFromIDB()
  else changed()
}

function isQuotaError(err: unknown): boolean {
  return (typeof DOMException !== 'undefined' && err instanceof DOMException && (
    err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
  )) || (err instanceof Error && /quota/i.test(`${err.name} ${err.message}`))
}

function persistCustomArtworksWithReason(records: ArtworkRecords, prior: Extract<CanonicalReceipt, {ok:true}>, isCurrent:()=>boolean): CommitResult {
  if (uncertainWrite || typeof window === 'undefined' || !parseCustomArtworkRecords(records)) return { ok: false, reason: 'storage' }
  if (!isCurrent()) return { ok: false, reason: 'owner' }
  const nextRaw = JSON.stringify(records)
  // These are checked read/compare/write/readback operations, not an atomic
  // cross-document compare-and-swap. Never roll back over another writer.
  const current = checkedCanonical()
  if (!current.ok || current.raw !== prior.raw || !isCurrent()) return { ok: false, reason: 'storage' }
  let writeError: unknown
  try { localStorage.setItem(STORAGE_KEY, nextRaw) }
  catch (error) { writeError = error }
  try {
    const readback = localStorage.getItem(STORAGE_KEY)
    if (readback !== null) canonicalSeen = true
    if (readback === prior.raw && readback !== nextRaw) return { ok: false, reason: isQuotaError(writeError) ? 'quota' : 'storage' }
    if (readback !== nextRaw || writeError || !isCurrent()) {
      uncertainWrite = true
      changed()
      return { ok: false, reason: 'uncertain' }
    }
    memoryArtwork = records
    legacyGeneration++
    legacyStatus = 'none'
    changed()
    return { ok: true }
  } catch {
    uncertainWrite = true
    changed()
    return { ok: false, reason: 'uncertain' }
  }
}

/** User-initiated recovery of a checked historical mirror. The mirror is
 * preserved, never deleted, even if canonical recovery fails. */
export function recoverLegacyCustomArtwork(isCurrent:()=>boolean = () => true): boolean {
  if (readCustomArtworkStorage().status !== 'legacy-recovery') return false
  const prior = checkedCanonical()
  if (!prior.ok || prior.raw !== null || canonicalSeen || !isCurrent()) return false
  return persistCustomArtworksWithReason(legacyArtwork, prior, isCurrent).ok
}

function mutationReceipt(): Extract<CanonicalReceipt, {ok:true}> | null {
  if (readCustomArtworkStorage().status !== 'ready') return null
  const current = checkedCanonical()
  if (!current.ok) return null
  return current
}
function expectedRecord(records:ArtworkRecords,id:string,options:ArtworkWriteOptions):boolean {
  return !Object.hasOwn(options,'expected') || JSON.stringify(own(records,id) ?? null) === JSON.stringify(options.expected ?? null)
}

export function getCustomArtwork(contentId: string, artworkType: CustomArtworkType): CustomArtworkRecord | undefined {
  if (!contentId) return undefined
  const records = loadCustomArtworks()

  // Direct contentId key
  if (records[contentId]) {
    if (records[contentId].artworkType === artworkType) {
      return records[contentId]
    }
  }

  // Channel and XMLTV ids are interchangeable; media ids keep their source/type prefix.
  const channelLookup = /^(channel|tvg):/i.test(contentId) || (!contentId.includes(':') && artworkType === 'channel-logo')
  // For exact media/EPG identities the loop below cannot admit an alias.
  // Avoid a full scan per missing programme custom artwork.
  if (!channelLookup) return undefined
  const normalized = contentId.replace(/^(channel|tvg):/, '')
  for (const record of Object.values(records)) {
    const recNorm = record.contentId.replace(/^(channel|tvg):/, '')
    if (recNorm.toLowerCase() === normalized.toLowerCase()) {
      if (record.artworkType === artworkType && channelLookup && /^(channel|tvg):/i.test(record.contentId)) {
        return record
      }
    }
  }

  return undefined
}

export function listCustomArtworks(): CustomArtworkRecord[] {
  const records = loadCustomArtworks()
  return Object.values(records).sort((a, b) => b.updatedAt - a.updatedAt)
}

export function saveCustomArtwork(
  entry: Omit<CustomArtworkRecord, 'id' | 'assignedAt' | 'updatedAt'>,
  options: ArtworkWriteOptions = {},
): CustomArtworkRecord {
  const prior = mutationReceipt(), isCurrent = options.isCurrent ?? (() => true)
  if (!prior || !isCurrent() || !expectedRecord(prior.records,entry.contentId,options)) {
    throw new Error('Artwork storage or its assignment changed. Recheck the artwork library before saving.')
  }
  const records: ArtworkRecords = Object.assign(Object.create(null),prior.records)
  const now = Date.now()
  const existing = own(records,entry.contentId)
  const id = existing?.id || `custom-art-${now}-${Math.random().toString(36).substring(2, 7)}`

  const record: CustomArtworkRecord = {
    ...entry,
    id,
    assignedAt: existing?.assignedAt || now,
    updatedAt: now,
  }

  records[entry.contentId] = record
  const persisted = persistCustomArtworksWithReason(records,prior,isCurrent)
  if (!persisted.ok) {
    throw new Error(
      persisted.reason === 'quota'
        ? 'Storage is full. Remove unused custom artwork or choose a smaller image, then try again.'
        : persisted.reason === 'uncertain'
          ? 'Artwork save could not be confirmed. Recheck the artwork library before retrying.'
          : 'Custom artwork could not be saved to local storage. Try again.',
    )
  }
  return record
}

export function deleteCustomArtwork(contentId: string, options: ArtworkWriteOptions = {}): boolean {
  const prior = mutationReceipt(), isCurrent = options.isCurrent ?? (() => true)
  if (!prior || !isCurrent()) return false
  const records: ArtworkRecords = Object.assign(Object.create(null),prior.records)
  if (own(records,contentId)) {
    if (!expectedRecord(records,contentId,options)) return false
    delete records[contentId]
    return persistCustomArtworksWithReason(records,prior,isCurrent).ok
  }

  // Only channel-logo aliases are interchangeable. A missing typed title is
  // never authority to remove another media role with the same bare ID.
  const channelPrefix = /^(channel|tvg):/i
  if (contentId.includes(':') && !channelPrefix.test(contentId)) return false
  const normalized = contentId.replace(channelPrefix, '').toLowerCase()
  if (!normalized) return false

  const aliases = Object.entries(records).filter(([, record]) =>
    record.artworkType === 'channel-logo' && channelPrefix.test(record.contentId) &&
    record.contentId.replace(channelPrefix, '').toLowerCase() === normalized,
  )
  if (aliases.length !== 1) return false

  const [key] = aliases[0]!
  if (!expectedRecord(records,key,options)) return false
  delete records[key]
  return persistCustomArtworksWithReason(records,prior,isCurrent).ok
}

export const removeCustomArtwork = deleteCustomArtwork

export function restoreAutomaticArtwork(contentId: string): boolean {
  return deleteCustomArtwork(contentId)
}

export function clearCustomArtworksForTesting(): void {
  memoryArtwork = Object.create(null)
  canonicalSeen = false
  uncertainWrite = false
  legacyGeneration++
  legacyStatus = 'none'
  legacyArtwork = Object.create(null)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {}
  }
}

export async function validateAndProcessImageFile(
  file: File,
): Promise<{ width: number; height: number; mimeType: string; dataUrl: string; aspectRatio: CustomArtworkAspectRatio }> {
  if (file.size > MAX_IMAGE_FILE_SIZE) {
    throw new Error(`File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 5.0 MB.`)
  }

  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new Error(`Unsupported image format: ${file.type || 'unknown'}. Allowed formats: PNG, JPEG, WebP, GIF.`)
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Failed to read image file.'))
    reader.readAsDataURL(file)
  })

  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const width = img.naturalWidth
      const height = img.naturalHeight

      if (width <= 0 || height <= 0) {
        reject(new Error('Image has invalid dimensions.'))
        return
      }

      // Compute closest aspect ratio
      const ratio = width / height
      let aspectRatio: CustomArtworkAspectRatio = 'custom'
      if (Math.abs(ratio - 0.667) < 0.1) {
        aspectRatio = '2:3'
      } else if (Math.abs(ratio - 1.777) < 0.2) {
        aspectRatio = '16:9'
      } else if (Math.abs(ratio - 1.0) < 0.15) {
        aspectRatio = '1:1'
      }

      resolve({
        width,
        height,
        mimeType: file.type,
        dataUrl,
        aspectRatio,
      })
    }
    img.onerror = () => reject(new Error('Selected file is corrupt or not a valid raster image.'))
    img.src = dataUrl
  })
}
