/**
 * Unified Artwork Resolution Service for Kinora.
 *
 * Implements strict priority hierarchy across all screens:
 * Priority 1: User-selected custom artwork (kinora.custom_artwork.v1), preserved across refreshes.
 * Priority 2-4 (configurable via artworkSourcePreference in Settings):
 *   - Local user-owned sidecar/folder artwork (prioritised first under 'local-first').
 *   - Verified metadata enrichment artwork (TMDB / TVmaze / TVDB) matched by ID, title, and year.
 *   - Source/provider-supplied artwork (Xtream, IPTV, Public Discovery archives).
 *   - Verified bundled curated artwork.
 * Priority 5: Deliberate, branded Kinora missing-artwork design.
 *
 * Enforces strict variant separation (posters vs backdrops vs season art vs episode stills vs logos)
 * so portrait artwork is never stretched into landscape layouts.
 *
 * Strictly adheres to typography standard: zero em-dashes across all comments and text.
 */

import { getCustomArtwork, type CustomArtworkType } from '../state/customArtwork'
import { isExactStalkerPoster, isOwnedStalkerArtwork } from './stalker'
import { artworkEngine, isSourceQualifiedArtworkIdentity, hasImportedMetadataBinding, canonicalizeTitle, type ArtworkRecord, type ArtworkType } from '../data/artworkEngine'
import { curatedMovies, curatedSeries } from '../data/catalog'
import { METADATA_ATTRIBUTIONS, loadMetadataConfig, getArtworkSourcePreference, normalizeArtworkImdbId } from '../data/metadataProviders'
import { validateArtworkSuitability } from './artworkSuitability'
import { declaredProgrammeArtworkAddress } from './programmeArtworkAddress'
import type { MediaKind, SourceType, ArtworkRole } from '../data/sourceCompatibility'

export interface ArtworkDiagnostics {
  mediaId?: string
  title: string
  role: ArtworkType
  selectedProvider: 'custom' | 'local' | 'metadata' | 'provider' | 'bundled' | 'fallback'
  selectedUrl: string | null
  suitabilityScore: number
  rejectionReason?: string
  confidence: number
  rationale: string
}

export interface ArtworkResolution {
  src: string | null
  candidateSrcs?: string[]
  /** Provenance of every admitted candidate, in actual precedence order.
   * A lower-tier provider/local image is never relabelled as metadata. */
  candidateDetails?: {src:string;provider:ArtworkResolution['provider'];attribution?:string}[]
  provider: 'custom' | 'local' | 'metadata' | 'provider' | 'bundled' | 'fallback'
  isGenuine: boolean
  aspectRatio: '2:3' | '16:9' | '1:1'
  attribution?: string
  registrySourceProvider?: ArtworkRecord['sourceProvider']
  diagnostics?: ArtworkDiagnostics
}

export interface ResolveArtworkOptions {
  contentId?: string
  title: string
  type: ArtworkType
  mediaKind?: MediaKind
  sourceKind?: SourceType
  channelId?: string
  providerArt?: string | null
  localArt?: string | null
  imdbId?: string | null
  year?: number | null
  seasonNumber?: number | null
  episodeNumber?: number | null
}

/**
 * Saved metadata URLs are not a consent or licence receipt. Recheck the live
 * provider configuration before offering any registry image to a renderer.
 * A positive result admits display of an already matched role, not proof of
 * current availability, account entitlement or redistribution rights.
 */
export function isArtworkRecordDisplayEligible(
  record: ArtworkRecord | null | undefined,
  config = loadMetadataConfig(),
): record is ArtworkRecord {
  if (!record?.sourceUrl?.trim() || !hasImportedMetadataBinding(record) ||
      (record.verificationStatus !== 'verified' && record.verificationStatus !== 'cached')) return false
  switch (record.sourceProvider) {
    case 'tmdb': return config.tmdbEnabled === true && Boolean(config.tmdbApiKey?.trim())
    case 'tvmaze': return config.tvmazeEnabled === true
    case 'tvdb': return config.tvdbEnabled === true && Boolean(config.tvdbApiKey?.trim())
    case 'xmltv':
    case 'xtream':
    case 'embedded':
    case 'curated':
    case 'tv-logo':
    case 'local':
    case 'user-custom':
    case 'media-server':
    case 'stalker':
      return true
    default:
      return false
  }
}

function metadataAttribution(provider: string): string {
  return provider in METADATA_ATTRIBUTIONS
    ? METADATA_ATTRIBUTIONS[provider as keyof typeof METADATA_ATTRIBUTIONS].attributionText
    : 'Verified Metadata Service'
}

