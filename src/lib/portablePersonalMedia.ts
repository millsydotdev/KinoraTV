import type { PersonalResourceItem } from '../data/personalLibrary'
import { localMusicFavouriteTrackId, serverMusicFavouriteTrackId } from './localMusicFavourites'

type ItemMap = Record<string, PersonalResourceItem>

/** Only source-free identity and saved state belong in the ordinary Settings export. */
export function portablePersonalMediaItems(
  items: ItemMap,
  sourceIds: ReadonlySet<string>,
  knownDiscoveryIds: ReadonlySet<string>,
): ItemMap {
  return Object.fromEntries(Object.entries(items).flatMap(([id, item]) => {
    if (!item || item.resourceId !== id || !Number.isFinite(item.addedAt) ||
        typeof item.isFavourite !== 'boolean' || sourceIds.has(id) ||
        (!knownDiscoveryIds.has(id) && !localMusicFavouriteTrackId(id) && !serverMusicFavouriteTrackId(id))) return []
    return [[id, { resourceId: id, addedAt: item.addedAt, isFavourite: item.isFavourite }] as const]
  }))
}

/** Restore the safe saved bits without overwriting this profile's source settings or notes. */
export function mergePortablePersonalMediaItems(current: ItemMap, imported: ItemMap): ItemMap {
  return {
    ...current,
    ...Object.fromEntries(Object.entries(imported).map(([id, item]) => {
      const existing = Object.hasOwn(current, id) ? current[id] : undefined
      return [id, existing ? { ...existing, isFavourite: item.isFavourite } : item] as const
    })),
  }
}
