/**
 * User-supplied Source Index persistence, caching, filtering, and deduplication.
 * Zero hardcoded third-party providers or playlist URLs live here: users add any
 * GitHub repository, raw Markdown index, JSON manifest, or playlist list they own or trust.
 */

import type { SavedSourceIndex, SourceIndexEntry, SourceIndexEntryKind, SourceIndexReport } from './native'
export type { SavedSourceIndex } from './native'

export const SOURCE_INDEX_STALE_MS = 24 * 60 * 60 * 1000

export function saveSourceIndex(existing: SavedSourceIndex[], report: SourceIndexReport): SavedSourceIndex[] {
  const normalizedUrl = report.sourceUrl.trim()
  const idx = existing.findIndex((s) => s.sourceUrl.trim() === normalizedUrl)
  const record: SavedSourceIndex = {
    ...report,
    id: idx >= 0 ? existing[idx]!.id : `sidx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  }
  const next = idx >= 0
    ? existing.map((item, i) => (i === idx ? record : item))
    : [record, ...existing]
  return next
}

export function removeSavedSourceIndex(existing: SavedSourceIndex[], id: string): SavedSourceIndex[] {
  return existing.filter((item) => item.id !== id)
}

export function isSourceIndexStale(index: SavedSourceIndex, now = Date.now()): boolean {
  return now - index.fetchedAt > SOURCE_INDEX_STALE_MS
}

const foldText = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function isSourceIndexEntry(entry: unknown): entry is SourceIndexEntry {
  if (!entry || typeof entry !== 'object') return false
  const value = entry as Record<string, unknown>
  return typeof value.id === 'string' && typeof value.name === 'string' && typeof value.url === 'string' &&
    (value.kind === 'playlist' || value.kind === 'guide') && typeof value.category === 'string' &&
    (value.country === null || typeof value.country === 'string') &&
    (value.channels === null || (typeof value.channels === 'number' && Number.isSafeInteger(value.channels)))
}

export function filterSourceIndexEntries(
  entries: SourceIndexEntry[],
  opts: {
    kind?: SourceIndexEntryKind | 'all'
    category?: string
    query?: string
  } = {},
): SourceIndexEntry[] {
  const kind = opts.kind ?? 'all'
  const category = opts.category && opts.category !== 'all' ? opts.category : null
  const q = foldText((opts.query ?? '').trim())

  return entries.filter((entry) => {
    if (!isSourceIndexEntry(entry)) return false
    if (kind !== 'all' && entry.kind !== kind) return false
    if (category && entry.category !== category) return false
    if (!q) return true
    return (
      foldText(entry.name).includes(q) ||
      foldText(entry.category).includes(q) ||
      (entry.country ? foldText(entry.country).includes(q) : false)
    )
  })
}

export function listSourceIndexCategories(entries: SourceIndexEntry[]): string[] {
  const set = new Set<string>()
  for (const e of entries) {
    if (isSourceIndexEntry(e) && e.category) set.add(e.category)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

export function uniqueImportName(entryName: string, indexTitle: string, taken: string[]): string {
  const base = `${indexTitle} - ${entryName}`.slice(0, 44).trim()
  const used = new Set(taken.map((t) => t.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`.slice(0, 48).trim()
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}
