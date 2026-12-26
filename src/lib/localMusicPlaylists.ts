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

export type LocalMusicPlaylistSnapshot={raw:string|null;lists:LocalMusicPlaylist[]}
export type LocalMusicPlaylistSave={status:'saved';snapshot:LocalMusicPlaylistSnapshot}|{status:'stale'|'storage'|'unconfirmed'|'retired'}
export function readLocalMusicPlaylistSnapshot(storage:Pick<Storage,'getItem'>,profileId:string):LocalMusicPlaylistSnapshot{
  const raw=storage.getItem(localMusicPlaylistStorageKey(profileId))
  return {raw,lists:raw===null?[]:parseLocalMusicPlaylists(JSON.parse(raw))}
}
export function readLocalMusicPlaylists(storage: Pick<Storage, 'getItem'>, profileId: string): LocalMusicPlaylist[] {
  return readLocalMusicPlaylistSnapshot(storage,profileId).lists
}

/** Checked renderer write, not a cross-window CAS. Never rolls back foreign bytes. */
export function saveLocalMusicPlaylistSnapshot(storage:Pick<Storage,'getItem'|'setItem'>,profileId:string,expected:LocalMusicPlaylistSnapshot,lists:LocalMusicPlaylist[],current:()=>boolean,prewrite:()=>boolean=()=>true):LocalMusicPlaylistSave{
  const key=localMusicPlaylistStorageKey(profileId)
  let attempted=false
  try{
    if(!current())return {status:'retired'}
    const canonical=parseLocalMusicPlaylists(lists)
    const raw=JSON.stringify(canonical)
    if(storage.getItem(key)!==expected.raw)return {status:'stale'}
    if(!current())return {status:'retired'}
    if(storage.getItem(key)!==expected.raw)return {status:'stale'}
    if(!current()||!prewrite())return {status:'retired'}
    attempted=true
    storage.setItem(key,raw)
    if(storage.getItem(key)!==raw)return {status:'unconfirmed'}
    if(!current())return {status:'retired'}
    if(storage.getItem(key)!==raw)return {status:'unconfirmed'}
    if(!current())return {status:'retired'}
    return {status:'saved',snapshot:{raw,lists:canonical}}
  }catch{return {status:attempted?'unconfirmed':'storage'}}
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
