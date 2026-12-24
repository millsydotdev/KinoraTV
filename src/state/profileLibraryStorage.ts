import type { Library } from '../data/types'
import { realLibrary, sanitizeLibrary } from '../lib/migrate'

const keys = ['favourites','watchlist','progress','watched','history','collections','reminders','recentSearches'] as const
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
export const profileLibraryKey = (profileId: string) => profileId === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileId}`
const legacyKey = 'kinora.library.v1'
const empty = (): Library => ({ favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] })

export type ProfileLibraryRead =
  | { status: 'ready'; profileId: string; raw: string | null; legacyRaw: string | null; value: Library }
  | { status: 'unavailable'; profileId: string }

const unavailable = (profileId: string): ProfileLibraryRead => ({status:'unavailable',profileId})
const record = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function semanticEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a,b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x,i) => semanticEqual(x,b[i]))
  if (!record(a) || !record(b)) return false
  const ak = Object.keys(a), bk = Object.keys(b)
  return ak.length === bk.length && ak.every(k => Object.prototype.hasOwnProperty.call(b,k) && semanticEqual(a[k],b[k]))
}
export function parseProfileLibrary(raw: string): Library | null {
  try {
    const value: unknown = JSON.parse(raw)
    // Historical records can have a subset of known fields. Never accept an
    // unknown schema or let sanitization silently erase malformed entries.
    if (!record(value) || !Object.keys(value).length || Object.keys(value).some(k => !keys.includes(k as typeof keys[number]))) return null
    const clean = sanitizeLibrary(value)
    return Object.keys(value).every(k => semanticEqual(value[k],clean[k as keyof Library])) ? clean : null
  } catch { return null }
}
export function readProfileLibrary(storage: StorageAccess, profileId: string): ProfileLibraryRead {
  try {
    const raw = storage.getItem(profileLibraryKey(profileId))
    // An empty string is present but invalid, not permission to use v1.
    if (raw !== null) {
      const value = parseProfileLibrary(raw)
      return value ? {status:'ready',profileId,raw,legacyRaw:null,value} : unavailable(profileId)
    }
    const legacyRaw = profileId === 'default' ? storage.getItem(legacyKey) : null
    if (legacyRaw !== null) {
      const old = parseProfileLibrary(legacyRaw)
      return old ? {status:'ready',profileId,raw:null,legacyRaw,value:realLibrary(old)} : unavailable(profileId)
    }
    return {status:'ready',profileId,raw:null,legacyRaw:null,value:empty()}
  } catch { return unavailable(profileId) }
}
export function sameProfileLibraryReceipt(a: ProfileLibraryRead,b: ProfileLibraryRead): boolean {
  return a.status === 'ready' && b.status === 'ready' && a.profileId === b.profileId && a.raw === b.raw && a.legacyRaw === b.legacyRaw
}
export function writeProfileLibrary(storage: StorageAccess, before: ProfileLibraryRead, value: Library, exact = false): {saved:boolean; receipt:ProfileLibraryRead} {
  const current = readProfileLibrary(storage,before.profileId)
  if (!sameProfileLibraryReceipt(before,current)) return {saved:false,receipt:unavailable(before.profileId)}
  try {
    const raw = JSON.stringify(value)
    if (!parseProfileLibrary(raw)) return {saved:false,receipt:before}
    if (current.status !== 'ready') return {saved:false,receipt:unavailable(before.profileId)}
    // Present bytes that represent the same semantic value are already a
    // durable receipt; avoid rewriting historical valid partial records.
    if (current.raw !== null && (current.raw === raw || (!exact && semanticEqual(current.value,value)))) return {saved:true,receipt:current}
    storage.setItem(profileLibraryKey(before.profileId),raw)
    const confirmed = readProfileLibrary(storage,before.profileId)
    if (confirmed.status === 'ready' && confirmed.raw === raw) return {saved:true,receipt:confirmed}
  } catch { /* Determine whether exact original bytes are still readable. */ }
  const after = readProfileLibrary(storage,before.profileId)
  return {saved:false,receipt:sameProfileLibraryReceipt(before,after) ? before : unavailable(before.profileId)}
}

/** Roll back only this transaction's exact durable bytes. Never infer permission
 * from malformed, missing or unreadable prior/current storage. */
export function restoreLibraryRawReceipt(storage: StorageAccess, key: string, previousRaw: unknown, expectedWrittenRaw: unknown): Library | null {
  if (typeof previousRaw !== 'string' || typeof expectedWrittenRaw !== 'string') return null
  const previous = parseProfileLibrary(previousRaw)
  if (!previous || !parseProfileLibrary(expectedWrittenRaw)) return null
  try {
    const current = storage.getItem(key)
    if (current === previousRaw) return previous
    if (current !== expectedWrittenRaw) return null
    try { storage.setItem(key,previousRaw) } catch { /* read back even if a write threw after committing */ }
    return storage.getItem(key) === previousRaw ? previous : null
  } catch { return null }
}
