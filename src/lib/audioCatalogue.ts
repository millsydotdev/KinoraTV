import { hasDirectResourcePlayback } from '../data/provenance'
import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import type { AudioTrackState } from '../state/mediaLibrary'
import { isExternalItemKidSafe, isResourceKidSafe } from './kidsMode'
import type { LocalMusicTrack } from './native'

type AudioKind = 'music' | 'audiobook'
type SavedSource = Pick<PersonalResourceItem, 'enabled'> & { resource: MediaResource }

export interface AudioCatalogueItem {
  routeId: string
  track: AudioTrackState
  savedResource?: MediaResource
  localFile?: LocalMusicTrack
}

export function localMusicTrack(track: LocalMusicTrack): AudioTrackState {
  const provider = [track.artist, track.album].filter(Boolean).join(' · ') || 'Local Music'
  return { id: track.id, name: track.title, provider, streamUrl: track.streamUrl, mediaType: 'music' }
}

/** Entries come from recordings already saved by this profile, never catalogue/provider landing pages. */
export function audioCatalogue(queue: readonly AudioTrackState[], sources: readonly SavedSource[], kind: AudioKind, kidsMode: boolean, localTracks: readonly LocalMusicTrack[] = []): AudioCatalogueItem[] {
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
  if (kind === 'music' && !kidsMode) {
    for (const localFile of localTracks) {
      entries.set(localFile.id, { routeId: localFile.id, track: localMusicTrack(localFile), localFile })
    }
  }
  return [...entries.values()]
}
