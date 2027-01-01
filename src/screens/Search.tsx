import { useProfiles } from '../state/profiles'
import { verifiedPodcastAuthor } from '../lib/podcast/types'
import { cataloguePublisherLabel, catalogueTrackPublisherLabel } from '../data/cataloguePublisher'
import { useAudioTrackArtwork, useVisibleCover } from '../lib/audioTrackArtwork'
import type { AudioTrackState } from '../state/mediaLibrary'
import { audioCatalogue, audioSearchRoute, ownedLocalMusicTracks } from '../lib/audioCatalogue'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { movies, series } from '../data/catalog'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { startOfDay } from '../data/channels'
import {
  channelRef,
  episodeCode,
  episodeRef,
  findNextEpisodeFromRef,
  localEpisodeRef,
  localMovieRef,
  mediaServerMovieRef,
  mediaServerSeriesRef,
  movieRef,
  seriesRef,
  stalkerVodRef,
} from '../data/refs'
import { Icon, resolveIconName, type IconName } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { DropdownSelect } from '../components/design-system'
import { LocalMediaArt, XtreamArt } from '../components/Tiles'
import { TechnicalBadge } from '../components/TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { Art, ChannelMark, ProgrammeArtworkThumbnail, StateBlock } from '../components/ui'
import { clock, useNow } from '../lib/time'
import { categoryLabel, cleanChannelTitle, matchesPlaylistRadio, playlistRadioEntries, playlistRadioRoute } from '../state/playlists'
import { isLogoArtwork, getRoleLabel } from '../components/ResourceCard'
import { classifyMediaResource, isExternalPodcastReference } from '../data/provenance'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { CANONICAL_GENRES, getGenreById } from '../data/genreTaxonomy'
import '../components/ResourceCard.css'
import { useStore } from '../state/store'
import { browsableXtreamCatalogue } from '../lib/browsableXtreamCatalogue'
import { isTauri, xtreamArtworkRefContentId, ownedXtreamArtworkKeyForRef } from '../lib/native'
import { useLocalMedia } from '../state/localMedia'
import { useMediaServers } from '../state/mediaServers'
import { useOwnedStalkerVodItems } from '../lib/useOwnedStalkerVodItems'
import { useToast } from '../components/Toast'
import { getPodcastEpisodes, getPodcastSubscriptions, podcastEpisodeRoute } from '../state/podcastSubscriptions'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'
import { loadBookshelf } from '../state/bookshelf'
import { useFeatureFlag } from '../lib/featureFlags'
import {
  filterKidSafeChannels,
  filterKidSafeResources,
  filterKidSafeTitles,
  filterKidSafeXtreamTitles,
  isExternalItemKidSafe,
  isMediaServerItemKidSafe,
  isSearchQueryKidSafe,
} from '../lib/kidsMode'
import { SmartCollectionModal } from '../components/SmartCollectionModal'
import {
  buildUnifiedMediaCatalog,
  evaluateSmartCollection,
  getSmartItemRoute,
  type SmartCollection,
} from '../lib/smartCollections'
import { type ArtworkType } from '../data/artworkEngine'
import { useArtwork } from '../lib/useArtwork'
import { toCustomArtworkType } from '../lib/artworkResolver'
import { useSampleEpisodeArtwork } from '../lib/sampleEpisodeArtwork'
import { VoiceSearchButton } from '../components/VoiceSearchButton'
import { useUniversalPlayback } from '../state/playbackContext'
import { VirtualKeyboard } from '../components/VirtualKeyboard'
import {
  scoreMatrixItem,
  normalizeSearchString,
  type MatrixItem,
} from '../lib/globalSearchMatrix'
import './Search.css'

function SearchCatalogueArtwork({contentId,title,type,providerArt,year,focus,seasonNumber,episodeNumber}: {
  contentId:string; title:string; type:ArtworkType; providerArt?:string; year?:number|null; focus?:number; seasonNumber?:number; episodeNumber?:number
}) {
  const resolved = useArtwork({contentId,title,type,providerArt,year,seasonNumber,episodeNumber,autoEnrich:false})
  const { demoTitles } = useStore()
  const sampleArtwork = useSampleEpisodeArtwork(demoTitles && type === 'episode-still' ? contentId : undefined, resolved.src, resolved.candidateSrcs)
  if (sampleArtwork.fallback) return <div className="sample-episode-thumb" data-sample-episode-art-owner={contentId} data-sample-episode-art-role={sampleArtwork.role}>
    <Art key={sampleArtwork.key} src={sampleArtwork.src} candidateSrcs={sampleArtwork.candidates} alt="" contentId={contentId}
      artworkType="episode-still" requireLandscapeStill stillFallbackSources={[sampleArtwork.fallback]} fitMode="backdrop" eager focus={focus} fallbackIcon="series" onArtworkState={sampleArtwork.onArtworkState} />
    {sampleArtwork.label && <span className="sample-episode-art-label">{sampleArtwork.label}</span>}
  </div>
  return <Art src={resolved.src ?? ''} candidateSrcs={resolved.candidateSrcs} alt={title} contentId={contentId}
    artworkType={toCustomArtworkType(type)} requireLandscapeStill={type === 'episode-still'} fitMode={type === 'episode-still' ? 'backdrop' : 'poster'} eager focus={focus}
    fallbackIcon={type === 'movie-poster' ? 'film' : 'series'} fallbackYear={year} />
}

type SearchScope = 'all' | 'library' | 'guide'
type SearchSort = 'relevance' | 'newest' | 'title'
const SEARCH_MIN_YEARS: readonly number[] = [0, 2020, 2010, 2000, 1990]
const HD_LIVE_FILTER_LABEL = 'HD live TV only'

interface SavedSearch {
  id: string
  query: string
  type?: string
  hdOnly?: boolean
  scope?: SearchScope
  unwatchedOnly?: boolean
  minYear?: number
  sort?: SearchSort
  savedAt: number
}

const VALID_SAVED_SEARCH_TYPES = ['channels', 'tv', 'films', 'series', 'episodes', 'audio', 'radio', 'audiobooks', 'books', 'resources']

function loadSavedSearches(key: string): { key: string; searches: SavedSearch[]; error: boolean } {
  try {
    const saved = localStorage.getItem(key)
    const parsed: unknown = saved ? JSON.parse(saved) : []
    if (!Array.isArray(parsed) || parsed.some((item) =>
      !item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.query !== 'string' ||
      !item.query.trim() || !Number.isFinite(item.savedAt) ||
      (item.type !== undefined && !VALID_SAVED_SEARCH_TYPES.includes(item.type)) ||
      (item.hdOnly !== undefined && typeof item.hdOnly !== 'boolean')
    )) return { key, searches: [], error: true }
    if (new Set(parsed.map((item) => item.id)).size !== parsed.length) return { key, searches: [], error: true }
    return { key, searches: parsed as SavedSearch[], error: false }
  } catch {
    return { key, searches: [], error: true }
  }
}

type Group = 'channels' | 'tv' | 'films' | 'series' | 'episodes' | 'audio' | 'radio' | 'audiobooks' | 'books' | 'resources'
const groupLabels: Record<Group, string> = { channels: 'Live TV', tv: 'On TV Today', films: 'Movies', series: 'TV Shows', episodes: 'Episodes', audio: 'Music', radio: 'Imported Radio', audiobooks: 'Audiobooks', books: 'Books', resources: 'Media Resources' }
function normalizeSavedRefinements(saved: SavedSearch) {
  // These fields were absent in earlier records. Default missing or unsupported
  // refinements on use, without modifying the stored entry.
  return {
    scope: saved.scope === 'library' || saved.scope === 'guide' ? saved.scope : 'all',
    unwatchedOnly: saved.unwatchedOnly === true,
    minYear: typeof saved.minYear === 'number' && SEARCH_MIN_YEARS.includes(saved.minYear) ? saved.minYear : 0,
    sort: saved.sort === 'newest' || saved.sort === 'title' ? saved.sort : 'relevance',
  } as const
}

function savedSearchDetails(saved: SavedSearch) {
  const refinements = normalizeSavedRefinements(saved)
  return [
    saved.type && groupLabels[saved.type as Group],
    saved.hdOnly && HD_LIVE_FILTER_LABEL,
    refinements.scope === 'library' ? 'My Library Only' : refinements.scope === 'guide' ? 'Live Guide Only' : null,
    refinements.unwatchedOnly && 'Unwatched',
    refinements.minYear > 0 && `${refinements.minYear}+`,
    refinements.sort === 'newest' ? 'Newest' : refinements.sort === 'title' ? 'Title A to Z' : null,
  ].filter(Boolean).join(' · ')
}

const groupIcons: Record<Group, IconName> = { channels: 'live', tv: 'guide', films: 'film', series: 'series', episodes: 'play', audio: 'music', radio: 'radio', audiobooks: 'book', books: 'book', resources: 'sources' }
const PER_GROUP = 8
const RADIO_RESULTS_PER_PAGE = 24

type Hit = { key: string; ref?: string; to: string; state?: unknown; thumb: ReactNode; title: string; sub: string; badge?: ReactNode; sortYear?: number }

function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1
  if (i < 0) return <>{text}</>
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>
}

