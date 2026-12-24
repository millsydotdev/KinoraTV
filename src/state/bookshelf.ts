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
  /** Durable cache-write intent; never implies the bytes were confirmed. */
  cachePending?: boolean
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
    && (entry.cachePending === undefined || typeof entry.cachePending === 'boolean')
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

function visibleBookshelfEntries(parsed: unknown): BookshelfEntry[] {
  return Array.isArray(parsed) ? parsed.filter(isBookshelfEntry).map((entry: BookshelfEntry) => ({
    ...entry,
    series: typeof entry.series === 'string' && entry.series.trim().length > 0 && entry.series.length <= 160 ? entry.series.trim() : undefined,
    shelfCover: trustedShelfCover(entry.shelfCover) ? entry.shelfCover : undefined,
  })) : []
}

export function loadBookshelf(profileId = 'default'): BookshelfEntry[] {
  try {
    const raw = localStorage.getItem(getBookshelfStorageKey(profileId))
    return raw ? visibleBookshelfEntries(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export type BookshelfReadResult =
  | { status: 'ready'; entries: BookshelfEntry[]; raw: string | null; isCurrent: () => boolean }
  | { status: 'unavailable' }

/** Strict admission for the editable Books screen; compatibility consumers may
 * still use loadBookshelf's bounded display-only projection. */
export function readBookshelf(profileId = 'default'): BookshelfReadResult {
  const key = getBookshelfStorageKey(profileId)
  try {
    const raw = localStorage.getItem(key)
    const parsed: unknown = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every(isBookshelfEntry) ||
      new Set(parsed.map(row => row.id)).size !== parsed.length) return { status: 'unavailable' }
    return { status: 'ready', entries: visibleBookshelfEntries(parsed), raw, isCurrent: () => {
      try { return localStorage.getItem(key) === raw } catch { return false }
    }}
  } catch { return { status: 'unavailable' } }
}

export const BOOKSHELF_CAPACITY = 60
export const BOOK_CACHE_OPERATION_TIMEOUT_MS = 10_000
export type BookshelfSaveResult =
  | { status: 'saved'; entries: BookshelfEntry[]; raw: string; isCurrent: () => boolean }
  | { status: 'full' | 'not-confirmed' }

export function saveBookshelfEntry(entry: BookshelfEntry, profileId = 'default', expectedRaw?: string | null, ownerCurrent: () => boolean = () => true): BookshelfSaveResult {
  const key = getBookshelfStorageKey(profileId)
  try {
    if (!ownerCurrent()) return { status: 'not-confirmed' }
    const raw = localStorage.getItem(key)
    if (expectedRaw !== undefined && raw !== expectedRaw) return { status: 'not-confirmed' }
    const existing: unknown = raw === null ? [] : JSON.parse(raw)
    // A corrupt/duplicate shelf is not an empty shelf. Preserve all bytes
    // until its owner can recover them. Existing over-cap legacy rows remain.
    if (!Array.isArray(existing) || !existing.every(isBookshelfEntry) ||
      new Set(existing.map(row => row.id)).size !== existing.length || !isBookshelfEntry(entry)) return { status: 'not-confirmed' }
    const previous = existing.find(row => row.id === entry.id)
    if (!previous && existing.length >= BOOKSHELF_CAPACITY) return { status: 'full' }
    const supplied = Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined))
    const merged = { ...previous, ...supplied }
    // Explicit local-file recovery detaches an obsolete download reference;
    // omitted optional fields and unknown future metadata otherwise survive.
    if (Object.prototype.hasOwnProperty.call(entry, 'downloadId') && entry.downloadId === undefined) delete merged.downloadId
    const next = [merged, ...existing.filter(row => row.id !== entry.id)]
    const serialized = JSON.stringify(next)
    if (!ownerCurrent() || localStorage.getItem(key) !== raw) return { status: 'not-confirmed' }
    if (serialized !== raw) localStorage.setItem(key, serialized)
    if (!ownerCurrent() || localStorage.getItem(key) !== serialized) return { status: 'not-confirmed' }
    return { status: 'saved', entries: visibleBookshelfEntries(next), raw: serialized, isCurrent: () => {
      try { return ownerCurrent() && localStorage.getItem(key) === serialized } catch { return false }
    }}
  } catch { return { status: 'not-confirmed' } }
}

