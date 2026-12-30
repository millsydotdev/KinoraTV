/**
 * Centralised Content Artwork Engine for Kinora.
 *
 * Implements canonical content identification, multi-stage artwork matching,
 * distinct asset type management (posters vs backdrops vs stills vs logos),
 * raster/dimension validation, background enrichment, and audit completeness reporting.
 *
 * Strictly adheres to typography standard: zero em-dashes across all comments and text.
 */

import type { Channel, Programme, XtreamTitle } from './types'
import { declaredProgrammeArtworkAddress } from '../lib/programmeArtworkAddress'
import { movies as demoMovies, series as demoSeries } from './catalog'
import { DISCOVERED_RESOURCES } from './discoveredResources'
import {
  METADATA_ATTRIBUTIONS,
  loadMetadataConfig,
  searchMovieMetadata,
  searchSeriesMetadata,
  searchSeriesMetadataWithTvmazeStatus,
  searchExactArtworkMetadata,
  normalizeArtworkImdbId,
  type MovieMetadataDetails,
  type SeriesMetadataDetails,
} from './metadataProviders'
import { canonicalizeTitle, isGenericOrPromoGraphic, KNOWN_REMAKES, type ArtworkVerificationStatus } from './artworkMatch'
export { canonicalizeTitle, isGenericOrPromoGraphic, KNOWN_REMAKES, scoreArtworkMatch } from './artworkMatch'

/** Source-specific identifiers cannot be established by a title-only metadata search. */
export function isSourceQualifiedArtworkIdentity(contentId?: string): boolean {
  return !!contentId && /^(?:(?:movie|series|episode):(?:xt|ms|stalker|res|resource):|local-[a-z-]+:|(?:xt|ms|stalker|res|resource|local):)/.test(contentId)
}

export type ArtworkType =
  | 'movie-poster'
  | 'movie-backdrop'
  | 'movie-logo'
  | 'series-poster'
  | 'series-backdrop'
  | 'series-logo'
  | 'season-artwork'
  | 'episode-still'
  | 'programme-still'
  | 'programme-logo'
  | 'epg-programme-artwork'
  | 'cinematic-backdrop'
  | 'fanart'
  | 'title-logo'
  | 'clearart'
  | 'banner'
  | 'collection-poster'
  | 'collection-backdrop'
  | 'channel-logo'
  | 'channel-icon'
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

export type ArtworkOrientation = 'portrait' | 'landscape' | 'square'
export type ArtworkAspectRatio = '16:9' | '2:3' | '1:1' | 'custom'

export type ArtworkProvider =
  | 'xmltv'
  | 'xtream'
  | 'embedded'
  | 'curated'
  | 'tv-logo'
  | 'tmdb'
  | 'tvmaze'
  | 'tvdb'
  | 'local'
  | 'fallback'
  | 'user-custom'
  | 'media-server'
  | 'stalker'

export type { ArtworkVerificationStatus } from './artworkMatch'

export interface CandidateMatch {
  title: string
  year?: number
  provider: ArtworkProvider
  confidence: number
  artworkUrl: string
  aspectRatio: ArtworkAspectRatio
}

export interface ArtworkRecord {
  id: string
  contentId: string
  artworkType: ArtworkType
  title: string
  year?: number
  seasonNumber?: number
  episodeNumber?: number
  sourceUrl: string
  sourceProvider: ArtworkProvider
  sourceIdentifier?: string
  identityBinding?: { kind: 'imdb'; ownerId: string; value: string }
  aspectRatio: ArtworkAspectRatio
  orientation: ArtworkOrientation
  width?: number
  height?: number
  retrievalTime: number
  verificationStatus: ArtworkVerificationStatus
  confidence: number // 0.0 to 1.0
  cacheKey: string
  attribution?: string
  failureReason?: string
  candidateMatches?: CandidateMatch[]
}

export function hasImportedMetadataBinding(record: ArtworkRecord): boolean {
  const source = record.sourceProvider
  if (!isSourceQualifiedArtworkIdentity(record.contentId) ||
      (source !== 'tmdb' && source !== 'tvmaze' && source !== 'tvdb')) return true
  const binding = record.identityBinding
  const value = normalizeArtworkImdbId(binding?.value)
  return !!value && binding?.kind === 'imdb' && binding.ownerId === record.contentId &&
    value === normalizeArtworkImdbId(record.sourceIdentifier)
}

export interface ArtworkCategoryMetrics {
  artworkType: ArtworkType
  label: string
  aspectRatio: ArtworkAspectRatio
  orientation: ArtworkOrientation
  totalEligible: number
  alreadyPresent: number
  newlyRetrieved: number
  genuineFound: number
  missing: number
  failed: number
  ambiguous: number
  excluded: number
  excludedReason?: string
  averageConfidence: number | null
  genuinePercent: number
}

export interface ProviderMetrics {
  providerName: string
  providerKey: 'broadcaster' | 'tmdb' | 'tvmaze' | 'local'
  queries: number
  matches: number
  imagesRetrieved: number
  failed: number
  rejected: number
  statusNote: string
}

export interface MissingArtworkDetail {
  contentId: string
  title: string
  artworkType: ArtworkType
  category: string
  sourceName: string
  reason: string
}

export interface FailedArtworkDetail {
  contentId: string
  title: string
  artworkType: ArtworkType
  url: string
  failureReason: string
  retryCount: number
}

export interface AmbiguousArtworkDetail {
  contentId: string
  title: string
  artworkType: ArtworkType
  queryYear?: number
  candidates: CandidateMatch[]
  confidence: number
  reason: string
}

export interface SourceArtworkBreakdown {
  sourceId: string
  sourceName: string
  totalEligible: number
  genuineFound: number
  missing: number
  genuinePercent: number
  primaryType: string
}

export interface EpgInventoryMetrics {
  totalCachedRecords: number
  activeWindowProgrammes: number
  broadcastsWithArtwork: number
  broadcastLevelPercent: number
  uniqueProgrammeIdentities: number
  uniqueTitlesWithArtwork: number
  uniqueTitlePercent: number
  nativeIconCount: number
  crossGuideResolvedCount: number
  eligibleForEnrichment: number
  verifiedArtworkCount: number
  reconciliationExplanation: string
}

export type TrackedAuditArtworkType =
  | 'movie-poster'
  | 'movie-backdrop'
  | 'movie-logo'
  | 'series-poster'
  | 'series-backdrop'
  | 'series-logo'
  | 'season-artwork'
  | 'episode-still'
  | 'epg-programme-artwork'
  | 'radio-station-artwork'
  | 'album-artwork'
  | 'podcast-artwork'
  | 'audiobook-cover'
  | 'documentary-artwork'
  | 'channel-logo'

export interface ArtworkCompletenessAudit {
  epgInventory: EpgInventoryMetrics
  overallCoverage: {
    totalEligible: number
    totalAlreadyPresent: number
    totalNewlyRetrieved: number
    totalGenuine: number
    totalMissing: number
    totalFailed: number
    totalAmbiguous: number
    totalExcluded: number
    genuinePercent: number
    averageConfidence: number | null
  }
  categories: Record<TrackedAuditArtworkType, ArtworkCategoryMetrics>
  providerMetrics: ProviderMetrics[]
  sourceBreakdowns: SourceArtworkBreakdown[]
  missingItems: MissingArtworkDetail[]
  failedDownloads: FailedArtworkDetail[]
  ambiguousMatches: AmbiguousArtworkDetail[]
}

export interface EnrichmentProgress {
  isRunning: boolean
  isPaused: boolean
  totalEligible: number
  processed: number
  succeeded: number
  failed: number
  ambiguous: number
  providerWarnings: number
  skipped: number
  currentStage: string
  lastEnrichedTime?: number
}

/**
 * Checks whether an artwork record represents genuine verified artwork (not a logo, generic fallback, or gradient).
 */
export function isGenuineArtwork(record: ArtworkRecord | null | undefined): boolean {
  if (!record) return false
  if (record.verificationStatus !== 'verified' && record.verificationStatus !== 'cached') return false
  if (record.sourceProvider === 'fallback') return false
  if (record.artworkType === 'channel-logo') return false
  return Boolean(record.sourceUrl && record.sourceUrl.trim())
}

export interface EnrichmentCandidate {
  id: string
  title: string
  year?: number
  imdbId?: string
  type: 'movie' | 'series' | 'episode' | 'programme'
}

type SingleCandidateEnrichmentOutcome = 'enriched' | 'no-match' | 'not-stored' | 'failed'

