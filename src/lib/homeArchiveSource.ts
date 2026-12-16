import type { MediaResource } from '../data/personalLibrary'

/** Archive directories are eligible source cards, never individual film records. */
export function isHomeArchiveSource(resource: MediaResource): boolean {
  return resource.category === 'archives' && resource.resourceType === 'archive'
}
