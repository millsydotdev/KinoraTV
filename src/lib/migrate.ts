// Splits real library data from the sample activity older builds started every profile with.
// `kinora.library.v1` is left in place as a safety copy; the new key holds only real data.
import { curatedMovies, curatedSeries } from '../data/catalog'
import { channels } from '../data/channels'
import type { Library } from '../data/types'

const empty: Library = { favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }

/** Keep valid persisted entries while dropping malformed values before app state uses them. */
export function sanitizeLibrary(value: unknown): Library {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return empty
  const stored = value as Record<string, unknown>
  const refs = (items: unknown): string[] => Array.isArray(items) ? items.filter((item): item is string => typeof item === 'string') : []
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  const progress: Library['progress'] = {}
  if (stored.progress && typeof stored.progress === 'object' && !Array.isArray(stored.progress)) {
    for (const [ref, item] of Object.entries(stored.progress)) {
      if (!item || typeof item !== 'object') continue
      const p = item as Record<string, unknown>
      if (finite(p.pos) && finite(p.dur) && finite(p.at)) progress[ref] = { pos: p.pos, dur: p.dur, at: p.at }
    }
  }
  const history = Array.isArray(stored.history) ? stored.history.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const entry = item as Record<string, unknown>
    return typeof entry.ref === 'string' && finite(entry.at) ? [{ ref: entry.ref, at: entry.at }] : []
  }) : []
  const collections = Array.isArray(stored.collections) ? stored.collections.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const entry = item as Record<string, unknown>
    return typeof entry.id === 'string' && typeof entry.name === 'string' && finite(entry.createdAt) && Array.isArray(entry.items)
      ? [{ id: entry.id, name: entry.name, ...(typeof entry.description === 'string' ? { description: entry.description } : {}), items: refs(entry.items), createdAt: entry.createdAt }]
      : []
  }) : []
  return {
    favourites: refs(stored.favourites), watchlist: refs(stored.watchlist), progress,
    watched: refs(stored.watched), history, collections,
    reminders: refs(stored.reminders), recentSearches: refs(stored.recentSearches),
  }
}

// The combined catalogues also contain real open-licence titles. Only the
// authored fictional owners can establish that legacy activity was sample data.
const fictionalChannels = new Set(channels.map((c) => c.id))
const fictionalRefs = new Set([
  ...curatedMovies.map((m) => `movie:${m.id}`),
  ...curatedSeries.map((s) => `series:${s.id}`),
  ...curatedSeries.flatMap((s) => s.seasons.flat().map((e) => `episode:${s.id}/${e.id}`)),
  ...channels.map((c) => `channel:${c.id}`),
])
const SAMPLE_COLLECTIONS = new Set(['c-rainy', 'c-night', 'c-family'])

/** Discard only exact references owned by the authored demonstration catalogue. */
export function isFictionalRef(ref: string): boolean {
  return fictionalRefs.has(ref)
}

export function realLibrary(old: Library): Library {
  const keep = (r: string) => !isFictionalRef(r)
  return {
    ...old,
    favourites: old.favourites.filter(keep),
    watchlist: old.watchlist.filter(keep),
    watched: old.watched.filter(keep),
    progress: Object.fromEntries(Object.entries(old.progress).filter(([r]) => keep(r))),
    history: old.history.filter((h) => keep(h.ref)),
    collections: old.collections
      .map((c) => ({ ...c, items: c.items.filter(keep) }))
      .filter((c) => !(SAMPLE_COLLECTIONS.has(c.id) && c.items.length === 0)),
    // A reminder id is `<channel id>@<start>`.
    reminders: old.reminders.filter((id) => !fictionalChannels.has(id.split('@')[0] ?? '')),
    // Search strings have no provenance, so removing demo-looking terms can erase a real query.
    recentSearches: old.recentSearches,
  }
}
