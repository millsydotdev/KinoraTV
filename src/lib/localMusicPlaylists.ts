export const MAX_LOCAL_PLAYLISTS = 50
export const MAX_PLAYLIST_TRACKS = 500
export const MAX_PLAYLIST_NAME = 80

export interface LocalMusicPlaylist {
  id: string
  name: string
  trackIds: string[]
}

const TRACK_ID = /^la_[A-Za-z0-9]{1,32}$/
const LIST_ID = /^lp_[A-Za-z0-9-]{1,64}$/
export const localMusicPlaylistStorageKey = (profileId: string) => `kinora.local_music_playlists.v1.${profileId}`

export function playlistName(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_PLAYLIST_NAME)
}

export function readLocalMusicPlaylists(storage: Pick<Storage, 'getItem'>, profileId: string): LocalMusicPlaylist[] {
  const raw = storage.getItem(localMusicPlaylistStorageKey(profileId))
  return raw === null ? [] : parseLocalMusicPlaylists(JSON.parse(raw))
}

export function parseLocalMusicPlaylists(data: unknown): LocalMusicPlaylist[] {
  if (!Array.isArray(data) || data.length > MAX_LOCAL_PLAYLISTS) throw new Error('Invalid local playlists')
  const seen = new Set<string>()
  return data.map((item: Partial<LocalMusicPlaylist> | null) => {
    if (!item || typeof item.id !== 'string' || !LIST_ID.test(item.id) || seen.has(item.id) ||
        typeof item.name !== 'string' || !playlistName(item.name) ||
        !Array.isArray(item.trackIds) || item.trackIds.length > MAX_PLAYLIST_TRACKS ||
        item.trackIds.some((id) => typeof id !== 'string' || !TRACK_ID.test(id))) {
      throw new Error('Invalid local playlist')
    }
    seen.add(item.id)
    return { id: item.id, name: playlistName(item.name), trackIds: [...new Set(item.trackIds)] }
  })
}

export function writeLocalMusicPlaylists(storage: Pick<Storage, 'setItem'>, profileId: string, lists: LocalMusicPlaylist[]) {
  storage.setItem(localMusicPlaylistStorageKey(profileId), JSON.stringify(lists))
}

export function mergeLocalMusicPlaylists(current: readonly LocalMusicPlaylist[], incoming: readonly LocalMusicPlaylist[]) {
  const merged = new Map(current.map((playlist) => [playlist.id, playlist]))
  for (const playlist of incoming) merged.set(playlist.id, playlist)
  if (merged.size > MAX_LOCAL_PLAYLISTS) throw new Error('Restoring these local music playlists would exceed the playlist limit.')
  return [...merged.values()]
}

export function reorderPlaylistTracks(ids: readonly string[], index: number, direction: -1 | 1) {
  const next = [...ids]
  const to = index + direction
  if (index >= 0 && index < next.length && to >= 0 && to < next.length) {
    const moved = next[index]
    const target = next[to]
    if (moved !== undefined && target !== undefined) {
      next[index] = target
      next[to] = moved
    }
  }
  return next
}