const BUNDLED_MOVIE_POSTERS = new Map(curatedMovies.filter((m) => m.art).map((m) => [m.id, m.posterUrl || m.art]))
const BUNDLED_MOVIE_BACKDROPS = new Map(curatedMovies.filter((m) => m.backdropUrl).map((m) => [m.id, m.backdropUrl!]))
const BUNDLED_SERIES_POSTERS = new Map(curatedSeries.filter((s) => s.art).map((s) => [s.id, s.posterUrl || s.art]))
const BUNDLED_SERIES_BACKDROPS = new Map(curatedSeries.filter((s) => s.backdropUrl).map((s) => [s.id, s.backdropUrl!]))

export function getExpectedAspectRatio(type: ArtworkType): '2:3' | '16:9' | '1:1' {
  switch (type) {
    case 'movie-poster':
    case 'series-poster':
    case 'season-artwork':
    case 'book-cover':
    case 'collection-poster':
      return '2:3'
    case 'movie-backdrop':
    case 'series-backdrop':
    case 'cinematic-backdrop':
    case 'collection-backdrop':
    case 'fanart':
    case 'movie-logo':
    case 'series-logo':
    case 'title-logo':
    case 'clearart':
    case 'banner':
    case 'episode-still':
    case 'epg-programme-artwork':
    case 'programme-still':
    case 'documentary-artwork':
    case 'genre-artwork':
      return '16:9'
    case 'channel-logo':
    case 'channel-icon':
    case 'radio-station-artwork':
    case 'radio-programme-artwork':
    case 'album-artwork':
    case 'artist-image':
    case 'podcast-artwork':
    case 'podcast-episode-artwork':
    case 'audiobook-cover':
      return '1:1'
    default:
      return '16:9'
  }
}

export function toCustomArtworkType(t: ArtworkType): CustomArtworkType | undefined {
  switch (t) {
    case 'channel-logo':
    case 'movie-poster':
    case 'movie-backdrop':
    case 'series-poster':
    case 'series-backdrop':
    case 'episode-still':
    case 'epg-programme-artwork':
    case 'podcast-artwork':
    case 'audiobook-cover':
    case 'album-artwork':
    case 'book-cover':
    case 'title-logo':
    case 'documentary-artwork':
      return t
    default:
      return undefined
  }
}

export { isSourceQualifiedArtworkIdentity } from '../data/artworkEngine'

