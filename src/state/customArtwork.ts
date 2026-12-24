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

let memoryArtwork: Record<string, CustomArtworkRecord> = {}

const IDB_NAME = 'kinora_artwork_db'
const IDB_STORE = 'custom_artwork'
const IDB_VERSION = 1

function openArtworkDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION)
      req.onupgradeneeded = (e) => {
        const db = (e.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'contentId' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function hydrateCustomArtworkFromIDB(): Promise<void> {
  const db = await openArtworkDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const store = tx.objectStore(IDB_STORE)
      const req = store.getAll()
      req.onsuccess = () => {
        const list = req.result as CustomArtworkRecord[]
        if (Array.isArray(list) && list.length > 0) {
          for (const item of list) {
            memoryArtwork[item.contentId] = item
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed'))
          }
        }
        resolve()
      }
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function saveToIDB(record: CustomArtworkRecord): Promise<void> {
  const db = await openArtworkDb()
  if (!db) return
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    const store = tx.objectStore(IDB_STORE)
    store.put(record)
  } catch {}
}

async function deleteFromIDB(contentId: string): Promise<void> {
  const db = await openArtworkDb()
  if (!db) return
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    const store = tx.objectStore(IDB_STORE)
    store.delete(contentId)
  } catch {}
}

if (typeof window !== 'undefined') {
  void hydrateCustomArtworkFromIDB()
}

export function loadCustomArtworks(): Record<string, CustomArtworkRecord> {
  if (typeof window === 'undefined') return memoryArtwork
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, CustomArtworkRecord>
      memoryArtwork = parsed
      return parsed
    }
  } catch {
    // Return memory fallback on storage error
  }
  return memoryArtwork
}

function persistCustomArtworksWithReason(
  records: Record<string, CustomArtworkRecord>,
): { ok: true } | { ok: false; reason: 'quota' | 'storage' } {
  if (typeof window === 'undefined') {
    memoryArtwork = records
    return { ok: true }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
    memoryArtwork = records
    window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed'))
    return { ok: true }
  } catch (err) {
    const isQuota = (typeof DOMException !== 'undefined' && err instanceof DOMException && (
      err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    )) || (err instanceof Error && /quota/i.test(`${err.name} ${err.message}`))
    return { ok: false, reason: isQuota ? 'quota' : 'storage' }
  }
}

function persistCustomArtworks(records: Record<string, CustomArtworkRecord>): boolean {
  return persistCustomArtworksWithReason(records).ok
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
): CustomArtworkRecord {
  const records = { ...loadCustomArtworks() }
  const now = Date.now()
  const existing = records[entry.contentId]
  const id = existing?.id || `custom-art-${now}-${Math.random().toString(36).substring(2, 7)}`

  const record: CustomArtworkRecord = {
    ...entry,
    id,
    assignedAt: existing?.assignedAt || now,
    updatedAt: now,
  }

  records[entry.contentId] = record
  const persisted = persistCustomArtworksWithReason(records)
  if (!persisted.ok) {
    throw new Error(
      persisted.reason === 'quota'
        ? 'Storage is full. Remove unused custom artwork or choose a smaller image, then try again.'
        : 'Custom artwork could not be saved to local storage. Try again.',
    )
  }
  void saveToIDB(record)
  return record
}

export function deleteCustomArtwork(contentId: string): boolean {
  const records = { ...loadCustomArtworks() }
  if (records[contentId]) {
    delete records[contentId]
    if (!persistCustomArtworks(records)) return false
    void deleteFromIDB(contentId)
    return true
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

  const [key, alias] = aliases[0]!
  delete records[key]
  if (!persistCustomArtworks(records)) return false
  void deleteFromIDB(alias.contentId)
  return true
}

export const removeCustomArtwork = deleteCustomArtwork

export function restoreAutomaticArtwork(contentId: string): boolean {
  return deleteCustomArtwork(contentId)
}

export function clearCustomArtworksForTesting(): void {
  memoryArtwork = {}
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
