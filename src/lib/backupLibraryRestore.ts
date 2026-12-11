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