function lookupMetadataEngine(options: ResolveArtworkOptions, config = loadMetadataConfig(), tier: 'metadata' | 'bundled' = 'metadata'): ArtworkResolution | null {
  const { contentId, title, type, year, seasonNumber, episodeNumber, channelId } = options
  const aspectRatio = getExpectedAspectRatio(type)
  const isBundled = (record: ArtworkRecord): boolean => record.sourceProvider === 'embedded' || record.sourceProvider === 'curated'
  const isExternal=(record:ArtworkRecord):boolean=>record.sourceProvider==='tmdb'||record.sourceProvider==='tvmaze'||record.sourceProvider==='tvdb'
  // Persisted local/provider/XMLTV/user-custom registry rows are not
  // consented metadata. Current source/local/explicit-custom arguments own
  // their tiers; a historical registry row cannot substitute for admission.
  const eligible = (record: ArtworkRecord | null | undefined): record is ArtworkRecord =>
    isArtworkRecordDisplayEligible(record, config) && record.artworkType === type &&
    (tier === 'bundled' ? isBundled(record) : isExternal(record)) &&
    isValidArtForRole(record.sourceUrl, type, title)

  // Season artwork lookup
  if (type === 'season-artwork' && contentId && seasonNumber != null && !isSourceQualifiedArtworkIdentity(contentId)) {
    const cleanId = contentId.replace(/^series:/, '')
    const seasonKeys = [`season-artwork:${cleanId}:s${seasonNumber}`, `season-artwork:series:${cleanId}:s${seasonNumber}`, `season:${cleanId}:${seasonNumber}`]
    const seasonRec = !/^[^:/]+$/.test(cleanId) ? undefined : seasonKeys
      .map(key => ({key, record: artworkEngine.getArtwork(key, 'season-artwork')}))
      .find(({key,record}) => eligible(record) && record.id === key &&
        (record.contentId === cleanId || record.contentId === `series:${cleanId}`) &&
        record.seasonNumber === seasonNumber)?.record
    if (eligible(seasonRec)) {
      return {
        src: seasonRec.sourceUrl.trim(),
        provider: tier,
        isGenuine: true,
        aspectRatio,
        attribution: seasonRec.attribution,
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: tier,
          selectedUrl: seasonRec.sourceUrl.trim(),
          suitabilityScore: 0.95,
          confidence: seasonRec.confidence,
          rationale: `Matched season ${seasonNumber} artwork in central registry`,
        },
      }
    }
  }

  // Episode still lookup: source-scoped external records require their
  // canonical full episode owner plus explicit verified metadata binding.
  if (type === 'episode-still' && contentId && seasonNumber != null && episodeNumber != null) {
    const imported = isSourceQualifiedArtworkIdentity(contentId)
    const episodeRef = contentId.match(imported ? /^episode:((?:ms|xt):[^:/]+:[^:/]+)\/([^:/]+)$/ : /^episode:([^:/]+)\/([^:/]+)$/)
    const cleanId = episodeRef?.[1] ?? contentId.replace(/^series:/, '')
    const epKey = `episode:still:${cleanId}:${seasonNumber}:${episodeNumber}`
    const curated = !imported ? curatedSeries.find(series => series.id === cleanId) : undefined
    const curatedEpisode = curated?.seasons.flat().find(ep => ep.season === seasonNumber && ep.number === episodeNumber)
    const expectedEpisode = episodeRef ? contentId : curatedEpisode ? `episode:${cleanId}/${curatedEpisode.id}` : undefined
    const exactCoordinate = !curated || Boolean(curatedEpisode && (!episodeRef || episodeRef[2] === curatedEpisode.id))
    const epStill = (imported ? Boolean(episodeRef) : /^[^:/]+$/.test(cleanId)) && exactCoordinate
      ? artworkEngine.getArtwork(epKey, 'episode-still') : null
    if (eligible(epStill) && epStill.id === epKey && epStill.seasonNumber === seasonNumber &&
        epStill.episodeNumber === episodeNumber &&
        (imported ? epStill.contentId === contentId && tier === 'metadata' &&
          (epStill.sourceProvider === 'tmdb' || epStill.sourceProvider === 'tvmaze' || epStill.sourceProvider === 'tvdb') &&
          hasImportedMetadataBinding(epStill) :
          (epStill.contentId === epKey || (expectedEpisode && epStill.contentId === expectedEpisode)))) {
      return {
        src: epStill.sourceUrl.trim(),
        provider: tier,
        isGenuine: true,
        aspectRatio,
        attribution: epStill.attribution,
        registrySourceProvider: epStill.sourceProvider,
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: tier,
          selectedUrl: epStill.sourceUrl.trim(),
          suitabilityScore: 0.95,
          confidence: epStill.confidence,
          rationale: `Matched episode S${seasonNumber}E${episodeNumber} still in central registry`,
        },
      }
    }
  }

  // Bundled season/episode records are a separate, lowest-priority tier.
  // Other bundled roles retain their curated catalogue lookup below.
  if (tier === 'bundled') return null

  // Direct contentId lookup in metadata engine
  if (contentId && type !== 'season-artwork' && type !== 'episode-still') {
    const byId = artworkEngine.getArtwork(contentId, type)
    const isExternalMetadata = byId?.sourceProvider === 'tmdb' || byId?.sourceProvider === 'tvmaze' || byId?.sourceProvider === 'tvdb'
    const imdb=normalizeArtworkImdbId(options.imdbId)
    const matchingImdb=Boolean(imdb&&byId?.identityBinding?.kind==='imdb'&&
      byId.identityBinding.ownerId===contentId&&normalizeArtworkImdbId(byId.identityBinding.value)===imdb&&
      normalizeArtworkImdbId(byId.sourceIdentifier)===imdb)
    const externalIdentityMatches = !isExternalMetadata || !isSourceQualifiedArtworkIdentity(contentId) || !options.imdbId || matchingImdb
    const displayIdentityMatches=Boolean(byId&&(matchingImdb||
      (canonicalizeTitle(byId.title).cleanTitle.toLowerCase()===canonicalizeTitle(title).cleanTitle.toLowerCase()&&
        (year==null||year===byId.year))))
    if (eligible(byId) && byId.contentId === contentId && externalIdentityMatches && displayIdentityMatches) {
      return {
        src: byId.sourceUrl.trim(),
        provider: 'metadata',
        isGenuine: true,
        aspectRatio,
        attribution: byId.attribution || metadataAttribution(byId.sourceProvider),
        registrySourceProvider:byId.sourceProvider,
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: 'metadata',
          selectedUrl: byId.sourceUrl.trim(),
          suitabilityScore: 0.95,
          confidence: byId.confidence,
          rationale: `Matched exact content identifier (${contentId}) in central registry`,
        },
      }
    }
  }

  // Title + year lookup in metadata engine (external enriched records only; bundled handled separately)
  // Imported owners require an exact registry binding; a same-name sibling is not proof.
  if (title && !isSourceQualifiedArtworkIdentity(contentId) && !/^(?:movie|series|episode):(?:tmdb|tvmaze|tvdb):/i.test(contentId??'') && type !== 'season-artwork' && type !== 'episode-still') {
    const enriched = artworkEngine.findArtwork(title, type, year, channelId, eligible)
    if (eligible(enriched)) {
      const isExternal = enriched.sourceProvider === 'tmdb' || enriched.sourceProvider === 'tvmaze' || enriched.sourceProvider === 'tvdb'
      if (isExternal) {
        return {
          src: enriched.sourceUrl.trim(),
          provider: 'metadata',
          isGenuine: true,
          aspectRatio,
          attribution: enriched.attribution || metadataAttribution(enriched.sourceProvider),
          registrySourceProvider:enriched.sourceProvider,
          diagnostics: {
            mediaId: contentId,
            title,
            role: type,
            selectedProvider: 'metadata',
            selectedUrl: enriched.sourceUrl.trim(),
            suitabilityScore: 0.95,
            confidence: enriched.confidence,
            rationale: `Matched title and year (${title}${year ? `, ${year}` : ''}) via ${enriched.sourceProvider.toUpperCase()}`,
          },
        }
      }
    }
  }

  return null
}

