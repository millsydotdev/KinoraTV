/**
 * Source and Media Compatibility Architecture for Kinora.
 *
 * Defines the complete compatibility matrix, capabilities, metadata fields,
 * and artwork provisions across every supported and planned source integration:
 * - Xtream Codes API
 * - M3U and M3U8 playlists
 * - XMLTV and EPG timetable feeds
 * - Stalker / MAG middleware portals
 * - Live television and radio streams
 * - Catch-up and replay services
 * - VOD movie and series catalogues
 * - Local media storage and folder sidecars
 * - Media servers (Jellyfin, Plex, Emby)
 * - Metadata and artwork services (TMDB, TVmaze, TVDB, Sky Metadata API)
 * - Music, radio, podcasts, audiobooks, and publications
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import type { IconName } from '../components/Icon'

export type SourceType =
  | 'm3u'
  | 'xtream'
  | 'xmltv'
  | 'stalker'
  | 'local-media'
  | 'media-server'
  | 'metadata-service'
  | 'discovery-catalogue'
  | 'rss-feed'
  | 'opds-library'

export type ImplementationStatus =
  | 'fully-implemented'
  | 'implemented-with-limitations'
  | 'partially-implemented'
  | 'architectural-definition-only'
  | 'not-implemented'

export type MediaKind =
  | 'channel'
  | 'radio'
  | 'programme'
  | 'catchup'
  | 'movie'
  | 'series'
  | 'season'
  | 'episode'
  | 'collection'
  | 'artist'
  | 'album'
  | 'track'
  | 'radio-programme'
  | 'podcast'
  | 'podcast-episode'
  | 'audiobook'
  | 'audiobook-chapter'
  | 'book'
  | 'documentary'
  | 'local-file'
  | 'resource'

export type ArtworkRole =
  | 'channel-logo'
  | 'channel-icon'
  | 'programme-logo'
  | 'programme-still'
  | 'epg-programme-artwork'
  | 'episode-still'
  | 'movie-poster'
  | 'series-poster'
  | 'season-artwork'
  | 'movie-backdrop'
  | 'series-backdrop'
  | 'cinematic-backdrop'
  | 'fanart'
  | 'movie-logo'
  | 'series-logo'
  | 'title-logo'
  | 'clearart'
  | 'banner'
  | 'collection-poster'
  | 'collection-backdrop'
  | 'radio-station-artwork'
  | 'radio-programme-artwork'
  | 'album-artwork'
  | 'artist-image'
  | 'podcast-artwork'
  | 'podcast-episode-artwork'
  | 'audiobook-cover'
  | 'book-cover'
  | 'documentary-artwork'
  | 'genre-artwork'
  | 'custom-artwork'
  | 'embedded-artwork'
  | 'sidecar-artwork'

export interface SourceCapability {
  id: SourceType
  displayName: string
  icon: IconName
  description: string
  implementationStatus: ImplementationStatus
  supportedMediaKinds: MediaKind[]
  supportedArtworkRoles: ArtworkRole[]
  artworkProvenance: 'remote' | 'local' | 'embedded' | 'hybrid'
  requiresAuthentication: boolean
  authenticationMethod?: 'none' | 'credentials' | 'mac-token' | 'api-key' | 'cookie'
  supportsCatchup: boolean
  supportsVod: boolean
  supportsEpg: boolean
  tokenLifespan?: 'permanent' | 'session' | 'short-lived'
  knownLimitations: string[]
}

export const SOURCE_CAPABILITY_MATRIX: Record<SourceType, SourceCapability> = {
  m3u: {
    id: 'm3u',
    displayName: 'M3U / M3U8 Playlist',
    icon: 'live',
    description: 'Standard M3U/M3U8 text playlists with EXTINF metadata tags and stream links.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['channel', 'radio', 'movie', 'series', 'episode'],
    supportedArtworkRoles: ['channel-logo', 'movie-poster', 'series-poster', 'cinematic-backdrop'],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: true,
    supportsVod: true,
    supportsEpg: false,
    tokenLifespan: 'session',
    knownLimitations: [
      'Artwork URLs may carry embedded session tokens that expire.',
      'M3U tags frequently supply channel logos in place of programme stills.',
      'Group titles often bundle multiple subcategories into semicolon-delimited strings.',
    ],
  },
  xtream: {
    id: 'xtream',
    displayName: 'Xtream Codes Provider',
    icon: 'database',
    description: 'Structured IPTV and VOD server architecture with authentication, category trees, and stream actions.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['channel', 'radio', 'catchup', 'movie', 'series', 'season', 'episode'],
    supportedArtworkRoles: [
      'channel-logo',
      'movie-poster',
      'movie-backdrop',
      'series-poster',
      'series-backdrop',
      'season-artwork',
      'episode-still',
    ],
    artworkProvenance: 'remote',
    requiresAuthentication: true,
    authenticationMethod: 'credentials',
    supportsCatchup: true,
    supportsVod: true,
    supportsEpg: true,
    tokenLifespan: 'session',
    knownLimitations: [
      'Cover images for movies are frequently 2:3 posters rather than landscape backdrops.',
      'TV series episodes may lack individual stills and fall back to series poster.',
      'Server-generated stream links require active session keep-alive.',
    ],
  },
  xmltv: {
    id: 'xmltv',
    displayName: 'XMLTV EPG Guide',
    icon: 'guide',
    description: 'Standard XMLTV broadcast timetables supplying programme schedules, ratings, categories, and broadcast stills.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['channel', 'programme', 'radio-programme'],
    supportedArtworkRoles: ['channel-logo', 'channel-icon', 'programme-still', 'epg-programme-artwork', 'episode-still'],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: false,
    supportsVod: false,
    supportsEpg: true,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Broadcasters frequently supply generic category graphics for recurring news or shopping slots.',
      'Icon URLs for Sky metadata need /cover replaced with /16-9 to obtain true photographic stills.',
      'Channel IDs must match normalized loose keys without stripping international indicators.',
    ],
  },
  stalker: {
    id: 'stalker',
    displayName: 'Stalker / MAG Middleware',
    icon: 'tv',
    description: 'Middleware portal architecture using handshake handshakes, tokenized playback, and MAC authentication.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['channel', 'catchup', 'movie', 'series', 'episode'],
    supportedArtworkRoles: ['channel-logo', 'movie-poster', 'series-poster'],
    artworkProvenance: 'remote',
    requiresAuthentication: true,
    authenticationMethod: 'mac-token',
    supportsCatchup: true,
    supportsVod: true,
    supportsEpg: true,
    tokenLifespan: 'short-lived',
    knownLimitations: [
      'Token auto-renewal runs upon session expiration.',
      'Stalker portals rarely provide 16:9 backdrops, offering only square icons or portrait covers.',
    ],
  },
  'local-media': {
    id: 'local-media',
    displayName: 'Local Storage and Sidecars',
    icon: 'folder',
    description: 'Local filesystem directories, mounted network shares, sidecar artwork, and embedded audio/video tags.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: [
      'movie',
      'series',
      'season',
      'episode',
      'artist',
      'album',
      'track',
      'podcast',
      'audiobook',
      'book',
      'documentary',
      'local-file',
    ],
    supportedArtworkRoles: [
      'movie-poster',
      'movie-backdrop',
      'series-poster',
      'series-backdrop',
      'season-artwork',
      'episode-still',
      'album-artwork',
      'artist-image',
      'audiobook-cover',
      'book-cover',
      'embedded-artwork',
      'sidecar-artwork',
    ],
    artworkProvenance: 'local',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: false,
    supportsVod: true,
    supportsEpg: false,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Requires file access permissions in the host OS sandbox.',
      'File naming conventions vary (e.g. poster.jpg vs folder.jpg vs cover.png).',
    ],
  },
  'media-server': {
    id: 'media-server',
    displayName: 'Media Server (Jellyfin / Plex / Emby)',
    icon: 'database',
    description: 'Personal media server integrations with unified libraries, collections, and progress sync.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['movie', 'series', 'season', 'episode', 'album', 'track', 'audiobook'],
    supportedArtworkRoles: [
      'movie-poster',
      'movie-backdrop',
      'cinematic-backdrop',
      'movie-logo',
      'series-poster',
      'series-backdrop',
      'series-logo',
      'season-artwork',
      'episode-still',
      'album-artwork',
      'artist-image',
      'audiobook-cover',
    ],
    artworkProvenance: 'hybrid',
    requiresAuthentication: true,
    authenticationMethod: 'credentials',
    supportsCatchup: false,
    supportsVod: true,
    supportsEpg: true,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Artwork URLs require API token headers or URL query tokens.',
      'Server transcode settings can impact direct stream playback formats.',
    ],
  },
  'metadata-service': {
    id: 'metadata-service',
    displayName: 'Trusted Metadata Services',
    icon: 'search',
    description: 'External metadata and artwork providers including TMDb, TVDB, TVmaze, and OpenSubtitles.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['movie', 'series', 'season', 'episode', 'collection', 'documentary'],
    supportedArtworkRoles: [
      'movie-poster',
      'movie-backdrop',
      'cinematic-backdrop',
      'movie-logo',
      'series-poster',
      'series-backdrop',
      'series-logo',
      'season-artwork',
      'episode-still',
      'title-logo',
      'clearart',
      'fanart',
      'banner',
      'collection-poster',
      'collection-backdrop',
    ],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'api-key',
    supportsCatchup: false,
    supportsVod: false,
    supportsEpg: false,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Requires strict disambiguation by release year and media type to avoid franchise collisions.',
      'Movie search must not be queried for live television broadcasts unless genre is explicitly film.',
    ],
  },
  'discovery-catalogue': {
    id: 'discovery-catalogue',
    displayName: 'User Source Indexes & Open Directories',
    icon: 'rows',
    description: 'User-supplied source indexes (GitHub repositories, Markdown tables, JSON manifests) and open cultural catalogues.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['channel', 'radio', 'resource'],
    supportedArtworkRoles: ['channel-logo', 'channel-icon', 'radio-station-artwork'],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: false,
    supportsVod: false,
    supportsEpg: false,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Channel logo URLs point to external CDNs that may rate-limit or geographic-block.',
      'Must never be fetched automatically at startup.',
    ],
  },
  'rss-feed': {
    id: 'rss-feed',
    displayName: 'Podcast & Audio RSS Feeds',
    icon: 'mic',
    description: 'Public RSS and Atom feeds for podcasts and explicitly selected single-audiobook feeds with titled audio enclosures.',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['podcast', 'podcast-episode', 'radio-programme', 'audiobook', 'audiobook-chapter'],
    supportedArtworkRoles: ['podcast-artwork', 'podcast-episode-artwork', 'channel-icon', 'audiobook-cover'],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: false,
    supportsVod: false,
    supportsEpg: false,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Feeds frequently provide only square 1:1 show covers without episode stills.',
      'Episode images may point to high-resolution files that benefit from lazy thumbnail caching.',
      'Audiobook import requires one public feed for a single audiobook; catalogue listings do not verify playback.',
    ],
  },
  'opds-library': {
    id: 'opds-library',
    displayName: 'OPDS Publication Catalogue',
    icon: 'book',
    description: 'Public Open Publication Distribution System feeds for Reader-supported book documents (EPUB, PDF, HTML and text).',
    implementationStatus: 'fully-implemented',
    supportedMediaKinds: ['book'],
    supportedArtworkRoles: ['book-cover'],
    artworkProvenance: 'remote',
    requiresAuthentication: false,
    authenticationMethod: 'none',
    supportsCatchup: false,
    supportsVod: false,
    supportsEpg: false,
    tokenLifespan: 'permanent',
    knownLimitations: [
      'Covers are strictly portrait 2:3 aspect ratio.',
      'Thumbnails must preserve document proportions without cropping.',
      'OPDS audiobook acquisitions are not supported; use a public single-audiobook RSS or Atom feed instead.',
    ],
  },
}

/**
 * Returns capability descriptor for a source type.
 */
export function getSourceCapability(sourceType: SourceType): SourceCapability {
  return SOURCE_CAPABILITY_MATRIX[sourceType] || SOURCE_CAPABILITY_MATRIX['m3u']
}

/**
 * Returns the genuine implementation status for a source type.
 */
export function getSourceImplementationStatus(sourceType: SourceType): ImplementationStatus {
  const cap = SOURCE_CAPABILITY_MATRIX[sourceType]
  return cap ? cap.implementationStatus : 'not-implemented'
}

/**
 * Checks whether a given source type supports a target media kind.
 */
export function doesSourceSupportMedia(sourceType: SourceType, mediaKind: MediaKind): boolean {
  const cap = SOURCE_CAPABILITY_MATRIX[sourceType]
  return cap ? cap.supportedMediaKinds.includes(mediaKind) : false
}

/**
 * Checks whether a given source type can provide artwork for a target role.
 */
export function doesSourceProvideArtworkRole(sourceType: SourceType, role: ArtworkRole): boolean {
  const cap = SOURCE_CAPABILITY_MATRIX[sourceType]
  return cap ? cap.supportedArtworkRoles.includes(role) : false
}