export function Search() {
  const now = useNow()
  const navigate = useNavigate()
  const store = useStore()
  const { activeStream } = useUniversalPlayback()
  const { catalogue: localCatalogue, libraries:localLibraries, librariesStatus, catalogueStatus, catalogueHasReceipt, refreshCatalogue } = useLocalMedia()
  const { items: mediaServerItems, servers: mediaServers } = useMediaServers()
  const stalkerVodItems = useOwnedStalkerVodItems()

  const { channels } = store
  const providerCatalogue = useMemo(
    () => browsableXtreamCatalogue(store.xtreamCatalogue, store.xtreamSources),
    [store.xtreamCatalogue, store.xtreamSources],
  )
  const { prefs, library } = store
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const requestedType = params.get('type')
  const filter = requestedType && VALID_SAVED_SEARCH_TYPES.includes(requestedType) ? requestedType as Group : 'all'
  const [radioResultsPage, setRadioResultsPage] = useState(0)
  useEffect(() => setRadioResultsPage(0), [q, filter])
  const [hdOnly, setHdOnly] = useState(false)
  const eligibleLiveChannels = useMemo(
    () => filterKidSafeChannels(channels, store.isKidsMode).filter((channel) => !hdOnly || channel.hd === true),
    [channels, store.isKidsMode, hdOnly],
  )
  const [unwatchedOnly, setUnwatchedOnly] = useState(false)
  const [minYearFilter, setMinYearFilter] = useState<number>(0)
  const [scope, setScope] = useState<SearchScope>('all')
  const [sortBy, setSortBy] = useState<SearchSort>('relevance')
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [smartModalOpen, setSmartModalOpen] = useState(false)
  const [activeSmartCollection, setActiveSmartCollection] = useState<SmartCollection | null>(null)
  const [vkOpen, setVkOpen] = useState(false)

  const isSourceDiscoveryEnabled = useFeatureFlag('sourceDiscovery')
  const isVoiceSearchEnabled = useFeatureFlag('voiceSearch')
  const isSmartCollectionsEnabled = useFeatureFlag('smartCollections')
  const input = useRef<HTMLInputElement>(null)
  const keyboardOpener = useRef<HTMLButtonElement>(null)
  const suggestionsPanel = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const needle = q.trim().toLowerCase()

  const matchingGenres = useMemo(() => {
    if (!needle || needle.length < 2) return []
    const matches: Array<{ id: string; name: string; to: string; subgenreOf?: string }> = []
    for (const g of CANONICAL_GENRES) {
      if (
        g.name.toLowerCase().includes(needle) ||
        g.aliases.some((a: string) => a.toLowerCase().includes(needle)) ||
        g.description.toLowerCase().includes(needle)
      ) {
        if (g.parentId) {
          const parent = getGenreById(g.parentId)
          matches.push({
            id: `${g.parentId}/${g.id}`,
            name: g.name,
            to: `/genres/${g.parentId}/${g.id}`,
            subgenreOf: parent?.name,
          })
        } else {
          matches.push({ id: g.id, name: g.name, to: `/genres/${g.id}` })
        }
      }
    }
    return matches.slice(0, 8)
  }, [needle])

  const unifiedCatalog = useMemo(() => {
    return buildUnifiedMediaCatalog(
      movies,
      series,
      providerCatalogue,
      [...(localCatalogue?.movies || []), ...(localCatalogue?.series || [])],
      channels,
      library.watched,
      library.progress,
    )
  }, [movies, series, providerCatalogue, localCatalogue, channels, library.watched, library.progress])

  const toast = useToast()
  const profileId = store.activeProfile?.id ?? 'default'
  const searchOwner = useProfiles().getProfileOwnershipSnapshot()
  const profileEpoch = searchOwner?.epoch ?? null
  const savedKey = profileId === 'default' ? 'kinora.saved_searches.v1' : `kinora.saved_searches.v1.${profileId}`

  const [savedSearchState, setSavedSearchState] = useState(() => loadSavedSearches(savedKey))
  const savedSearches = savedSearchState.key === savedKey ? savedSearchState.searches : []
  const savedSearchLoadFailed = savedSearchState.key === savedKey && savedSearchState.error

  useEffect(() => {
    setSavedSearchState(loadSavedSearches(savedKey))
  }, [savedKey])

  const persistSavedSearches = (list: SavedSearch[]) => {
    if (savedSearchState.key !== savedKey || savedSearchState.error) {
      toast('Could not load this profile’s saved searches. Retry before changing them.')
      return false
    }
    try {
      localStorage.setItem(savedKey, JSON.stringify(list))
      setSavedSearchState({ key: savedKey, searches: list, error: false })
      return true
    } catch {
      toast('Could not save search changes')
      return false
    }
  }

  const currentSavedSearch = savedSearches.find((saved) => {
    const refinements = normalizeSavedRefinements(saved)
    return saved.query.trim().toLowerCase() === q.trim().toLowerCase() &&
      (saved.type ?? 'all') === filter && Boolean(saved.hdOnly) === hdOnly &&
      refinements.scope === scope && refinements.unwatchedOnly === unwatchedOnly &&
      refinements.minYear === minYearFilter && refinements.sort === sortBy
  })
  const isCurrentSaved = Boolean(currentSavedSearch)

  const toggleSaveCurrentSearch = () => {
    const trimmed = q.trim()
    if (!trimmed) return
    if (currentSavedSearch) {
      if (persistSavedSearches(savedSearches.filter((saved) => saved.id !== currentSavedSearch.id))) {
        toast(`Removed “${trimmed}” from saved searches`)
      }
    } else {
      const newItem: SavedSearch = {
        id: `search-${crypto.randomUUID()}`,
        query: trimmed,
        type: filter === 'all' ? undefined : filter,
        hdOnly: hdOnly || undefined,
        scope: scope === 'all' ? undefined : scope,
        unwatchedOnly: unwatchedOnly || undefined,
        minYear: minYearFilter || undefined,
        sort: sortBy === 'relevance' ? undefined : sortBy,
        savedAt: Date.now(),
      }
      if (persistSavedSearches([newItem, ...savedSearches])) toast(`Saved search “${trimmed}”`)
    }
  }

  const removeSavedSearch = (id: string) => {
    if (persistSavedSearches(savedSearches.filter((s) => s.id !== id))) toast('Saved search removed')
  }

  const applySavedSearch = (s: SavedSearch) => {
    const next = new URLSearchParams(params)
    next.set('q', s.query)
    if (s.type) next.set('type', s.type)
    else next.delete('type')
    setHdOnly(!!s.hdOnly)
    const refinements = normalizeSavedRefinements(s)
    setScope(refinements.scope)
    setUnwatchedOnly(refinements.unwatchedOnly)
    setMinYearFilter(refinements.minYear)
    setSortBy(refinements.sort)
    setShowSuggestions(false)
    setParams(next, { replace: true })
  }

  useEffect(() => input.current?.focus(), [])
  const setQ = (value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set('q', value)
    else next.delete('q')
    setParams(next, { replace: true })
  }

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const has = (...fields: (string | undefined | null)[]) => fields.some((f) => Boolean(f && f.toLowerCase().includes(needle)))
  const isSafeSearchBlocked = store.isKidsMode && needle ? !isSearchQueryKidSafe(needle) : false
  const {receipt:feedReceipt,refresh:setFeedIndexRetry}=useFeedAudiobookReceipt(profileId,Boolean(needle&&!isSafeSearchBlocked&&!store.isKidsMode&&scope!=='guide'))
  const feedIndex=feedReceipt.status==='ready'?{books:feedReceipt.books,unavailable:false}:{books:[],unavailable:true}
  const feedIndexAffectsSelection = feedIndex.unavailable && (filter === 'all' || filter === 'audiobooks')
  const groups: Record<Group, Hit[]> = { channels: [], tv: [], films: [], series: [], episodes: [], audio: [], radio: [], audiobooks: [], books: [], resources: [] }
  if (needle && !isSafeSearchBlocked) {
    const matchedSavedAudioIds = new Set<string>()
    const findAudio = (kind: 'music' | 'audiobook') => audioCatalogue(
      store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, kind, store.isKidsMode, catalogueStatus==='ready'&&librariesStatus==='ready'?ownedLocalMusicTracks(localCatalogue.music,localLibraries):[],
    ).filter(({ savedResource, localFile }) => scope !== 'library' || Boolean(savedResource || localFile))
      .filter(({ savedResource, track }) => has(track.name, catalogueTrackPublisherLabel(track), savedResource?.description, ...(savedResource?.tags ?? [])))
      .map(({ savedResource, track, routeId, localFile }) => {
        if (savedResource) matchedSavedAudioIds.add(savedResource.id)
        const page = kind === 'music' ? '/music' : '/audiobooks'
        return {
          key: `${kind}:${routeId}`,
          ...(localFile ? { to: `${page}?folder=${encodeURIComponent(localFile.libraryId)}&play=${encodeURIComponent(routeId)}` }
            : audioSearchRoute(`${page}?play=${encodeURIComponent(routeId)}`, searchOwner, profileId)),
          thumb: <AudioSearchArtwork track={track} kind={kind} />,
          title: track.name,
          sub: savedResource ? cataloguePublisherLabel(savedResource) : catalogueTrackPublisherLabel(track),
          badge: <span className="res-provenance-pill">{localFile ? (localFile.format === 'flac' ? 'Local FLAC' : 'Local WAV') : savedResource ? 'Saved Audio' : kind === 'music' ? 'Queued Music' : 'Queued Audiobook'}</span>,
        }
      })
    groups.audio = findAudio('music')
    // Imported radio is an owned source catalogue, not a saved personal
    // resource and not a TV programme. Exact source IDs navigate to Radio;
    // cold metadata remains discoverable without pretending it can play.
    if (!store.isKidsMode && scope === 'all') groups.radio = (store.importedRadioEntries??playlistRadioEntries(store.playlists))
      .filter(entry => matchesPlaylistRadio(entry, needle))
      .map(({ id, source, channel, playable }) => ({
        key: id, to: playlistRadioRoute(id),
        thumb: <span className="result-radio-icon"><Icon name="radio" size={20} /></span>,
        title: channel.name, sub: source.name,
        badge: <span className="res-provenance-pill">{playable ? 'Imported station' : !channel.streamUrl ? 'Refresh required' : 'Unsupported address'}</span>,
      }))
    groups.audiobooks = [
      ...feedIndex.books.filter((book) => has(book.title, book.author, book.narrator)).map((book) => ({
        key: `audiobook-feed:${book.id}`,
        to: `/audiobooks?${new URLSearchParams({ book: book.id })}`,
        thumb: <Art key={`${profileId}:${book.id}`} src={book.artworkUrl ?? ''}
          alt={book.artworkUrl ? `Cover for ${book.title}` : ''} fitMode="poster"
          className="search-feed-audiobook-cover" fallbackIcon="book" eager />,
        title: book.title,
        sub: [book.author && `Credited: ${book.author}`, book.narrator && `Narrated by ${book.narrator}`].filter(Boolean).join(' · ') || 'Saved audiobook feed',
        badge: <span className="res-provenance-pill">Audiobook shelf</span>,
      })),
      ...findAudio('audiobook'),
    ]

    const savedBooks = loadBookshelf(profileId).filter((book) =>
      has(book.title, book.author, book.fileName) &&
      (!store.isKidsMode || isExternalItemKidSafe(book.title, null, book.author)),
    )
    const bookshelfKeys = new Set(savedBooks.map((book) => `book:${book.id}`))
    groups.books = savedBooks.map((book) => ({
      key: `book:${book.id}`,
      ref: `book:${book.id}`,
      to: `/books?open=${encodeURIComponent(book.id)}`,
      thumb: <Art src="" alt={book.title} contentId={`book:${book.id}`} fitMode="poster" fallbackIcon="book" />,
      title: book.title,
      sub: `${book.author} · ${book.format.toUpperCase()}`,
      badge: <span className="res-provenance-pill">Bookshelf</span>,
    }))

    const rawResources = filterKidSafeResources(store.mediaLibrary.allResources, store.isKidsMode)
    groups.resources = rawResources
      .filter((r) => !matchedSavedAudioIds.has(r.id) && has(r.name, r.provider, r.category, r.subcategory, r.description, ...(r.tags ?? [])))
      .map((r) => {
        let to = `/sources?tab=my-sources&select=${encodeURIComponent(r.id)}`
        if (r.category === 'radio') to = '/radio'
        else if (r.category === 'podcasts') {
          to = isSourceDiscoveryEnabled && !store.isKidsMode && isExternalPodcastReference(r) && Boolean(r.discoveryUrl || r.url)
            ? `/sources?${new URLSearchParams({ tab: 'discovery', media: 'podcasts', podcastSource: r.id })}`
            : '/podcasts'
        }
        else if (r.category === 'music') to = '/music'
        else if (r.category === 'audiobooks') to = '/audiobooks'
        else if (r.category === 'books') to = '/books'
        else if (r.category === 'documentaries') to = '/documentaries'
        else if (r.category === 'news') to = '/news'
        else if (r.category === 'sports') to = '/sports'
        else if (r.category === 'education') to = '/education'
        else if (r.category === 'gaming') to = '/gaming'
        else if (r.category === 'nature-science') to = '/nature-science'
        else if (r.category === 'archives') to = '/archives'
        else if (r.category === 'culture') to = '/culture'
        const isLogo = isLogoArtwork(r)
        const isPersonal = store.mediaLibrary.isInPersonalLibrary(r.id)
        const { provenance } = classifyMediaResource(r, isPersonal, store.demoTitles)
        return {
          key: `res:${r.id}`,
          ref: `res:${r.id}`,
          to,
          thumb: r.artworkUrl ? (
            <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', overflow: 'hidden', border: '1px solid var(--line)' }}>
              <Art src={r.artworkUrl} alt={r.name} contentId={`res:${r.id}`} className={isLogo ? 'res-logo-art' : ''} fallbackIcon={r.category === 'radio' ? 'radio' : r.category === 'podcasts' ? 'podcast' : r.category === 'music' ? 'music' : 'sources'} />
            </div>
          ) : (
            <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', color: 'var(--accent-text)', border: '1px solid var(--line)' }}>
              <Icon name={r.category === 'radio' ? 'radio' : r.category === 'podcasts' ? 'podcast' : r.category === 'music' ? 'music' : 'sources'} size={20} />
            </div>
          ),
          title: r.name,
          sub: `${getRoleLabel(r)} · ${cataloguePublisherLabel(r)}${r.country ? ` · ${r.country}` : ''}`,
          badge: (
            <span
              className={`res-provenance-pill ${provenance.badgeClass}`}
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              {provenance.shortLabel}
            </span>
          ),
        }
      })

    const savedPodcastEpisodes = getPodcastSubscriptions(profileId).flatMap((sub) =>
      getPodcastEpisodes(sub.id, profileId)
        .filter((ep) => has(ep.title, ep.description))
        .filter((ep) => !store.isKidsMode || isExternalItemKidSafe(ep.title, null, ep.description))
        .map((ep) => ({ sub, ep })),
    )
    const podcastEpisodeKeys = new Set(savedPodcastEpisodes.map(({ sub,ep }) => `podcast-episode:${sub.id}:${ep.id}`))
    const podcastEpisodeHits: Hit[] = savedPodcastEpisodes.map(({ sub, ep }) => ({
      key: `podcast-episode:${sub.id}:${ep.id}`,
      to: podcastEpisodeRoute(profileId,sub.id,ep.id,profileEpoch),
      thumb: <Art src={ep.artworkUrl || sub.artworkUrl || ''} alt={ep.title} contentId={`podcast:${ep.id}`} artworkType="podcast-artwork" fallbackIcon="podcast" />,
      title: ep.title,
      sub: `${sub.title} · ${verifiedPodcastAuthor(sub) || 'RSS Feed'}${ep.publishedDate ? ` · ${ep.publishedDate}` : ''}`,
      sortYear: Date.parse(ep.publishedDate || '') || 0,
      badge: <span className="res-provenance-pill">Podcast</span>,
    }))

    const libraryChannelRefs = scope === 'library' ? new Set(library.favourites) : null
    groups.channels = eligibleLiveChannels
      .filter((c) => (!libraryChannelRefs || libraryChannelRefs.has(channelRef(c.id))) && has(c.name, ...c.categories, String(c.number)))
      .map((c) => {
      const displayName = cleanChannelTitle(c.name)
      const programme = store.programmeAt(c, now)
      return {
        key: c.id,
        ref: channelRef(c.id),
        to: `/live?channel=${c.id}`,
        thumb: <ChannelMark channel={c} size={44} />,
        title: displayName,
        sub: `${c.number} · ${categoryLabel(c)}${c.hd ? ' · HD' : ''}${programme ? ` · Now: ${programme.title}` : ''}`,
        badge: (
          <span
            className={`res-provenance-pill ${store.demoTitles ? 'provenance-dev-fixture' : 'provenance-live-broadcast'}`}
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            {store.demoTitles ? 'Dev Channel' : 'Live TV'}
          </span>
        ),
      }
    })
    const seen = new Set<string>()
    const guideDay = startOfDay(now)
    groups.tv = libraryChannelRefs ? [] : eligibleLiveChannels
      .flatMap((c) => store.schedule(c, guideDay, (p) => p.stop > now && has(p.title, p.category)).map((p) => ({ c, p })))
      .sort((a, b) => a.p.start - b.p.start)
      .filter(({ p }) => !seen.has(p.id) && !!seen.add(p.id))
      .map(({ c, p }) => ({
        key: p.id,
        ref: channelRef(c.id),
        to: '/live?' + new URLSearchParams({ guideDay: '0', focusChannel: c.id, programme: p.id }),
        thumb: <ProgrammeArtworkThumbnail programme={p} channel={c} allowed={prefs.guideArt !== false} />,
        title: p.title,
        sub: `${p.start <= now ? 'On now' : clock(p.start, prefs.timeFormat)} · ${c.name} · ${p.category}`,
        sortYear: p.start,
        badge: (
          <span
            className={`res-provenance-pill ${store.demoTitles ? 'provenance-dev-fixture' : 'provenance-live-broadcast'}`}
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            Guide
          </span>
        ),
      }))

    const safeXtreamMovies = filterKidSafeXtreamTitles(providerCatalogue.movies, store.isKidsMode)
    const xtMovies: Hit[] = safeXtreamMovies.filter((m) => has(m.name, String(m.year ?? ''))).map((m) => {
      const routeId = `xt:${m.sourceId}:${m.id}`
      return {
        key: `xt:movie:${m.sourceId}:${m.id}`,
        ref: movieRef(routeId),
        to: `/movies/${encodeURIComponent(routeId)}`,
        thumb: <XtreamArt artworkKey={ownedXtreamArtworkKeyForRef(movieRef(routeId),m.artworkKey,'poster')} contentId={m.sourceId==='kinora-server'?movieRef(routeId):xtreamArtworkRefContentId(movieRef(routeId))} allowMetadataFallback={Boolean(xtreamArtworkRefContentId(movieRef(routeId)))} alt={m.name} artType="movie-poster" fallbackIcon="film" fallbackTitle={m.name} fallbackYear={m.year} className="result-poster" />,
        title: m.name,
        sub: `Movie · ${m.year ?? 'Provider catalogue'}`,
        sortYear: m.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill provenance-provider-catalogue"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            Provider
          </span>
        ),
      }
    })
    const safeXtreamSeries = filterKidSafeXtreamTitles(providerCatalogue.series, store.isKidsMode)
    const xtSeries: Hit[] = safeXtreamSeries.filter((s) => has(s.name, String(s.year ?? ''))).map((s) => {
      const routeId = `xt:${s.sourceId}:${s.id}`
      return {
        key: `xt:series:${s.sourceId}:${s.id}`,
        ref: seriesRef(routeId),
        to: `/series/${encodeURIComponent(routeId)}`,
        thumb: <XtreamArt artworkKey={ownedXtreamArtworkKeyForRef(seriesRef(routeId),s.artworkKey,'poster')} contentId={s.sourceId==='kinora-server'?seriesRef(routeId):xtreamArtworkRefContentId(seriesRef(routeId))} allowMetadataFallback={Boolean(xtreamArtworkRefContentId(seriesRef(routeId)))} alt={s.name} artType="series-poster" fallbackIcon="series" fallbackTitle={s.name} fallbackYear={s.year} className="result-poster" />,
        title: s.name,
        sub: `Series · ${s.year ?? 'Provider catalogue'}`,
        sortYear: s.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill provenance-provider-catalogue"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            Provider
          </span>
        ),
      }
    })

    const xtEpisodeHits: Hit[] = []
    if (!store.demoTitles && safeXtreamSeries.length && Object.keys(store.xtreamSeriesDetails).length > 0) {
      const seenRefs = new Set<string>()
      seriesLoop: for (const show of safeXtreamSeries) {
        const cached = store.xtreamSeriesDetails[`${show.sourceId}:${show.id}`]
        if (!cached) continue
        const showRef = `xt:${show.sourceId}:${show.id}`
        for (const season of cached.seasons) {
          for (const episode of season.episodes) {
            const code = episode.number > 0 ? `S${String(season.number).padStart(2, '0')}E${String(episode.number).padStart(2, '0')}` : ''
            if (!has(episode.title, episode.plot, code) ||
                (store.isKidsMode && !isExternalItemKidSafe(episode.title, null, episode.plot))) continue
            const ref = episodeRef(showRef, episode.id)
            if (seenRefs.has(ref) || (scope === 'library' && !library.watchlist.includes(ref) &&
                !library.favourites.includes(ref) && !library.watched.includes(ref) && !library.progress[ref])) continue
            seenRefs.add(ref)
            const query = new URLSearchParams({ season: String(season.number), episode: episode.id })
            xtEpisodeHits.push({
              key: ref, ref,
              to: `/series/${encodeURIComponent(showRef)}?${query}`,
              thumb: <XtreamArt artworkKey={ownedXtreamArtworkKeyForRef(ref,episode.artworkKey,'poster')} contentId={xtreamArtworkRefContentId(ref)} allowMetadataFallback={Boolean(xtreamArtworkRefContentId(ref))} alt={episode.title} artType="episode-still" fallbackIcon="series" fallbackTitle={episode.title} className="result-poster" />,
              title: episode.title,
              sub: code ? `${show.name} · ${code}` : show.name,
              sortYear: show.year ?? 0,
              badge: <span className="res-provenance-pill provenance-provider-catalogue">Cached Provider Episode</span>,
            })
            if (xtEpisodeHits.length >= 100) break seriesLoop
          }
        }
      }
    }

    const safeDiscoveredResources = filterKidSafeResources(DISCOVERED_RESOURCES, store.isKidsMode)
    const discFilms: Hit[] = safeDiscoveredResources
      .filter((r) => r.category === 'films' || r.category === 'movies' || r.subcategory.includes('film') || r.subcategory.includes('cinema'))
      .filter((r) => has(r.name, r.provider, r.description, ...(r.tags ?? [])))
      .map((r) => ({
        key: `res:${r.id}`,
        ref: `res:${r.id}`,
        to: `/movies/${encodeURIComponent(r.id)}`,
        thumb: r.artworkUrl ? (
          <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', overflow: 'hidden', border: '1px solid var(--line)' }}>
            <Art src={r.artworkUrl} alt={r.name} contentId={`res:${r.id}`} fallbackIcon="film" />
          </div>
        ) : (
          <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', color: 'var(--accent-text)', border: '1px solid var(--line)' }}>
            <Icon name="film" size={20} />
          </div>
        ),
        title: r.name,
        sub: `Public Archive · ${cataloguePublisherLabel(r)}${r.country ? ` · ${r.country}` : ''}`,
        badge: (
          <span
            className="res-provenance-pill provenance-public-discovery"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            Discovery
          </span>
        ),
      }))

    const discSeries: Hit[] = safeDiscoveredResources
      .filter((r) => r.category === 'tv' || r.category === 'series' || r.subcategory.includes('series') || r.subcategory.includes('television'))
      .filter((r) => has(r.name, r.provider, r.description, ...(r.tags ?? [])))
      .map((r) => ({
        key: `res:${r.id}`,
        ref: `res:${r.id}`,
        to: `/series/${encodeURIComponent(r.id)}`,
        thumb: r.artworkUrl ? (
          <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', overflow: 'hidden', border: '1px solid var(--line)' }}>
            <Art src={r.artworkUrl} alt={r.name} contentId={`res:${r.id}`} fallbackIcon="film" />
          </div>
        ) : (
          <div style={{ width: 44, height: 44, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-3)', color: 'var(--accent-text)', border: '1px solid var(--line)' }}>
            <Icon name="series" size={20} />
          </div>
        ),
        title: r.name,
        sub: `Broadcast Archive · ${cataloguePublisherLabel(r)}${r.country ? ` · ${r.country}` : ''}`,
        badge: (
          <span
            className="res-provenance-pill provenance-public-discovery"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            Discovery
          </span>
        ),
      }))

    const safeMovies = filterKidSafeTitles(movies, store.isKidsMode)
    const safeSeries = filterKidSafeTitles(series, store.isKidsMode)

    const msServerName = (serverId: string) =>
      mediaServers.find((srv) => srv.id === serverId)?.name ?? 'Media Server'

    const msMovieHits: Hit[] = mediaServerItems
      .filter((it) => it.kind === 'movie' && (!store.isKidsMode || isMediaServerItemKidSafe(it)))
      .filter((it) => has(it.title, it.overview ?? '', String(it.year ?? ''), msServerName(it.serverId)))
      .map((it) => ({
        key: mediaServerMovieRef(it.serverId, it.id),
        ref: mediaServerMovieRef(it.serverId, it.id),
        to: `/movies/${encodeURIComponent(`ms:${it.serverId}:${it.id}`)}`,
        thumb: (
          <Art
            src={it.posterUrl || ''}
            alt={it.title}
            contentId={mediaServerMovieRef(it.serverId, it.id)}
            fitMode="poster"
            eager
            fallbackIcon="film"
            fallbackYear={it.year ?? undefined}
          />
        ),
        title: it.title,
        sub: [it.serverType.toUpperCase(), msServerName(it.serverId), it.year ? String(it.year) : null].filter(Boolean).join(' · '),
        sortYear: it.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill provenance-provider-catalogue"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            {it.serverType}
          </span>
        ),
      }))

    const msSeriesHits: Hit[] = mediaServerItems
      .filter((it) => it.kind === 'series' && (!store.isKidsMode || isMediaServerItemKidSafe(it)))
      .filter((it) => has(it.title, it.overview ?? '', String(it.year ?? ''), msServerName(it.serverId)))
      .map((it) => ({
        key: mediaServerSeriesRef(it.serverId, it.id),
        ref: mediaServerSeriesRef(it.serverId, it.id),
        to: `/series/${encodeURIComponent(`ms:${it.serverId}:${it.id}`)}`,
        thumb: (
          <Art
            src={it.posterUrl || ''}
            alt={it.title}
            contentId={mediaServerSeriesRef(it.serverId, it.id)}
            fitMode="poster"
            eager
            fallbackIcon="series"
            fallbackYear={it.year ?? undefined}
          />
        ),
        title: it.title,
        sub: [it.serverType.toUpperCase(), msServerName(it.serverId), it.year ? String(it.year) : null].filter(Boolean).join(' · '),
        sortYear: it.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill provenance-provider-catalogue"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
          >
            {it.serverType}
          </span>
        ),
      }))

    const stalkerMovieHits: Hit[] = stalkerVodItems
      .filter(() => !store.isKidsMode)
      .filter((sv) => has(sv.name, sv.portalName, String(sv.year ?? '')))
      .map((sv) => {
        const vodRef = stalkerVodRef(sv.id)
        return {
          key: vodRef,
          ref: vodRef,
          to: `/watch/${encodeURIComponent(vodRef)}`,
          thumb: (
            <Art
              src={sv.poster ?? ''}
              alt={sv.name}
              contentId={vodRef}
              fitMode="poster"
              eager
              fallbackIcon="film"
              fallbackYear={sv.year ?? undefined}
            />
          ),
          title: sv.name,
          sub: ['Stalker VOD', sv.portalName, sv.year ? String(sv.year) : null].filter(Boolean).join(' · '),
          sortYear: sv.year ?? 0,
          badge: (
            <span
              className="res-provenance-pill provenance-provider-catalogue"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Stalker
            </span>
          ),
        }
      })

    const localMovieHits: Hit[] = localCatalogue.movies
      .filter((m) => has(m.title, m.edition ?? ''))
      .map((m) => ({
        key: localMovieRef(m.id),
        ref: localMovieRef(m.id),
        to: `/watch/${encodeURIComponent(localMovieRef(m.id))}`,
        thumb: (
          <LocalMediaArt
            mediaId={m.id}
            title={m.title}
            year={m.year}
            kind="movie"
            localArtPath={m.artPath}
            className="result-poster"
          />
        ),
        title: m.title,
        sub: `Local Film · ${m.year ?? ''} ${m.resolution ? `· ${m.resolution}` : ''}`,
        sortYear: m.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4, background: 'var(--accent-soft)', color: 'var(--accent-text)', border: '1px solid color-mix(in oklab, var(--accent) 40%, transparent)' }}
          >
            Local Library
          </span>
        ),
      }))

    const localSeriesHits: Hit[] = localCatalogue.series
      .filter((s) => has(s.title))
      .map((s) => ({
        key: `local-series:${s.id}`,
        ref: `local-series:${s.id}`,
        to: '/library?tab=local',
        thumb: (
          <LocalMediaArt
            mediaId={s.id}
            title={s.title}
            year={s.year}
            kind="series"
            localArtPath={s.artPath}
            className="result-poster"
          />
        ),
        title: s.title,
        sub: `Local Series · ${s.year ?? ''} · ${s.seasons.length} Season(s)`,
        sortYear: s.year ?? 0,
        badge: (
          <span
            className="res-provenance-pill"
            style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4, background: 'var(--accent-soft)', color: 'var(--accent-text)', border: '1px solid color-mix(in oklab, var(--accent) 40%, transparent)' }}
          >
            Local Library
          </span>
        ),
      }))

    const localEpisodeHits: Hit[] = localCatalogue.series.flatMap((s) => s.seasons.flatMap((season) =>
      season.episodes
        .filter((ep) => has(ep.title ?? '', s.title))
        .map((ep) => {
          const ref = localEpisodeRef(ep.id)
          const title = ep.title || `Episode ${ep.episodeNumber}`
          return {
            key: ref,
            ref,
            to: `/watch/${encodeURIComponent(ref)}`,
            thumb: <LocalMediaArt mediaId={ep.id} title={title} kind="episode" variant="still" localArtPath={ep.artPath} className="result-poster" />,
            title,
            sub: `${s.title} · S${ep.seasonNumber} E${ep.episodeNumber}${ep.durationSecs ? ` · ${Math.round(ep.durationSecs / 60)} min` : ''}`,
            sortYear: s.year ?? 0,
            badge: <span className="res-provenance-pill">Local Library</span>,
          }
        }),
    ))

    const openMovieHits: Hit[] = filterKidSafeTitles(OPEN_MOVIES, store.isKidsMode)
      .filter((m) => has(m.title, m.synopsis, m.director, ...(m.cast ?? []), ...m.genres))
      .map((m) => {
        return {
          key: m.id,
          ref: movieRef(m.id),
          to: `/movies/${m.id}`,
          thumb: <SearchCatalogueArtwork contentId={movieRef(m.id)} title={m.title} type="movie-poster" providerArt={m.posterUrl || m.art} year={m.year} focus={m.focus} />,
          title: m.title,
          sub: `Movie · ${m.year} · ${m.genres.join(' / ')}`,
          sortYear: m.year,
          badge: (
            <span
              className="res-provenance-pill provenance-public-discovery"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Open Media
            </span>
          ),
        }
      })

    const openSeriesHits: Hit[] = filterKidSafeTitles(OPEN_SERIES, store.isKidsMode)
      .filter((s) => has(s.title, s.synopsis, s.creator, ...(s.cast ?? []), ...s.genres))
      .map((s) => {
        const year = parseInt(s.years, 10) || null
        return {
          key: s.id,
          ref: seriesRef(s.id),
          to: `/series/${s.id}`,
          thumb: <SearchCatalogueArtwork contentId={seriesRef(s.id)} title={s.title} type="series-poster" providerArt={s.posterUrl || s.art} year={year} focus={s.focus} />,
          title: s.title,
          sub: `Series · ${s.seasons.length} season${s.seasons.length > 1 ? 's' : ''} · ${s.genres.join(' / ')}`,
          sortYear: year ?? 0,
          badge: (
            <span
              className="res-provenance-pill provenance-public-discovery"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Open Media
            </span>
          ),
        }
      })

    const openEpisodeHits: Hit[] = filterKidSafeTitles(OPEN_SERIES, store.isKidsMode).flatMap((s) =>
      s.seasons.flat().filter((e) => has(e.title, e.synopsis)).map((e) => {
        return {
          key: `${s.id}/${e.id}`,
          ref: episodeRef(s.id, e.id),
          to: `/watch/${encodeURIComponent(episodeRef(s.id, e.id))}`,
          thumb: <SearchCatalogueArtwork contentId={episodeRef(s.id,e.id)} title={e.title} type="episode-still" providerArt={e.still} seasonNumber={e.season} episodeNumber={e.number} focus={e.stillFocus} />,
          title: e.title,
          sub: `${s.title} · ${episodeCode(e)} · ${e.runtime} min`,
          sortYear: parseInt(s.years, 10) || 0,
          badge: (
            <span
              className="res-provenance-pill provenance-public-discovery"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Open Media
            </span>
          ),
        }
      }),
    )

    groups.films = store.demoTitles
      ? [...safeMovies.filter((m) => has(m.title, m.synopsis, m.director, ...(m.cast ?? []), ...m.genres)).map((m) => ({
          key: m.id,
          ref: movieRef(m.id),
          to: `/movies/${m.id}`,
          thumb: <Art src={m.posterUrl || m.art} alt={m.title} contentId={`movie:${m.id}`} focus={m.focus} fallbackIcon="film" fallbackYear={m.year} />,
          title: m.title,
          sub: `Movie · ${m.year} · ${m.genres.join(' / ')}`,
          sortYear: m.year,
          badge: (
            <span
              className="res-provenance-pill provenance-dev-fixture"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Dev Fixture
            </span>
          ),
        })), ...localMovieHits, ...msMovieHits, ...stalkerMovieHits]
      : [...msMovieHits, ...stalkerMovieHits, ...localMovieHits, ...xtMovies, ...openMovieHits, ...discFilms]
    groups.series = store.demoTitles
      ? [...safeSeries.filter((s) => has(s.title, s.synopsis, s.creator, ...(s.cast ?? []), ...s.genres)).map((s) => ({
          key: s.id,
          ref: seriesRef(s.id),
          to: `/series/${s.id}`,
          thumb: <Art src={s.posterUrl || s.art} alt={s.title} contentId={`series:${s.id}`} focus={s.focus} fallbackIcon="series" />,
          title: s.title,
          sub: `Series · ${s.seasons.length} season${s.seasons.length > 1 ? 's' : ''} · ${s.genres.join(' / ')}`,
          sortYear: parseInt(s.years, 10) || 0,
          badge: (
            <span
              className="res-provenance-pill provenance-dev-fixture"
              style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
            >
              Dev Fixture
            </span>
          ),
        })), ...localSeriesHits, ...msSeriesHits]
      : [...msSeriesHits, ...localSeriesHits, ...xtSeries, ...openSeriesHits, ...discSeries]
    groups.episodes = store.demoTitles
      ? safeSeries.flatMap((s) =>
          s.seasons.flat().filter((e) => has(e.title, e.synopsis)).map((e) => ({
            key: `${s.id}/${e.id}`,
            ref: episodeRef(s.id, e.id),
            to: `/watch/${encodeURIComponent(episodeRef(s.id, e.id))}`,
            thumb: <SearchCatalogueArtwork contentId={episodeRef(s.id,e.id)} title={e.title} type="episode-still" providerArt={e.still} seasonNumber={e.season} episodeNumber={e.number} focus={e.stillFocus} />,
            title: e.title,
            sub: `${s.title} · ${episodeCode(e)} · ${e.runtime} min`,
            sortYear: parseInt(s.years, 10) || 0,
            badge: (
              <span
                className="res-provenance-pill provenance-dev-fixture"
                style={{ fontSize: '0.6875rem', padding: '1px 6px', borderRadius: 4 }}
              >
                Dev Fixture
              </span>
            ),
          })),
        )
      : openEpisodeHits
    groups.episodes.push(...localEpisodeHits, ...podcastEpisodeHits, ...xtEpisodeHits)
    if (scope === 'library') {
      const inLibrary = (h: Hit) => {
        const ref = h.ref ?? h.key
        return (
          library.watchlist.includes(ref) ||
          library.favourites.includes(ref) ||
          library.watched.includes(ref) ||
          Boolean(library.progress[ref]) ||
          podcastEpisodeKeys.has(h.key) ||
          bookshelfKeys.has(h.key) ||
          h.key.startsWith('local-movie:') ||
          h.key.startsWith('local-series:') ||
          h.key.startsWith('movie:ms:') ||
          h.key.startsWith('series:ms:')
        )
      }
      groups.episodes = groups.episodes.filter(inLibrary)
      groups.films = groups.films.filter(inLibrary)
      groups.series = groups.series.filter(inLibrary)
      groups.resources = groups.resources.filter((r) => store.mediaLibrary.isInPersonalLibrary(r.key.replace('res:', '')))
    } else if (scope === 'guide') {
      groups.films = []
      groups.series = []
      groups.episodes = []
      groups.audio = []
      groups.books = []
      groups.audiobooks = []
      groups.resources = []
    }
    if (unwatchedOnly) {
      groups.films = groups.films.filter((h) => !library.watched.includes(h.ref ?? h.key))
      groups.series = groups.series.filter((h) => !library.watched.includes(h.ref ?? h.key))
      groups.episodes = groups.episodes.filter((h) => !library.watched.includes(h.ref ?? h.key))
    }
    if (minYearFilter > 0) {
      groups.films = groups.films.filter((h) => (h.sortYear ?? 0) >= minYearFilter)
      groups.series = groups.series.filter((h) => (h.sortYear ?? 0) >= minYearFilter)
      groups.episodes = groups.episodes.filter((h) => (h.sortYear ?? 0) >= minYearFilter)
    }
  }
  const localIndexPending = isTauri() && scope !== 'guide'
    && (filter === 'all' || filter === 'films' || filter === 'series' || filter === 'episodes' || filter === 'audio')
    && catalogueStatus !== 'ready'
  const order: Group[] = ['channels', 'tv', 'films', 'series', 'episodes', 'audio', 'radio', 'audiobooks', 'books', 'resources']

  if (sortBy === 'title') {
    for (const g of order) {
      groups[g].sort((a, b) => a.title.localeCompare(b.title))
    }
  } else if (sortBy === 'newest') {
    for (const g of order) {
      groups[g].sort((a, b) => (b.sortYear ?? 0) - (a.sortYear ?? 0) || a.title.localeCompare(b.title))
    }
  } else if (sortBy === 'relevance' && needle) {
    const qNorm = normalizeSearchString(needle)
    for (const g of order) {
      groups[g].sort((a, b) => {
        const refA = a.ref ?? a.key
        const refB = b.ref ?? b.key
        const itemA: MatrixItem = {
          id: a.key,
          ref: refA,
          title: a.title,
          cleanTitle: a.title,
          mediaType: g === 'films' ? 'film' : g === 'series' ? 'series' : g === 'channels' ? 'channel' : g === 'episodes' ? 'episode' : 'resource',
          genres: [],
          to: a.to,
          subText: a.sub,
          isFavourite: library.favourites.includes(refA),
        }
        const itemB: MatrixItem = {
          id: b.key,
          ref: refB,
          title: b.title,
          cleanTitle: b.title,
          mediaType: g === 'films' ? 'film' : g === 'series' ? 'series' : g === 'channels' ? 'channel' : g === 'episodes' ? 'episode' : 'resource',
          genres: [],
          to: b.to,
          subText: b.sub,
          isFavourite: library.favourites.includes(refB),
        }
        return scoreMatrixItem(itemB, qNorm) - scoreMatrixItem(itemA, qNorm)
      })
    }
  }

  const radioResultsPageCount = Math.max(1, Math.ceil(groups.radio.length / RADIO_RESULTS_PER_PAGE))
  const currentRadioResultsPage = Math.min(radioResultsPage, radioResultsPageCount - 1)
  const total = order.reduce((n, g) => n + groups[g].length, 0)
  const shown = order.filter((g) => (filter === 'all' || filter === g) && groups[g].length > 0)
  const shownTotal = shown.reduce((count, group) => count + groups[group].length, 0)
  const hasRestrictions = scope !== 'all' || filter !== 'all' || hdOnly || unwatchedOnly || minYearFilter > 0
  const resetRestrictions = () => {
    setScope('all')
    setHdOnly(false)
    setUnwatchedOnly(false)
    setMinYearFilter(0)
    update('type', '')
    requestAnimationFrame(() => input.current?.focus())
  }

  const items = () => Array.from(results.current?.querySelectorAll<HTMLElement>('[data-result]') ?? [])
  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); items()[0]?.focus() }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (showSuggestions) setShowSuggestions(false)
      else if (q) setQ('')
    }
    if (e.key === 'Enter') {
      setShowSuggestions(false)
      if (needle) store.addRecentSearch(q.trim())
    }
  }

  // Quick suggestions (Kids Mode filtered across all pools)
  const suggestions: Array<{ title: string; type: string; to: string }> = []
  if (needle.length >= 2 && !isSafeSearchBlocked) {
    for (const mg of matchingGenres) {
      suggestions.push({
        title: mg.name,
        type: mg.subgenreOf ? `Subgenre (${mg.subgenreOf})` : 'Genre',
        to: mg.to,
      })
      if (suggestions.length >= 2) break
    }
    for (const c of eligibleLiveChannels) {
      if (c.name.toLowerCase().includes(needle)) {
        suggestions.push({ title: cleanChannelTitle(c.name), type: 'Channel', to: `/live?channel=${c.id}` })
        if (suggestions.length >= 5) break
      }
    }
    if (suggestions.length < 5 && (filter === 'all' || filter === 'radio')) {
      for (const station of groups.radio) {
        suggestions.push({ title: station.title, type: `Imported radio · ${station.sub}`, to: station.to })
        if (suggestions.length >= 5) break
      }
    }
    if (suggestions.length < 5) {
      if (store.demoTitles) {
        for (const m of filterKidSafeTitles(movies, store.isKidsMode)) {
          if (m.title.toLowerCase().includes(needle)) {
            suggestions.push({ title: m.title, type: 'Movie', to: `/movies/${m.id}` })
            if (suggestions.length >= 5) break
          }
        }
      } else {
        for (const m of filterKidSafeXtreamTitles(providerCatalogue.movies, store.isKidsMode)) {
          if (m.name.toLowerCase().includes(needle)) {
            suggestions.push({ title: m.name, type: 'Movie', to: `/movies/${encodeURIComponent(`xt:${m.sourceId}:${m.id}`)}` })
            if (suggestions.length >= 5) break
          }
        }
        if (suggestions.length < 5) {
          for (const it of mediaServerItems) {
            if ((it.kind !== 'movie' && it.kind !== 'series') || (store.isKidsMode && !isMediaServerItemKidSafe(it))) continue
            if (it.title.toLowerCase().includes(needle)) {
              suggestions.push({
                title: it.title,
                type: it.kind === 'series' ? 'Series' : 'Movie',
                to: it.kind === 'series'
                  ? `/series/${encodeURIComponent(`ms:${it.serverId}:${it.id}`)}`
                  : `/movies/${encodeURIComponent(`ms:${it.serverId}:${it.id}`)}`,
              })
              if (suggestions.length >= 5) break
            }
          }
        }
        if (suggestions.length < 5) {
          for (const sv of stalkerVodItems) {
            if (store.isKidsMode) continue
            if (sv.name.toLowerCase().includes(needle)) {
              suggestions.push({ title: sv.name, type: 'Stalker VOD', to: `/watch/${encodeURIComponent(stalkerVodRef(sv.id))}` })
              if (suggestions.length >= 5) break
            }
          }
        }
      }
    }
    if (suggestions.length < 5) {
      for (const r of filterKidSafeResources(store.mediaLibrary.allResources, store.isKidsMode)) {
        if (r.name.toLowerCase().includes(needle)) {
          suggestions.push({ title: r.name, type: r.category, to: `/sources?tab=my-sources&select=${encodeURIComponent(r.id)}` })
          if (suggestions.length >= 5) break
        }
      }
    }
  }

  const suggestionsOpen = showSuggestions && suggestions.length > 0

  const onResultsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const list = items()
    const i = list.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault()
    if (e.key === 'ArrowUp' && i === 0) input.current?.focus()
    else list[Math.min(list.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }

  return (
    <>
    <PageHeader title="Search" search={false} />
    <div className="page search">
      <div
        className="search-field-wrapper"
        data-preserve-route-focus
        onBlur={(event) => {
          const next = event.relatedTarget
          if (next === input.current || (next instanceof Node && suggestionsPanel.current?.contains(next))) return
          setShowSuggestions(false)
        }}
      >
        <div className="search-field">
          <Icon name="search" size={26} />
          <input
            ref={input}
            type="search"
            className="search-input"
            placeholder="Search titles, channels and the guide"
            aria-label="Search the catalogue and guide"
            aria-describedby="search-help"
            aria-controls={suggestionsOpen ? 'search-quick-suggestions' : undefined}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setShowSuggestions(true)
            }}
            onFocus={() => setShowSuggestions(true)}
            onKeyDown={onInputKey}
            autoComplete="off"
            spellCheck={false}
          />
          {suggestionsOpen && (
            <div
              id="search-quick-suggestions"
              ref={suggestionsPanel}
              className="search-autocomplete-dropdown"
              role="group"
              aria-label="Quick suggestions"
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                input.current?.focus()
                setShowSuggestions(false)
              }}
            >
              <div className="search-autocomplete-header">Quick Suggestions</div>
              {suggestions.map((s) => (
                <button
                  key={s.to + s.title}
                  type="button"
                  className="autocomplete-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setShowSuggestions(false)
                    store.addRecentSearch(s.title)
                    navigate(s.to)
                  }}
                >
                  <Icon name="search" size={16} />
                  <span className="autocomplete-title">{s.title}</span>
                  <span className="autocomplete-type">{s.type}</span>
                </button>
              ))}
            </div>
          )}
          {isVoiceSearchEnabled && (
            <VoiceSearchButton
              onTypedFallback={() => input.current?.focus({ preventScroll: true })}
              onSearchQuery={(query) => {
                setShowSuggestions(false)
                setParams({ q: query })
              }}
              onNextEpisode={() => {
                const next = activeStream?.ref ? findNextEpisodeFromRef(activeStream.ref) : undefined
                if (!next) return false
                navigate(`/watch/${encodeURIComponent(next.ref)}`, { replace: true })
                return true
              }}
            />
          )}
          <button
            type="button"
            ref={keyboardOpener}
            className="icon-btn vk-toggle-btn"
            onClick={() => setVkOpen(true)}
            aria-label="Open on-screen keyboard"
            title="Open on-screen remote keyboard"
          >
            <Icon name="keyboard" />
          </button>
          {q && (
            <button type="button" className="icon-btn" onClick={() => { setQ(''); input.current?.focus() }} aria-label="Clear search">
              <Icon name="close" />
            </button>
          )}
        </div>

      </div>
      <p id="search-help" className="faint search-help">Searches your live channels, programme guide, on-demand titles, and media library. Tab through quick suggestions when shown. Down arrow moves into results. Escape closes suggestions or clears the search.</p>

      {savedSearchLoadFailed && (
        <p role="alert" className="field-error">
          Saved searches for this profile could not be loaded. Stored data has not been changed.{' '}
          <button type="button" className="text-link" onClick={() => setSavedSearchState(loadSavedSearches(savedKey))}>Try again</button>
        </p>
      )}

      <div className="search-scope-bar">
        <div className="search-scope-options" role="group" aria-label="Where to search">
          <button
            type="button"
            className={`chip ${scope === 'all' ? 'is-active' : ''}`}
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
          >
            All Content
          </button>
          <button
            type="button"
            className={`chip ${scope === 'library' ? 'is-active' : ''}`}
            aria-pressed={scope === 'library'}
            onClick={() => setScope('library')}
          >
            My Library Only
          </button>
          <button
            type="button"
            className={`chip ${scope === 'guide' ? 'is-active' : ''}`}
            aria-pressed={scope === 'guide'}
            onClick={() => setScope('guide')}
          >
            Live Guide Only
          </button>
        </div>
        <div className="search-refine-options" role="group" aria-label="Refine results">
          <button
            type="button"
            className={`chip ${unwatchedOnly ? 'is-active' : ''}`}
            aria-pressed={unwatchedOnly}
            onClick={() => setUnwatchedOnly((u) => !u)}
          >
            Unwatched
          </button>
          <DropdownSelect
            variant="compact"
            value={String(minYearFilter)}
            onChange={(val) => setMinYearFilter(Number(val) || 0)}
            ariaLabel="Filter by release year"
            options={SEARCH_MIN_YEARS.map((year) => ({ value: String(year), label: year === 0 ? 'Any Year' : `${year}+` }))}
          />
        </div>
        <div className="search-sort-options">
          {isSmartCollectionsEnabled && (
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setSmartModalOpen(true)}
              title="Dynamic Smart Collections"
            >
              <Icon name="sparkles" size={14} />
              <span>Smart Collections</span>
            </button>
          )}
          <label htmlFor="search-sort" className="faint" style={{ fontSize: '0.8125rem' }}>Sort:</label>
          <DropdownSelect
            id="search-sort"
            variant="compact"
            align="right"
            value={sortBy}
            onChange={(val) => setSortBy(val as SearchSort)}
            ariaLabel="Sort results"
            options={[
              { value: 'relevance', label: 'Best Match' },
              { value: 'newest', label: 'Newest' },
              { value: 'title', label: 'Title A to Z' },
            ]}
          />
        </div>
      </div>

      {scope !== 'all' && (
        <p className="search-scope-notice" role="status">
          <Icon name="info" size={15} />
          <span>Showing results filtered to <strong>{scope === 'library' ? 'My Library' : 'Live Guide'}</strong> only.</span>
        </p>
      )}

      {needle && (
        <div className="chips search-filters" role="group" aria-label="Result type">
          <button type="button" className="chip" aria-pressed={filter === 'all'}
            aria-describedby={feedIndex.unavailable ? 'search-audiobook-index-status' : undefined}
            onClick={() => update('type', '')}>All <span className="count tnum">{total}{feedIndex.unavailable ? ' available' : ''}</span></button>
          {order.filter((g) => g === filter || groups[g].length > 0 || (feedIndex.unavailable && g === 'audiobooks')).map((g) => (
            <button key={g} type="button" className="chip" aria-pressed={filter === g}
              aria-describedby={feedIndex.unavailable && g === 'audiobooks' ? 'search-audiobook-index-status' : undefined}
              onClick={() => update('type', g)}>
              {groupLabels[g]} <span className="count tnum">{groups[g].length}{feedIndex.unavailable && g === 'audiobooks' ? ' available' : ''}</span>
            </button>
          ))}
          <button
            type="button"
            className="chip"
            aria-pressed={hdOnly}
            aria-describedby={hdOnly ? 'search-hd-live-scope' : undefined}
            onClick={() => setHdOnly(!hdOnly)}
          >
            {HD_LIVE_FILTER_LABEL}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small search-save-btn"
            aria-pressed={isCurrentSaved}
            onClick={toggleSaveCurrentSearch}
          >
            <Icon name={isCurrentSaved ? 'bookmark' : 'plus'} size={14} />
            {isCurrentSaved ? 'Saved search' : 'Save search'}
          </button>
        </div>
      )}

      {needle && hdOnly && (
        <p id="search-hd-live-scope" className="faint search-help">Filters live channels and guide programmes. Other media results are unchanged.</p>
      )}

      {needle && matchingGenres.length > 0 && (
        <div className="search-genre-matches" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0 16px', alignItems: 'center' }}>
          <span className="faint" style={{ fontSize: '0.8125rem', fontWeight: 600 }}>Matching Genres:</span>
          {matchingGenres.map((mg) => (
            <Link
              key={mg.id}
              to={mg.to}
              className="chip is-active"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Icon name="tag" size={12} />
              <span>{mg.name}</span>
              {mg.subgenreOf && <span className="faint" style={{ fontSize: '0.75rem' }}>({mg.subgenreOf})</span>}
            </Link>
          ))}
        </div>
      )}

      <div ref={results} onKeyDown={onResultsKey} aria-live="polite">
        {!needle && (
          <div className="search-idle">
            {savedSearches.length > 0 && (
              <section aria-labelledby="saved-h">
                <div className="recent-head">
                  <h2 id="saved-h" className="section-title"><Icon name="bookmark" size={18} />Saved Searches</h2>
                </div>
                <div className="saved-search-list">
                  {savedSearches.map((s) => {
                    const details = savedSearchDetails(s)
                    return <span key={s.id} className="saved-search-item">
                      <button
                        type="button"
                        className="saved-search-open"
                        onClick={() => applySavedSearch(s)}
                      >
                        <Icon name="bookmark" size={14} />
                        <span><strong>{s.query}</strong>
                          {details && <small>{details}</small>}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove saved search ${s.query}${details ? `, ${details}` : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          removeSavedSearch(s.id)
                        }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  })}
                </div>
              </section>
            )}
            <section aria-labelledby="recent-h">
              <div className="recent-head">
                <h2 id="recent-h" className="section-title"><Icon name="history" size={18} />Recent Searches</h2>
                {library.recentSearches.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      const undo = store.clearRecentSearches()
                      if (!undo) return
                      toast('Cleared recent search history', {
                        label: 'Undo',
                        run: () => {
                          if (!undo()) toast('This change can no longer be undone')
                        },
                      })
                    }}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {store.libraryAccess === 'unavailable' ? <p className="faint">Recent searches are unavailable while this profile’s library cannot be read.</p> : library.recentSearches.length === 0 ? (
                <p className="faint">Searches you run with Enter are kept here on this device.</p>
              ) : (
                <ul className="recent">
                  {library.recentSearches.map((s) => (
                    <li key={s}>
                      <button type="button" data-result onClick={() => setQ(s)}><Icon name="history" size={16} />{s}</button>
                      <button type="button" className="icon-btn" aria-label={`Remove ${s} from recent searches`} onClick={() => store.removeRecentSearch(s)}><Icon name="close" size={16} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="browse-h" style={{ marginTop: 24 }}>
              <div className="recent-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h2 id="browse-h" className="section-title"><Icon name="tag" size={18} />Browse by Genre</h2>
                <Link to="/discover" className="faint" style={{ fontSize: '0.8125rem' }}>View All in Discovery</Link>
              </div>
              <div className="genre-links" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {CANONICAL_GENRES.slice(0, 16).map((g) => (
                  <Link key={g.id} to={`/genres/${g.id}`} className="chip" data-result style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Icon name="tag" size={12} />
                    <span>{g.name}</span>
                  </Link>
                ))}
              </div>
            </section>
          </div>
        )}

        {needle && isSafeSearchBlocked && (
          <StateBlock icon="shield" title="Safe Search Active">
            Adult keywords and search terms are restricted in Kids Mode. Try searching for family-friendly films, cartoons, or educational channels.
          </StateBlock>
        )}

        {needle && !isSafeSearchBlocked && localIndexPending && (
          <div className="search-scope-notice" aria-label="Local title index">
            <span role="status">{catalogueStatus === 'checking'
              ? 'Checking local titles. Search results may be incomplete.'
              : catalogueHasReceipt
                ? 'Could not refresh local titles. Search uses the last checked local titles.'
                : 'Local titles could not be checked. Search results may be incomplete.'}</span>
            {catalogueStatus === 'unavailable' && (
              <button type="button" className="btn btn-small btn-secondary" onClick={() => {
                input.current?.focus({ preventScroll: true })
                void refreshCatalogue()
              }}>Retry local titles</button>
            )}
          </div>
        )}

        {needle && !isSafeSearchBlocked && feedIndex.unavailable && (
          <div className="search-scope-notice search-audiobook-index-notice" aria-label="Saved audiobook shelf">
            <span id="search-audiobook-index-status" role="status">Saved audiobooks could not be checked. Search results may be incomplete. The saved shelf was not changed.</span>
            <button type="button" className="btn btn-small btn-secondary" onClick={() => {
              input.current?.focus({ preventScroll: true })
              setFeedIndexRetry()
            }}>Retry saved audiobooks</button>
          </div>
        )}

        {needle && !isSafeSearchBlocked && !localIndexPending && !feedIndexAffectsSelection && shownTotal === 0 && (
          <StateBlock icon="search"
            title={filter === 'all' || (total === 0 && !feedIndex.unavailable) ? `Nothing found for “${q.trim()}”` : `No matches in ${groupLabels[filter]}`}
            action={hasRestrictions && <div className="search-empty-actions">
              {total > 0 && <button type="button" className="btn btn-primary btn-small" onClick={() => update('type', '')}>Show results in all categories</button>}
              <button type="button" className={`btn btn-small ${total > 0 ? 'btn-secondary' : 'btn-primary'}`} onClick={resetRestrictions}>Clear filters</button>
            </div>}
          >
            {total > 0
              ? `${total} ${total === 1 ? 'result matches' : 'results match'} “${q.trim()}” in other categories.`
              : hasRestrictions
                ? 'No results match your current filters. Clear them to search across the catalogue.'
                : 'Check the spelling or try part of a title, a channel name or a genre.'}
          </StateBlock>
        )}

        {needle && !isSafeSearchBlocked && shownTotal > 0 && (
          <div className="search-results-banner">
            <h2 className="section-title">Results for &ldquo;{q.trim()}&rdquo;</h2>
            <p>{shownTotal} {feedIndexAffectsSelection ? 'available ' : ''}{shownTotal === 1 ? 'result' : 'results'}{filter === 'all' ? '' : ` in ${groupLabels[filter]}`}</p>
          </div>
        )}

        {shown.map((g) => {
          const hits = filter === 'all' ? groups[g].slice(0, PER_GROUP) : g === 'radio'
            ? groups[g].slice(currentRadioResultsPage * RADIO_RESULTS_PER_PAGE, (currentRadioResultsPage + 1) * RADIO_RESULTS_PER_PAGE) : groups[g]
          return (
            <section key={g} className="result-group" aria-labelledby={`group-${g}`}>
              <div className="section-head">
                <h2 id={`group-${g}`} className="section-title" tabIndex={-1}><Icon name={groupIcons[g]} size={18} />{groupLabels[g]}</h2>
                {filter === 'all' && groups[g].length > PER_GROUP && (
                  <button type="button" className="text-link" onClick={(event) => {
                    const heading = event.currentTarget.closest('section')?.querySelector<HTMLHeadingElement>('h2')
                    heading?.focus({ preventScroll: true })
                    update('type', g)
                  }}>All {groups[g].length}<Icon name="right" size={16} /></button>
                )}
              </div>
              <ul className={`results results-${g}`}>
                {hits.map((h) => (
                  <li key={h.key}>
                    <Link to={h.to} state={h.state} data-result className="card result" onClick={() => store.addRecentSearch(q.trim())}>
                      <span className="result-thumb">{h.thumb}</span>
                      <span className="result-text">
                        <span className={g === 'radio' ? 'result-radio-title-line' : undefined}
                          style={g === 'radio' ? undefined : { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <strong title={h.title}
                            style={g === 'radio' ? undefined : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><Highlight text={h.title} q={needle} /></strong>
                          {h.badge}
                          {(g === 'films' || g === 'series') && (() => {
                            const hitBadges = deriveMediaBadges({ title: h.title }).slice(0, 2)
                            if (hitBadges.length === 0) return null
                            return (
                              <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 4 }}>
                                {hitBadges.map((b) => (
                                  <TechnicalBadge key={b} format={b} compact />
                                ))}
                              </span>
                            )
                          })()}
                        </span>
                        <span className={g === 'radio' ? 'result-radio-source' : undefined} title={g === 'radio' ? h.sub : undefined}>{h.sub}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {g === 'radio' && filter === 'radio' && radioResultsPageCount > 1 &&
                <nav className="search-radio-pages" aria-label="Imported radio search pages">
                  <button type="button" className="btn btn-secondary btn-small" disabled={currentRadioResultsPage === 0}
                    onClick={() => setRadioResultsPage(currentRadioResultsPage - 1)}>Previous results</button>
                  <span role="status">Page {currentRadioResultsPage + 1} of {radioResultsPageCount} · {groups.radio.length} results</span>
                  <button type="button" className="btn btn-secondary btn-small" disabled={currentRadioResultsPage + 1 >= radioResultsPageCount}
                    onClick={() => setRadioResultsPage(currentRadioResultsPage + 1)}>Next results</button>
                </nav>}
            </section>
          )
        })}
      </div>
      {activeSmartCollection && (
        <section className="result-group" style={{ marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
            <h2 className="section-title" style={{ margin: 0 }}>
              <Icon name={resolveIconName(activeSmartCollection.icon, 'sparkles')} size={18} />
              Smart Collection: {activeSmartCollection.name}
              <span className="section-sub tnum">
                {evaluateSmartCollection(activeSmartCollection, unifiedCatalog).length} matches
              </span>
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setActiveSmartCollection(null)}
            >
              Clear Smart Collection
            </button>
          </div>
          {(() => {
            const matched = evaluateSmartCollection(activeSmartCollection, unifiedCatalog)
            if (matched.length === 0) {
              return <p className="muted">No catalogue items currently match this collection's rules.</p>
            }
            return (
              <ul className="result-list">
                {matched.slice(0, 48).map((item) => (
                  <li key={item.ref}>
                    <Link to={getSmartItemRoute(item)} className="result-row">
                      <span className="result-thumb">
                        {item.posterUrl ? (
                          <Art src={item.posterUrl} alt={item.title} contentId={item.ref} fallbackIcon={item.mediaType === 'channel' ? 'live' : item.mediaType === 'series' ? 'series' : 'film'} />
                        ) : (
                          <span style={{ display: 'grid', placeItems: 'center', width: '100%', height: '100%', background: 'var(--surface-3)' }}>
                            <Icon name={item.mediaType === 'channel' ? 'live' : item.mediaType === 'series' ? 'series' : 'film'} size={18} />
                          </span>
                        )}
                      </span>
                      <span className="result-copy">
                        <strong title={item.title}>{item.title}</strong>
                        <span>{[item.mediaType.toUpperCase(), item.year, item.genres.slice(0, 2).join(' / ')].filter(Boolean).join(' · ')}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          })()}
        </section>
      )}
      <SmartCollectionModal
        open={smartModalOpen}
        onClose={() => setSmartModalOpen(false)}
        allMediaItems={unifiedCatalog}
        onSelectCollection={(col) => {
          setActiveSmartCollection(col)
        }}
      />
      <VirtualKeyboard
        open={vkOpen}
        value={q}
        onChange={(val) => {
          setQ(val)
          setShowSuggestions(true)
        }}
        onSubmit={() => {
          setVkOpen(false)
          input.current?.focus()
        }}
        onClose={() => {
          setVkOpen(false)
          keyboardOpener.current?.focus({ preventScroll: true })
        }}
        title="Search Catalogue & Guide"
        placeholder="Enter title, channel or genre..."
        urlMode={false}
      />
    </div>
    </>
  )
}


function AudioSearchArtwork({track,kind}:{track:AudioTrackState;kind:'music'|'audiobook'}) {
  const {ref,visible,focused}=useVisibleCover()
  const artwork=useAudioTrackArtwork(track,visible,focused?'focus':'browse')
  return <span ref={ref} style={{display:'block'}}><Art key={artwork.imageKey} src={artwork.src} candidateSrcs={artwork.candidateSrcs} alt={track.name}
    fitMode="cover" fallbackIcon={kind === 'music' ? 'music' : 'book'} /></span>
}
