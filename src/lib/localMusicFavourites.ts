import type { PersonalResourceItem } from '../data/personalLibrary'
import { musicCatalogueId } from './mediaServer/musicCatalogue'

const LOCAL_FAVOURITE_PREFIX = 'local-music-favourite:'
const SERVER_FAVOURITE_PREFIX = 'server-music-favourite:'
const SCANNER_TRACK_ID = /^la_[0-9]{1,20}$/

/** A local-only personal shelf reference, never a resource, file path or playback address. */
export function localMusicFavouriteRef(trackId: string): string | null {
  return SCANNER_TRACK_ID.test(trackId) ? LOCAL_FAVOURITE_PREFIX + trackId : null
}

export function localMusicFavouriteTrackId(ref: string): string | null {
  if (!ref.startsWith(LOCAL_FAVOURITE_PREFIX)) return null
  const trackId = ref.slice(LOCAL_FAVOURITE_PREFIX.length)
  return SCANNER_TRACK_ID.test(trackId) ? trackId : null
}

export function localMusicFavouriteIds(items: Record<string, PersonalResourceItem>): ReadonlySet<string> {
  const trackIds = new Set<string>()
  for (const [ref, item] of Object.entries(items)) {
    const trackId = localMusicFavouriteTrackId(ref)
    if (trackId && item?.resourceId === ref && item.isFavourite === true) trackIds.add(trackId)
  }
  return trackIds
}

export function parseServerMusicTrackId(trackId: string): { serverId: string; libraryId: string; id: string } | null {
  if (!trackId.startsWith('ms:')) return null
  const parts = trackId.slice(3).split(':')
  if (parts.length !== 3) return null
  const [serverId, libraryId, id] = parts
  if (!musicCatalogueId(serverId) || !musicCatalogueId(libraryId) || !musicCatalogueId(id)) return null
  return { serverId, libraryId, id }
}

/** A credential-free media-server music favourite shelf reference. */
export function serverMusicFavouriteRef(trackId: string): string | null {
  return parseServerMusicTrackId(trackId) ? SERVER_FAVOURITE_PREFIX + trackId : null
}

export function serverMusicFavouriteTrackId(ref: string): string | null {
  if (!ref.startsWith(SERVER_FAVOURITE_PREFIX)) return null
  const trackId = ref.slice(SERVER_FAVOURITE_PREFIX.length)
  return parseServerMusicTrackId(trackId) ? trackId : null
}

export function serverMusicFavouriteIds(items: Record<string, PersonalResourceItem>): ReadonlySet<string> {
  const trackIds = new Set<string>()
  for (const [ref, item] of Object.entries(items)) {
    const trackId = serverMusicFavouriteTrackId(ref)
    if (trackId && item?.resourceId === ref && item.isFavourite === true) trackIds.add(trackId)
  }
  return trackIds
}
