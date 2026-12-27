import type { XtreamEntry } from '../lib/native'
import type { MediaServerSourceClassification } from '../lib/mediaServer/types'

export type Certificate = 'U' | 'PG' | '12A' | '15' | '18'

/** Display lineage is distinct from the certificate used by profile policy. */
export type AuthoredSampleClassification = { origin: 'authored-sample'; value: Certificate }
export type TitleClassification = AuthoredSampleClassification | (
  { origin: 'source-reported' } & MediaServerSourceClassification
)

/** movie:<id>, series:<id>, channel:<id> or episode:<seriesId>/<episodeId> */
export type Ref = string

export interface Progress {
  pos: number
  dur: number
  at: number
}

export interface Collection {
  id: string
  name: string
  description?: string
  items: Ref[]
  createdAt: number
}

export interface XtreamTitle extends XtreamEntry {
  sourceId: string
  kind: 'movie' | 'series'
}

export interface Library {
  favourites: Ref[]
  watchlist: Ref[]
  progress: Record<Ref, Progress>
  watched: Ref[]
  history: { ref: Ref; at: number }[]
  collections: Collection[]
  reminders: string[]
  recentSearches: string[]
}

export interface Movie {
  kind: 'movie'
  id: string
  title: string
  year: number
  runtime: number
  genres: string[]
  certificate?: Certificate
  /** Only present when the classification has explicit display lineage. */
  titleClassification?: TitleClassification
  /** Preserve denial from legacy invalid community-rating data, not a content classification. */
  kidSafetySourceUnverified?: boolean
  tagline: string
  synopsis: string
  art: string
  /** Theatrical portrait poster image (2:3 aspect ratio). */
  posterUrl?: string
  /** Landscape promotional backdrop image (16:9 aspect ratio). */
  backdropUrl?: string
  /** Verified IMDb title identifier (e.g. tt0063350). */
  imdbId?: string
  /** Video trailer stream or embed URL (e.g. mp4 stream, YouTube or Vimeo preview). */
  trailerUrl?: string
  /** Horizontal focal point (0-100) used when the landscape art is cropped to a poster. */
  focus: number
  added: string
  audio: string[]
  subtitles: string[]
  /** Optional WebVTT storyboard content for trickplay scrub thumbnails. */
  storyboardVtt?: string
  /** Optional direct playable stream. A playable URL alone grants no download permission. */
  streamUrl?: string
  /** Explicit source-supplied permission for this exact ordinary direct file. */
  downloadPermission?: 'allowed' | 'denied'
  /** Optional director name for search and detail views. */
  director?: string
  /** Optional cast member names for search and detail views. */
  cast?: string[]
}

export interface Episode {
  id: string
  seriesId: string
  season: number
  number: number
  title: string
  synopsis: string
  runtime: number
  /** Exact supplied individual episode image, if available. */
  still: string
  /** Decorative fictional sample illustration, never an individual episode still or metadata candidate. */
  sampleArtwork?: string
  stillFocus: number
  /** Optional WebVTT storyboard content for trickplay scrub thumbnails. */
  storyboardVtt?: string
  /** Optional direct playable/downloadable stream URL for open-access films. */
  streamUrl?: string
  /** Optional director name for search and detail views. */
  director?: string
  /** Optional cast member names for search and detail views. */
  cast?: string[]
}

export interface Series {
  kind: 'series'
  id: string
  title: string
  years: string
  genres: string[]
  certificate?: Certificate
  /** Only present when the classification has explicit display lineage. */
  titleClassification?: TitleClassification
  tagline: string
  synopsis: string
  art: string
  /** Theatrical portrait poster image (2:3 aspect ratio). */
  posterUrl?: string
  /** Landscape promotional backdrop image (16:9 aspect ratio). */
  backdropUrl?: string
  /** Verified IMDb title identifier (e.g. tt0055662). */
  imdbId?: string
  /** Video trailer stream or embed URL (e.g. mp4 stream, YouTube or Vimeo preview). */
  trailerUrl?: string
  focus: number
  added: string
  seasons: Episode[][]
  /** Optional creator or showrunner name for search and detail views. */
  creator?: string
  /** Optional cast member names for search and detail views. */
  cast?: string[]
}

export type Title = Movie | Series

export type StreamAvailabilityStatus = 'available' | 'unavailable' | 'untested' | 'testing' | 'error' | 'unsupported'

export interface StreamVariant {
  id: string
  channelId: string
  sourceId: string
  sourceName: string
  name?: string
  providerChannelId?: string
  groupName?: string
  country?: string | null
  region?: string | null
  language?: string | null
  protocol?: string
  format?: string
  resolution?: string | null
  quality?: string | null
  tvgId?: string | null
  logoUrl?: string | null
  availability?: StreamAvailabilityStatus
  lastChecked?: number | null
  lastCheckMessage?: string | null
  lastError?: string | null
  /** In memory only; never logged or exposed in plain text */
  streamUrl: string | null
  streamDisplay?: string
}