// The default profile retains the historical unscoped blob key. If its
// bookshelf row is removed before cache cleanup is confirmed, a different
// sole shelf owner must not mistake those retained default bytes for a
// migratable legacy blob. Persist a fence before metadata can disappear;
// unreadable storage fails closed. An unconfirmed cleanup may retain a fence
// indefinitely: do not infer orphan ownership from an absent metadata row.
const retiredDefaultCacheKey = (id: string) => `kinora.bookshelf.retired-default-cache.v1.${id}`
const DEFAULT_CACHE_FENCE = '1'

function restoreFenceAfterRefusedRemoval(fenceKey: string | undefined, created: boolean, storageKey: string, original: string | null | undefined) {
  if (!fenceKey || !created || original === undefined) return
  try {
    // Only an exact known original metadata snapshot proves refusal rather
    // than a committed write with an unavailable readback.
    if (localStorage.getItem(storageKey) === original &&
      localStorage.getItem(fenceKey) === DEFAULT_CACHE_FENCE) {
      localStorage.removeItem(fenceKey)
    }
  } catch { /* Retain the safety fence when storage/ownership is uncertain. */ }
}

export type BookshelfRemovalResult =
  | { status: 'not-confirmed' }
  | { status: 'missing'; entries: BookshelfEntry[] }
  | { status: 'removed'; entries: BookshelfEntry[]; cleanup: 'confirmed' | 'not-cached' | 'retained' | 'not-confirmed' }

// A later same-edition cache operation supersedes an earlier cleanup. This is
// scoped to the actual cache key (the default retains its historical key).
const cacheOwners = new Map<string, { owner: object; users: number }>()
function acquireCacheOwner(key: string, mutation: boolean) {
  const entry = cacheOwners.get(key) ?? { owner: {}, users: 0 }
  if (mutation) entry.owner = {}
  entry.users++
  cacheOwners.set(key, entry)
  const owner = entry.owner
  return {
    current: () => entry.owner === owner,
    release: () => {
      entry.users--
      if (!entry.users && cacheOwners.get(key) === entry) cacheOwners.delete(key)
    },
  }
}