interface PendingArtworkEnrichment {
  candidate: EnrichmentCandidate
  attemptKey: string
  resolve: (enriched: boolean) => void
}

/** Structural mutations are the sole registry write path. Programme lookup
 * misses must not scan the entire artwork library once per visible channel. */
class ArtworkRegistry extends Map<string,ArtworkRecord>{
  programmeRevision=0
  override set(key:string,record:ArtworkRecord):this{
    if(this.get(key)?.artworkType==='epg-programme-artwork'||record.artworkType==='epg-programme-artwork')this.programmeRevision++
    return super.set(key,record)
  }
  override delete(key:string):boolean{
    if(this.get(key)?.artworkType==='epg-programme-artwork')this.programmeRevision++
    return super.delete(key)
  }
  override clear():void{
    this.programmeRevision++
    super.clear()
  }
}

/**
 * In-memory artwork registry, rich metadata cache, and disk persistence bridge.
 */
class ContentArtworkEngine {
  private registry = new ArtworkRegistry()
  private programmeLookupRevision=-1
  private programmeLookup=new Map<string,ArtworkRecord>()
  private metadataDetails = new Map<string, MovieMetadataDetails | SeriesMetadataDetails>()
  private failedUrls = new Map<string, { reason: string; count: number; lastTried: number }>()
  private listeners = new Set<(progress: EnrichmentProgress) => void>()
  private artworkSubscribers = new Set<() => void>()
  private cancelRequested = false
  private playbackActive = false
  private currentBatchIndex = 0
  private userResolutions = new Map<string, CandidateMatch>()
  private onDemandQueue: PendingArtworkEnrichment[] = []
  private onDemandRequests = new Map<string, Promise<boolean>>()
  private onDemandAttempted = new Map<string, number>()
  private onDemandRunning = 0
  private queuedCandidates: EnrichmentCandidate[] = []
  private enrichmentState: EnrichmentProgress = {
    isRunning: false,
    isPaused: false,
    totalEligible: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    ambiguous: 0,
    providerWarnings: 0,
    skipped: 0,
    currentStage: 'Idle',
  }

