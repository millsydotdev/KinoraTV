import type { MediaResource } from '../data/personalLibrary'
import { hasDirectResourcePlayback } from '../data/provenance'

export function isRadioStationLinkId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id)
}

export function radioStationDetailsHref(id: string): string {
  return `/radio?station=${encodeURIComponent(id)}`
}

/** An exact Radio details link is never an instruction to resolve or tune an address. */
export function canLinkRadioStation(resource: MediaResource, isSourceEnabled: (id: string) => boolean): boolean {
  return resource.category === 'radio' && isRadioStationLinkId(resource.id) &&
    hasDirectResourcePlayback(resource) && isSourceEnabled(resource.id) &&
    resource.verificationStatus !== 'unavailable' && resource.verificationStatus !== 'unsupported' &&
    resource.verificationStatus !== 'requires-configuration'
}
