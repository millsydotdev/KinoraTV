type NavigationKind = 'POP' | 'PUSH' | 'REPLACE'

export type OwnedHistory = { scope: string; low: number; high: number; index: number }
export type RouterEntry = { index: number; scope: string | null }

export const HISTORY_STATE_KEY = 'kinoraNavigationOwner'
export const HISTORY_SESSION_KEY = 'kinora.navigation-owner.v1'

export function routerEntry(state: unknown, locationKey: string): RouterEntry | null {
  if (typeof state !== 'object' || state === null) return null
  const raw = state as Record<string, unknown>
  if (typeof raw.idx !== 'number' || !Number.isSafeInteger(raw.idx) || raw.idx < 0) return null
  if ((raw.key ?? 'default') !== locationKey) return null
  return { index: raw.idx, scope: typeof raw[HISTORY_STATE_KEY] === 'string' ? raw[HISTORY_STATE_KEY] : null }
}

export function readOwnedHistory(raw: unknown): OwnedHistory | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Partial<OwnedHistory>
  if (typeof value.scope !== 'string' || !value.scope) return null
  const valid = (item: unknown): item is number => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0
  if (!valid(value.low) || !valid(value.high) || !valid(value.index) || value.index < value.low || value.index > value.high) return null
  return { scope: value.scope, low: value.low, high: value.high, index: value.index }
}

export function advanceOwnedHistory(
  previous: OwnedHistory | null,
  entry: RouterEntry,
  kind: NavigationKind,
  newScope: () => string,
): OwnedHistory {
  if (previous) {
    // Only trust POP (or a reload) when this exact history entry belongs to our session.
    if (entry.scope === previous.scope && entry.index >= previous.low && entry.index <= previous.high) {
      return { ...previous, index: entry.index }
    }
    if (kind === 'PUSH' && entry.index === previous.index + 1) {
      return { ...previous, index: entry.index, high: entry.index } // a new push discards former forward entries
    }
    if (kind === 'REPLACE' && entry.index === previous.index) return previous
  }
  return { scope: newScope(), low: entry.index, high: entry.index, index: entry.index }
}
