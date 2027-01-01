import type { AudioTrackState } from '../state/mediaLibrary'

export const MAX_MUSIC_HISTORY = 50

export interface MusicHistoryEntry {
  track: AudioTrackState
  playedAt: number
  playCount: number
}

export const musicHistoryStorageKey = (profileId: string) => `kinora.music_history.v1.${profileId}`

// Music history is optional browser persistence. It must not make importing or
// server-rendering a screen depend on the browser Storage global being present.
// Access is also inside the try block because privacy modes may throw while
// resolving the browser's localStorage getter.
export function getMusicHistoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    // Process globals can exist in newer Node versions. Only a browser window
    // is an authority for profile-scoped history; never consult Node's global.
    if (typeof window === 'undefined') return null
    const storage = window.localStorage
    return storage ?? null
  } catch {
    return null
  }
}

const CREDENTIAL_QUERY = /(?:^|[?&])(?:api_?key|x-plex-token|x-emby-token|x-mediabrowser-token|token|access_token|authorization|auth|password|secret)=/i

export function isPersistableMusicHistoryTrack(track: unknown): track is AudioTrackState {
  if (!track || typeof track !== 'object' || Array.isArray(track)) return false
  const candidate = track as Partial<AudioTrackState>
  if (
    candidate.mediaType !== 'music' ||
    candidate.podcastPreview === true ||
    typeof candidate.id !== 'string' || !candidate.id.trim() ||
    typeof candidate.name !== 'string' || !candidate.name.trim() ||
    typeof candidate.provider !== 'string' ||
    typeof candidate.streamUrl !== 'string' || !candidate.streamUrl.trim()
  ) {
    return false
  }
  const url = candidate.streamUrl
  if (CREDENTIAL_QUERY.test(url)) return false
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url)
      if (parsed.username || parsed.password) return false
    } catch {
      return false
    }
  }
  return true
}

export function sanitizeMusicHistoryTrack(track: AudioTrackState): AudioTrackState {
  return {
    id: track.id,
    name: track.name,
    provider: track.provider,
    streamUrl: track.streamUrl,
    mediaType: 'music',
    ...(typeof track.collectionTitle === 'string' && track.collectionTitle ? { collectionTitle: track.collectionTitle } : {}),
    ...(typeof track.artworkUrl === 'string' && track.artworkUrl && !CREDENTIAL_QUERY.test(track.artworkUrl)
      ? { artworkUrl: track.artworkUrl }
      : {}),
    ...(typeof track.accentHue === 'number' && Number.isFinite(track.accentHue) ? { accentHue: track.accentHue } : {}),
  }
}

export function readMusicHistory(
  storage: Pick<Storage, 'getItem'> | null,
  profileId: string,
): { raw: string | null; entries: MusicHistoryEntry[]; unavailable: boolean } {
  // On the server there is no browser history to read. Treat that as an empty
  // initial projection; browser reads keep their existing validation behavior.
  if (!storage) return { raw: null, entries: [], unavailable: typeof window !== 'undefined' }
  try {
    const raw = storage.getItem(musicHistoryStorageKey(profileId))
    if (raw === null) return { raw: null, entries: [], unavailable: false }
    if (raw.length > 512_000) return { raw, entries: [], unavailable: true }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { raw, entries: [], unavailable: true }
    const entries: MusicHistoryEntry[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { raw, entries: [], unavailable: true }
      }
      const row = item as Partial<MusicHistoryEntry>
      if (
        !isPersistableMusicHistoryTrack(row.track) ||
        typeof row.playedAt !== 'number' || !Number.isFinite(row.playedAt) || row.playedAt <= 0 ||
        typeof row.playCount !== 'number' || !Number.isSafeInteger(row.playCount) || row.playCount < 1
      ) {
        return { raw, entries: [], unavailable: true }
      }
      entries.push({
        track: sanitizeMusicHistoryTrack(row.track),
        playedAt: row.playedAt,
        playCount: row.playCount,
      })
    }
    return { raw, entries: entries.slice(0, MAX_MUSIC_HISTORY), unavailable: false }
  } catch {
    return { raw: null, entries: [], unavailable: true }
  }
}

export function recordMusicHistoryEntry(
  current: readonly MusicHistoryEntry[],
  track: AudioTrackState,
  playedAt: number,
): MusicHistoryEntry[] {
  if (!isPersistableMusicHistoryTrack(track) || !Number.isFinite(playedAt) || playedAt <= 0) {
    return [...current]
  }
  const clean = sanitizeMusicHistoryTrack(track)
  const existing = current.find((entry) => entry.track.id === clean.id && entry.track.streamUrl === clean.streamUrl)
  const rest = current.filter((entry) => !(entry.track.id === clean.id && entry.track.streamUrl === clean.streamUrl))
  return [
    {
      track: clean,
      playedAt,
      playCount: (existing?.playCount ?? 0) + 1,
    },
    ...rest,
  ].slice(0, MAX_MUSIC_HISTORY)
}

export function writeMusicHistory(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  profileId: string,
  entries: readonly MusicHistoryEntry[],
): boolean {
  if (!storage) return false
  try {
    const key = musicHistoryStorageKey(profileId)
    const raw = JSON.stringify(entries.slice(0, MAX_MUSIC_HISTORY))
    storage.setItem(key, raw)
    return storage.getItem(key) === raw
  } catch {
    return false
  }
}