  public subscribe(listener: (progress: EnrichmentProgress) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public subscribeArtwork(listener: () => void): () => void {
    this.artworkSubscribers.add(listener)
    return () => this.artworkSubscribers.delete(listener)
  }

  private notifyListeners() {
    for (const listener of this.listeners) {
      listener(this.enrichmentState)
    }
  }

  private notifyArtworkSubscribers() {
    for (const listener of this.artworkSubscribers) {
      listener()
    }
  }

  public setPlaybackActive(active: boolean): void {
    const wasActive = this.playbackActive
    this.playbackActive = active
    if (wasActive && !active) {
      this.drainOnDemandQueue()
    }
  }

  public isPlaybackActive(): boolean {
    return this.playbackActive
  }

  public getMetadataDetails(contentId: string): MovieMetadataDetails | SeriesMetadataDetails | null {
    if (!contentId) return null
    return this.metadataDetails.get(contentId) ?? null
  }

  public setMetadataDetails(contentId: string, details: MovieMetadataDetails | SeriesMetadataDetails): void {
    if (isSourceQualifiedArtworkIdentity(contentId)) return
    this.metadataDetails.set(contentId, details)
    // Also register discovered artwork variants from rich metadata
    const isSeries = 'seasons' in details
    const posterType: ArtworkType = isSeries ? 'series-poster' : 'movie-poster'
    const backdropType: ArtworkType = isSeries ? 'series-backdrop' : 'movie-backdrop'
    const logoType: ArtworkType = isSeries ? 'series-logo' : 'movie-logo'
    const prov: ArtworkProvider = details.provider ?? 'tmdb'
    const attribution = METADATA_ATTRIBUTIONS[prov]?.attributionText

    if (details.posterUrl) {
      this.upsertEnrichedRecord({
        id: `${posterType}:${contentId}`,
        contentId,
        artworkType: posterType,
        title: details.title,
        year: details.year,
        sourceUrl: details.posterUrl,
        sourceProvider: prov,
        sourceIdentifier: details.imdbId || details.id,
        aspectRatio: '2:3',
        orientation: 'portrait',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.95,
        cacheKey: `${posterType}:${contentId}`,
        attribution,
      })
    }
    if (details.backdropUrl) {
      this.upsertEnrichedRecord({
        id: `${backdropType}:${contentId}`,
        contentId,
        artworkType: backdropType,
        title: details.title,
        year: details.year,
        sourceUrl: details.backdropUrl,
        sourceProvider: prov,
        sourceIdentifier: details.imdbId || details.id,
        aspectRatio: '16:9',
        orientation: 'landscape',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.95,
        cacheKey: `${backdropType}:${contentId}`,
        attribution,
      })
    }
    if (details.logoUrl) {
      this.upsertEnrichedRecord({
        id: `${logoType}:${contentId}`,
        contentId,
        artworkType: logoType,
        title: details.title,
        year: details.year,
        sourceUrl: details.logoUrl,
        sourceProvider: prov,
        sourceIdentifier: details.imdbId || details.id,
        aspectRatio: '16:9',
        orientation: 'landscape',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.95,
        cacheKey: `${logoType}:${contentId}`,
        attribution,
      })
    }
    if (isSeries) {
      for (const season of details.seasons) {
        if (season.posterUrl) {
          const sKey = `season-artwork:${contentId}:s${season.seasonNumber}`
          this.upsertEnrichedRecord({
            id: sKey,
            contentId,
            artworkType: 'season-artwork',
            title: `${details.title} - Season ${season.seasonNumber}`,
            seasonNumber: season.seasonNumber,
            sourceUrl: season.posterUrl,
            sourceProvider: prov,
            aspectRatio: '2:3',
            orientation: 'portrait',
            retrievalTime: Date.now(),
            verificationStatus: 'verified',
            confidence: 0.95,
            cacheKey: sKey,
            attribution,
          })
        }
        for (const ep of season.episodes) {
          if (ep.stillUrl) {
            const cleanId = contentId.replace(/^series:/, '')
            const epKey = `episode:still:${cleanId}:${ep.seasonNumber}:${ep.episodeNumber}`
            this.upsertEnrichedRecord({
              id: epKey,
              contentId: epKey,
              artworkType: 'episode-still',
              title: `${details.title} S${ep.seasonNumber}E${ep.episodeNumber}`,
              seasonNumber: ep.seasonNumber,
              episodeNumber: ep.episodeNumber,
              sourceUrl: ep.stillUrl,
              sourceProvider: prov,
              aspectRatio: '16:9',
              orientation: 'landscape',
              retrievalTime: Date.now(),
              verificationStatus: 'verified',
              confidence: 0.95,
              cacheKey: epKey,
              attribution,
            })
          }
        }
      }
    }

    this.persistMetadataCache()
    this.persistToStorage()
    this.notifyArtworkSubscribers()
  }

  private upsertEnrichedRecord(record: ArtworkRecord): boolean {
    const existing = this.registry.get(record.id)
    // Never overwrite manual user resolutions or higher-confidence verified records with lower confidence
    if (this.userResolutions.has(record.contentId)) return false
    if (
      existing &&
      existing.sourceProvider !== 'embedded' &&
      existing.sourceProvider !== 'fallback' &&
      existing.sourceUrl &&
      hasImportedMetadataBinding(existing) && existing.confidence > record.confidence
    ) {
      return false
    }
    this.registry.set(record.id, record)
    return true
  }

  /**
   * Queues an item for low-priority on-demand metadata enrichment when external providers are enabled.
   * Deduplicates requests, enforces max concurrency of 2, and yields automatically during playback.
   */
  public requestEnrichment(candidate: EnrichmentCandidate): Promise<boolean> {
    if (isSourceQualifiedArtworkIdentity(candidate.id) && (!normalizeArtworkImdbId(candidate.imdbId) ||
      (candidate.type !== 'movie' && candidate.type !== 'series'))) return Promise.resolve(false)

    const config = loadMetadataConfig()
    const hasProvider =
      (candidate.type === 'movie' && ((config.tmdbEnabled && Boolean(config.tmdbApiKey.trim())) || (config.tvdbEnabled && Boolean(config.tvdbApiKey?.trim())))) ||
      (candidate.type !== 'movie' && ((config.tmdbEnabled && Boolean(config.tmdbApiKey.trim())) || config.tvmazeEnabled || (config.tvdbEnabled && Boolean(config.tvdbApiKey?.trim()))))

    if (!hasProvider || !candidate.id || !candidate.title.trim()) return Promise.resolve(false)

    const attemptKey = `${candidate.type}:${candidate.id}${isSourceQualifiedArtworkIdentity(candidate.id) ? `:${normalizeArtworkImdbId(candidate.imdbId)}` : ''}`
    const pending = this.onDemandRequests.get(attemptKey)
    if (pending) return pending
    const now = Date.now()
    for (const [id, triedAt] of this.onDemandAttempted) {
      if (now - triedAt >= 10 * 60 * 1000) this.onDemandAttempted.delete(id)
    }
    const lastAttempt = this.onDemandAttempted.get(attemptKey)
    // Backoff: don't re-query the same item within 10 minutes
    if (lastAttempt && now - lastAttempt < 10 * 60 * 1000) return Promise.resolve(false)
    if (this.onDemandQueue.length >= 100) return Promise.resolve(false)

    let resolve!: (enriched: boolean) => void
    const request = new Promise<boolean>((done) => { resolve = done })
    this.onDemandRequests.set(attemptKey, request)
    this.onDemandQueue.push({ candidate, attemptKey, resolve })
    this.drainOnDemandQueue()
    return request
  }

  private drainOnDemandQueue(): void {
    if (this.playbackActive) return
    const MAX_CONCURRENT = 2
    while (this.onDemandRunning < MAX_CONCURRENT && this.onDemandQueue.length > 0) {
      const next = this.onDemandQueue.shift()
      if (!next) break
      this.onDemandRunning++
      if (this.onDemandAttempted.size >= 500) {
        const oldestAttempt = this.onDemandAttempted.keys().next().value
        if (oldestAttempt) this.onDemandAttempted.delete(oldestAttempt)
      }
      this.onDemandAttempted.set(next.attemptKey, Date.now())
      void this.enrichSingleCandidate(next.candidate)
        .then(outcome => next.resolve(outcome === 'enriched'), () => next.resolve(false))
        .finally(() => {
          this.onDemandRunning--
          this.onDemandRequests.delete(next.attemptKey)
          this.drainOnDemandQueue()
          this.notifyArtworkSubscribers()
        })
    }
  }

  private searchEnrichment(item: EnrichmentCandidate) {
    if (isSourceQualifiedArtworkIdentity(item.id)) {
      const imdbId = normalizeArtworkImdbId(item.imdbId)
      return imdbId && (item.type === 'movie' || item.type === 'series')
        ? searchExactArtworkMetadata(item.type, imdbId) : Promise.resolve([])
    }
    return item.type === 'movie'
      ? searchMovieMetadata(item.title, item.year, { imdbId: item.imdbId })
      : searchSeriesMetadata(item.title, item.year, { imdbId: item.imdbId })
  }

  private async enrichSingleCandidate(item: EnrichmentCandidate): Promise<SingleCandidateEnrichmentOutcome> {
    if (this.playbackActive) return 'not-stored'
    try {
      const results = await this.searchEnrichment(item)

      if (results.length === 0) return 'no-match'

      const prior = new Map<string, ArtworkRecord | undefined>()
      for (const res of results) {
        const url = res.artworkType.includes('backdrop') ? res.backdropUrl : res.posterUrl
        if (!url) continue
        const key = `${res.artworkType}:${item.id}`
        const previous = this.registry.get(key)
        if (previous?.sourceUrl === url && previous.sourceProvider === res.provider
          && previous.sourceIdentifier === (res.imdbId || res.providerId) && hasImportedMetadataBinding(previous)) continue
        const accepted = this.upsertEnrichedRecord({
          id: key,
          contentId: item.id,
          artworkType: res.artworkType,
          title: item.title,
          year: res.year ?? item.year,
          sourceUrl: url,
          sourceProvider: res.provider,
          sourceIdentifier: res.imdbId || res.providerId,
          ...(isSourceQualifiedArtworkIdentity(item.id) && normalizeArtworkImdbId(item.imdbId) ? {
            identityBinding: { kind: 'imdb' as const, ownerId: item.id, value: normalizeArtworkImdbId(item.imdbId)! },
          } : {}),
          aspectRatio: res.aspectRatio,
          orientation: res.artworkType.includes('backdrop') ? 'landscape' : 'portrait',
          retrievalTime: Date.now(),
          verificationStatus: 'verified',
          confidence: res.confidence,
          cacheKey: key,
          attribution: METADATA_ATTRIBUTIONS[res.provider]?.attributionText,
        })
        if (accepted && !prior.has(key)) prior.set(key, previous)
      }

      if (!prior.size) return 'no-match'
      if (!this.persistToStorage([...prior.keys()])) {
        for (const [key, record] of prior) {
          if (record) this.registry.set(key, record)
          else this.registry.delete(key)
        }
        // A write refusal may be retried immediately without waiting out provider backoff.
        this.onDemandAttempted.delete(`${item.type}:${item.id}${isSourceQualifiedArtworkIdentity(item.id) ? `:${normalizeArtworkImdbId(item.imdbId)}` : ''}`)
        return 'not-stored'
      }
      this.notifyArtworkSubscribers()
      return 'enriched'
    } catch {
      return 'failed'
    }
  }

  constructor() {
    this.seedCuratedCatalogue()
    this.restoreFromStorage()
  }

  private seedCuratedCatalogue() {
    // 1. Seed demo movies (portrait posters + landscape backdrops)
    for (const m of demoMovies) {
      const posterId = `movie:poster:${m.id}`
      this.registry.set(posterId, {
        id: posterId,
        contentId: `movie:${m.id}`,
        artworkType: 'movie-poster',
        title: m.title,
        year: m.year,
        sourceUrl: m.posterUrl || m.art,
        sourceProvider: 'embedded',
        sourceIdentifier: m.id,
        aspectRatio: '2:3',
        orientation: 'portrait',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 1.0,
        cacheKey: `movie:poster:${m.id}`,
        attribution: 'Kinora Original Artwork',
      })

      if (m.backdropUrl) {
        const backdropId = `movie:backdrop:${m.id}`
        this.registry.set(backdropId, {
          id: backdropId,
          contentId: `movie:${m.id}`,
          artworkType: 'movie-backdrop',
          title: m.title,
          year: m.year,
          sourceUrl: m.backdropUrl,
          sourceProvider: 'embedded',
          sourceIdentifier: m.id,
          aspectRatio: '16:9',
          orientation: 'landscape',
          retrievalTime: Date.now(),
          verificationStatus: 'verified',
          confidence: 1.0,
          cacheKey: `movie:backdrop:${m.id}`,
          attribution: 'Kinora Original Artwork',
        })
      }
    }

    // 2. Seed demo series (posters, backdrops, season artwork, and episode stills)
    for (const s of demoSeries) {
      const posterId = `series:poster:${s.id}`
      this.registry.set(posterId, {
        id: posterId,
        contentId: `series:${s.id}`,
        artworkType: 'series-poster',
        title: s.title,
        sourceUrl: s.posterUrl || s.art,
        sourceProvider: 'embedded',
        sourceIdentifier: s.id,
        aspectRatio: '2:3',
        orientation: 'portrait',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 1.0,
        cacheKey: `series:poster:${s.id}`,
        attribution: 'Kinora Original Artwork',
      })

      if (s.backdropUrl) {
        const backdropId = `series:backdrop:${s.id}`
        this.registry.set(backdropId, {
          id: backdropId,
          contentId: `series:${s.id}`,
          artworkType: 'series-backdrop',
          title: s.title,
          sourceUrl: s.backdropUrl,
          sourceProvider: 'embedded',
          sourceIdentifier: s.id,
          aspectRatio: '16:9',
          orientation: 'landscape',
          retrievalTime: Date.now(),
          verificationStatus: 'verified',
          confidence: 1.0,
          cacheKey: `series:backdrop:${s.id}`,
          attribution: 'Kinora Original Artwork',
        })
      }

      // Episode stills are not season posters. The sample catalogue does not
      // supply independent season artwork; report absence rather than inventing it.
      s.seasons.forEach((seasonEps) => {
        for (const ep of seasonEps) {
          if (!ep.still?.trim()) continue // Decorative sampleArtwork is not an exact episode source.
          const epId = `episode:still:${s.id}:${ep.season}:${ep.number}`
          this.registry.set(epId, {
            id: epId,
            contentId: `episode:${s.id}/${ep.id}`,
            artworkType: 'episode-still',
            title: `${s.title} S${ep.season}E${ep.number}: ${ep.title}`,
            seasonNumber: ep.season,
            episodeNumber: ep.number,
            sourceUrl: ep.still,
            sourceProvider: 'embedded',
            sourceIdentifier: ep.id,
            aspectRatio: '16:9',
            orientation: 'landscape',
            retrievalTime: Date.now(),
            verificationStatus: 'verified',
            confidence: 1.0,
            cacheKey: epId,
            attribution: 'Kinora Original Still',
          })
        }
      })
    }

    // 3. Seed personal media library resources
    for (const res of DISCOVERED_RESOURCES) {
      if (!res.artworkUrl) continue
      let artType: ArtworkType = 'documentary-artwork'
      let ratio: ArtworkAspectRatio = '16:9'
      let orientation: ArtworkOrientation = 'landscape'

      if (res.category === 'radio') {
        artType = 'radio-station-artwork'
        ratio = '1:1'
        orientation = 'square'
      } else if (res.category === 'music') {
        artType = 'album-artwork'
        ratio = '1:1'
        orientation = 'square'
      } else if (res.category === 'podcasts') {
        artType = 'podcast-artwork'
        ratio = '1:1'
        orientation = 'square'
      } else if (res.category === 'audiobooks' || res.category === 'books') {
        artType = 'audiobook-cover'
        ratio = '2:3'
        orientation = 'portrait'
      } else if (res.category === 'documentaries' || res.category === 'nature-science') {
        artType = 'documentary-artwork'
        ratio = '16:9'
        orientation = 'landscape'
      }

      const resKey = `resource:${res.id}`
      this.registry.set(resKey, {
        id: resKey,
        contentId: `resource:${res.id}`,
        artworkType: artType,
        title: res.name,
        sourceUrl: res.artworkUrl,
        sourceProvider: 'curated',
        sourceIdentifier: res.id,
        aspectRatio: ratio,
        orientation,
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.95,
        cacheKey: resKey,
        attribution: res.provider,
      })
    }
  }

  private restoreFromStorage() {
    if (typeof localStorage === 'undefined') return
    try {
      const stored = localStorage.getItem('kinora.artwork_registry.v1')
      if (stored) {
        const parsed = JSON.parse(stored) as Record<string, ArtworkRecord>
        for (const [k, v] of Object.entries(parsed)) {
          // Legacy seed entries mislabelled the first episode still as a season poster.
          if (v.sourceProvider === 'embedded' && v.artworkType === 'season-artwork') continue
          // Earlier bundled demo builds registered recycled series illustrations as episode stills.
          // Preserve only an exact current catalogue-provided still, never a legacy invented role.
          if (v.sourceProvider === 'embedded' && v.artworkType === 'episode-still') {
            const seeded = this.registry.get(k)
            if (!seeded || seeded.artworkType !== 'episode-still' || !seeded.sourceUrl?.trim() ||
                seeded.id !== v.id || seeded.contentId !== v.contentId ||
                seeded.sourceUrl !== v.sourceUrl || seeded.sourceProvider !== 'embedded') continue
          }
          if (v.sourceProvider === 'embedded' && (v.artworkType === 'movie-backdrop' || v.artworkType === 'series-backdrop')) {
            const backdrop = v.artworkType === 'movie-backdrop'
              ? demoMovies.find((m) => m.id === v.sourceIdentifier)?.backdropUrl
              : demoSeries.find((s) => s.id === v.sourceIdentifier)?.backdropUrl
            if (!backdrop || v.sourceUrl !== backdrop) continue
          }
          if (!this.registry.has(k) || (v.sourceProvider !== 'embedded' && v.sourceUrl)) {
            this.registry.set(k, v)
          }
        }
      }
      const metaRaw = localStorage.getItem('kinora.metadata_cache.v1')
      if (metaRaw) {
        const parsedMeta = JSON.parse(metaRaw) as Record<string, MovieMetadataDetails | SeriesMetadataDetails>
        for (const [k, v] of Object.entries(parsedMeta)) {
          this.metadataDetails.set(k, v)
        }
      }
    } catch {}
  }

  private persistMetadataCache() {
    if (typeof localStorage === 'undefined') return
    try {
      const obj: Record<string, MovieMetadataDetails | SeriesMetadataDetails> = {}
      const entries = Array.from(this.metadataDetails.entries()).slice(-300)
      for (const [k, v] of entries) {
        obj[k] = v
      }
      localStorage.setItem('kinora.metadata_cache.v1', JSON.stringify(obj))
    } catch {}
  }

  private persistToStorage(requiredKeys: string[] = []): boolean {
    if (typeof localStorage === 'undefined') return false
    try {
      const obj: Record<string, ArtworkRecord> = {}
      // Keep most relevant 2000 entries
      const requested = new Set(requiredKeys)
      const selected = requiredKeys.flatMap(key => {
        const entry = this.registry.get(key)
        return entry ? [[key, entry] as const] : []
      })
      const older = Array.from(this.registry.entries()).filter(([key]) => !requested.has(key))
      const entries = [...selected, ...older].slice(0, 2000)
      for (const [k, v] of entries) {
        obj[k] = v
      }
      localStorage.setItem('kinora.artwork_registry.v1', JSON.stringify(obj))
      return true
    } catch {
      return false
    }
  }

  public getArtwork(contentId: string, preferredType?: ArtworkType): ArtworkRecord | null {
    if (preferredType) {
      const directKey = `${preferredType}:${contentId}`
      const direct = this.registry.get(directKey)
      if (direct && direct.artworkType === preferredType && (!isSourceQualifiedArtworkIdentity(contentId) || direct.contentId === contentId)) return direct
    }
    const exactId = this.registry.get(contentId)
    if (exactId && (!preferredType || exactId.artworkType === preferredType) &&
      (!isSourceQualifiedArtworkIdentity(contentId) || exactId.contentId === contentId)) {
      return exactId
    }
    // Preserve direct/exact-key precedence above and original Map insertion
    // order in the fallback. One lazy index build per programme mutation now
    // replaces O(registry size) on each distinct channel-card miss.
    if(preferredType==='epg-programme-artwork'){
      if(this.programmeLookupRevision!==this.registry.programmeRevision){
        const indexed=new Map<string,ArtworkRecord>()
        for(const record of this.registry.values()){
          if(record.artworkType===preferredType&&!indexed.has(record.contentId))indexed.set(record.contentId,record)
        }
        this.programmeLookup=indexed
        this.programmeLookupRevision=this.registry.programmeRevision
      }
      return this.programmeLookup.get(contentId)??null
    }
    // Search by contentId
    for (const record of this.registry.values()) {
      if (record.contentId === contentId) {
        if (!preferredType || record.artworkType === preferredType) {
          return record
        }
      }
    }
    return null
  }

  public registerRecord(record: ArtworkRecord): void {
    this.registry.set(record.id, record)
    this.persistToStorage()
  }

  public registerProgrammeIcon(programme: Programme, channel?: Channel): ArtworkRecord | null {
    if (!programme.icon || !programme.icon.trim()) {
      return null
    }

    const iconUrl = programme.icon.trim()
    const progId = `epg:${programme.id || `${programme.channelId}:${programme.start}`}`

    // Refuse channel logos masquerading as programme art
    const isChannelLogo =
      Boolean(channel?.logoUrl && channel.logoUrl === iconUrl) ||
      /\/tv-logo\/|\/channel-logo\/|channel_icon/i.test(iconUrl)

    if (isChannelLogo) {
      const logoRecord: ArtworkRecord = {
        id: `logo:${progId}`,
        contentId: progId,
        artworkType: 'channel-logo',
        title: programme.title,
        sourceUrl: iconUrl,
        sourceProvider: 'xmltv',
        aspectRatio: '1:1',
        orientation: 'square',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.9,
        cacheKey: `logo:${iconUrl}`,
        failureReason: 'Channel logo detected; not classified as genuine programme artwork.',
      }
      this.registry.set(logoRecord.id, logoRecord)
      return null
    }

    // Sky metadata pd-image hosts the official 16:9 landscape still at /16-9
    const landscapeUrl = declaredProgrammeArtworkAddress(iconUrl) ?? iconUrl

    // Classify title logos and wordmarks separately from backdrops and stills
    const isTitleLogo = Boolean(
      /\/logos?\/|title[-_]logo|wordmark|clearart/i.test(landscapeUrl)
    )
    if (isTitleLogo) {
      const titleLogoRecord: ArtworkRecord = {
        id: `logo:${progId}`,
        contentId: progId,
        artworkType: 'series-logo',
        title: programme.title,
        sourceUrl: landscapeUrl,
        sourceProvider: 'xmltv',
        aspectRatio: '16:9',
        orientation: 'landscape',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.9,
        cacheKey: `logo:${landscapeUrl}`,
      }
      this.registry.set(titleLogoRecord.id, titleLogoRecord)
      return null
    }

    // Refuse generic category graphics or broadcaster promotional cards
    if (isGenericOrPromoGraphic(landscapeUrl, programme.title)) {
      const promoRecord: ArtworkRecord = {
        id: `promo:${progId}`,
        contentId: progId,
        artworkType: 'channel-logo',
        title: programme.title,
        sourceUrl: landscapeUrl,
        sourceProvider: 'xmltv',
        sourceIdentifier: channel?.id || programme.channelId,
        aspectRatio: '16:9',
        orientation: 'landscape',
        retrievalTime: Date.now(),
        verificationStatus: 'unresolved',
        confidence: 0.2,
        cacheKey: `promo:${landscapeUrl}`,
        failureReason: 'Generic category graphic or promotional channel card detected; not genuine programme artwork.',
      }
      this.registry.set(promoRecord.id, promoRecord)
      return null
    }

    // Classify portrait posters and covers (when no 16:9 landscape still is available)
    const isPortraitCover = Boolean(
      /\/cover$|poster|folder\.jpg/i.test(landscapeUrl) && !landscapeUrl.includes('/16-9')
    )
    if (isPortraitCover) {
      const posterRecord: ArtworkRecord = {
        id: `poster:${progId}`,
        contentId: progId,
        artworkType: 'season-artwork',
        title: programme.title,
        sourceUrl: landscapeUrl,
        sourceProvider: 'xmltv',
        aspectRatio: '2:3',
        orientation: 'portrait',
        retrievalTime: Date.now(),
        verificationStatus: 'verified',
        confidence: 0.9,
        cacheKey: `poster:${landscapeUrl}`,
      }
      this.registry.set(posterRecord.id, posterRecord)
      return posterRecord
    }

    const record: ArtworkRecord = {
      id: progId,
      contentId: progId,
      artworkType: 'epg-programme-artwork',
      title: programme.title,
      sourceUrl: landscapeUrl,
      sourceProvider: 'xmltv',
      sourceIdentifier: programme.channelId,
      aspectRatio: '16:9',
      orientation: 'landscape',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 0.95,
      cacheKey: `url:${iconUrl}`,
      attribution: 'XMLTV Broadcaster Metadata',
    }

    this.registry.set(record.id, record)
    return record
  }

  public registerFailedDownload(_contentId: string, url: string, reason: string): void {
    const prev = this.failedUrls.get(url)
    this.failedUrls.set(url, {
      reason,
      count: (prev?.count ?? 0) + 1,
      lastTried: Date.now(),
    })
  }

  public auditCompleteness(
    channels: Channel[],
    programmes: Programme[],
    xtreamMovies: XtreamTitle[] = [],
    xtreamSeries: XtreamTitle[] = [],
    totalCachedGuideRecords = 0,
  ): ArtworkCompletenessAudit {
    const categories: Record<TrackedAuditArtworkType, ArtworkCategoryMetrics> = {
      'movie-poster': {
        artworkType: 'movie-poster',
        label: 'Movie Posters',
        aspectRatio: '2:3',
        orientation: 'portrait',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'movie-backdrop': {
        artworkType: 'movie-backdrop',
        label: 'Movie Backdrops',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'movie-logo': {
        artworkType: 'movie-logo',
        label: 'Movie Title Logos',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'series-poster': {
        artworkType: 'series-poster',
        label: 'Series Posters',
        aspectRatio: '2:3',
        orientation: 'portrait',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'series-backdrop': {
        artworkType: 'series-backdrop',
        label: 'Series Backdrops',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'series-logo': {
        artworkType: 'series-logo',
        label: 'Series Title Logos',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'season-artwork': {
        artworkType: 'season-artwork',
        label: 'Season Artwork',
        aspectRatio: '2:3',
        orientation: 'portrait',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'episode-still': {
        artworkType: 'episode-still',
        label: 'Episode Stills',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'epg-programme-artwork': {
        artworkType: 'epg-programme-artwork',
        label: 'EPG Programme Artwork',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'radio-station-artwork': {
        artworkType: 'radio-station-artwork',
        label: 'Radio Station Artwork',
        aspectRatio: '1:1',
        orientation: 'square',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'album-artwork': {
        artworkType: 'album-artwork',
        label: 'Album Artwork',
        aspectRatio: '1:1',
        orientation: 'square',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'podcast-artwork': {
        artworkType: 'podcast-artwork',
        label: 'Podcast Artwork',
        aspectRatio: '1:1',
        orientation: 'square',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'audiobook-cover': {
        artworkType: 'audiobook-cover',
        label: 'Audiobook Covers',
        aspectRatio: '2:3',
        orientation: 'portrait',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'documentary-artwork': {
        artworkType: 'documentary-artwork',
        label: 'Documentary Key Art',
        aspectRatio: '16:9',
        orientation: 'landscape',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        averageConfidence: null,
        genuinePercent: 0,
      },
      'channel-logo': {
        artworkType: 'channel-logo',
        label: 'Channel Logos (Non-Programme)',
        aspectRatio: '1:1',
        orientation: 'square',
        totalEligible: 0,
        alreadyPresent: 0,
        newlyRetrieved: 0,
        genuineFound: 0,
        missing: 0,
        failed: 0,
        ambiguous: 0,
        excluded: 0,
        excludedReason: 'Channel logos are fetched through guarded Rust image path and strictly excluded from programme artwork counts',
        averageConfidence: null,
        genuinePercent: 0,
      },
    }

    const missingItems: MissingArtworkDetail[] = []
    const failedDownloads: FailedArtworkDetail[] = []
    const ambiguousMatches: AmbiguousArtworkDetail[] = []

    // These are declared candidate counts, not decoded-image receipts.
    const count = (role: TrackedAuditArtworkType, present: boolean) => {
      categories[role].totalEligible++
      if (present) categories[role].alreadyPresent++
      else categories[role].missing++
    }
    const hasUrl = (value: string | null | undefined) => Boolean(value?.trim())
    const hasBundledRole = (url: string | null | undefined) => Boolean(url?.startsWith('/art/') && url.trim())
    const config = loadMetadataConfig()
    const eligibleRecord = (record: ArtworkRecord | null | undefined, role: ArtworkType) => {
      if (!record || record.artworkType !== role || !isGenuineArtwork(record) || !hasImportedMetadataBinding(record)) return false
      if (record.sourceProvider === 'tmdb') return config.tmdbEnabled && Boolean(config.tmdbApiKey?.trim())
      if (record.sourceProvider === 'tvmaze') return config.tvmazeEnabled
      if (record.sourceProvider === 'tvdb') return config.tvdbEnabled && Boolean(config.tvdbApiKey?.trim())
      return true
    }
    let bundledEligible = 0
    let bundledPresent = 0
    const countBundled = (role: TrackedAuditArtworkType, present: boolean) => {
      count(role, present)
      bundledEligible++
      if (present) bundledPresent++
    }
    // 1. Keep distinct declared poster and landscape roles.
    for (const m of demoMovies) {
      countBundled('movie-poster', hasBundledRole(m.posterUrl || m.art))
      countBundled('movie-backdrop', hasBundledRole(m.backdropUrl) && m.backdropUrl !== (m.posterUrl || m.art))
    }
    const countXtream = (title: XtreamTitle, role: 'movie' | 'series') => {
      const contentId = `xt:${title.sourceId}:${title.id}`
      const posterRole = `${role}-poster` as const
      const backdropRole = `${role}-backdrop` as const
      const poster = hasUrl(title.artworkKey)
      const backdrop = hasUrl(title.backdropArtworkKey) && title.backdropArtworkKey !== title.artworkKey
      count(posterRole, poster)
      count(backdropRole, backdrop)
      for (const [artworkType, present] of [[posterRole, poster], [backdropRole, backdrop]] as const) {
        if (!present) missingItems.push({ contentId, title: title.name, artworkType, category: role === 'movie' ? 'Movies' : 'Series',
          sourceName: 'Xtream Provider', reason: 'Source metadata does not declare a distinct artwork identifier for this role.' })
      }
    }
    for (const xm of xtreamMovies) countXtream(xm, 'movie')

    // 2. A series poster or episode still is not exact season artwork.
    for (const series of demoSeries) {
      const owner = `series:${series.id}`
      const poster = series.posterUrl || series.art
      countBundled('series-poster', hasBundledRole(poster))
      countBundled('series-backdrop', hasBundledRole(series.backdropUrl) && series.backdropUrl !== poster)
      series.seasons.forEach((episodes, index) => {
        const seasonNumber = episodes[0]?.season ?? index + 1
        const seasonRecord = [
          this.registry.get(`season-artwork:${owner}:s${seasonNumber}`),
          this.registry.get(`season:${series.id}:${seasonNumber}`),
        ].find(record => record?.contentId === owner && record.seasonNumber === seasonNumber &&
          eligibleRecord(record, 'season-artwork') && record.sourceUrl !== poster &&
          !episodes.some(ep => ep.still === record.sourceUrl))
        count('season-artwork', Boolean(seasonRecord))
        bundledEligible++
        if (seasonRecord && (seasonRecord.sourceProvider === 'embedded' || seasonRecord.sourceProvider === 'curated')) bundledPresent++
        for (const ep of episodes) {
          countBundled('episode-still', hasBundledRole(ep.still) && ep.still !== poster && ep.still !== series.backdropUrl)
        }
      })
    }
    for (const xs of xtreamSeries) countXtream(xs, 'series')

    // 3. EPG programmes and inventory reconciliation
    const progMap = new Map<string, Programme>()
    let activeWindowProgrammes = 0
    let nativeIconCount = 0

    const channelById = new Map(channels.map(channel => [channel.id, channel]))
    const isProgrammeCandidate = (url: string | null | undefined, p: Programme) =>
      Boolean(url?.trim() && url !== channelById.get(p.channelId)?.logoUrl &&
        !/\/tv-logo\/|\/channel-logo\/|channel_icon|\/logos?\/|title[-_]logo|wordmark|clearart|(?:\/cover$|poster|folder\.jpg)/i.test(url) &&
        !isGenericOrPromoGraphic(url, p.title))
    const programmePresence = (p: Programme) => {
      const icon = declaredProgrammeArtworkAddress(p.icon)
      const native = isProgrammeCandidate(icon, p) && p.icon !== channelById.get(p.channelId)?.logoUrl
      const exactId = `epg:${p.id}`
      const generic = /^(news|न्यूज़|breaking news|daily news|weather|मौसम|special|स्पेशल|आस्था स्पेशल|आस्था भजन स्पेशल|teleshopping|shopping|live|off air|no information)$/i.test(p.title.trim())
      const record = p.id && channelById.has(p.channelId) && !generic
        ? this.getArtwork(exactId, 'epg-programme-artwork') : null
      const exact = Boolean(record?.contentId === exactId && (record.id===exactId||record.id===`epg-programme-artwork:${exactId}`) && record.sourceIdentifier === p.channelId &&
        record.title === p.title && record.sourceProvider === 'local' && record.verificationStatus === 'verified' &&
        eligibleRecord(record, 'epg-programme-artwork') && isProgrammeCandidate(record.sourceUrl, p))
      // An old XMLTV registry record is not evidence that the refreshed row has
      // an icon. Programme.art can also be a bundled genre fallback. Count only
      // the current supplied still or independently verified exact-owner candidate.
      return { native, present: native || exact }
    }
    const crossGuideResolvedCount = 0
    let broadcastsWithArtwork = 0
    for (const p of programmes) {
      activeWindowProgrammes++
      const result = programmePresence(p)
      if (result.native) nativeIconCount++
      if (result.present) broadcastsWithArtwork++
      const dedupKey = JSON.stringify([p.channelId, p.id, p.start])
      if (!progMap.has(dedupKey)) progMap.set(dedupKey, p)
    }

    // Check for ambiguous titles against known remakes to guarantee disambiguation
    for (const [titleLower, years] of Object.entries(KNOWN_REMAKES)) {
      for (const p of progMap.values()) {
        const { cleanTitle, extractedYear } = canonicalizeTitle(p.title)
        const ambId = `amb:epg:${p.id}`
        if (cleanTitle.toLowerCase() === titleLower && !extractedYear && !this.userResolutions.has(ambId) && !this.registry.has(ambId)) {
          categories['epg-programme-artwork'].ambiguous++
          ambiguousMatches.push({
            contentId: ambId,
            title: p.title,
            artworkType: 'epg-programme-artwork',
            candidates: years.map((yr) => ({
              title: `${cleanTitle} (${yr})`,
              year: yr,
              provider: 'tmdb',
              confidence: 0.5,
              artworkUrl: '',
              aspectRatio: '16:9',
            })),
            confidence: 0.5,
            reason: `Ambiguous title match: multiple productions exist (${years.join(', ')}). Year disambiguation required.`,
          })
          break
        }
      }
    }

    let verifiedArtworkCount = 0
    let eligibleForEnrichment = 0

    for (const p of progMap.values()) {
      categories['epg-programme-artwork'].totalEligible++
      if (programmePresence(p).present) {
        categories['epg-programme-artwork'].alreadyPresent++
        verifiedArtworkCount++
      } else {
        categories['epg-programme-artwork'].missing++
        eligibleForEnrichment++
        if (missingItems.length < 50) {
          missingItems.push({
            contentId: `epg:${p.id}`,
            title: p.title,
            artworkType: 'epg-programme-artwork',
            category: p.category || 'Television',
            sourceName: 'XMLTV Guide',
            reason: 'No distinct suitable icon or exact channel-owned artwork record is declared for this airing.',
          })
        }
      }
    }

    const broadcastLevelPercent = activeWindowProgrammes > 0
      ? Math.round((broadcastsWithArtwork / activeWindowProgrammes) * 100)
      : 0
    const uniqueTitlePercent = progMap.size > 0
      ? Math.round((verifiedArtworkCount / progMap.size) * 100)
      : 0

    const epgInventory: EpgInventoryMetrics = {
      totalCachedRecords: Math.max(0, totalCachedGuideRecords),
      activeWindowProgrammes,
      broadcastsWithArtwork,
      broadcastLevelPercent,
      uniqueProgrammeIdentities: progMap.size,
      uniqueTitlesWithArtwork: verifiedArtworkCount,
      uniqueTitlePercent,
      nativeIconCount,
      crossGuideResolvedCount,
      eligibleForEnrichment,
      verifiedArtworkCount,
      reconciliationExplanation:
        'Cached XMLTV count is the supplied guide summary total. Coverage counts declared suitable artwork candidates for exact channel/airing identities, not downloaded or decoded images. Same-title broadcasts are not automatically matched.',
    }

    // 4. Media resources
    for (const res of DISCOVERED_RESOURCES) {
      let targetType: ArtworkType | null = null
      if (res.category === 'radio') targetType = 'radio-station-artwork'
      else if (res.category === 'music') targetType = 'album-artwork'
      else if (res.category === 'podcasts') targetType = 'podcast-artwork'
      else if (res.category === 'audiobooks' || res.category === 'books') targetType = 'audiobook-cover'
      else if (res.category === 'documentaries' || res.category === 'nature-science') targetType = 'documentary-artwork'

      if (targetType) {
        categories[targetType].totalEligible++
        if (res.artworkUrl) {
          categories[targetType].alreadyPresent++
        } else {
          categories[targetType].missing++
          missingItems.push({
            contentId: `resource:${res.id}`,
            title: res.name,
            artworkType: targetType,
            category: res.category,
            sourceName: res.provider,
            reason: 'Resource portal does not declare a direct image endpoint.',
          })
        }
      }
    }

    // 5. Channel logos (strictly recorded separately, never counted as programme art)
    for (const c of channels) {
      categories['channel-logo'].totalEligible++
      if (c.logoUrl) {
        categories['channel-logo'].alreadyPresent++
      } else {
        categories['channel-logo'].missing++
      }
      categories['channel-logo'].excluded++
    }

    // Calculate totals and percentages
    let totalEligible = 0
    let totalAlreadyPresent = 0
    let totalNewlyRetrieved = 0
    let totalGenuine = 0
    let totalMissing = 0
    let totalFailed = 0
    let totalAmbiguous = 0
    let totalExcluded = 0

    for (const cat of Object.values(categories)) {
      cat.genuineFound = cat.alreadyPresent + cat.newlyRetrieved
      cat.genuinePercent = cat.totalEligible > 0 ? Math.round((cat.genuineFound / cat.totalEligible) * 100) : 0
      totalEligible += cat.totalEligible
      totalAlreadyPresent += cat.alreadyPresent
      totalNewlyRetrieved += cat.newlyRetrieved
      totalGenuine += cat.genuineFound
      totalMissing += cat.missing
      totalFailed += cat.failed
      totalAmbiguous += cat.ambiguous
      totalExcluded += cat.excluded
    }

    // Failed downloads from registry
    for (const [url, info] of this.failedUrls.entries()) {
      failedDownloads.push({
        contentId: url,
        title: url.split('/').pop() || 'Remote Image Asset',
        artworkType: 'epg-programme-artwork',
        url,
        failureReason: info.reason,
        retryCount: info.count,
      })
    }

    // Provider operation totals are not measured in this catalogue census.
    // Counts below describe candidates or registry records, not actual requests or decoded images.
    const localAssetCount = bundledPresent + DISCOVERED_RESOURCES.filter(r => hasUrl(r.artworkUrl)).length
    const providerMetrics: ProviderMetrics[] = [
      {
        providerName: 'Existing broadcaster metadata (XMLTV)',
        providerKey: 'broadcaster',
        queries: 0,
        matches: nativeIconCount,
        imagesRetrieved: 0,
        failed: 0,
        rejected: 0,
        statusNote: 'Declared XMLTV icon candidates; requests and image retrieval not measured',
      },
      {
        providerName: 'The Movie Database (TMDB)',
        providerKey: 'tmdb',
        queries: 0,
        matches: 0,
        imagesRetrieved: 0,
        failed: 0,
        rejected: 0,
        statusNote: config.tmdbEnabled
          ? 'Enabled configuration; request/match/retrieval totals not measured'
          : 'Disabled by default (Requires explicit opt-in and user API key in Settings > Metadata)',
      },
      {
        providerName: 'TVmaze Television API',
        providerKey: 'tvmaze',
        queries: 0,
        matches: 0,
        imagesRetrieved: 0,
        failed: 0,
        rejected: 0,
        statusNote: config.tvmazeEnabled
          ? 'Enabled configuration; request/match/retrieval totals not measured'
          : 'Disabled by default (Requires explicit opt-in in Settings > Metadata)',
      },
      {
        providerName: 'Existing local artwork & curated assets',
        providerKey: 'local',
        queries: 0,
        matches: localAssetCount,
        imagesRetrieved: 0,
        failed: 0,
        rejected: 0,
        statusNote: 'Declared local/curated candidates; decode and retrieval not measured',
      },
    ]

    // Source breakdowns
    const sourceBreakdowns: SourceArtworkBreakdown[] = [
      {
        sourceId: 'curated-cinema',
        sourceName: 'Curated Theatrical Catalogue',
        totalEligible: bundledEligible,
        genuineFound: bundledPresent,
        missing: bundledEligible - bundledPresent,
        genuinePercent: bundledEligible ? Math.round(bundledPresent / bundledEligible * 100) : 0,
        primaryType: 'Theatrical Posters & Backdrops',
      },
      {
        sourceId: 'curated-media',
        sourceName: 'Public Media Archives',
        totalEligible: DISCOVERED_RESOURCES.length,
        genuineFound: DISCOVERED_RESOURCES.filter((r) => Boolean(r.artworkUrl)).length,
        missing: DISCOVERED_RESOURCES.filter((r) => !r.artworkUrl).length,
        genuinePercent: Math.round((DISCOVERED_RESOURCES.filter((r) => Boolean(r.artworkUrl)).length / DISCOVERED_RESOURCES.length) * 100),
        primaryType: 'Audio, Covers & Key Art',
      },
    ]

    return {
      epgInventory,
      overallCoverage: {
        totalEligible,
        totalAlreadyPresent,
        totalNewlyRetrieved,
        totalGenuine,
        totalMissing,
        totalFailed,
        totalAmbiguous,
        totalExcluded,
        genuinePercent: totalEligible > 0 ? Math.round((totalGenuine / totalEligible) * 100) : 0,
        averageConfidence: null,
      },
      categories,
      providerMetrics,
      sourceBreakdowns,
      missingItems,
      failedDownloads,
      ambiguousMatches,
    }
  }

  public cancelEnrichment(): void {
    this.cancelRequested = true
    this.enrichmentState.isRunning = false
    this.enrichmentState.isPaused = false
    this.enrichmentState.currentStage = 'Enrichment cancelled.'
    this.notifyListeners()
  }

  public pauseEnrichment(): void {
    if (!this.enrichmentState.isRunning) return
    this.enrichmentState.isPaused = true
    this.enrichmentState.isRunning = false
    this.enrichmentState.currentStage = 'Enrichment paused.'
    this.notifyListeners()
  }

  public async resumeEnrichment(onProgress?: (progress: EnrichmentProgress) => void): Promise<void> {
    if (this.enrichmentState.isRunning) return
    this.cancelRequested = false
    this.enrichmentState.isPaused = false
    this.enrichmentState.isRunning = true
    this.enrichmentState.currentStage = 'Resuming enrichment...'
    if (onProgress) onProgress(this.enrichmentState)
    this.notifyListeners()
    await this.executeEnrichmentBatches(onProgress)
  }

  public resolveAmbiguous(contentId: string, candidate: CandidateMatch): void {
    this.userResolutions.set(contentId, candidate)
    const record: ArtworkRecord = {
      id: `resolved:${contentId}`,
      contentId,
      artworkType: 'epg-programme-artwork',
      title: candidate.title,
      year: candidate.year,
      sourceUrl: candidate.artworkUrl || '',
      sourceProvider: candidate.provider,
      aspectRatio: candidate.aspectRatio || '16:9',
      orientation: 'landscape',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 1.0,
      cacheKey: `resolved:${contentId}`,
      attribution: `Manual User Resolution: ${candidate.title}`,
    }
    this.registry.set(contentId, record)
    this.registry.set(record.id, record)
    this.persistToStorage()
    this.notifyListeners()
  }

  public async refreshSelected(contentIds: string[]): Promise<void> {
    for (const id of contentIds) {
      this.registry.delete(id)
      this.registry.delete(`art:${id}`)
      this.registry.delete(`resolved:${id}`)
    }
    this.persistToStorage()
    await this.runEnrichment()
  }

  public async runEnrichment(
    onProgress?: (progress: EnrichmentProgress) => void,
    extraCandidates?: EnrichmentCandidate[],
  ): Promise<void> {
    if (this.enrichmentState.isRunning) return

    const config = loadMetadataConfig()
    this.cancelRequested = false
    this.currentBatchIndex = 0
    this.enrichmentState = {
      isRunning: true,
      isPaused: false,
      totalEligible: 0,
      processed: 0,
      succeeded: 0,
      failed: 0,
      ambiguous: 0,
      providerWarnings: 0,
      skipped: 0,
      currentStage: 'Discovering un-enriched media and programme titles...',
    }
    if (onProgress) onProgress(this.enrichmentState)
    this.notifyListeners()

    this.queuedCandidates = []
    const queuedIds = new Set<string>()
    const enqueue = (c: EnrichmentCandidate) => {
      if (isSourceQualifiedArtworkIdentity(c.id) && (!normalizeArtworkImdbId(c.imdbId) ||
          (c.type !== 'movie' && c.type !== 'series'))) return
      if (queuedIds.has(c.id)) return
      queuedIds.add(c.id)
      this.queuedCandidates.push(c)
    }

    if (Array.isArray(extraCandidates)) {
      for (const c of extraCandidates) {
        enqueue(c)
      }
    }

    for (const m of demoMovies) {
      const id = `movie:${m.id}`
      const existing = this.registry.get(`movie-poster:${id}`)
      const hasVerifiedExternal =
        existing && (existing.sourceProvider === 'tmdb' || existing.sourceProvider === 'tvmaze' || existing.sourceProvider === 'tvdb')
      if (!hasVerifiedExternal) {
        enqueue({ id, title: m.title, year: m.year, imdbId: m.imdbId, type: 'movie' })
      }
    }
    for (const s of demoSeries) {
      const id = `series:${s.id}`
      const existing = this.registry.get(`series-poster:${id}`)
      const hasVerifiedExternal =
        existing && (existing.sourceProvider === 'tmdb' || existing.sourceProvider === 'tvmaze' || existing.sourceProvider === 'tvdb')
      if (!hasVerifiedExternal) {
        const sYear = s.years ? Number.parseInt(s.years.slice(0, 4), 10) || undefined : undefined
        enqueue({ id, title: s.title, year: sYear, imdbId: s.imdbId, type: 'series' })
      }
    }

    this.enrichmentState.totalEligible = this.queuedCandidates.length
    if (onProgress) onProgress(this.enrichmentState)
    this.notifyListeners()

    const hasExternal =
      (config.tmdbEnabled && Boolean(config.tmdbApiKey.trim())) ||
      config.tvmazeEnabled ||
      (config.tvdbEnabled && Boolean(config.tvdbApiKey?.trim()))

    if (!hasExternal) {
      this.enrichmentState.totalEligible = 0
      this.enrichmentState.processed = 0
      this.enrichmentState.succeeded = 0
      this.enrichmentState.isRunning = false
      this.enrichmentState.isPaused = false
      this.enrichmentState.currentStage = 'No artwork refresh: enable a metadata provider in Sources.'
      if (onProgress) onProgress(this.enrichmentState)
      this.notifyListeners()
      return
    }

    await this.executeEnrichmentBatches(onProgress)
  }

  private async executeEnrichmentBatches(onProgress?: (progress: EnrichmentProgress) => void): Promise<void> {
    const BATCH_SIZE = 3
    for (let i = this.currentBatchIndex; i < this.queuedCandidates.length; i += BATCH_SIZE) {
      if (this.cancelRequested) {
        this.enrichmentState.isRunning = false
        this.enrichmentState.currentStage = 'Enrichment cancelled.'
        if (onProgress) onProgress(this.enrichmentState)
        this.notifyListeners()
        return
      }
      if (this.enrichmentState.isPaused) {
        this.enrichmentState.isRunning = false
        this.enrichmentState.currentStage = 'Enrichment paused.'
        if (onProgress) onProgress(this.enrichmentState)
        this.notifyListeners()
        return
      }
      // Yield politely while playback or live television is active
      if (this.playbackActive) {
        this.enrichmentState.currentStage = 'Yielding to active playback...'
        if (onProgress) onProgress(this.enrichmentState)
        this.notifyListeners()
        await new Promise((resolve) => setTimeout(resolve, 1500))
        i -= BATCH_SIZE
        continue
      }
      this.currentBatchIndex = i
      const batch = this.queuedCandidates.slice(i, i + BATCH_SIZE)
      await Promise.all(
        batch.map(async (item) => {
          this.enrichmentState.currentStage = `Enriching: ${item.title}`
          try {
            if (isSourceQualifiedArtworkIdentity(item.id)) {
              const outcome = await this.enrichSingleCandidate(item)
              if (outcome === 'enriched') this.enrichmentState.succeeded++
              else if (outcome === 'failed') this.enrichmentState.failed++
              else this.enrichmentState.ambiguous++
              return
            }
            let results
            if (item.type === 'series') {
              const outcome = await searchSeriesMetadataWithTvmazeStatus(item.title, item.year, {
                imdbId: item.imdbId,
                thetvdbId: undefined,
              })
              if (this.cancelRequested) return
              if (outcome.retired) {
                this.enrichmentState.skipped++
                return
              }
              if (outcome.tvmazeFailure) this.enrichmentState.providerWarnings++
              results = outcome.results
            } else {
              results = await this.searchEnrichment(item)
            }

            if (results.length > 0) {
              let stored = false
              for (const res of results) {
                const url = res.artworkType.includes('backdrop') ? res.backdropUrl : res.posterUrl
                if (!url) continue
                const key = `${res.artworkType}:${item.id}`
                const record: ArtworkRecord = {
                  id: key,
                  contentId: item.id,
                  artworkType: res.artworkType,
                  title: item.title,
                  year: res.year ?? item.year,
                  sourceUrl: url,
                  sourceProvider: res.provider,
                  sourceIdentifier: res.imdbId || res.providerId,
                  aspectRatio: res.aspectRatio,
                  orientation: res.artworkType.includes('backdrop') ? 'landscape' : 'portrait',
                  retrievalTime: Date.now(),
                  verificationStatus: 'verified',
                  confidence: res.confidence,
                  cacheKey: key,
                  attribution: METADATA_ATTRIBUTIONS[res.provider]?.attributionText,
                }
                this.upsertEnrichedRecord(record)
                if (!stored) {
                  // Maintain legacy lookup key compatibility
                  this.registry.set(item.id, record)
                }
                stored = true
              }
              if (stored) this.enrichmentState.succeeded++
              else this.enrichmentState.ambiguous++
            } else {
              this.enrichmentState.ambiguous++
            }
          } catch {
            if (!this.cancelRequested) this.enrichmentState.failed++
          } finally {
            this.enrichmentState.processed++
          }
        }),
      )

      this.persistToStorage()
      this.notifyArtworkSubscribers()
      if (onProgress) onProgress(this.enrichmentState)
      this.notifyListeners()
      await new Promise((resolve) => setTimeout(resolve, 30))
    }

    this.enrichmentState.isRunning = false
    this.enrichmentState.isPaused = false
    if (this.cancelRequested) {
      this.enrichmentState.currentStage = 'Enrichment cancelled.'
    } else {
      this.enrichmentState.lastEnrichedTime = Date.now()
      const statusCounts = [
        `${this.enrichmentState.succeeded} enriched`,
        ...(this.enrichmentState.failed > 0 ? [`${this.enrichmentState.failed} failed`] : []),
        ...(this.enrichmentState.providerWarnings > 0 ? [`${this.enrichmentState.providerWarnings} provider warning${this.enrichmentState.providerWarnings === 1 ? '' : 's'}`] : []),
        ...(this.enrichmentState.skipped > 0 ? [`${this.enrichmentState.skipped} skipped`] : []),
      ].join(', ')
      const hasWarnings = this.enrichmentState.providerWarnings > 0 || this.enrichmentState.skipped > 0
      this.enrichmentState.currentStage = this.enrichmentState.failed > 0
        ? `Completed with errors${hasWarnings ? ' and warnings' : ''}. Processed ${this.enrichmentState.processed} titles (${statusCounts}).`
        : hasWarnings
          ? `Completed with warnings. Processed ${this.enrichmentState.processed} titles (${statusCounts}).`
          : `Complete. Processed ${this.enrichmentState.processed} titles (${statusCounts}).`
    }
    this.persistToStorage()
    this.notifyArtworkSubscribers()
    if (onProgress) onProgress(this.enrichmentState)
    this.notifyListeners()
  }

  public hasArtwork(contentId: string): boolean {
    return this.registry.has(contentId) || Boolean(this.getArtwork(contentId))
  }

  public registerArtwork(record: ArtworkRecord): void {
    this.registry.set(record.id || record.contentId, record)
    this.persistToStorage()
    this.notifyArtworkSubscribers()
  }

  public findArtwork(
    title: string,
    type?: ArtworkType,
    year?: number | null,
    channelId?: string,
    accepts?: (record: ArtworkRecord) => boolean,
  ): ArtworkRecord | null {
    const { cleanTitle } = canonicalizeTitle(title)
    const norm = cleanTitle.toLowerCase()

    // Prevent generic titles from matching cross-channel EPG artwork
    const isGenericCategory = /^(news|न्यूज़|breaking news|daily news|weather|मौसम|special|स्पेशल|आस्था स्पेशल|आस्था भजन स्पेशल|teleshopping|shopping|live|off air|no information)$/i.test(norm)
    if (type === 'epg-programme-artwork' && (isGenericCategory || !channelId)) {
      return null
    }

    const { extractedYear } = canonicalizeTitle(title)
    if (year != null && extractedYear != null && year !== extractedYear) return null
    const requestedYear = year ?? extractedYear
    const matches: ArtworkRecord[] = []
    const identityEvidence: ArtworkRecord[] = []
    for (const record of this.registry.values()) {
      if (type && record.artworkType !== type) continue
      if (!record.sourceUrl?.trim()) continue
      if (record.artworkType === 'epg-programme-artwork' &&
          (isGenericCategory || !channelId || record.sourceIdentifier !== channelId)) continue
      const normalized = canonicalizeTitle(record.title)
      if (normalized.cleanTitle.toLowerCase() !== norm) continue
      if (normalized.extractedYear != null && record.year != null &&
          normalized.extractedYear !== record.year) continue
      if (requestedYear != null && record.year !== requestedYear) continue
      if (record.artworkType !== 'epg-programme-artwork' &&
          (record.verificationStatus === 'verified' || record.verificationStatus === 'cached')) identityEvidence.push(record)
      if (accepts && !accepts(record)) continue
      matches.push(record)
    }
    if (requestedYear == null && identityEvidence.length > 0 &&
        ((KNOWN_REMAKES[norm]?.length ?? 0) > 1 ||
          new Set(identityEvidence.map(record => record.year ?? null)).size > 1 ||
          (identityEvidence.every(record => record.year == null) &&
            new Set(identityEvidence.map(record => record.contentId)).size > 1))) return null
    return matches.find(record => record.sourceProvider !== 'embedded' && record.sourceProvider !== 'curated')
      ?? matches[0] ?? null
  }

  public retryFailed(): void {
    this.failedUrls.clear()
    this.onDemandAttempted.clear()
    this.enrichmentState.failed = 0
  }
}

export const artworkEngine = new ContentArtworkEngine()
