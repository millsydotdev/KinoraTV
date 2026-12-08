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

export function loadReaderPreferences(profileId: string): ReaderPreferences {
  let scoped: ReaderPreferences | null = null
  try {
    scoped = parsePreferences(localStorage.getItem(profileKey(profileId)))
  } catch {}
  if (scoped) return scoped
  if (profileId !== 'default') return DEFAULT_READER_PREFERENCES

  let legacyRaw: string | null = null
  try { legacyRaw = localStorage.getItem(LEGACY_KEY) } catch {}
  const legacy = parsePreferences(legacyRaw)
  if (!legacy || !legacyRaw) return DEFAULT_READER_PREFERENCES
  try {
    const key = profileKey(profileId)
    const serialized = JSON.stringify(legacy)
    localStorage.setItem(key, serialized)
    if (localStorage.getItem(key) === serialized) localStorage.removeItem(LEGACY_KEY)
  } catch {}
  return legacy
}

export function saveReaderPreferences(profileId: string, preferences: ReaderPreferences): boolean {
  try {
    localStorage.setItem(profileKey(profileId), JSON.stringify(preferences))
    return true
  } catch {
    return false
  }
}
