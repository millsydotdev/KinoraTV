import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { hasDirectResourcePlayback } from '../data/provenance'
import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import type { AudioTrackState } from '../state/mediaLibrary'
import { isExternalItemKidSafe, isResourceKidSafe } from './kidsMode'
import type { LocalLibrary, LocalMusicTrack } from './native'

type AudioKind = 'music' | 'audiobook'
type AudioOwner = { profileId: string; epoch: number } | null

// A managed Search selection can outlive the initiating profile while its
// lazy destination mounts. Store only the generation in history, never a
// profile identifier, title, or stream address. A copied managed link
// without its history entry cannot select someone else's queue by ID.
export function audioSearchRoute(to: string, owner: AudioOwner, profileId: string) {
  if (!owner) return { to }
  return {
    to: `${to}&searchAudio=1`,
    state: { audioEpoch: owner.profileId === profileId ? owner.epoch : null, audioDocument: performance.timeOrigin },
  }
}

export function audioSearchCurrent(params: URLSearchParams, state: unknown, owner: AudioOwner, profileId: string): boolean {
  if (!params.has('searchAudio')) return true // Existing explicit deep links.
  return params.get('searchAudio') === '1' && owner !== null && owner.profileId === profileId &&
    !!state && typeof state === 'object' && 'audioEpoch' in state && state.audioEpoch === owner.epoch &&
    'audioDocument' in state && state.audioDocument === performance.timeOrigin
}
type SavedSource = Pick<PersonalResourceItem, 'enabled'> & { resource: MediaResource }

export interface AudioCatalogueItem {
  routeId: string
  track: AudioTrackState
  savedResource?: MediaResource
  localFile?: LocalMusicTrack
}

/** An indexed local row belongs to one exact configured Music library and
 * one exact track identity. Callers choose whether a stale checked snapshot
 * may be displayed; a queued local URL cannot establish current ownership. */
export function ownedLocalMusicTracks(tracks:readonly LocalMusicTrack[]|undefined,libraries:readonly LocalLibrary[]|undefined):LocalMusicTrack[]{
  const owners=new Map<string,LocalLibrary|null>(),ids=new Map<string,number>()
  for(const lib of libraries??[])owners.set(lib.id,owners.has(lib.id)?null:lib)
  for(const row of tracks??[])ids.set(row.id,(ids.get(row.id)??0)+1)
  return (tracks??[]).filter(row=>ids.get(row.id)===1&&owners.get(row.libraryId)?.mediaType==='music'&&Boolean(owners.get(row.libraryId)?.folders.some(folder=>typeof folder==='string'&&folder.trim())))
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
    if (track.mediaType !== kind || (kind==='music'&&track.id.startsWith('la_')) || disabled.has(track.id) || (kidsMode && !isExternalItemKidSafe(track.name, null, track.provider))) continue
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
      track: { id: resource.id, name: resource.name, provider: cataloguePublisherLabel(resource), streamUrl,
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
