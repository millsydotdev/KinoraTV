import { MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_NAME, MAX_PLAYLIST_TRACKS, playlistName } from '../localMusicPlaylists'
import type { MediaServerMusicCatalogue, MediaServerMusicTrack } from './musicCatalogue'
import type { MediaServerType } from './types'

export interface ServerMusicTrackRef {
  serverType: MediaServerType
  serverId: string
  libraryId: string
  trackId: string
}
export interface ServerMusicPlaylist {
  id: string
  name: string
  tracks: ServerMusicTrackRef[]
}
export interface ServerMusicPlaylistSnapshot {
  raw: string | null
  lists: ServerMusicPlaylist[]
}
export type ServerMusicPlaylistSave =
  | { status: 'saved'; snapshot: ServerMusicPlaylistSnapshot }
  | { status: 'stale' | 'storage' | 'retired' | 'invalid' | 'unconfirmed' }

const LIST_ID = /^smp_[A-Za-z0-9-]{1,64}$/
const TYPES = new Set<MediaServerType>(['jellyfin', 'emby', 'plex'])
const validId = (value: unknown): value is string => typeof value === 'string' &&
  /^[A-Za-z0-9._-]{1,256}$/.test(value) && value !== '.' && value !== '..'
export const serverMusicPlaylistStorageKey = (profileId: string) => `kinora.server_music_playlists.v1.${profileId}`

function trackRef(value: unknown): value is ServerMusicTrackRef {
  if (!value || typeof value !== 'object') return false
  const ref = value as Partial<ServerMusicTrackRef>
  return typeof ref.serverType === 'string' && TYPES.has(ref.serverType as MediaServerType) &&
    validId(ref.serverId) && validId(ref.libraryId) && validId(ref.trackId)
}

export function parseServerMusicPlaylists(value: unknown): ServerMusicPlaylist[] {
  if (!Array.isArray(value) || value.length > MAX_LOCAL_PLAYLISTS) throw Error('Invalid server music playlists.')
  const lists = new Set<string>()
  return value.map((item: Partial<ServerMusicPlaylist> | null) => {
    if (!item || typeof item.id !== 'string' || !LIST_ID.test(item.id) || lists.has(item.id) ||
      typeof item.name !== 'string' || !playlistName(item.name) || item.name.length > MAX_PLAYLIST_NAME ||
      !Array.isArray(item.tracks) || item.tracks.length > MAX_PLAYLIST_TRACKS || item.tracks.some((ref) => !trackRef(ref))) {
      throw Error('Invalid server music playlist.')
    }
    const seen = new Set<string>()
    const tracks = item.tracks.map((ref) => ({
      serverType: ref.serverType, serverId: ref.serverId, libraryId: ref.libraryId, trackId: ref.trackId,
    }))
    if (tracks.some((ref) => {
      const key = JSON.stringify([ref.serverType, ref.serverId, ref.libraryId, ref.trackId])
      if (seen.has(key)) return true
      seen.add(key)
      return false
    })) throw Error('Invalid server music playlist.')
    lists.add(item.id)
    return { id: item.id, name: playlistName(item.name), tracks }
  })
}

export function readServerMusicPlaylistSnapshot(
  storage: Pick<Storage, 'getItem'>, profileId: string,
): ServerMusicPlaylistSnapshot {
  const raw = storage.getItem(serverMusicPlaylistStorageKey(profileId))
  if (raw === null) return { raw, lists: [] }
  if (raw.length > 1_000_000) throw Error('Invalid server music playlists.')
  const data = JSON.parse(raw) as { version?: unknown; lists?: unknown } | null
  if (data?.version !== 1) throw Error('Invalid server music playlists.')
  return { raw, lists: parseServerMusicPlaylists(data.lists) }
}

/** Device-local checked write; the exact profile key and previous bytes must still match. */
export function saveServerMusicPlaylistSnapshot(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  profileId: string,
  expected: ServerMusicPlaylistSnapshot,
  lists: ServerMusicPlaylist[],
  current: () => boolean,
): ServerMusicPlaylistSave {
  let attempted = false
  try {
    if (!current()) return { status: 'retired' }
    if (storage.getItem(serverMusicPlaylistStorageKey(profileId)) !== expected.raw) return { status: 'stale' }
    const canonical = parseServerMusicPlaylists(lists)
    const raw = JSON.stringify({ version: 1, lists: canonical })
    if (raw.length > 1_000_000) return { status: 'invalid' }
    if (!current() || storage.getItem(serverMusicPlaylistStorageKey(profileId)) !== expected.raw) return { status: 'stale' }
    attempted = true
    storage.setItem(serverMusicPlaylistStorageKey(profileId), raw)
    if (!current() || storage.getItem(serverMusicPlaylistStorageKey(profileId)) !== raw) return { status: 'unconfirmed' }
    return { status: 'saved', snapshot: { raw, lists: canonical } }
  } catch {
    return { status: attempted ? 'unconfirmed' : 'storage' }
  }
}

export function sameServerMusicTrackRef(a: ServerMusicTrackRef, b: ServerMusicTrackRef): boolean {
  return a.serverType === b.serverType && a.serverId === b.serverId && a.libraryId === b.libraryId && a.trackId === b.trackId
}

/** Resolve only exact typed refs from one current catalogue and preserve the saved order. */
export function resolveServerMusicPlaylist(
  playlist: Pick<ServerMusicPlaylist, 'tracks'>,
  catalogue: MediaServerMusicCatalogue,
): { savedCount: number; tracks: MediaServerMusicTrack[] } {
  const byId = new Map<string, MediaServerMusicTrack[]>()
  for (const track of catalogue.tracks) {
    const matches = byId.get(track.id)
    if (matches) matches.push(track)
    else byId.set(track.id, [track])
  }
  const tracks = playlist.tracks.flatMap((ref) => {
    if (ref.serverType !== catalogue.serverType || ref.serverId !== catalogue.serverId || ref.libraryId !== catalogue.libraryId) return []
    const matches = byId.get(ref.trackId)
    return matches?.length === 1 ? matches : []
  })
  return { savedCount: playlist.tracks.length, tracks }
}
