export type PreferenceRecord = Record<string, unknown> & { version: 1 }
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>
export type PreferenceResult =
  | { status: 'confirmed'; record: PreferenceRecord; serialized: string }
  | { status: 'refused' }
  | { status: 'unconfirmed' }

export function isPreferenceRecord(value: unknown): value is PreferenceRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.hasOwn(value, 'version') && (value as { version?: unknown }).version === 1
}

const writers = new WeakMap<object, Set<string>>()
type Options = {
  fallback: PreferenceRecord
  knownPresent: boolean
  admitted: () => boolean
  sideCurrent: () => boolean
  validate: (record: PreferenceRecord) => boolean
  update: (record: PreferenceRecord, prior: string | null) => PreferenceRecord
}

/** Cooperative, synchronous per-storage/key authority inside this JS realm.
 * Web Storage has no cross-window compare-and-swap. Verify immediately before
 * and after the single write; never issue a rollback write after uncertainty.
 * A possibly durable or competing write is fenced until explicit fresh load. */
export function transactUserPreferences(storage: StoragePort, key: string, options: Options): PreferenceResult {
  let busy = writers.get(storage)
  if (!busy) { busy = new Set<string>(); writers.set(storage, busy) }
  if (busy.has(key)) return { status: 'refused' }
  busy.add(key)
  let previous: string | null = null
  let attempted: string | undefined
  try {
    if (!options.admitted()) return { status: 'refused' }
    previous = storage.getItem(key)
    if (previous === null && options.knownPresent) return { status: 'unconfirmed' }
    const current: unknown = previous === null ? options.fallback : JSON.parse(previous)
    if (!isPreferenceRecord(current) || !options.validate(current)) return { status: 'refused' }
    const next = options.update(current, previous)
    if (!isPreferenceRecord(next) || !options.validate(next)) return { status: 'refused' }
    const serialized = JSON.stringify(next)
    const record: unknown = JSON.parse(serialized)
    if (!isPreferenceRecord(record) || !options.validate(record)) return { status: 'refused' }
    if (!options.admitted() || !options.sideCurrent() || storage.getItem(key) !== previous || !options.admitted()) {
      return { status: 'refused' }
    }
    if (serialized !== previous) {
      attempted = serialized
      storage.setItem(key, serialized)
    }
    if (storage.getItem(key) !== serialized || !options.sideCurrent() || !options.admitted()) {
      throw new Error('Preference write outcome not confirmed')
    }
    return { status: 'confirmed', record, serialized }
  } catch {
    // No write before an invalid, unreadable, stale or refused admission.
    if (attempted === undefined) return { status: 'refused' }
    // Read-only classification. Never roll back even apparently matching
    // attempt bytes: another window could write between compare and setItem.
    try {
      return { status: storage.getItem(key) === previous ? 'refused' : 'unconfirmed' }
    } catch {
      return { status: 'unconfirmed' }
    }
  } finally {
    busy.delete(key)
  }
}