export function isValidArtForRole(url: string | null | undefined, targetRole: ArtworkType, contentTitle?: string | null): boolean {
  return validateArtworkSuitability(url, targetRole as ArtworkRole, undefined, contentTitle).isValid
}

/**
 * Resolves artwork using the configurable priority hierarchy while keeping
 * user custom artwork strictly at Priority 1.
 */
// Direct episode surfaces keep their explicit source/local/custom priority but
// must use the same canonical owner/coordinate and provider-consent admission.
export function resolveRegistryEpisodeStill(options: ResolveArtworkOptions): ArtworkResolution | null {
  if (options.type !== 'episode-still') return null
  const config = loadMetadataConfig()
  return lookupMetadataEngine(options, config) ?? lookupMetadataEngine(options, config, 'bundled')
}

export function resolveArtwork(options: ResolveArtworkOptions): ArtworkResolution {
  const { contentId, title, type, providerArt, localArt, year } = options
  const aspectRatio = getExpectedAspectRatio(type)
  const config = loadMetadataConfig()
  const preference = getArtworkSourcePreference(config.artworkSourcePreference)

  // Priority 1: User-selected custom artwork (always wins and survives refreshes)
  const customType = toCustomArtworkType(type)
  const custom = customType && contentId ? getCustomArtwork(contentId, customType) : undefined
  const customResult: ArtworkResolution | null = custom?.dataUrl
    ? {
        src: custom.dataUrl,
        provider: 'custom',
        isGenuine: true,
        aspectRatio,
        attribution: 'User Custom Artwork',
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: 'custom',
          selectedUrl: custom.dataUrl,
          suitabilityScore: 1.0,
          confidence: 1.0,
          rationale: 'Active user-assigned custom artwork',
        },
      }
    : null

  const localResult: ArtworkResolution | null =
    localArt && localArt.trim() && isValidArtForRole(localArt, type, title)
      ? {
          src: localArt.trim(),
          provider: 'local',
          isGenuine: true,
          aspectRatio,
          attribution: 'Local Media Artwork',
          diagnostics: {
            mediaId: contentId,
            title,
            role: type,
            selectedProvider: 'local',
            selectedUrl: localArt.trim(),
            suitabilityScore: 0.95,
            confidence: 0.95,
            rationale: 'Verified local sidecar or folder image asset',
          },
        }
      : null

  const stalkerOwner = Boolean(contentId?.startsWith('movie:stalker:'))
  const metadataResult = stalkerOwner ? null : lookupMetadataEngine(options, config)
  const embeddedResult = type === 'season-artwork' || type === 'episode-still'
    ? lookupMetadataEngine(options, config, 'bundled')
    : null

  // Normalize Sky metadata URLs when target role requires landscape
  const effectiveProviderArt = type.includes('backdrop') || type === 'episode-still' || type === 'epg-programme-artwork'
    ? declaredProgrammeArtworkAddress(providerArt) ?? providerArt : providerArt

  const providerResult: ArtworkResolution | null =
    effectiveProviderArt &&
    effectiveProviderArt.trim() &&
    (stalkerOwner || isOwnedStalkerArtwork(effectiveProviderArt) ? type==='movie-poster'&&isExactStalkerPoster(contentId,effectiveProviderArt) : validateArtworkSuitability(effectiveProviderArt, type as ArtworkRole, {
      contentTitle: title,
      acceptSourceArtwork: true,
      allowLocalNetwork: true,
    }).isValid)
      ? {
          src: effectiveProviderArt.trim(),
          provider: 'provider',
          isGenuine: true,
          aspectRatio,
          attribution: 'Connected Provider Metadata',
          diagnostics: {
            mediaId: contentId,
            title,
            role: type,
            selectedProvider: 'provider',
            selectedUrl: effectiveProviderArt.trim(),
            suitabilityScore: 0.9,
            confidence: 0.9,
            rationale: 'Supplied directly by connected source artwork',
          },
        }
      : null

  // Verified bundled curated artwork (for Kinora original titles)
  const curatedId = (prefix: 'movie' | 'series') => {
    const id=contentId?.startsWith(`${prefix}:`) ? contentId.slice(prefix.length+1) : undefined
    const record=prefix==='movie'?curatedMovies.find(m=>m.id===id):curatedSeries.find(s=>s.id===id)
    if(!record||canonicalizeTitle(record.title).cleanTitle.toLowerCase()!==canonicalizeTitle(title).cleanTitle.toLowerCase())return undefined
    const recordYear='year' in record?record.year:Number.parseInt(record.years,10)
    if(year!=null&&Number.isFinite(recordYear)&&year!==recordYear)return undefined
    return id
  }

  let bundledResult: ArtworkResolution | null = embeddedResult
  if (type === 'movie-poster' || type === 'movie-backdrop') {
    const id = curatedId('movie')
    const bundled = id && (type === 'movie-poster' ? BUNDLED_MOVIE_POSTERS : BUNDLED_MOVIE_BACKDROPS).get(id)
    if (bundled) {
      bundledResult = {
        src: bundled,
        provider: 'bundled',
        isGenuine: true,
        aspectRatio,
        attribution: 'Kinora Curated Artwork',
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: 'bundled',
          selectedUrl: bundled,
          suitabilityScore: 1.0,
          confidence: 1.0,
          rationale: 'Curated Kinora original title asset',
        },
      }
    }
  } else if (type === 'series-poster' || type === 'series-backdrop') {
    const id = curatedId('series')
    const bundled = id && (type === 'series-poster' ? BUNDLED_SERIES_POSTERS : BUNDLED_SERIES_BACKDROPS).get(id)
    if (bundled) {
      bundledResult = {
        src: bundled,
        provider: 'bundled',
        isGenuine: true,
        aspectRatio,
        attribution: 'Kinora Curated Artwork',
        diagnostics: {
          mediaId: contentId,
          title,
          role: type,
          selectedProvider: 'bundled',
          selectedUrl: bundled,
          suitabilityScore: 1.0,
          confidence: 1.0,
          rationale: 'Curated Kinora original title asset',
        },
      }
    }
  }

  const sourceResults = stalkerOwner ? [providerResult] : preference === 'provider-first'
    ? [providerResult, metadataResult, localResult, bundledResult]
    : preference === 'metadata-first'
      ? [metadataResult, localResult, providerResult, bundledResult]
      : [localResult, metadataResult, providerResult, bundledResult]
  const orderedResults = [customResult, ...sourceResults].filter((result): result is ArtworkResolution => Boolean(result?.src))
  const candidateDetails:NonNullable<ArtworkResolution['candidateDetails']>=[]
  for(const result of orderedResults){
    if(result.src&&!candidateDetails.some(candidate=>candidate.src===result.src)){
      candidateDetails.push({src:result.src,provider:result.provider,attribution:result.attribution})
    }
  }
  const candidateSrcs=candidateDetails.map(candidate=>candidate.src)
  const selected = orderedResults[0]
  if (selected) return { ...selected, candidateSrcs, candidateDetails }

  // Fallback: deliberate, branded Kinora missing-artwork design
  return {
    src: null,
    candidateSrcs: [],
    candidateDetails: [],
    provider: 'fallback',
    isGenuine: false,
    aspectRatio,
    diagnostics: {
      mediaId: contentId,
      title,
      role: type,
      selectedProvider: 'fallback',
      selectedUrl: null,
      suitabilityScore: 0.0,
      confidence: 0.0,
      rationale: 'No verified or suitable candidate found; using deliberate ambient fallback',
    },
  }
}
