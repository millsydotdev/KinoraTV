import type { Library } from '../data/types'
import { sanitizeLibrary } from './migrate'

const libraryBackupFields = ['favourites', 'watchlist', 'progress', 'watched', 'history', 'collections', 'reminders', 'recentSearches'] as const satisfies readonly (keyof Library)[]

/** An explicit empty backup section replaces that section; an omitted one leaves live data alone. */
export function mergeLibraryBackup(value: Record<string, unknown>, current: Library):
  { ok: true; library: Library | null } | { ok: false } {
  const normalized = sanitizeLibrary(value)
  const next = { ...current }
  let foundSection = false
  for (const key of libraryBackupFields) {
    if (!Object.hasOwn(value, key)) continue
    const raw = value[key]
    const clean = normalized[key]
    if (key === 'progress') {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== Object.keys(clean).length) {
        return { ok: false }
      }
    } else if (!Array.isArray(raw) || !Array.isArray(clean) || raw.length !== clean.length) {
      return { ok: false }
    } else if (key === 'collections' && raw.some((entry, index) => entry.items.length !== normalized.collections[index]?.items.length)) {
      return { ok: false }
    }
    Object.assign(next, { [key]: clean })
    foundSection = true
  }
  return { ok: true, library: foundSection ? next : null }
}

/** Portable settings replaces the whole library, so every section must be explicitly valid. */
export function readPortableLibraryBackup(value: unknown): Library | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (libraryBackupFields.some(key => !Object.hasOwn(raw, key))) return null
  const checked = mergeLibraryBackup(raw, sanitizeLibrary(null))
  return checked.ok ? checked.library : null
}


/** Encrypted restore is explicit: merge keeps current records on key conflicts;
 * replace only changes sections actually present in the validated backup. */
/** Only represented, valid library sections are actionable. Explicit empty values remain valid for Replace. */
export function hasRestorableEncryptedLibraryBackup(value: unknown): boolean {
  try {
    const result = prepareEncryptedLibraryBackup(value, sanitizeLibrary(null), 'replace')
    return result.ok && result.library !== null
  } catch {
    return false
  }
}

export type EncryptedLibraryRestoreMode = 'merge' | 'replace'

export function prepareEncryptedLibraryBackup(value: unknown, current: Library, mode: EncryptedLibraryRestoreMode):
  { ok: true; library: Library | null } | { ok: false } {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['merge', 'replace'].includes(mode)) return { ok: false }
  const raw = value as Record<string, unknown>
  const validated = mergeLibraryBackup(raw, current)
  if (!validated.ok || !validated.library || mode === 'replace') return validated
  const incoming = validated.library
  const next = { ...current }
  const union = <T,>(existing: T[], added: T[]): T[] => [...new Set([...existing, ...added])]
  for (const field of ['favourites', 'watchlist', 'watched', 'reminders'] as const) {
    if (Object.hasOwn(raw, field)) next[field] = union(current[field], incoming[field])
  }
  if (Object.hasOwn(raw, 'progress')) next.progress = { ...incoming.progress, ...current.progress }
  if (Object.hasOwn(raw, 'history')) {
    const byRef = new Map<string, Library['history'][number]>()
    for (const item of [...current.history, ...incoming.history]) {
      const existing = byRef.get(item.ref)
      if (!existing || item.at > existing.at) byRef.set(item.ref, item)
    }
    next.history = [...byRef.values()].sort((a, b) => b.at - a.at).slice(0, 100)
  }
  if (Object.hasOwn(raw, 'collections')) {
    const byId = new Map(current.collections.map(item => [item.id, item]))
    for (const item of incoming.collections) if (!byId.has(item.id)) byId.set(item.id, item)
    next.collections = [...byId.values()]
  }
  if (Object.hasOwn(raw, 'recentSearches')) {
    const seen = new Set<string>()
    next.recentSearches = [...current.recentSearches, ...incoming.recentSearches].filter(value => {
      const normalized = value.trim().toLowerCase()
      if (!normalized || seen.has(normalized)) return false
      seen.add(normalized)
      return true
    }).slice(0, 8)
  }
  return { ok: true, library: next }
}
