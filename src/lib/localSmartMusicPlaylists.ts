import type { LocalMusicTrack } from './native'
import { orderAlbumTracks } from './localMusicBrowse'
import { MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_TRACKS, playlistName } from './localMusicPlaylists'

export const MAX_SMART_MUSIC_RULE = 120
export type SmartMusicField = 'any' | 'title' | 'artist' | 'album'
export type SmartMusicSort = 'title' | 'album'
export type SmartMusicDraft = { name: string; field: SmartMusicField; query: string; sort: SmartMusicSort }
export type SmartMusicPlaylist = SmartMusicDraft & { id: string }
export type SmartMusicSnapshot = { raw: string | null; lists: SmartMusicPlaylist[] }
export type SmartMusicSave = { status: 'saved'; snapshot: SmartMusicSnapshot } | { status: 'stale' | 'storage' }
const TRACK_ID = /^la_[A-Za-z0-9]{1,32}$/
const LIST_ID = /^sp_[a-z0-9-]{1,64}$/
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
const normalize = (text: string) => text.normalize('NFC').trim().toLowerCase()
export const smartMusicStorageKey = (profileId: string) => 'kinora.local_music_smart_playlists.v1.' + profileId

export function smartMusicDraft(draft: SmartMusicDraft): SmartMusicDraft | null {
  const name = playlistName(draft.name)
  const query = draft.query.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name || !query || query.length > MAX_SMART_MUSIC_RULE ||
      !['any', 'title', 'artist', 'album'].includes(draft.field) ||
      !['title', 'album'].includes(draft.sort)) return null
  return { name, field: draft.field, query, sort: draft.sort }
}

function parseSmartMusic(raw: string | null): SmartMusicSnapshot {
  if (raw === null) return { raw, lists: [] }
  if (raw.length > 128_000) throw new Error('Invalid smart music playlists')
  const data = JSON.parse(raw) as { version?: unknown; lists?: unknown } | null
  if (data?.version !== 1 || !Array.isArray(data.lists) || data.lists.length > MAX_LOCAL_PLAYLISTS) {
    throw new Error('Invalid smart music playlists')
  }
  const seen = new Set<string>()
  const lists = data.lists.map((item: Partial<SmartMusicPlaylist> | null) => {
    if (!item || typeof item.id !== 'string' || !LIST_ID.test(item.id) || seen.has(item.id) ||
        typeof item.name !== 'string' || typeof item.query !== 'string' || !item.field || !item.sort) {
      throw new Error('Invalid smart music playlist')
    }
    const rule = smartMusicDraft({ name: item.name, field: item.field, query: item.query, sort: item.sort })
    if (!rule) throw new Error('Invalid smart music rule')
    seen.add(item.id)
    return { id: item.id, ...rule }
  })
  return { raw, lists }
}

export const readSmartMusic = (storage: Pick<Storage, 'getItem'>, profileId: string) =>
  parseSmartMusic(storage.getItem(smartMusicStorageKey(profileId)))

export function saveSmartMusic(
  storage: Pick<Storage, 'getItem' | 'setItem'>, profileId: string, expected: SmartMusicSnapshot, lists: SmartMusicPlaylist[],
): SmartMusicSave {
  try {
    if (readSmartMusic(storage, profileId).raw !== expected.raw) return { status: 'stale' }
    const snapshot = parseSmartMusic(JSON.stringify({ version: 1, lists }))
    storage.setItem(smartMusicStorageKey(profileId), snapshot.raw!)
    return { status: 'saved', snapshot }
  } catch {
    return { status: 'storage' }
  }
}

export function equalSmartMusic(a: SmartMusicDraft, b: SmartMusicDraft) {
  return a.name === b.name && a.field === b.field && a.query === b.query && a.sort === b.sort
}

export function resolveSmartMusic(
  rule: SmartMusicDraft,
  tracks: readonly LocalMusicTrack[],
  libraryIds: ReadonlySet<string>,
  localOrigin: string,
): { count: number; tracks: LocalMusicTrack[] } {
  const needle = normalize(rule.query)
  if (!needle) return { count: 0, tracks: [] }
  const byId = new Map<string, LocalMusicTrack | null>()
  for (const track of tracks) {
    if (TRACK_ID.test(track.id)) byId.set(track.id, byId.has(track.id) ? null : track)
  }
  const matches = [...byId.values()].filter((track): track is LocalMusicTrack =>
    !!track && libraryIds.has(track.libraryId) &&
    track.streamUrl === localOrigin + '/local/' + track.id + '/stream' &&
    (track.format === 'wav' || track.format === 'flac') &&
    (rule.field === 'any'
      ? [track.title, track.artist, track.album].some((value) => normalize(value ?? '').includes(needle))
      : normalize(track[rule.field] ?? '').includes(needle)),
  )
  if (rule.sort === 'title') {
    matches.sort((a, b) => compare(a.title, b.title) || a.id.localeCompare(b.id))
    return { count: matches.length, tracks: matches.slice(0, MAX_PLAYLIST_TRACKS) }
  }
  // Album tags can collide across folders. Keep exact currently owned releases together,
  // then reuse the same track order as Play album (including known discs when present).
  const groups = new Map<string, LocalMusicTrack[]>()
  for (const track of matches) {
    const key = JSON.stringify([normalize(track.artist ?? ''), normalize(track.album ?? ''), track.libraryId])
    const group = groups.get(key)
    if (group) group.push(track)
    else groups.set(key, [track])
  }
  const ordered = [...groups].sort(([a], [b]) => compare(a, b) || a.localeCompare(b))
    .flatMap(([, group]) => orderAlbumTracks(group.sort((a, b) => a.id.localeCompare(b.id))))
  return { count: matches.length, tracks: ordered.slice(0, MAX_PLAYLIST_TRACKS) }
}
