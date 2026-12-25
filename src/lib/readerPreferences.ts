export type ReaderPreferences = {
  theme: 'dark' | 'sepia' | 'black' | 'light'
  fontFamily: 'serif' | 'sans' | 'mono'
  fontSize: number
  lineHeight: number
  measure: 'narrow' | 'standard' | 'wide'
  margins: 'compact' | 'comfortable' | 'wide'
  readingMode: 'paged' | 'continuous'
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  theme: 'dark',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.75,
  measure: 'standard',
  margins: 'comfortable',
  readingMode: 'paged',
}

const LEGACY_KEY = 'kinora.reader_prefs.v1'
const profileKey = (profileId: string) => `${LEGACY_KEY}.${profileId}`

function parsePreferences(raw: string | null): ReaderPreferences | null {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as Partial<ReaderPreferences>
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null
    return {
      theme: saved.theme === 'dark' || saved.theme === 'sepia' || saved.theme === 'black' || saved.theme === 'light'
        ? saved.theme : DEFAULT_READER_PREFERENCES.theme,
      fontFamily: saved.fontFamily === 'serif' || saved.fontFamily === 'sans' || saved.fontFamily === 'mono'
        ? saved.fontFamily : DEFAULT_READER_PREFERENCES.fontFamily,
      fontSize: typeof saved.fontSize === 'number' && saved.fontSize >= 12 && saved.fontSize <= 32
        ? saved.fontSize : DEFAULT_READER_PREFERENCES.fontSize,
      lineHeight: typeof saved.lineHeight === 'number' && saved.lineHeight >= 1.2 && saved.lineHeight <= 2.4
        ? saved.lineHeight : DEFAULT_READER_PREFERENCES.lineHeight,
      measure: saved.measure === 'narrow' || saved.measure === 'standard' || saved.measure === 'wide'
        ? saved.measure : DEFAULT_READER_PREFERENCES.measure,
      margins: saved.margins === 'compact' || saved.margins === 'comfortable' || saved.margins === 'wide'
        ? saved.margins : DEFAULT_READER_PREFERENCES.margins,
      readingMode: saved.readingMode === 'paged' || saved.readingMode === 'continuous'
        ? saved.readingMode : DEFAULT_READER_PREFERENCES.readingMode,
    }
  } catch {
    return null
  }
}

export type ReaderPreferencesRead =
  | { status: 'ready'; value: ReaderPreferences; raw: string | null; legacyRaw: string | null }
  | { status: 'unavailable' }

const unavailable: ReaderPreferencesRead = { status: 'unavailable' }
type ReaderStorage = Pick<Storage, 'getItem' | 'setItem'>
const validOwner = (profileId: string) => /^[a-zA-Z0-9_-]{1,80}$/.test(profileId)

// Reading is not permission to repair or replace malformed owner data.
// Valid partial historical documents retain their existing default semantics.
export function readReaderPreferences(storage: Pick<Storage, 'getItem'>, profileId: string): ReaderPreferencesRead {
  if (!validOwner(profileId)) return unavailable
  try {
    const raw = storage.getItem(profileKey(profileId))
    if (raw !== null) {
      const value = parsePreferences(raw)
      return value ? { status: 'ready', value, raw, legacyRaw: null } : unavailable
    }
    const legacyRaw = profileId === 'default' ? storage.getItem(LEGACY_KEY) : null
    if (legacyRaw !== null) {
      const value = parsePreferences(legacyRaw)
      return value ? { status: 'ready', value, raw: null, legacyRaw } : unavailable
    }
    return { status: 'ready', value: { ...DEFAULT_READER_PREFERENCES }, raw: null, legacyRaw: null }
  } catch { return unavailable }
}

export function writeReaderPreferences(storage: ReaderStorage, profileId: string, expected: ReaderPreferencesRead,
  value: ReaderPreferences, ownerCurrent: () => boolean): ReaderPreferencesRead {
  if (!validOwner(profileId) || expected.status !== 'ready') return unavailable
  try {
    const parsed = parsePreferences(JSON.stringify(value))
    if (!parsed || Object.keys(parsed).some(key => parsed[key as keyof ReaderPreferences] !== value[key as keyof ReaderPreferences])) return unavailable
    if (!ownerCurrent()) return unavailable
    const fresh = readReaderPreferences(storage, profileId)
    if (fresh.status !== 'ready' || fresh.raw !== expected.raw || fresh.legacyRaw !== expected.legacyRaw || !ownerCurrent()) return unavailable
    // Explicitly update owned, understood settings without destroying other
    // fields in a valid historical document.
    const raw = JSON.stringify({ ...JSON.parse(fresh.raw ?? fresh.legacyRaw ?? '{}'), ...value })
    const key = profileKey(profileId)
    // Selecting an appearance without a scoped receipt creates one only on
    // explicit action; no mount-time migration or default save is necessary.
    if (fresh.raw === raw) return fresh
    try {
      storage.setItem(key, raw)
      if (!ownerCurrent() || storage.getItem(key) !== raw || !ownerCurrent()) return unavailable
    } catch {
      // A failed/uncertain write is not permission to roll back. Another
      // window may have written since our read; localStorage has no CAS.
      // Leave all observed bytes alone and require explicit owner reload.
      return unavailable
    }
    // Legacy data is retained. A scoped checked write establishes its own
    // authority; non-cooperating windows prevent safe compare-and-remove.
    return ownerCurrent() && storage.getItem(key) === raw && ownerCurrent()
      ? { status: 'ready', value: parsed, raw, legacyRaw: null } : unavailable
  } catch { return unavailable }
}