export async function removeBookshelfEntry(id: string, profileId = 'default', ownerCurrent: () => boolean = () => true, expectedRaw?: string | null): Promise<BookshelfRemovalResult> {
  const storageKey = getBookshelfStorageKey(profileId)
  let next: unknown[]
  let hadCache: boolean
  const fenceKey = profileId === 'default' ? retiredDefaultCacheKey(id) : undefined
  let fenceCreated = false
  let original: string | null | undefined
  try {
    if (!ownerCurrent()) return { status: 'not-confirmed' }
    const raw = localStorage.getItem(storageKey)
    if (expectedRaw !== undefined && raw !== expectedRaw) return { status: 'not-confirmed' }
    const entries: unknown = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(entries)) return { status: 'not-confirmed' }
    // Keep unknown or malformed unrelated rows byte-for-byte semantically.
    // Never infer deletion authority from an unreadable/duplicated target.
    const matches = entries.filter(entry => entry && typeof entry === 'object' && entry.id === id)
    if (!matches.length) return { status: 'missing', entries: visibleBookshelfEntries(entries) }
    if (matches.length !== 1 || !isBookshelfEntry(matches[0])) return { status: 'not-confirmed' }
    hadCache = matches[0].hasCachedFile === true || matches[0].cachePending === true
    next = entries.filter(entry => entry !== matches[0])
    if (!ownerCurrent() || localStorage.getItem(storageKey) !== raw) return { status: 'not-confirmed' }
    original = raw
    if (fenceKey) {
      if (localStorage.getItem(fenceKey) === null) {
        localStorage.setItem(fenceKey, DEFAULT_CACHE_FENCE)
        fenceCreated = true
      }
      // Even an unexpected existing fence value is a refusal to migrate;
      // absence is the only unfenced state. Never remove metadata if a
      // newly requested fence did not become readable.
      if (localStorage.getItem(fenceKey) === null) return { status: 'not-confirmed' }
      if (!ownerCurrent() || localStorage.getItem(storageKey) !== raw) {
        restoreFenceAfterRefusedRemoval(fenceKey, fenceCreated, storageKey, original)
        return { status: 'not-confirmed' }
      }
    }
    const serialized = JSON.stringify(next)
    if (!ownerCurrent()) return { status: 'not-confirmed' }
    localStorage.setItem(storageKey, serialized)
    if (!ownerCurrent() || localStorage.getItem(storageKey) !== serialized) {
      restoreFenceAfterRefusedRemoval(fenceKey, fenceCreated, storageKey, original)
      return { status: 'not-confirmed' }
    }
  } catch {
    // No confirmed metadata removal: retain the cached bytes, even if the
    // write succeeded but its readback was refused. A verified old row can
    // safely release a newly created fence; unknown metadata retains it.
    restoreFenceAfterRefusedRemoval(fenceKey, fenceCreated, storageKey, original)
    return { status: 'not-confirmed' }
  }
  const cacheKey = bookCacheKey(id, profileId)
  const owner = acquireCacheOwner(cacheKey, true)
  let cleanup: Extract<BookshelfRemovalResult, {status:'removed'}>['cleanup'] = hadCache ? 'not-confirmed' : 'not-cached'
  if (hadCache) {
    cleanup = await deleteCachedBookFile(id, profileId, owner, ownerCurrent)
  }
  if (!owner.current() || !ownerCurrent()) cleanup = 'retained'
  // Keep the lease until final shelf observation and fence cleanup; never
  // remove a fence when a newer same-key cache owner has superseded us.
  // A concurrent successful shelf update wins over the removal's old array.
  let current = next
  try {
    if (!ownerCurrent()) throw Error('Bookshelf owner retired')
    const raw = localStorage.getItem(storageKey)
    const value: unknown = raw === null ? [] : JSON.parse(raw)
    if (Array.isArray(value)) {
      current = value
      if (value.some(entry => entry && typeof entry === 'object' && entry.id === id)) cleanup = 'retained'
      else if (fenceKey && cleanup === 'confirmed' && owner.current() &&
        localStorage.getItem(fenceKey) === DEFAULT_CACHE_FENCE) {
        // This exact raw key is confirmed deleted and no same-context owner
        // has replaced it. A failed fence removal is harmless (deny legacy
        // migration rather than expose uncertain bytes).
        localStorage.removeItem(fenceKey)
      }
    }
  } catch { /* Keep the already confirmed removal snapshot and safety fence. */ }
  owner.release()
  return { status: 'removed', entries: visibleBookshelfEntries(current), cleanup }
}

function openBlobDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => finish(null), BOOK_CACHE_OPERATION_TIMEOUT_MS)
    const finish = (db: IDBDatabase | null) => {
      if (settled) { db?.close(); return }
      settled = true
      clearTimeout(timer)
      if (db) db.onversionchange = () => db.close()
      resolve(db)
    }
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        // A blocked/expired caller cannot create a late database or store.
        if (settled) { try { req.transaction?.abort() } catch {} return }
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
        } catch { try { req.transaction?.abort() } catch {} finish(null) }
      }
      req.onsuccess = () => finish(req.result)
      req.onerror = () => finish(null)
      req.onblocked = () => finish(null)
    } catch { finish(null) }
  })
}

