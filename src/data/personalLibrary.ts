import type { IconName } from '../components/Icon'

export type VerificationStatus =
  | 'discovered'
  | 'verified'
  | 'working'
  | 'partially-working'
  | 'unavailable'
  | 'unsupported'
  | 'requires-configuration'

// A live endpoint observation is separate from historical directory metadata,
// media decoding, content rights and account authorization.
export type ResourceEndpointCheck = {
  status: 'checking' | 'desktop-required' | 'responded' | 'auth-required' | 'blocked' | 'failed' | 'unknown'
  checkedAt?: number
}

export type ResourceType =
  | 'stream'
  | 'm3u'
  | 'xmltv'
  | 'api'
  | 'directory'
  | 'rss'
  | 'archive'
  | 'web'
  | 'dataset'
  | 'opds'

export interface MediaResource {
  id: string
  name: string
  description: string
  resourceType: ResourceType
  category: string // matches category id in MEDIA_TAXONOMY
  subcategory: string // matches subcategory id
  url: string // direct stream, API, or official resource portal
  country?: string
  region?: string
  language?: string
  provider: string
  discoveryUrl: string // provenance documentation or official repository
  licence?: string
  dateDiscovered: string
  lastVerified: string
  verificationStatus: VerificationStatus
  provides: string
  supportedByKinora: boolean
  playbackUrl?: string
  playbackType?: 'audio' | 'hls' | 'web' | 'api'
  compatibilityNotes?: string
  tags: string[]
  artworkUrl?: string
  artworkFallbackIcon?: IconName
  trailerUrl?: string
  accentHue?: number
  channelCount?: number
  epgAvailable?: boolean
  epgUrl?: string
}

export const SPORTS_PUBLISHER_FEED = 'sports-publisher-feed'

/** Category/type/tag identify Sports publisher records even if an imported record carries old playback fields. */
export function isSportsPublisherFeedRecord(resource: Pick<MediaResource, 'category' | 'resourceType' | 'tags'>): boolean {
  return resource.category === 'sports' && resource.resourceType === 'rss' && resource.tags?.includes(SPORTS_PUBLISHER_FEED)
}

/** A connected News desk feed carries article metadata rather than podcast episodes. */
export function isNewsPublisherFeedRecord(resource: Pick<MediaResource, 'category' | 'resourceType' | 'tags'>): boolean {
  return resource.category === 'news' && resource.resourceType === 'rss' && resource.tags?.includes('news-feed')
}

export interface PersonalResourceItem {
  resourceId: string
  addedAt: number
  notes?: string
  isFavourite: boolean
  tags?: string[]
  customResource?: MediaResource
  enabled?: boolean
  radioScheduleUrl?: string // Opt-in public schedule for this exact saved direct Radio source.
  lastChecked?: number
  checkStatus?: 'online' | 'offline' | 'degraded' | 'unchecked'
}

export interface PersonalMediaLibraryState {
  version: 1
  items: Record<string, PersonalResourceItem>
  customResources: Record<string, MediaResource>
  lastUpdated: number
}

export const initialPersonalLibraryState: PersonalMediaLibraryState = {
  version: 1,
  items: {},
  customResources: {},
  lastUpdated: Date.now(),
}

export const VERIFICATION_STATUS_META: Record<VerificationStatus, { label: string; tone: string; description: string }> = {
  working: {
    label: 'Working',
    tone: 'var(--positive, #2ebd60)',
    description: 'Historically listed as working; current endpoint, playback and rights are not established by this label.',
  },
  verified: {
    label: 'Verified',
    tone: 'var(--info, #38bdf8)',
    description: 'Historically listed as verified; not a current provider or playback receipt.',
  },
  'partially-working': {
    label: 'Partially Working',
    tone: 'var(--warn, #f59e0b)',
    description: 'Historically listed as partially working; current access and restrictions require separate evidence.',
  },
  'requires-configuration': {
    label: 'Needs Config',
    tone: 'var(--accent, #e53935)',
    description: 'Requires an API token, user key, or external companion setting to connect.',
  },
  discovered: {
    label: 'Discovered',
    tone: 'var(--text-2, #a1a1aa)',
    description: 'Catalogued and indexed for exploration; awaiting in-depth verification.',
  },
  unsupported: {
    label: 'Unsupported',
    tone: 'var(--text-3, #71717a)',
    description: 'Proprietary format, DRM restriction, or out of current desktop player scope; saved for reference.',
  },
  unavailable: {
    label: 'Unavailable',
    tone: 'var(--negative, #ef4444)',
    description: 'Previously recorded unavailable; current availability has not been inferred.',
  },
}
