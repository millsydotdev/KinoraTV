import type { MediaResource } from '../data/personalLibrary'

/** External resource artwork is not a Kinora sample illustration. Keep legacy imported sample paths neutral. */
export function resourceCardArtworkUrl(resource: MediaResource): string | undefined {
  const raw = resource.artworkUrl?.trim()
  if (!raw) return undefined
  try {
    const url = new URL(raw, 'https://kinora.invalid')
    const local = url.origin === 'https://kinora.invalid' ||
      (typeof location !== 'undefined' && url.origin === location.origin)
    if (local && /^\/(?:art|onboarding)\//i.test(decodeURIComponent(url.pathname))) return undefined
  } catch { return undefined }
  return raw
}

/** Display-only projection. Never mutate the saved source, endpoint, or any
 * identity fields. Every resource consumer receives the same admitted art. */
export function presentResourceArtwork(resource: MediaResource): MediaResource {
  const artworkUrl = resourceCardArtworkUrl(resource)
  if (resource.artworkUrl === artworkUrl) return resource
  const { artworkUrl: _unadmittedArtwork, ...copy } = resource
  return artworkUrl === undefined ? copy : { ...copy, artworkUrl }
}