export async function cacheBookFile(id: string, file: File, profileId = 'default', ownerCurrent: () => boolean = () => true): Promise<boolean> {
  if (!ownerCurrent() || file.size <= 0 || file.size > MAX_BOOK_FILE_BYTES) return false
  const key = bookCacheKey(id, profileId)
  const owner = acquireCacheOwner(key, true)
  const db = await openBlobDb()
  if (!db) {
    owner.release()
    return false
  }
  try {
    const buffer = await file.arrayBuffer()
    if (!owner.current() || !ownerCurrent()) return false
    // Retain the default raw-key fence before every put, including re-add.
    // The production caller has already persisted its cache intent; low-level
    // callers still cannot make new private bytes migratable.
    if (profileId === 'default') {
      const fenceKey = retiredDefaultCacheKey(id)
      if (localStorage.getItem(fenceKey) === null) {
        localStorage.setItem(fenceKey, DEFAULT_CACHE_FENCE)
      }
      if (localStorage.getItem(fenceKey) === null) return false
    }
    if (!ownerCurrent() || !owner.current()) return false
    const committed = await putBookFile(db, key, { name: file.name, type: file.type, buffer })
    return committed && owner.current() && ownerCurrent()
  } catch {
    return false
  } finally {
    owner.release()
    db.close()
  }
}

export type CachedBookFileReceipt = { status: 'found'; file: File } | { status: 'missing' | 'unavailable' | 'stale' }
export type CachedBookReadOptions = { allowLegacy?: boolean; isCurrent?: () => boolean }

export async function loadCachedBookFile(id: string, profileId = 'default', options: CachedBookReadOptions = {}): Promise<CachedBookFileReceipt> {
  const { allowLegacy = true, isCurrent = () => true } = options
  if (!isCurrent()) return { status: 'stale' }
  const key = bookCacheKey(id, profileId)
  const owner = acquireCacheOwner(key, false)
  const current = () => owner.current() && isCurrent()
  const db = await openBlobDb()
  if (!db) { owner.release(); return { status: isCurrent() ? 'unavailable' : 'stale' } }
  try {
    if (!current()) return { status: 'stale' }
    let result = await readBookFile(db, key)
    if (!current()) return { status: 'stale' }
    if (result.status === 'unavailable') return { status: 'unavailable' }
    // No unscoped discovery on unknown reads or after a generation retires.
    if (result.status === 'missing' && allowLegacy && profileId !== 'default' && canMigrateLegacyBookCache(id, profileId)) {
      if (!current()) return { status: 'stale' }
      result = await readBookFile(db, id)
      if (!current() || !canMigrateLegacyBookCache(id, profileId)) return { status: 'stale' }
      if (result.status === 'found') {
        // No await between this final owner authority and the put dispatch.
        if (!current()) return { status: 'stale' }
        const committed = await putBookFile(db, key, result.value)
        if (!current()) return { status: 'stale' }
        if (!committed) return { status: 'unavailable' }
      }
    }
    if (!current()) return { status: 'stale' }
    if (result.status !== 'found') return { status: result.status }
    const rec = result.value
    return { status: 'found', file: new File([rec.buffer], rec.name, { type: rec.type || 'application/octet-stream' }) }
  } catch { return { status: current() ? 'unavailable' : 'stale' } }
  finally { owner.release(); db.close() }
}