export interface ChannelBadge {
  label: string
  kind: 'quality' | 'hdr' | 'codec' | 'audio' | 'framerate' | 'country' | 'badge'
}

/**
 * Shaped after an M3U `#EXTINF` entry (tvg-id, tvg-name, tvg-logo, group-title, url)
 * so a parsed playlist can replace the demonstration list without touching the screens.
 */
export interface Channel {
  id: string
  number: number
  name: string
  /** Sanitised channel title without provider noise or technical brackets. */
  cleanName?: string
  /** Structured technical and regional badges extracted from the raw title. */
  badges?: ChannelBadge[]
  /** Explicit source broadcast declaration. Missing retains legacy television lineup semantics. */
  broadcastRole?: 'channel' | 'radio' | 'unknown'
  /** Whether this channel entry is a divider/spacer row in an IPTV playlist. */
  isDivider?: boolean
  /** The group as the source wrote it (`Animation;Comedy`), or Uncategorised. */
  group: string
  /** `group` split into individual categories; used for filtering and display. */
  categories: string[]
  /** In-memory M3U image address; fetched only by Rust's guarded logo command, never displayed directly. */
  logoUrl: string | null
  mark: { text: string; tone: string }
  /** Never shown or logged: may carry credentials. Nothing plays it yet. */
  streamUrl: string | null
  hd: boolean
  /** Playlist source the channel was read from; `null` for the demonstration catalogue. */
  sourceId: string | null
  /** XMLTV guide id from the playlist (`tvg-id`), matched against guide channel ids. */
  tvgId: string | null
  /** Underlying playlist channel ids when equivalent entries are shown as one logical channel. */
  memberIds?: string[]
  /** Playlist sources represented by this channel, in preferred playback order. */
  sourceIds?: string[]
  /** Kept in memory only; each option points to one source's stream variant. */
  streamOptions?: StreamVariant[]
  /** Whether provider supports catch-up TV for this channel (1 = yes, 0 = no). */
  tvArchive?: number
  /** Number of days of catch-up archive available for this channel. */
  tvArchiveDuration?: number
  /** Catch-up timeshift mode from M3U playlist ('default' | 'append' | 'shift' | 'flussonic' | 'xc'). */
  catchupType?: string | null
  /** Catch-up source URL template for dynamic timeshift replay. */
  catchupSource?: string | null
  /** Raw Xtream stream ID for catch-up playback. */
  xtreamStreamId?: string
  /** Exact current live catalogue publication, not a persisted credential address. */
  xtreamPlaybackPublication?: string
  catchupPublication?: string
  /** Xtream source that owns `xtreamStreamId` after channels are combined across sources. */
  catchupSourceId?: string
}

/** Native GuideStore committed programme-icon origin. No arbitrary artwork
 * URL or renderer-derived channel ID can supply native admission. */
export interface ProgrammeArtworkOrigin {
  guide: string
  channel: string
  start: number
  stop: number
  publication: string
  role: 'programme-icon'
  urlDigest: string
}

/** Shaped after an XMLTV `<programme>` element (start, stop, channel, title, desc, category, episode-num). */
export interface ProgrammeRating {
  value: string
  system: string
}

export interface Programme {
  id: string
  channelId: string
  start: number
  stop: number
  title: string
  desc: string
  category: string
  episode: string | null
  /** Bundled genre fallback or demo artwork path, optional when relying on channel mark or remote icon. */
  art?: string
  /** XMLTV `<sub-title>`. */
  subtitle?: string | null
  /** The guide gave no stop time; `stop` is the next programme's start. */
  stopEstimated?: boolean
  /** Validated XMLTV `<icon src="...">` URL; fetched and cached securely via Rust backend. */
  icon?: string | null
  artworkOrigin?: ProgrammeArtworkOrigin
  /** XMLTV `<rating><value>` content rating, when supplied by the guide. */
  rating?: string | null
  /** Source-declared rating system, not viewer territory; unknown for legacy cached XMLTV. */
  ratingSystem?: string | null
  /** Ordered source-owned rating pairs. Absent for legacy scalar-only data. */
  ratings?: ProgrammeRating[]
  /** True when the XMLTV guide marks this broadcast with `<new/>`. */
  isNew?: boolean
  /** True when the XMLTV guide marks this broadcast with `<previously-shown/>`. */
  isRepeat?: boolean
  /** Cast, director, or presenter credits parsed from XMLTV `<credits>`. */
  credits?: string[] | null
}

export type SourceKind = 'm3u' | 'm3u8' | 'xmltv' | 'url-list'
export type SourceStatus = 'healthy' | 'degraded' | 'failing' | 'scanning' | 'pending' | 'queued'

export interface HealthCheck {
  at: number
  working: number
  failed: number
}

export interface Source {
  id: string
  name: string
  kind: SourceKind
  url: string
  addedAt: number
  lastChecked: number | null
  status: SourceStatus
  streams: { total: number; working: number; failed: number } | null
  scan: { done: number; total: number } | null
  history: HealthCheck[]
  refreshInterval: string
}
