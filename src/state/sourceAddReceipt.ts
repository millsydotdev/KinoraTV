import type { SavedState } from '../lib/native'

/** Strip receipt-only metadata, retaining the complete typed source document. */
export const sourceDocument = (state: SavedState): SavedState => ({
  sources: state.sources, guides: state.guides, mappings: state.mappings,
  xtreamSources: state.xtreamSources ?? [],
})

// Exact structural comparison: no lossy hash or property-order assumption.
// Arrays retain their order, and undefined optional fields equal omitted fields.
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => sameValue(value, b[i]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = Object.entries(a).filter(([, value]) => value !== undefined)
  const right = Object.entries(b).filter(([, value]) => value !== undefined)
  return left.length === right.length && left.every(([key, value]) => Object.prototype.hasOwnProperty.call(b, key) && sameValue(value, (b as Record<string, unknown>)[key]))
}

export const sameSourceDocument = (a: SavedState, b: SavedState): boolean => sameValue(sourceDocument(a), sourceDocument(b))

/**
 * The sole admitted projection difference is the app's documented startup
 * guide-coverage union. Every other source, provider, channel, mapping, guide
 * field and association remains exact. Never treat a missing unrelated row
 * or same ID as permission to overwrite its durable configuration.
 */
export function sourceAddPreimage(view: SavedState, observed: SavedState | null): SavedState | null {
  if (!observed) return null
  const exact=sourceDocument(observed)
  if (sameSourceDocument(view, exact)) return exact
  const ids=exact.sources.map(row=>row.id)
  if(!ids.length)return null
  const coverage:SavedState={...exact,guides:exact.guides.map(guide=>{
    const playlists=[...new Set([...guide.playlists,...ids])]
    return playlists.length===guide.playlists.length?guide:{...guide,playlists}
  })}
  return sameSourceDocument(view,coverage)?exact:null
}
