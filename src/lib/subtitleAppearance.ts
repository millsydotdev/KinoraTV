import { DEFAULT_SUBTITLE_STYLES } from './subtitles'

export type SubtitleAppearance = { color: string; backgroundOpacity: number }
export const DEFAULT_SUBTITLE_APPEARANCE: SubtitleAppearance = {
  color: DEFAULT_SUBTITLE_STYLES.color,
  backgroundOpacity: DEFAULT_SUBTITLE_STYLES.backgroundOpacity,
}
export const SUBTITLE_APPEARANCE_PREFIX = 'kinora.subtitle_appearance.v2.'
const LEGACY_COLOR = 'kinora.sub_color.v1'
const LEGACY_OPACITY = 'kinora.sub_bg_opacity.v1'
const validOwner = (id: string) => /^[a-zA-Z0-9_-]{1,80}$/.test(id)
const validColor = (value: unknown): value is string => typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
const validOpacity = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
// Portable/encrypted archives share one explicit, canonical v2 envelope.
// No legacy or implicit default value qualifies as archived ownership.
export type SubtitleAppearanceDocument = SubtitleAppearance & {version:2}
export function parseSubtitleAppearanceDocument(value: unknown): SubtitleAppearanceDocument | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string,unknown>
  if (Object.keys(row).length !== 3 || row.version !== 2 || !validColor(row.color) || !validOpacity(row.backgroundOpacity)) return null
  return {version:2,color:row.color.toLowerCase(),backgroundOpacity:row.backgroundOpacity}
}
export function subtitleAppearanceKey(profileId: string): string {
  return SUBTITLE_APPEARANCE_PREFIX + profileId
}
export type SubtitleAppearanceRead =
  | { status: 'ready'; value: SubtitleAppearance; raw: string | null; legacyPresent: boolean }
  | { status: 'unavailable' }

export function readSubtitleAppearance(storage: Pick<Storage,'getItem'>, profileId: string): SubtitleAppearanceRead {
  if (!validOwner(profileId)) return { status:'unavailable' }
  try {
    const raw = storage.getItem(subtitleAppearanceKey(profileId))
    if (raw !== null) {
      const parsed = JSON.parse(raw)
      if (!parsed || Array.isArray(parsed) || parsed.version !== 2 ||
        !validColor(parsed.color) || !validOpacity(parsed.backgroundOpacity)) return {status:'unavailable'}
      return {status:'ready',value:{color:parsed.color.toLowerCase(),backgroundOpacity:parsed.backgroundOpacity},raw,legacyPresent:false}
    }
    // Old values were global and could have been written by any profile.
    // Retain their bytes without inferring an owner or applying their values.
    const legacyPresent = storage.getItem(LEGACY_COLOR) !== null || storage.getItem(LEGACY_OPACITY) !== null
    return {status:'ready',value:DEFAULT_SUBTITLE_APPEARANCE,raw,legacyPresent}
  } catch { return {status:'unavailable'} }
}
export function sameSubtitleAppearance(a: SubtitleAppearance, b: SubtitleAppearance): boolean {
  return a.color === b.color && a.backgroundOpacity === b.backgroundOpacity
}
export function writeSubtitleAppearance(
  storage: Pick<Storage,'getItem'|'setItem'|'removeItem'>, profileId: string, expected: SubtitleAppearanceRead,
  value: SubtitleAppearance, ownerCurrent: () => boolean,
): SubtitleAppearanceRead {
  if (!validOwner(profileId) || expected.status !== 'ready' || !validColor(value.color) || !validOpacity(value.backgroundOpacity)) return {status:'unavailable'}
  try {
    if (!ownerCurrent()) return {status:'unavailable'}
    const fresh = readSubtitleAppearance(storage,profileId)
    if (fresh.status !== 'ready' || fresh.raw !== expected.raw || !ownerCurrent()) return {status:'unavailable'}
    const next = {color:value.color.toLowerCase(),backgroundOpacity:value.backgroundOpacity}
    // Selecting even the neutral defaults explicitly creates an owned v2
    // receipt; never treat the unowned historical values as confirmation.
    if (fresh.raw!==null && sameSubtitleAppearance(fresh.value,next)) return fresh
    const base = fresh.raw === null ? {} : JSON.parse(fresh.raw)
    const raw = JSON.stringify({...base,version:2,...next})
    const key = subtitleAppearanceKey(profileId)
    try {
      storage.setItem(key,raw)
      if (!ownerCurrent() || storage.getItem(key) !== raw) return {status:'unavailable'}
    } catch {
      // Storage can throw after changing bytes. Roll back only our exact
      // attempted value while current ownership is still admitted. If any
      // evidence is unreadable or another writer won, leave it untouched.
      try {
        if(ownerCurrent() && storage.getItem(key)===raw && ownerCurrent()){
          if(fresh.raw===null)storage.removeItem(key)
          else storage.setItem(key,fresh.raw)
          if(!ownerCurrent() || storage.getItem(key)!==fresh.raw)return {status:'unavailable'}
        }
      }catch{/* Outcome remains unconfirmed. */}
      return {status:'unavailable'}
    }
    return {status:'ready',value:next,raw,legacyPresent:false}
  } catch { return {status:'unavailable'} }
}

export const subtitleAppearanceStorageEvent = 'kinora:subtitle-appearance-receipt'
export function isSubtitleAppearanceStorageKey(key: string | null, profileId: string): boolean {
  return key === null || key === subtitleAppearanceKey(profileId) || key === LEGACY_COLOR || key === LEGACY_OPACITY
}
