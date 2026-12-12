/**
 * Profile-scoped persistent Bookshelf metadata store with optional IndexedDB blob cache.
 * Lets users reopen local EPUB/PDF/TXT books and OPDS titles across restarts.
 * Strictly adheres to project typography standards: zero em-dashes.
 */
import { MAX_BOOK_FILE_BYTES, MAX_BOOK_SHELF_COVER_BYTES } from '../lib/bookLimits'

export interface BookshelfEntry {
  id: string
  title: string
  author: string
  series?: string
  shelfCover?: string
  format: 'epub' | 'pdf' | 'txt' | 'html' | 'md' | 'cbz'
  addedAt: string
  lastOpenedAt: string
  fileName?: string
  hasCachedFile?: boolean
  opdsHref?: string
  opdsCatalogueName?: string
  downloadId?: string
}

const shelfCoverMaxLength = 4 * Math.ceil(MAX_BOOK_SHELF_COVER_BYTES / 3) + 24
function trustedShelfCover(value: unknown): value is string {
  return typeof value === 'string' && value.length <= shelfCoverMaxLength &&
    /^data:image\/(png|jpeg);base64,[a-z0-9+/]+={0,2}$/i.test(value)
}

function isBookshelfEntry(value: unknown): value is BookshelfEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return typeof entry.id === 'string'
    && typeof entry.title === 'string'
    && typeof entry.author === 'string'
    && ['epub', 'pdf', 'txt', 'html', 'md', 'cbz'].includes(entry.format as string)
    && typeof entry.addedAt === 'string'
    && typeof entry.lastOpenedAt === 'string'
    && (entry.fileName === undefined || typeof entry.fileName === 'string')
    && (entry.hasCachedFile === undefined || typeof entry.hasCachedFile === 'boolean')
    && (entry.opdsHref === undefined || typeof entry.opdsHref === 'string')
    && (entry.opdsCatalogueName === undefined || typeof entry.opdsCatalogueName === 'string')
    && (entry.downloadId === undefined || typeof entry.downloadId === 'string')
}

const DB_NAME = 'kinora.bookshelf.blobs.v1'
const STORE_NAME = 'books'

export function getBookshelfStorageKey(profileId = 'default'): string {
  return `kinora.bookshelf.v1.${profileId}`
}

export function bookCacheKey(id: string, profileId = 'default'): string {
  return profileId === 'default' ? id : `${profileId}:${id}`
}

export function loadBookshelf(profileId = 'default'): BookshelfEntry[] {
  try {
    const raw = localStorage.getItem(getBookshelfStorageKey(profileId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isBookshelfEntry).map((entry: BookshelfEntry) => ({
      ...entry,
      series: typeof entry.series === 'string' && entry.series.trim().length > 0 && entry.series.length <= 160 ? entry.series.trim() : undefined,
      shelfCover: trustedShelfCover(entry.shelfCover) ? entry.shelfCover : undefined,
    })) : []
  } catch {
    return []
  }
}

export function saveBookshelfEntry(entry: BookshelfEntry, profileId = 'default'): BookshelfEntry[] {
  const existing = loadBookshelf(profileId)
  const filtered = existing.filter((e) => e.id !== entry.id)
  const next = [entry, ...filtered].slice(0, 60)
  try {
    localStorage.setItem(getBookshelfStorageKey(profileId), JSON.stringify(next))
  } catch {
    // Storage quota guard
  }
  return next
}

export function removeBookshelfEntry(id: string, profileId = 'default'): BookshelfEntry[] {
  const next = loadBookshelf(profileId).filter((e) => e.id !== id)
  try {
    localStorage.setItem(getBookshelfStorageKey(profileId), JSON.stringify(next))
  } catch {
    // Storage safety
  }
  void deleteCachedBookFile(id, profileId)
  return next
}

function openBlobDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function cacheBookFile(id: string, file: File, profileId = 'default'): Promise<boolean> {
  if (file.size <= 0 || file.size > MAX_BOOK_FILE_BYTES) return false
  const db = await openBlobDb()
  if (!db) return false
  try {
    const buffer = await file.arrayBuffer()
    return await putBookFile(db, bookCacheKey(id, profileId), { name: file.name, type: file.type, buffer })
  } catch {
    return false
  } finally {
    db.close()
  }
}

export async function loadCachedBookFile(id: string, profileId = 'default'): Promise<File | null> {
  const db = await openBlobDb()
  if (!db) return null
  try {
    let rec = await readBookFile(db, bookCacheKey(id, profileId))
    if (!rec && profileId !== 'default' && canMigrateLegacyBookCache(id, profileId)) {
      rec = await readBookFile(db, id)
      if (rec) await putBookFile(db, bookCacheKey(id, profileId), rec)
    }
    if (!rec?.buffer) return null
    return new File([rec.buffer], rec.name, { type: rec.type || 'application/octet-stream' })
  } catch {
    return null
  } finally {
    db.close()
  }
}

export async function deleteCachedBookFile(id: string, profileId = 'default'): Promise<void> {
  const db = await openBlobDb()
  if (!db) return
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(bookCacheKey(id, profileId))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    // Safe ignore
  } finally {
    db.close()
  }
}

export function canMigrateLegacyBookCache(id: string, profileId: string): boolean {
  if (typeof localStorage === 'undefined') return false
  let owner: string | null = null
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith('kinora.bookshelf.v1.')) continue
      const entries: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (!Array.isArray(entries) || !entries.some((entry) => entry?.id === id)) continue
      if (owner && owner !== key) return false
      owner = key
    }
  } catch {
    return false
  }
  return owner === getBookshelfStorageKey(profileId)
}

function readBookFile(db: IDBDatabase, key: string): Promise<{ name: string; type: string; buffer: ArrayBuffer } | null> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).get(key)
    req.onsuccess = () => resolve((req.result as { name: string; type: string; buffer: ArrayBuffer } | undefined) ?? null)
    req.onerror = () => resolve(null)
  })
}

function putBookFile(db: IDBDatabase, key: string, value: { name: string; type: string; buffer: ArrayBuffer }): Promise<boolean> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(value, key)
    tx.oncomplete = () => resolve(true)
    tx.onerror = () => resolve(false)
  })
}
