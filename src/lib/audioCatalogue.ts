import { hasDirectResourcePlayback } from '../data/provenance'
import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import type { AudioTrackState } from '../state/mediaLibrary'
import { isExternalItemKidSafe, isResourceKidSafe } from './kidsMode'

type AudioKind = 'music' | 'audiobook'
type SavedSource = Pick<PersonalResourceItem, 'enabled'> & { resource: MediaResource }

export interface AudioCatalogueItem {
  routeId: string
  track: AudioTrackState
  savedResource?: MediaResource
}

/** Entries come from recordings already saved by this profile, never catalogue/provider landing pages. */
export function audioCatalogue(queue: readonly AudioTrackState[], sources: readonly SavedSource[], kind: AudioKind, kidsMode: boolean): AudioCatalogueItem[] {
  const category = kind === 'music' ? 'music' : 'audiobooks'
  const entries = new Map<string, AudioCatalogueItem>()
  const disabled = new Set(sources.filter((item) => item.enabled === false).map((item) => item.resource.id))
  for (const track of queue) {
    if (track.mediaType !== kind || disabled.has(track.id) || (kidsMode && !isExternalItemKidSafe(track.name, null, track.provider))) continue
    entries.set(track.id, { routeId: track.id, track })
  }
  for (const { resource, enabled } of sources) {
    const streamUrl = resource.playbackUrl
    if (!streamUrl || enabled === false || resource.category !== category || resource.playbackType !== 'audio' ||
        !hasDirectResourcePlayback(resource) || (kidsMode && (!isResourceKidSafe(resource) || !isExternalItemKidSafe(resource.name, null, resource.provider)))) continue
    try {
      const url = new URL(streamUrl)
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) continue
    } catch {
      continue
    }
    entries.set(resource.id, {
      routeId: resource.id,
      savedResource: resource,
      track: { id: resource.id, name: resource.name, provider: resource.provider, streamUrl,
        artworkUrl: resource.artworkUrl, accentHue: resource.accentHue, mediaType: kind },
    })
  }
  return [...entries.values()]
}
