import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from './discoveredResources'
import type { MediaResource } from './personalLibrary'

// A saved, older catalogue record may still contain the old capability text
// in its provider field. Compare only to the same known catalogue ID/address
// and the exact original duplicated text. Never infer an author/publisher from
// a title, hostname, licence, or verification observation; never rewrite a
// custom provider value or saved record just by rendering it.
const noPublisherCatalogue = new Map(DISCOVERED_RESOURCES
  .filter(entry => entry.provider === UNKNOWN_CATALOGUE_PUBLISHER)
  .map(entry => [entry.id, entry]))

type PublisherRecord = Pick<MediaResource, 'id' | 'url' | 'provider'>

export function cataloguePublisherName(resource: PublisherRecord): string | undefined {
  const provider = resource.provider.trim()
  if (!provider || provider === UNKNOWN_CATALOGUE_PUBLISHER) return undefined
  const known = noPublisherCatalogue.get(resource.id)
  if (known?.url === resource.url && (provider === known.provides.trim() || provider === known.description.trim())) return undefined
  return provider
}

export function cataloguePublisherLabel(resource: PublisherRecord): string {
  return cataloguePublisherName(resource) ?? UNKNOWN_CATALOGUE_PUBLISHER
}

// A historical queued track has no discovery URL. Bind legacy suppression
// to its exact known catalogue playback endpoint, never a bare ID or a
// guessed relation between arbitrary tracks and provider landing pages.
export function catalogueTrackPublisherLabel(track: { id: string; streamUrl: string; provider: string; mediaType?: string; podcastCreditSource?: 'itunes' | 'atom' | 'catalogue' }): string {
  // Legacy podcast queue rows lack credit provenance and may contain an editor's
  // contact address. Keep their saved bytes, but never present them as author.
  if (track.mediaType === 'podcast' && !['itunes', 'atom', 'catalogue'].includes(track.podcastCreditSource ?? '')) return 'RSS Feed'
  const known = noPublisherCatalogue.get(track.id)
  if (known?.playbackUrl && track.streamUrl === known.playbackUrl) {
    return cataloguePublisherLabel({ id: track.id, url: known.url, provider: track.provider })
  }
  return track.provider
}