async function deleteCachedBookFile(id: string, profileId: string, owner: ReturnType<typeof acquireCacheOwner>, ownerCurrent: () => boolean): Promise<'confirmed' | 'retained' | 'not-confirmed'> {
  if (!ownerCurrent()) return 'retained'
  const key = bookCacheKey(id, profileId)
  const db = await openBlobDb()
  if (!db) return 'not-confirmed'
  try {
    // A newly reopened/re-added edition must not lose its newly cached file.
    if (!owner.current() || !ownerCurrent()) return 'retained'
    const raw = localStorage.getItem(getBookshelfStorageKey(profileId))
    const entries: unknown = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(entries)) return 'not-confirmed'
    if (entries.some(entry => entry && typeof entry === 'object' && entry.id === id)) return 'retained'
    if (!ownerCurrent() || !owner.current()) return 'retained'
    const deleted = await cacheTransaction<boolean>(db, 'readwrite', false, (store, publish, refuse) => {
      const request = store.delete(key)
      if (request) request.onerror = refuse
      // Completion itself proves the delete request succeeded; IDB aborts
      // on an unhandled request failure.
      publish(true)
    })
    return deleted && ownerCurrent() && owner.current() ? 'confirmed' : 'not-confirmed'
  } catch {
    return 'not-confirmed'
  } finally {
    db.close()
  }
}

export function canMigrateLegacyBookCache(id: string, profileId: string): boolean {
  if (typeof localStorage === 'undefined') return false
  let owner: string | null = null
  try {
    if (localStorage.getItem(retiredDefaultCacheKey(id)) !== null) return false
    const count = localStorage.length
    for (let index = 0; index < count; index++) {
      const key = localStorage.key(index)
      if (key === null) return false
      if (!key.startsWith('kinora.bookshelf.v1.')) continue
      const entries: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (!Array.isArray(entries) || !entries.every(isBookshelfEntry) ||
        new Set(entries.map(row => row.id)).size !== entries.length) return false
      if (!entries.some(entry => entry.id === id)) continue
      if (owner && owner !== key) return false
      owner = key
    }
    if (localStorage.length !== count) return false
  } catch {
    return false
  }
  return owner === getBookshelfStorageKey(profileId)
}

type CachedBookRecord = { name: string; type: string; buffer: ArrayBuffer }
type CacheRead = { status: 'found'; value: CachedBookRecord } | { status: 'missing' | 'unavailable' }

// Resolve only from transaction completion, never request success. Every
// terminal/failure/deadline path is bounded; late events cannot republish.
function cacheTransaction<T>(db: IDBDatabase, mode: IDBTransactionMode, failure: T,
  run: (store: IDBObjectStore, publish: (value: T) => void, refuse: () => void) => void): Promise<T> {
  return new Promise(resolve => {
    let tx: IDBTransaction | undefined
    let settled = false
    let value = failure
    const finish = (result: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const refuse = () => {
      try { tx?.abort() } catch {}
      finish(failure)
    }
    const timer = setTimeout(refuse, BOOK_CACHE_OPERATION_TIMEOUT_MS)
    try {
      tx = db.transaction(STORE_NAME, mode)
      tx.oncomplete = () => finish(value)
      tx.onerror = refuse
      tx.onabort = () => finish(failure)
      run(tx.objectStore(STORE_NAME), result => { if (!settled) value = result }, refuse)
    } catch { refuse() }
  })
}

function readBookFile(db: IDBDatabase, key: string): Promise<CacheRead> {
  return cacheTransaction<CacheRead>(db, 'readonly', { status: 'unavailable' }, (store, publish, refuse) => {
    const req = store.get(key)
    req.onerror = refuse
    req.onsuccess = () => {
      const rec = req.result as CachedBookRecord | undefined
      if (rec === undefined) publish({ status: 'missing' })
      else if (typeof rec?.name === 'string' && typeof rec.type === 'string' &&
        rec.buffer instanceof ArrayBuffer && rec.buffer.byteLength > 0 && rec.buffer.byteLength <= MAX_BOOK_FILE_BYTES) {
        publish({ status: 'found', value: rec })
      }
    }
    // Default failure value remains; transaction-level error/abort also
    // settles. Never turn a refused read into legacy ownership discovery.
  })
}

function putBookFile(db: IDBDatabase, key: string, value: CachedBookRecord): Promise<boolean> {
  return cacheTransaction<boolean>(db, 'readwrite', false, (store, publish, refuse) => {
    const request = store.put(value, key)
    if (request) request.onerror = refuse
    publish(true)
  })
}
