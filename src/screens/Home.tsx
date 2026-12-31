import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { isPairedArtworkContentId } from '../lib/pairedXtreamArtwork'
import { uiScrollBehavior } from '../lib/motion'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { movies, series } from '../data/catalog'
import { addDays, startOfDay } from '../data/channels'
import type { Channel } from '../data/types'
import { Icon, type IconName } from '../components/Icon'
import type { OnboardingInterest } from '../lib/onboarding'
import { navigationTourTarget } from '../lib/tourNavigationTargets'
import { Card } from '../components/design-system/Card'
import { PageHeader } from '../components/PageHeader'
import { SetupChecklist } from '../components/SetupChecklist'
import { ChannelCard, PosterCard, WideCard, XtreamArt, XtreamPosterCard, idleLabel } from '../components/Tiles'
import { ContentRail } from '../components/ContentRail'
import { SkeletonRail } from '../components/design-system/Feedback'
import { EmptyState, ErrorState } from '../components/design-system/Feedback'
import { readBookshelf, getBookshelfStorageKey } from '../state/bookshelf'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'
import { capturePodcastEpisodeReceipt, podcastEpisodeRoute, usePodcastSourceReceipt } from '../state/podcastSubscriptions'
import { HOME_CONTINUATION_WIDGET, HOME_EPG_WIDGET } from '../lib/contentWidgetRegistry'
import { missingEpgSlot, presentOwnedEpgWindow } from '../lib/epgWidgetPresentation'
import { useToast } from '../components/Toast'
import { useSavedMembershipAction } from '../components/useSavedMembershipAction'
import { ChannelMark, Art, type RenderedArtwork } from '../components/ui'
import { OpenTitleArtworkCredit } from '../components/OpenTitleArtworkCredit'
import { TitleClassificationBadge } from '../components/AgeRatingBadge'
import { TechnicalBadge, type TechnicalFormat } from '../components/TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { useNow, clock } from '../lib/time'
import { NOT_TESTED } from '../state/playlists'
import { useProfiles } from '../state/profiles'
import { useStore } from '../state/store'
import { browsableXtreamCatalogue } from '../lib/browsableXtreamCatalogue'
import { useUniversalPlayback } from '../state/playbackContext'
import { useLocalMedia, type LocalMediaState } from '../state/localMedia'
import { ownedLocalMusicTracks } from '../lib/audioCatalogue'
import { inNativeShell } from '../lib/native'
import { LocalVideoIndexStatus } from '../components/LocalVideoIndexStatus'
import { useMediaServers } from '../state/mediaServers'
import { isExactStalkerPoster, isCurrentStalkerVodEntry } from '../lib/stalker'
import { useOwnedStalkerVodItems } from '../lib/useOwnedStalkerVodItems'
import { isLogoArtwork } from '../components/ResourceCard'
import { radioStationDetailsHref } from '../lib/radioStationLinks'
import type { MediaResource } from '../data/personalLibrary'
import { HomeCustomizeModal } from '../components/HomeCustomizeModal'
import { HomeHubChannelSchedule } from '../components/HomeHubChannelSchedule'
import { HomeHubCurrentActivity, HomeHubLivePlaybackBadge, presentHomeHubLivePlayback } from '../components/HomeHubCurrentActivity'
import { HomeSampleStatus } from '../components/HomeSampleStatus'
import { GenreCard } from '../components/GenreCard'
import { DEFAULT_HOME_SECTIONS, homeHubScheduleSize, homeHubScheduleVisible, normalizeHomeSections } from '../state/userPreferences'
import { HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET, normalizeHomeHubActivityVisibility, type HomeHubActivityVisibility, type HomeHubScheduleSize } from '../lib/contentWidgetRegistry'
import {
  buildHomeFeed,
  type FeaturedSlide,
  type HomeFeedData,
} from '../lib/homeFeed'
import { bundledEditorialStill } from '../lib/bundledEditorialStill'
import { featuredLiveAction, type FeaturedAction } from '../lib/featuredSelection'
import { projectHomeChannelMembership } from '../lib/channelPreferenceProjection'
import { useArtwork } from '../lib/useArtwork'
import './Home.css'

function HomeHubHeaderButton({ expanded, onClick, buttonRef }: {
  expanded: boolean
  onClick: () => void
  buttonRef: Ref<HTMLButtonElement>
}) {
  return (
    <span className="header-hub-toolbar-control">
      <button
        type="button"
        ref={buttonRef}
        className="header-hub-toggle-btn"
        aria-label={expanded ? 'Close Live & Library panel' : 'Open Live & Library panel'}
        aria-expanded={expanded}
        aria-controls="home-side-hub"
        title="Live & Library"
        onClick={onClick}
      >
        <Icon name="live" size={18} />
        <span className="header-hub-btn-label">Live &amp; Library</span>
      </button>
    </span>
  )
}

interface HomeHeroProps {
  slides: FeaturedSlide[]
  previewChannel?: Channel
}

function HomeHero({
  slides,
  previewChannel,
}: HomeHeroProps) {
  const store = useStore()
  const membership = useSavedMembershipAction()
  const [carouselIndex, setCarouselIndex] = useState(0)
  const heroTabsId = useId()
  const selectedSlide = carouselIndex % Math.max(1, slides.length)

  const currentSlide = slides[selectedSlide]
  const [heroArtworkReceipt, setHeroArtworkReceipt] = useState<{candidateKey: string; artwork: RenderedArtwork}>()
  const sampleMode = store.demoTitles
  const liveChannel = currentSlide?.kind === 'live' ? currentSlide.channel : !currentSlide ? previewChannel : undefined
  // Re-evaluate the current preferred stream at render time rather than
  // advertise a stale/default variant after the user's preference changes.
  const primaryAction = currentSlide && currentSlide.kind !== 'live'
    ? currentSlide.primaryAction
    : featuredLiveAction(liveChannel, liveChannel ? store.getPreferredServer(liveChannel) : undefined, sampleMode)
  const primaryPresentation: Record<FeaturedAction['kind'], {label: string; icon: IconName}> = {
    title: { label: 'View title', icon: 'info' },
    source: { label: 'View source', icon: 'sources' },
    schedule: { label: 'View schedule', icon: 'calendar' },
    live: { label: 'Watch Live', icon: 'play' },
    movie: { label: 'Watch Now', icon: 'play' },
  }
  const secondaryHref = primaryAction.kind === 'live'
    ? featuredLiveAction(liveChannel, undefined, true).to
    : primaryAction.kind === 'movie' && currentSlide?.to !== primaryAction.to ? currentSlide?.to : undefined
  const secondaryLabel = primaryAction.kind === 'live' ? 'View schedule' : 'More Info'

  const isLiveMovie = currentSlide?.kind === 'live' && Boolean(
    (currentSlide.genres && currentSlide.genres.some((g) => /movie|film|cinema/i.test(g))) ||
    (currentSlide.programme?.category && /movie|film|cinema/i.test(currentSlide.programme.category))
  )
  const heroArtType = currentSlide?.kind === 'series'
    ? 'series-backdrop'
    : (currentSlide?.kind === 'live' && !isLiveMovie)
      ? 'series-backdrop'
      : 'movie-backdrop'
  const pairedHero=isPairedArtworkContentId(currentSlide?.ref)
  const stalkerHero = Boolean(currentSlide?.ref.startsWith('movie:stalker:'))
  const ownerBoundHero = pairedHero || stalkerHero
  const resourceHero = currentSlide?.kind === 'media'
  const resolvedHero = useArtwork({
    contentId: ownerBoundHero || resourceHero ? undefined : currentSlide?.ref,
    title: ownerBoundHero || resourceHero ? '' : currentSlide?.title || '',
    type: heroArtType,
    providerArt: ownerBoundHero?undefined:currentSlide?.backdropUrl,
    imdbId: ownerBoundHero?undefined:currentSlide?.imdbId,
    year: typeof currentSlide?.yearOrYears === 'number' ? currentSlide.yearOrYears : Number(String(currentSlide?.yearOrYears ?? '').slice(0, 4)) || null,
    autoEnrich: !ownerBoundHero && Boolean(currentSlide && (currentSlide.kind === 'movie' || currentSlide.kind === 'series' || (currentSlide.kind === 'live' && currentSlide.title))),
  })

  // A genuine same-title landscape is first choice. When a catalogue supplies
  // only a poster, show that title-owned portrait in a separate contained region.
  // Never enlarge a title logo or unrelated article image into a landscape.
  const ownPosterType = currentSlide?.kind === 'series' ? 'series-poster' : 'movie-poster'
  const ownPoster = useArtwork({
    contentId: ownerBoundHero || resourceHero ? undefined : currentSlide?.ref,
    title: ownerBoundHero || resourceHero ? '' : currentSlide?.title || '',
    type: ownPosterType,
    providerArt: !ownerBoundHero && (currentSlide?.kind === 'movie' || currentSlide?.kind === 'series') ? currentSlide.posterUrl || currentSlide.art : undefined,
    year: typeof currentSlide?.yearOrYears === 'number' ? currentSlide.yearOrYears : Number(String(currentSlide?.yearOrYears ?? '').slice(0, 4)) || null,
    autoEnrich: false,
  })
  const sampleStill = sampleMode && currentSlide ? bundledEditorialStill(currentSlide.art) : undefined
  const stills = (ownerBoundHero || resourceHero ? [] : [
    ...(resolvedHero.isGenuine ? [resolvedHero.src, ...(resolvedHero.candidateSrcs ?? [])] : []),
    sampleStill,
  ]).filter((url): url is string => Boolean(url))
  // The resolver has already checked all these candidates against the exact title and role.
  // Do not reapply public-URL heuristics to legitimate local or provider-owned artwork.
  const posters = stalkerHero
    ? (currentSlide?.posterUrl && isExactStalkerPoster(currentSlide.ref,currentSlide.posterUrl) ? [currentSlide.posterUrl] : [])
    : !ownerBoundHero && ownPoster.isGenuine && (currentSlide?.kind === 'movie' || currentSlide?.kind === 'series')
    ? [ownPoster.src, ...(ownPoster.candidateSrcs ?? [])].filter((url): url is string => Boolean(url))
    : []
  const candidateHeroArt = stills[0]
  const effectiveHeroArt = candidateHeroArt || posters[0] || null
  const heroStillAlternatives = [...new Set(stills)].filter(url=>url!==candidateHeroArt)
  const heroCandidateKey = JSON.stringify([currentSlide?.ref, stills, posters])
  const rememberHeroArtwork = useCallback((artwork: RenderedArtwork) => setHeroArtworkReceipt({candidateKey: heroCandidateKey, artwork}), [heroCandidateKey])
  const creditedHeroUrl = heroArtworkReceipt?.candidateKey === heroCandidateKey && heroArtworkReceipt.artwork.status === 'loaded' ? heroArtworkReceipt.artwork.sourceUrl : undefined

  // Only genuine transparent wordmarks and clearart graphics can serve as hero title logos.
  // Posters, album covers, and photographic stills must never be used as title logos.
  const isWordmarkLogo = (url?: string | null): boolean => {
    if (!url) return false
    if (/poster|cover|backdrop|still|thumb|fanart|banner|folder|\.jpg|\.jpeg/i.test(url)) return false
    return /\/logos?\/|title[-_]logo|wordmark|clearart|\.svg/i.test(url)
  }
  const heroTitleLogo = !ownerBoundHero && isWordmarkLogo(currentSlide?.logoUrl)
    ? currentSlide?.logoUrl
    : null

  const localFavourite = currentSlide?.kind === 'live' && store.homeChannelPreferenceProjection
    ? store.homeChannelPreferenceProjection.favouriteState(currentSlide.id, store.library.favourites)
    : undefined
  const favouriteHeld = localFavourite !== undefined && !localFavourite.writable
  const inLibrary = currentSlide ? (
    currentSlide.kind === 'live'
      ? localFavourite?.present ?? store.library.favourites.includes(currentSlide.ref)
      : store.library.watchlist.includes(currentSlide.ref)
  ) : false
  const heldFavouriteLabel = 'Favourite belongs to another or multiple channel sources. This combined row cannot safely change it.'

  return (
    <section className={`hero home-hero-cinematic${effectiveHeroArt || currentSlide?.backdropArtworkKey || currentSlide?.artworkKey ? ' has-editorial-art' : ' is-art-free'}`} aria-labelledby="hero-title" data-tour="home-featured" tabIndex={-1}>
      {currentSlide && (
        <div className="home-hero-art-layer" aria-hidden="true">
          {effectiveHeroArt ? (
            <Art key={currentSlide.ref} src={candidateHeroArt ?? ''} candidateSrcs={heroStillAlternatives} posterFallbackSources={posters} fitMode="backdrop" focus={currentSlide.focus} contentId={currentSlide.ref} eager className="home-hero-art" onArtworkState={rememberHeroArtwork} />
          ) : currentSlide.backdropArtworkKey || currentSlide.artworkKey ? (
            <XtreamArt
              artworkKey={currentSlide.backdropArtworkKey || currentSlide.artworkKey}
              fallbackArtworkKey={currentSlide.backdropArtworkKey ? currentSlide.artworkKey : undefined}
              contentId={currentSlide.ref}
              artType={heroArtType}
              fallbackTitle={currentSlide.title}
              fallbackIcon={currentSlide.kind === 'series' ? 'series' : 'film'}
              eager
            />
          ) : null}
        </div>
      )}

      <div
        className="home-hero-inner"
        id={slides.length > 1 ? `${heroTabsId}-slide` : undefined}
        role={slides.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={slides.length > 1 ? `${heroTabsId}-tab-${selectedSlide}` : undefined}
      >
        <span className="home-hero-tag">
          <Icon name="play" size={11} />
          {currentSlide?.kicker ?? 'Featured'}
        </span>
        {heroTitleLogo ? (
          <div className="home-hero-title-graphic-wrapper">
            <Art
              src={heroTitleLogo}
              alt={currentSlide?.title ?? ''}
              contentId={`hero-title:${currentSlide?.id ?? 'featured'}`}
              fitMode="contain"
              eager
              className="home-hero-title-logo"
              fallbackIcon="film"
            />
            <h1 id="hero-title" className="home-hero-main-title sr-only">
              {currentSlide?.title ?? (previewChannel?.name ? `${previewChannel.name} Live` : 'Kinora')}
            </h1>
          </div>
        ) : (
          <h1 id="hero-title" className="home-hero-main-title">
            {currentSlide?.title ?? (previewChannel?.name ? `${previewChannel.name} Live` : 'Kinora')}
          </h1>
        )}
        <div className="home-hero-meta">
          {currentSlide?.yearOrYears && <span>{currentSlide.yearOrYears}</span>}
          {currentSlide?.runtime && (
            <>
              <span>•</span>
              <span>{currentSlide.runtime}</span>
            </>
          )}
          {store.prefs.showMediaRatings && <TitleClassificationBadge display={currentSlide?.classification} />}
          {currentSlide?.isLive && (
            <span className="badge">SCHEDULED</span>
          )}
          {currentSlide && deriveMediaBadges({ title: currentSlide.title }).slice(0, 3).map((b) => (
            <TechnicalBadge key={b} format={b} compact />
          ))}
          {currentSlide?.genres && currentSlide.genres.length > 0 && (
            <div className="home-hero-genre-tags" aria-label="Genres">
              {currentSlide.genres.slice(0, 3).map((g: string) => (
                <span key={g} className="home-hero-genre-chip">
                  {g}
                </span>
              ))}
            </div>
          )}
        </div>
        <p className="home-hero-desc">
          {currentSlide?.synopsis ??
            'Stream live television, browse guides and discover curated media.'}
        </p>
        <OpenTitleArtworkCredit owner={currentSlide?.ref} sourceUrl={creditedHeroUrl} />
        <div className="home-hero-btns">
          <Link
            to={primaryAction.to}
            className="home-btn-watch"
          >
            <Icon name={primaryPresentation[primaryAction.kind].icon} size={18} />
            <span>{primaryPresentation[primaryAction.kind].label}</span>
          </Link>
          {secondaryHref && secondaryHref !== primaryAction.to && <Link to={secondaryHref} className="home-btn-info material-surface" data-material-surface="homeControls" title={secondaryLabel} aria-label={secondaryLabel}>
            <Icon name={primaryAction.kind === 'live' ? 'calendar' : 'info'} size={18} />
            <span className="home-btn-info-text">{secondaryLabel}</span>
          </Link>}
          {!resourceHero && <button
            type="button"
            className={`home-btn-bookmark${inLibrary ? ' is-active' : ''}`}
            aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inLibrary}
            title={favouriteHeld ? heldFavouriteLabel : currentSlide?.kind === 'live'
                ? (inLibrary ? 'Remove from favourites' : 'Add to favourites')
                : (inLibrary ? 'Remove from watchlist' : 'Add to Library')}
            aria-label={favouriteHeld ? heldFavouriteLabel : currentSlide?.kind === 'live'
                ? (inLibrary ? 'Remove from favourites' : 'Add to favourites')
                : (inLibrary ? 'Remove from watchlist' : 'Add to Library')}
            disabled={membership.unavailable || favouriteHeld || !currentSlide || membership.isPending(currentSlide.kind === 'live' ? 'favourites' : 'watchlist', currentSlide.ref)}
            onClick={() => {
              if (!currentSlide || favouriteHeld) return
              if (localFavourite && !store.canChangeHomeChannelFavourite(currentSlide.id, inLibrary)) return
              const list = currentSlide.kind === 'live' ? 'favourites' : 'watchlist'
              membership.change(list, currentSlide.ref, !inLibrary, inLibrary ? `Removed from ${list}` : `Added to ${list}`)
            }}
          >
            <Icon name={inLibrary ? 'check' : 'plus'} size={18} />
            <span className="sr-only">{currentSlide?.kind === 'live' ? 'Toggle Favourite' : 'Add to Library'}</span>
          </button>}
        </div>
        {store.demoTitles && <HomeSampleStatus />}
      </div>

      {/* Carousel arrow buttons and dots */}
      {slides.length > 1 && (
        <>
          <button
            type="button"
            className="home-hero-nav-arrow prev"
            onClick={() => setCarouselIndex((i) => (i % slides.length - 1 + slides.length) % slides.length)}
            aria-label="Previous slide"
            title="Previous slide"
          >
            <Icon name="left" size={18} />
          </button>
          <button
            type="button"
            className="home-hero-nav-arrow next"
            onClick={() => setCarouselIndex((i) => (i + 1) % slides.length)}
            aria-label="Next slide"
            title="Next slide"
          >
            <Icon name="right" size={18} />
          </button>
          <div
            className="home-hero-dots"
            role="tablist"
            aria-label="Hero slides"
            onKeyDown={(event) => {
              const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]'))
              const current = tabs.indexOf(event.target as HTMLButtonElement)
              if (current < 0) return
              let next: number
              if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
              else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
              else if (event.key === 'Home') next = 0
              else if (event.key === 'End') next = tabs.length - 1
              else return
              event.preventDefault()
              event.stopPropagation()
              setCarouselIndex(next)
              tabs[next]?.focus()
            }}
          >
            {slides.map((slide, i) => (
              <button
                key={slide.ref}
                id={`${heroTabsId}-tab-${i}`}
                type="button"
                role="tab"
                className={`home-hero-dot hero-carousel-dot ${i === selectedSlide ? 'is-active' : ''}`}
                onClick={() => setCarouselIndex(i)}
                aria-label={`Slide ${i + 1}`}
                aria-selected={i === selectedSlide}
                aria-controls={`${heroTabsId}-slide`}
                tabIndex={i === selectedSlide ? 0 : -1}
              />
            ))}
          </div>
        </>
      )}
    </section>
  )
}

interface HomeSideHubProps {
  channels: Channel[]
  showChannelSchedule: boolean
  channelScheduleSize: HomeHubScheduleSize
  activityVisibility: HomeHubActivityVisibility
  now: number
  previewChannel?: Channel
  totalMovies: number
  totalSeries: number
  totalChannels: number
  storageText: string
  collapsed?: boolean
  onToggleCollapse?: () => void
  panelRef?: Ref<HTMLElement>
}

function HomeSideHub({
  channels,
  showChannelSchedule,
  channelScheduleSize,
  activityVisibility,
  now,
  previewChannel,
  totalMovies,
  totalSeries,
  totalChannels,
  storageText,
  collapsed = false,
  onToggleCollapse,
  panelRef,
}: HomeSideHubProps) {
  const store = useStore()
  const navigate = useNavigate()
  const playbackCtx = useUniversalPlayback()
  const previewProg = previewChannel ? store.programmeAt(previewChannel, now) : undefined
  const isThisActive = Boolean(previewChannel && playbackCtx.activeStream?.channel?.id === previewChannel.id)
  const isPlaying = isThisActive && playbackCtx.playbackState.status === 'playing'
  const canTune = Boolean(previewChannel?.streamUrl) && !store.demoTitles
  const { previewPlayback, activityStatus } = presentHomeHubLivePlayback(playbackCtx, store.findChannel, previewChannel)
  const activityWidget = HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET
  const scheduleProgress = previewProg && previewProg.stop > previewProg.start
    ? Math.min(1, Math.max(0, (now - previewProg.start) / (previewProg.stop - previewProg.start)))
    : null

  return (
    <aside
      ref={panelRef}
      id="home-side-hub"
      role="dialog"
      aria-modal={!collapsed}
      tabIndex={-1}
      data-preserve-route-focus
      data-material-surface="drawer"
      className={`home-side-hub material-surface${collapsed ? ' is-collapsed' : ''}`}
      aria-hidden={collapsed}
      aria-label="Live TV and Library"
    >
      <div className="home-side-hub-header">
        <h2 className="home-side-hub-title">Live &amp; Library</h2>
        {onToggleCollapse && (
          <button type="button" className="home-side-hub-collapse-btn" onClick={onToggleCollapse} aria-label="Close panel" title="Close (Esc)">
            <Icon name="close" size={16} />
          </button>
        )}
      </div>

      <section className="home-mini-live-card" aria-label="Live television preview">
        {previewProg?.art && (
          <div className="home-mini-live-preview">
            <Art src={previewProg.art} alt={previewProg.title} className="home-mini-live-video" />
          </div>
        )}
        <div className="home-mini-live-details">
          <div className="home-mini-live-header">
            {previewChannel && <ChannelMark channel={previewChannel} size={28} />}
            <span className="home-mini-ch-name">{previewChannel?.name ?? 'Live Television'}</span>
            {previewChannel && (
              <HomeHubLivePlaybackBadge
                playback={previewPlayback}
                playbackLabel={activityWidget.playbackLabel}
                scheduleText={previewProg ? 'On schedule' : 'Schedule unavailable'}
              />
            )}
          </div>
          <p className="home-mini-prog-title">
            {previewProg?.title ?? (previewChannel ? idleLabel(previewChannel) : 'Connect a source to watch live TV.')}
          </p>
          {previewProg && <p className="home-mini-prog-time"><span>{clock(previewProg.start, store.prefs.timeFormat)} – {clock(previewProg.stop, store.prefs.timeFormat)}</span></p>}
          {scheduleProgress !== null && (
            <div className="home-mini-live-progress" aria-hidden="true">
              <div className="home-mini-live-progress-fill" style={{ width: `${Math.round(scheduleProgress * 100)}%` }} />
            </div>
          )}
          {previewChannel && (canTune || isPlaying) ? (
            <button
              type="button"
              className="btn btn-secondary btn-small home-hub-preview-action"
              onClick={() => {
                if (isPlaying) playbackCtx.pause()
                else navigate(`/live?channel=${encodeURIComponent(previewChannel.id)}`)
              }}
              aria-label={isPlaying ? 'Pause live playback' : `Play ${previewChannel.name}`}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} size={15} />
              <span>{isPlaying ? 'Pause playback' : 'Watch channel'}</span>
            </button>
          ) : !previewChannel ? (
            <Link to="/sources" className="btn btn-secondary btn-small home-hub-preview-action">
              <Icon name="sources" size={15} /> <span>Open Sources</span>
            </Link>
          ) : null}
        </div>
      </section>

      <HomeHubChannelSchedule
        enabled={showChannelSchedule}
        size={channelScheduleSize}
        channels={channels}
        now={now}
        programmeAt={store.programmeAt}
        nextProgramme={store.nextProgramme}
        guideWindowReadiness={store.guideWindowReadiness}
        timeFormat={store.prefs.timeFormat}
      />

      <div className="home-quick-actions-bar" role="group" aria-label="Quick Navigation">
        <Link to="/live" className="home-quick-act-btn"><Icon name="calendar" size={17} /> <span>TV Guide</span></Link>
        <Link to="/recordings" className="home-quick-act-btn"><Icon name="record" size={17} /> <span>Recordings</span></Link>
        <Link to="/live?tab=reminders" className="home-quick-act-btn"><Icon name="bell" size={17} /> <span>Reminders</span></Link>
        <Link to="/library?tab=favourites" className="home-quick-act-btn"><Icon name="star" size={17} /> <span>Favourites</span></Link>
      </div>

      {!collapsed && (
        <HomeHubCurrentActivity
          title={activityWidget.title}
          playbackLabel={activityWidget.playbackLabel}
          tasksLabel={activityWidget.tasksLabel}
          activityStatus={activityStatus}
          visibility={activityVisibility}
        />
      )}

      <section className="home-library-hud" aria-label="Library summary">
        <Link to="/library" className="home-library-hud-header">
          <span>Your Library at a Glance</span><Icon name="chevronRight" size={16} />
        </Link>
        <div className="home-library-hud-grid">
          {([
            ['film', 'Movies', totalMovies],
            ['tv', 'TV Series', totalSeries],
            ['live', 'Channels', totalChannels],
          ] as const).map(([icon, label, count]) => (
            <div key={label} className="home-library-hud-item">
              <Icon name={icon} size={19} className="home-library-hud-icon" />
              <span className="home-library-hud-num">{count.toLocaleString()}</span>
              <span className="home-library-hud-label">{label}</span>
            </div>
          ))}
        </div>
        <div className="home-library-hud-item home-library-storage">
          <Icon name="database" size={16} className="home-library-hud-icon" />
          <span className="home-library-hud-label">Local storage</span>
          <span className="home-library-hud-num">{storageText}</span>
        </div>
      </section>
    </aside>
  )
}

interface HomeQuickJumpProps {
  className?: string
  interests?: readonly OnboardingInterest[]
}

const QUICK_JUMP_DESTINATIONS = [
  { to: '/live', label: 'Live TV', icon: 'live' as const },
  { to: '/movies', label: 'Movies', icon: 'film' as const },
  { to: '/series', label: 'Series', icon: 'series' as const },
  { to: '/recordings', label: 'Recordings', icon: 'record' as const },
  { to: '/library', label: 'Library', icon: 'library' as const },
  { to: '/sources', label: 'Sources', icon: 'sources' as const },
]

const SETUP_QUICK_JUMP = [
  { interest: 'tv', to: '/live', label: 'Live TV', icon: 'live' },
  { interest: 'films', to: '/movies', label: 'Movies', icon: 'film' },
  { interest: 'films', to: '/series', label: 'Series', icon: 'series' },
  { interest: 'music', to: '/music', label: 'Music', icon: 'music' },
  { interest: 'radio', to: '/radio', label: 'Radio', icon: 'radio' },
  { interest: 'podcasts', to: '/podcasts', label: 'Podcasts', icon: 'podcast' },
  { interest: 'books', to: '/books', label: 'Books', icon: 'book' },
  { interest: 'audiobooks', to: '/audiobooks', label: 'Audiobooks', icon: 'book' },
] as const satisfies ReadonlyArray<{ interest: OnboardingInterest; to: string; label: string; icon: IconName }>

export function HomeQuickJump({ className = '', interests = [] }: HomeQuickJumpProps) {
  const personal = SETUP_QUICK_JUMP.filter(({ interest }) => interests.includes(interest))
  const featuredPaths = new Set<string>(personal.map(({ to }) => to))
  const destinations = [...personal, ...QUICK_JUMP_DESTINATIONS.filter(({ to }) => !featuredPaths.has(to))]
  const personalised = personal.length > 0
  return (
    <nav className={`home-quick-jump ${personalised ? 'is-personalised' : ''} ${className}`.trim()} aria-label="Quick Jump Navigation" data-tour="home-quick-jump" tabIndex={-1}>
      {personalised && <span className="home-quick-jump-context">From your setup</span>}
      <div className="home-quick-jump-track">
        {destinations.map((dest) => (
          <Link
            key={dest.to}
            to={dest.to}
            className={`home-quick-jump-pill${personalised && !featuredPaths.has(dest.to) ? ' home-quick-jump-fallback' : ''}`}
            aria-label={dest.label}
            data-tour-ribbon-target={navigationTourTarget(dest.to)}
          >
            <span className="home-quick-jump-icon">
              <Icon name={dest.icon} size={18} />
            </span>
            <span className="home-quick-jump-label">{dest.label}</span>
          </Link>
        ))}
      </div>
    </nav>
  )
}

function HomeAudioCard({
  resource,
  onPlay,
  isPlaying,
  isTuning,
}: {
  resource: MediaResource
  onPlay: (r: MediaResource) => void
  isPlaying: boolean
  isTuning: boolean
}) {
  const isLogo = isLogoArtwork(resource)
  return (
    <div className="home-radio-entry">
      <button
        type="button"
        data-rail-primary
        className={`card channel-card home-audio-card${isPlaying ? ' is-selected' : ''}`}
        onClick={() => onPlay(resource)}
        aria-label={`${resource.name}, ${cataloguePublisherLabel(resource)}${isPlaying ? ', playing' : isTuning ? ', tuning' : ''}`}
      >
        <div
          className="card-media card-shade home-audio-card-media"
          style={{
            background: `radial-gradient(ellipse at 70% 30%, ${
              resource.accentHue ? `hsl(${resource.accentHue} 40% 25% / 0.5)` : 'var(--surface-2)'
            } 0%, var(--surface) 100%)`,
          }}
        >
          <div className="home-audio-artwork-frame">
            {resource.artworkUrl ? (
              <Art
                src={resource.artworkUrl}
                alt={resource.name}
                contentId={resource.id}
                className={`home-audio-img${isLogo ? ' is-logo' : ''}`}
                fallbackIcon="radio"
              />
            ) : (
              <Icon name="radio" size={32} />
            )}
          </div>
          <span className="card-top">
            <span className="badge badge-accent">
              <Icon name="radio" size={12} />
              Radio
            </span>
            <span className="card-top-badges">
              {isPlaying && <span className="badge badge-live">Playing</span>}
              {isTuning && <span className="badge">Tuning…</span>}
            </span>
          </span>
          <span className="card-overlay home-audio-card-caption">
            <strong>{resource.name}</strong>
            <span className="faint">{cataloguePublisherLabel(resource)}</span>
          </span>
          <span className="home-audio-play-badge" aria-hidden="true">
            <Icon name={isPlaying || isTuning ? 'pause' : 'play'} size={16} />
          </span>
        </div>
      </button>
      <Link className="btn btn-ghost btn-small home-radio-entry-details"
        to={radioStationDetailsHref(resource.id)} aria-label={"Station details for " + resource.name}>
        <Icon name="info" size={14} />Station details
      </Link>
    </div>
  )
}

function HomeLiveTvSetupBanner({ onLookAround }: { onLookAround?: () => void }) {
  return (
    <section className="home-setup-banner" aria-label="Connect Live Television">
      <Card className="home-setup-banner-card" variant="surface" padding="none">
        <div className="home-setup-banner-content">
          <span className="badge badge-accent">
            <Icon name="live" size={12} />
            Live TV Setup
          </span>
          <h2 className="home-setup-banner-title">Connect a Live TV source</h2>
          <p className="home-setup-banner-desc">
            Add a lineup from your TV tuner or an M3U playlist to watch live channels.
          </p>
          <div className="home-setup-banner-actions">
            <Link to="/setup" className="btn btn-primary">
              <Icon name="cog" size={16} />
              Set up Kinora
            </Link>
            <Link to="/sources/add" className="btn btn-secondary">
              <Icon name="plus" size={16} />
              Add your own source
            </Link>
            {onLookAround && (
              <button type="button" className="btn btn-ghost" onClick={onLookAround}>
                Look around with sample data
              </button>
            )}
          </div>
        </div>
        <div className="home-setup-banner-visual" aria-hidden="true">
          <div className="home-setup-timeline-wireframe">
            <div className="wireframe-row"><span className="wireframe-ch" /><span className="wireframe-prog w-40" /><span className="wireframe-prog w-60" /></div>
            <div className="wireframe-row"><span className="wireframe-ch" /><span className="wireframe-prog w-70" /><span className="wireframe-prog w-30" /></div>
            <div className="wireframe-row"><span className="wireframe-ch" /><span className="wireframe-prog w-50" /><span className="wireframe-prog w-50" /></div>
          </div>
        </div>
      </Card>
    </section>
  )
}


export function HomeBookshelfWidget({profileId,isKidsMode,demoTitles}: {profileId:string;isKidsMode:boolean;demoTitles:boolean}) {
  const profiles=useProfiles()
  const snapshot=profiles.getProfileOwnershipSnapshot()
  const profileEpoch=snapshot?.profileId===profileId?snapshot.epoch:null
  const ownerCurrent=snapshot?.profileId===profileId&&profiles.isProfileOwnershipCurrent()
  const [revision,setRevision]=useState(0)
  useEffect(()=>{
    setRevision(value=>value+1)
    const storageChanged=(event:StorageEvent)=>{
      if(event.key!==null&&event.key!==getBookshelfStorageKey(profileId))return
      setRevision(value=>value+1)
    }
    window.addEventListener('storage',storageChanged)
    return ()=>window.removeEventListener('storage',storageChanged)
  },[profileEpoch,profileId])
  const receipt=useMemo(()=>!demoTitles&&ownerCurrent?readBookshelf(profileId):{status:'unavailable' as const},[demoTitles,ownerCurrent,profileEpoch,profileId,revision])
  const current=receipt.status==='ready'&&ownerCurrent&&receipt.isCurrent()
  if(demoTitles)return null
  if(receipt.status!=='ready'||!current)return <ErrorState title="Bookshelf unavailable" description="Saved book data could not be read for the current profile. This does not confirm that your Bookshelf is empty."
    retryLabel="Retry Bookshelf" onRetry={()=>setRevision(value=>value+1)} className="home-bookshelf-unavailable" />
  const books=receipt.entries.filter(book=>book.hasCachedFile&&(!isKidsMode||isExternalItemKidSafe(book.title,null,book.author))).slice(0,6)
  if(books.length===0)return <EmptyState icon="book" title={receipt.entries.length===0?"Your Bookshelf is empty":"No books are available to open in this view"}
    description={receipt.entries.length===0?"Books you save for offline reading will appear here.":"Saved book records exist, but none are currently eligible to open from this view."}
    action={<Link to="/books" className="btn btn-secondary btn-small">Open Bookshelf</Link>} className="home-bookshelf-empty" />
  return <ContentRail id="home-bookshelf" icon="book" title="From your Bookshelf"
    sub={`Showing ${books.length} saved ${books.length===1?'book':'books'}`} viewAll="/books" layout="poster">
    {books.map(book=><PosterCard key={book.id} to={`/books?${new URLSearchParams({open:book.id,openProfile:profileId,openEpoch:String(profileEpoch)}).toString()}`}
      title={book.title} art={book.shelfCover} line={[book.author,book.format.toUpperCase()].filter(Boolean).join(' · ')} />)}
  </ContentRail>
}



export function HomeLocalMusicWidget({profileId,isKidsMode,demoTitles,localMedia}: {
  profileId:string;isKidsMode:boolean;demoTitles:boolean;
  localMedia:Pick<LocalMediaState,'catalogue'|'libraries'|'catalogueStatus'|'librariesStatus'|'catalogueHasReceipt'|'catalogueLimitExceeded'|'catalogueRevision'|'librariesRevision'|'isIndexReceiptCurrent'|'scanning'|'refreshCatalogue'|'refreshLibraries'>
}) {
  const profiles=useProfiles()
  const snapshot=profiles.getProfileOwnershipSnapshot()
  const profileEpoch=snapshot?.profileId===profileId?snapshot.epoch:null
  const ownerCurrent=()=>{
    const now=profiles.getProfileOwnershipSnapshot()
    return snapshot?.profileId===profileId&&now?.profileId===snapshot.profileId&&now.epoch===snapshot.epoch&&profiles.isProfileOwnershipCurrent()
  }
  const [,setRevision]=useState(0)
  useEffect(()=>{setRevision(value=>value+1)},[profileId,snapshot?.epoch])
  if(demoTitles)return null
  if(localMedia.catalogueStatus==='checking'||localMedia.librariesStatus==='checking'||
    localMedia.libraries.some(library=>library.mediaType==='music'&&localMedia.scanning[library.id]))
    return <SkeletonRail layout="poster" count={4} className="home-local-music-loading" />
  const receiptCurrent=ownerCurrent()&&localMedia.catalogueHasReceipt&&!localMedia.catalogueLimitExceeded&&
    localMedia.catalogueStatus==='ready'&&localMedia.librariesStatus==='ready'&&
    localMedia.isIndexReceiptCurrent(localMedia.catalogueRevision,localMedia.librariesRevision)
  if(!receiptCurrent)return <ErrorState title="Local music index unavailable" description="Kinora could not confirm the current music folders and indexed tracks."
    retryLabel="Refresh music index" onRetry={()=>{setRevision(value=>value+1);void Promise.all([localMedia.refreshCatalogue(),localMedia.refreshLibraries()])}} className="home-local-music-unavailable" />
  const tracks=isKidsMode?[]:ownedLocalMusicTracks(localMedia.catalogue.music,localMedia.libraries).slice(0,6)
  if(tracks.length===0)return <EmptyState icon="music" title={isKidsMode?"Local music hidden in Kids Mode":"No indexed local music yet"}
    description={isKidsMode?"Local music is hidden while Kids Mode is active.":"Connect a music folder to show playable WAV and FLAC tracks here."}
    action={!isKidsMode?<Link to="/sources?section=local-folders&addFolder=1&mediaType=music" className="btn btn-secondary btn-small">Connect Music Folder</Link>:undefined}
    className="home-local-music-empty" />
  return <ContentRail id="home-local-music" icon="music" title="Your Local Music"
    sub={`Showing ${tracks.length} indexed local ${tracks.length===1?'track':'tracks'}`} viewAll="/music" layout="poster">
    {tracks.map(track=><PosterCard key={`${track.libraryId}:${track.id}`}
      to={`/music?${new URLSearchParams({folder:track.libraryId,play:track.id,musicProfile:profileId,musicEpoch:String(profileEpoch)}).toString()}`}
      title={track.title} line={[track.artist,track.album].filter(Boolean).join(' · ')||'Local music'} />)}
  </ContentRail>
}

export function HomePodcastWidget({profileId,isKidsMode,demoTitles}: {profileId:string;isKidsMode:boolean;demoTitles:boolean}) {
  const profiles=useProfiles()
  const snapshot=profiles.getProfileOwnershipSnapshot()
  const profileEpoch=snapshot?.profileId===profileId?snapshot.epoch:null
  const ownerCurrent=()=>{
    const now=profiles.getProfileOwnershipSnapshot()
    return snapshot?.profileId===profileId&&now?.profileId===snapshot.profileId&&now.epoch===snapshot.epoch&&profiles.isProfileOwnershipCurrent()
  }
  const [retryRevision, retry]=useState(0)
  const receipt=usePodcastSourceReceipt(profileId,retryRevision)
  const episodes:Array<{id:string;title:string;show:string;art?:string;to:string}> = []
  let unavailable=!ownerCurrent()||receipt.status!=='ready'||!receipt.current()
  if(!demoTitles&&!unavailable&&receipt.status==='ready'){
    for(const subscription of receipt.subscriptions){
      const source=capturePodcastEpisodeReceipt(profileId,subscription.feedUrl)
      if(!source||!source.current()){unavailable=true;continue}
      const rows=source.episodes.filter(episode=>episode.audioUrl&&(!isKidsMode||isExternalItemKidSafe(episode.title,null,episode.description)))
        .map(episode=>({id:`podcast:${subscription.id}:${episode.id}`,title:episode.title,show:subscription.title,
          art:episode.artworkUrl??subscription.artworkUrl??undefined,to:podcastEpisodeRoute(profileId,subscription.id,episode.id,profileEpoch)}))
      if(source.current())episodes.push(...rows)
      else unavailable=true
    }
    if(!receipt.current()||!ownerCurrent()){unavailable=true;episodes.length=0}
  }
  if(demoTitles)return null
  // Only startup can admit the native vault. A local re-read cannot unlock it.
  if(receipt.status!=='ready' && inNativeShell())return <ErrorState title="Podcast library unavailable"
    description="Saved podcasts could not be read for this profile. Restart Kinora to check its secure storage again."
    className="home-podcast-unavailable" />
  if(unavailable)return <ErrorState title="Podcast library unavailable" description="Saved podcast subscriptions or episode records could not be read for the current profile."
    retryLabel="Retry Podcasts" onRetry={()=>retry(value=>value+1)} className="home-podcast-unavailable" />
  if(episodes.length===0)return <EmptyState icon="podcast" title="No podcast episodes available in this view"
    description="Saved podcast episodes will appear here when their audio is available for the current profile."
    action={<Link to="/podcasts" className="btn btn-secondary btn-small">Open Podcasts</Link>} className="home-podcast-empty" />
  const visible=episodes.slice(0,6)
  return <ContentRail id="home-podcasts" icon="podcast" title="From your Podcasts"
    sub={`Showing ${visible.length} saved ${visible.length===1?'episode':'episodes'}`} viewAll="/podcasts" layout="poster">
    {visible.map(episode=><PosterCard key={episode.id} to={episode.to} title={episode.title} art={episode.art} line={episode.show} />)}
  </ContentRail>
}

export function HomeAudiobookWidget({profileId,isKidsMode,demoTitles}: {profileId:string;isKidsMode:boolean;demoTitles:boolean}) {
  const profiles=useProfiles()
  const snapshot=profiles.getProfileOwnershipSnapshot()
  const profileEpoch=snapshot?.profileId===profileId?snapshot.epoch:null
  const ownerCurrent=()=>{
    const now=profiles.getProfileOwnershipSnapshot()
    return snapshot?.profileId===profileId&&now?.profileId===snapshot.profileId&&now.epoch===snapshot.epoch&&profiles.isProfileOwnershipCurrent()
  }
  const {receipt,current,refresh}=useFeedAudiobookReceipt(profileId,!isKidsMode&&!demoTitles)
  if(demoTitles)return null
  if(isKidsMode)return <EmptyState icon="book" title="Audiobooks hidden in Kids Mode"
    description="Feed audiobooks are hidden while Kids Mode is active." className="home-audiobook-kids-hidden" />
  if(receipt.status!=='ready'||!ownerCurrent()||!current())return <ErrorState title="Audiobook library unavailable"
    description="Saved audiobook records could not be read for the current profile. This does not confirm that the library is empty."
    retryLabel="Retry Audiobooks" onRetry={refresh} className="home-audiobooks-unavailable" />
  const books=receipt.books.filter(book=>book.chapters.length>0&&(!isKidsMode||isExternalItemKidSafe(book.title,null,book.author))).slice(0,6)
  if(books.length===0)return <EmptyState icon="book" title={receipt.books.length===0?"No saved audiobooks":"No audiobooks are available to open in this view"}
    description={receipt.books.length===0?"Audiobooks saved from a feed will appear here.":"Saved audiobook records exist, but none are currently eligible in this view."}
    action={<Link to="/audiobooks" className="btn btn-secondary btn-small">Open Audiobooks</Link>} className="home-audiobooks-empty" />
  return <ContentRail id="home-audiobooks" icon="book" title="Your Audiobooks"
    sub={`Showing ${books.length} saved ${books.length===1?'audiobook':'audiobooks'}`} viewAll="/audiobooks" layout="poster">
    {books.map(book=><PosterCard key={book.id}
      to={`/audiobooks?${new URLSearchParams({book:book.id,bookProfile:profileId,bookEpoch:String(profileEpoch)}).toString()}`}
      title={book.title} art={book.artworkUrl} line={[book.author,book.narrator].filter(Boolean).join(' · ')||'Saved audiobook'} />)}
  </ContentRail>
}

export function Home() {
  const now = useNow()
  const store = useStore()
  const navigate = useNavigate()
  const toast = useToast()
  const {
    storageSummary, catalogue: localCatalogue, libraries: localLibraries,
    catalogueStatus, catalogueHasReceipt, catalogueRevision, librariesStatus, librariesRevision,
    isIndexReceiptCurrent, catalogueLimitExceeded, scanning, refreshCatalogue, refreshLibraries,
  } = useLocalMedia()
  const { items: mediaServerItems } = useMediaServers()
  const stalkerVodItems=useOwnedStalkerVodItems()
  const {
    library,
    prefs,
    channels,
    homeChannelPreferenceProjection,
    requestGuideDay,
    guideWindowReadiness,
    findChannel,
    channelMode,
    programmeAt,
    nextProgramme,
    demoTitles,
    xtreamSources,
    xtreamCatalogue,
    mediaLibrary,
    userPreferences,
  } = store

  const providerCatalogue = useMemo(
    () => browsableXtreamCatalogue(xtreamCatalogue, xtreamSources),
    [xtreamCatalogue, xtreamSources],
  )
  const { isKidsMode } = useProfiles()
  const currentStalkerTitleCount = isKidsMode ? 0 : stalkerVodItems.filter(isCurrentStalkerVodEntry).length
  const providerTitlesPresent = providerCatalogue.movies.length > 0 || providerCatalogue.series.length > 0 || currentStalkerTitleCount > 0

  const [customizeOpen, setCustomizeOpen] = useState(false)
  const customizeTriggerRef = useRef<HTMLButtonElement>(null)
  const customizeWasOpen = useRef(false)
  useLayoutEffect(() => {
    if (!customizeOpen && customizeWasOpen.current) {
      customizeTriggerRef.current?.focus({ preventScroll: true })
    }
    customizeWasOpen.current = customizeOpen
  }, [customizeOpen])
  const hasLocalVideo = (localCatalogue?.movies?.length ?? 0) + (localCatalogue?.series?.length ?? 0) > 0
  const showLocalIndex = !demoTitles && !isKidsMode && inNativeShell() &&
    (hasLocalVideo || localLibraries.some(library => (library.mediaType === 'movies' || library.mediaType === 'tv') && library.folders.length > 0))

  const guideDay = startOfDay(now)
  const nextGuideDay = addDays(guideDay, 1)

  const homeSections = useMemo(() => normalizeHomeSections(userPreferences?.preferences.homeSectionsConfig) ??
    DEFAULT_HOME_SECTIONS, [userPreferences?.preferences.homeSectionsConfig])

  const cardDensity = userPreferences?.preferences.cardDensity ?? 'comfortable'
  const isTvMode = store.prefs.viewMode === 'tv' || userPreferences?.preferences.viewMode === 'tv'
  const homeInterests = store.setupStatus === 'completed' && !demoTitles && !isKidsMode ? store.setupInterests : undefined

  // Central home feed data preparation with global deduplication
  const feed: HomeFeedData = useMemo(() => {
    return buildHomeFeed({
      now,
      demoTitles,
      isKidsMode,
      library,
      channels,
      channelPreferenceProjection: homeChannelPreferenceProjection,
      findChannel,
      programmeAt,
      nextProgramme,
      allMovies: movies,
      allSeries: series,
      xtreamCatalogue: providerCatalogue,
      mediaLibrary,
      localCatalogue,
      localResumeAuthority: catalogueHasReceipt && catalogueStatus === 'ready' && librariesStatus === 'ready'
        ? { catalogue: localCatalogue, libraries: localLibraries } : undefined,
      mediaServerItems,
      stalkerVodItems,
      userPreferences: {
        ratings: userPreferences?.preferences.ratings,
        dislikeFeedback: userPreferences?.preferences.dislikeFeedback,
        hiddenItems: userPreferences?.preferences.hiddenItems,
        cardDensity: userPreferences?.preferences.cardDensity,
      },
      prefsTimeFormat: prefs.timeFormat,
    })
  }, [
    now,
    demoTitles,
    isKidsMode,
    library,
    channels,
    homeChannelPreferenceProjection,
    findChannel,
    programmeAt,
    nextProgramme,
    providerCatalogue,
    mediaLibrary,
    localCatalogue,
    localLibraries,
    catalogueStatus,
    catalogueHasReceipt,
    librariesStatus,
    mediaServerItems,
    stalkerVodItems,
    userPreferences?.preferences,
    prefs.timeFormat,
  ])

  // The local Home display must not bypass its exact membership projection
  // through the old raw fallback, schedule, or channel-count widget.
  const homeChannels = useMemo(() => homeChannelPreferenceProjection
    ? projectHomeChannelMembership(channels, homeChannelPreferenceProjection, userPreferences?.preferences.hiddenItems ?? [], []).channels
    : channels, [channels, homeChannelPreferenceProjection, userPreferences?.preferences.hiddenItems])
  useEffect(() => {
    const ids = homeChannels.slice(0, 16).map(c => c.id)
    requestGuideDay(guideDay, ids)
    requestGuideDay(nextGuideDay, ids)
  }, [requestGuideDay, guideDay, nextGuideDay, homeChannels])
  const previewChannel = useMemo(() => {
    return feed.liveChannels[0]?.channel ?? homeChannels[0]
  }, [feed.liveChannels, homeChannels])

  // Map section IDs to renderers, strictly adhering to deduplicated feed data
  const sectionRenderers: Record<string, () => React.ReactNode> = {
    [HOME_CONTINUATION_WIDGET.id]: () => {
      if (feed.continueWatching.length === 0) {
        return null
      }
      return (
        <ContentRail
          key={HOME_CONTINUATION_WIDGET.id}
          id={HOME_CONTINUATION_WIDGET.id}
          icon={HOME_CONTINUATION_WIDGET.icon}
          title={demoTitles ? 'Sample activity' : HOME_CONTINUATION_WIDGET.title}
          sub={demoTitles ? 'Simulated progress, separate from your history' : HOME_CONTINUATION_WIDGET.subtitle}
          viewAll={HOME_CONTINUATION_WIDGET.viewAll}
          layout={HOME_CONTINUATION_WIDGET.layout}
        >
          {feed.continueWatching.map((r) => (
            <WideCard
              key={r.ref}
              to={demoTitles ? r.href : r.play}
              title={r.title}
              sub={`${r.kind === 'episode' ? r.meta : 'Movie'} · ${r.remainingFormatted}`}
              art={r.art}
              backdropUrl={demoTitles ? bundledEditorialStill(r.art) : undefined}
              artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined}
              backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined}
              focus={r.focus}
              progress={r.progress}
              flag={demoTitles ? 'Sample' : undefined}
              itemRef={r.ref}
              onDismiss={() => {
                const result = store.removeLocalResumeWithUndo(r.ref)
                if (result.status === 'storage') {
                  toast('Could not remove this resume point. Check storage and try again.')
                  return
                }
                if (result.status === 'missing') return
                if (result.status === 'saved') {
                  toast(`Removed “${r.title}” from Jump Back In`, {
                    label: 'Undo',
                    run: () => {
                      const restored = result.undo()
                      toast(restored === 'saved' ? `Restored “${r.title}” to Jump Back In` : restored === 'storage'
                        ? 'Could not restore this resume point.'
                        : 'This resume removal can no longer be undone.')
                    },
                  })
                  return
                }
                // The paired server cannot yet confirm a safe, reversible removal.
                toast('This resume point is managed by the paired server. It was not removed on this device.')
              }}
              playable={!demoTitles}
            />
          ))}
        </ContentRail>
      )
    },

    [HOME_EPG_WIDGET.id]: () => {
      if (feed.liveChannels.length > 0) {
        return (
          <ContentRail
            key={HOME_EPG_WIDGET.id}
            id={HOME_EPG_WIDGET.id}
            icon={HOME_EPG_WIDGET.icon}
            title={HOME_EPG_WIDGET.title}
            sub={HOME_EPG_WIDGET.subtitle}
            viewAll={HOME_EPG_WIDGET.viewAll}
            layout={HOME_EPG_WIDGET.layout}
          >
            {feed.liveChannels.slice(0, 16).map((item) => {
              const { channel } = item
              const listing = presentOwnedEpgWindow({
                at: now, nextDay: nextGuideDay,
                todayState: guideWindowReadiness(guideDay, channel),
                tomorrowState: guideWindowReadiness(nextGuideDay, channel),
                currentCandidate: item.now,
                nextCandidate: item.next,
              })
              return (
                <ChannelCard
                  key={channel.id}
                  channel={channel}
                  now={listing.current ?? listing.lastKnownCurrent}
                  nowConfirmed={listing.todayState === 'ready'}
                  next={listing.next}
                  programmePlaceholder={channel.sourceId === null ? undefined : missingEpgSlot(listing.todayState, 'now')}
                  to={`/live?channel=${channel.id}`}
                  format={prefs.timeFormat}
                  at={now}
                />
              )
            })}
          </ContentRail>
        )
      }
      if (!demoTitles) {
        return (
          <HomeLiveTvSetupBanner
            key="live-tv-setup"
            onLookAround={!store.sampleModeAvailable ? undefined : () => {
              if (!store.enableSampleModeChecked()) {
                toast('Could not enable sample mode. Check storage and try again.')
                return
              }
              toast('Sample mode enabled: exploring with fictional channels, films and series')
              if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
                window.scrollTo({ top: 0, behavior: uiScrollBehavior() })
              }
            }}
          />
        )
      }
      return null
    },

    'trending-popular': () => {
      if (feed.movies.length === 0) return null
      return (
        <ContentRail
          key="trending-popular"
          id="trending-popular"
          icon="film"
          title="Movies"
          sub="Critically acclaimed and popular films"
          viewAll="/movies"
          layout="poster"
        >
          {feed.movies.map((m) => (
            m.isXtream ? (
              <XtreamPosterCard
                key={m.ref}
                to={m.to}
                title={m.title}
                artworkKey={m.artworkKey}
                line={m.line}
                year={typeof m.year === 'number' ? m.year : undefined}
              />
            ) : (
              <PosterCard
                key={m.ref}
                to={m.to}
                title={m.title}
                art={m.art}
                itemRef={m.ref.startsWith('local-movie:') ? m.ref : undefined}
                badges={m.badges}
                line={m.line}
              />
            )
          ))}
        </ContentRail>
      )
    },

    'series-rail': () => {
      if (feed.series.length === 0) return null
      return (
        <ContentRail
          key="series-rail"
          id="series-rail"
          icon="series"
          title="Series &amp; TV Shows"
          sub="Complete seasons and episodic archives"
          viewAll="/series"
          layout="poster"
        >
          {feed.series.map((s) => (
            s.isXtream ? (
              <XtreamPosterCard
                key={s.ref}
                to={s.to}
                title={s.title}
                artworkKey={s.artworkKey}
                line={s.line}
                year={typeof s.year === 'number' ? s.year : undefined}
              />
            ) : (
              <PosterCard
                key={s.ref}
                to={s.to}
                title={s.title}
                art={s.art}
                itemRef={s.ref.startsWith('local-series:') ? s.ref : undefined}
                line={s.line}
              />
            )
          ))}
        </ContentRail>
      )
    },

    'cultural-vault': () => {
      if (feed.culturalVault.length === 0) return null
      return (
        <ContentRail
          key="cultural-vault"
          id="cultural-vault"
          icon="library"
          title="Archive Sources"
          sub="Discover preservation organisations and catalogues, not individual playable titles"
          viewAll="/archives"
          layout="poster"
        >
          {feed.culturalVault.map((r) => (
            <PosterCard
              key={r.id}
              to={r.to}
              title={r.title}
              art={r.art}
              line={r.line}
              flag={<><Icon name="library" size={10} />Source</>}
            />
          ))}
        </ContentRail>
      )
    },

    'radio-audio': () => {
      if (feed.audioItems.length === 0) return null
      return (
        <ContentRail
          key="radio-audio"
          id="radio-audio"
          icon="radio"
          title="Radio stations"
          sub="Tune in or open station details"
          viewAll="/radio"
          layout="wide"
        >
          {feed.audioItems.slice(0, 8).map((r) => (
            <HomeAudioCard
              key={r.id}
              resource={r}
              onPlay={mediaLibrary.toggleResourcePlayback}
              isPlaying={mediaLibrary.isResourcePlaying(r) && mediaLibrary.radioPlaybackConfirmed}
              isTuning={mediaLibrary.isResourcePlaying(r) && !mediaLibrary.radioPlaybackConfirmed}
            />
          ))}
        </ContentRail>
      )
    },

    'recommended-for-you': () => {
      const items = demoTitles ? feed.masterRecommendations.slice(0, 6) : feed.recommendations.recommendedForYou
      if (items.length === 0) return null
      return (
        <ContentRail
          key="recommended-for-you"
          id="recommended-for-you"
          icon="clapperboard"
          title={demoTitles ? 'Sample Recommendations' : 'Recommended for You'}
          sub={demoTitles ? 'Curated sample titles, separate from your ratings and viewing history' : 'From available titles; your ratings and viewing history can refine these suggestions'}
          viewAll="/movies"
          layout="poster"
        >
          {items.map((r) =>
            demoTitles ? (
              <PosterCard
                key={r.ref}
                to={r.to}
                title={r.title}
                art={r.art}
                focus={r.focus}
                badges={'badges' in r ? (r.badges as TechnicalFormat[]) : undefined}
                line={'year' in r && r.year ? `${r.year}` : undefined}
              />
            ) : 'sourceKind' in r && r.sourceKind === 'media-server' ? (
              <PosterCard
                key={r.ref}
                itemRef={r.ref}
                to={r.to}
                title={r.title}
                art={r.art}
                line={r.reason}
              />
            ) : (
              <XtreamPosterCard
                key={r.ref}
                to={r.to}
                title={r.title}
                artworkKey={'artworkKey' in r ? r.artworkKey : undefined}
                line={r.reason}
              />
            ),
          )}
        </ContentRail>
      )
    },

    'because-you-watched': () => {
      if (!feed.recommendations.becauseYouWatched) return null
      const filteredItems = feed.recommendations.becauseYouWatched.items.filter(
        (r) => (Boolean(r.art) || Boolean(r.artworkKey)) && !feed.continueWatching.some((cw) => cw.ref === r.ref),
      )
      if (filteredItems.length === 0) return null
      return (
        <ContentRail
          key="because-you-watched"
          id="because-you-watched"
          icon="sparkles"
          title={`Because You Watched ${feed.recommendations.becauseYouWatched.sourceTitle}`}
          sub="Titles sharing similar themes and genres"
          viewAll="/movies"
          layout="poster"
        >
          {filteredItems.map((r) =>
            demoTitles ? (
              <PosterCard
                key={r.ref}
                to={r.to}
                title={r.title}
                art={r.art}
                focus={r.focus}
                line={r.meta}
              />
            ) : (
              <XtreamPosterCard
                key={r.ref}
                to={r.to}
                title={r.title}
                artworkKey={r.artworkKey}
                line={r.meta}
              />
            ),
          )}
        </ContentRail>
      )
    },

    'favourites-rail': () => {
      const liveTopIds = new Set(feed.liveChannels.slice(0, 8).map((l) => l.channel.id))
      const uniqueFavourites = feed.favouriteChannels.filter((c) => !liveTopIds.has(c.id))
      if (uniqueFavourites.length === 0) return null
      return (
        <ContentRail
          key="favourites-rail"
          id="favourites-rail"
          icon="heart"
          title="Your Favourite Channels"
          sub="Quick access to channels you love"
          viewAll="/live?group=Favourites"
          layout="wide"
        >
          {uniqueFavourites.map((c) => (
            <ChannelCard
              key={c.id}
              channel={c}
              now={programmeAt(c, now)}
              next={nextProgramme(c, now)}
              to={`/live?channel=${c.id}`}
              format={prefs.timeFormat}
              at={now}
            />
          ))}
        </ContentRail>
      )
    },

    // Legacy section mapping for existing profile compatibility
    'explore-genres': () => {
      if (!feed.exploreGenres || feed.exploreGenres.length === 0) return null
      return (
        <ContentRail
          key="explore-genres"
          id="explore-genres"
          icon="tag"
          title="Explore Genres"
          sub="Browse curated film, television, broadcast, and audio collections"
          viewAll="/discover"
          layout="wide"
        >
          {feed.exploreGenres.map(({ genre, count }) => (
            <GenreCard key={genre.id} genre={genre} count={count} to={`/genres/${genre.id}`} />
          ))}
        </ContentRail>
      )
    },

    'recently-added': () => {
      // If cultural vault is already an active section, render recently added titles
      if (feed.recentlyAdded.length === 0) return null
      return (
        <ContentRail
          key="recently-added"
          id="recently-added"
          icon="film"
          title="Recently Added"
          sub="Latest arrivals across all genres"
          viewAll="/movies"
          layout="poster"
        >
          {feed.recentlyAdded.map((t) => (
            <PosterCard
              key={t.id}
              to={t.kind === 'movie' ? `/movies/${t.id}` : `/series/${t.id}`}
              title={t.title}
              art={t.art}
              focus={t.focus}
              line={t.kind === 'movie' ? `${t.year} · ${t.genres[0]}` : `${t.seasons.length} ${t.seasons.length === 1 ? 'Season' : 'Seasons'} · ${t.genres[0]}`}
            />
          ))}
        </ContentRail>
      )
    },

    'scifi-space': () => null,
    'crime-drama': () => null,
    'action-adventure': () => null,
    'comedy-entertainment': () => null,
  }

  const activeSections = useMemo(() => {
    const visibleSections = [...homeSections].filter((s) => s.visible !== false)

    // Ensure newly introduced sections exist only if absent from an older saved profile (never override explicit hide)
    if (!homeSections.some((s: { id: string }) => s.id === 'series-rail')) {
      const movieIdx = visibleSections.findIndex((s) => s.id === 'trending-popular')
      const insertAt = movieIdx >= 0 ? movieIdx + 1 : visibleSections.length
      visibleSections.splice(insertAt, 0, { id: 'series-rail', title: 'Series & TV Shows', visible: true, order: 4 })
    }
    if (!homeSections.some((s: { id: string }) => s.id === 'cultural-vault')) {
      visibleSections.push({ id: 'cultural-vault', title: 'Archive Sources', visible: true, order: 7 })
    }
    if (!homeSections.some((s: { id: string }) => s.id === 'explore-genres')) {
      visibleSections.push({ id: 'explore-genres', title: 'Explore Genres', visible: true, order: 8 })
    }

    if (isTvMode) {
      // In TV Mode, enforce television launcher hierarchy:
      // 1. Continue Watching
      // 2. Live On Air
      // 3. Movies
      // 4. Series & TV Shows
      // Followed by remaining enabled sections in their configured order
      const tvPriorityOrder = ['continue-watching', 'live-tv-right-now', 'trending-popular', 'series-rail']
      const prioritized: typeof homeSections = []

      for (const id of tvPriorityOrder) {
        const found = visibleSections.find((s) => s.id === id)
        if (found) {
          prioritized.push(found)
        }
      }

      const remaining = visibleSections
        .filter((s) => !tvPriorityOrder.includes(s.id))
        .sort((a, b) => a.order - b.order)

      return [...prioritized, ...remaining]
    }

    return visibleSections.sort((a, b) => a.order - b.order)
  }, [homeSections, isTvMode])

  const renderedSections = activeSections
    .map((s) => sectionRenderers[s.id]?.())
    .filter(Boolean)

  // Drawer state: transient, starts closed, never saved open
  const [hubOpen, setHubOpen] = useState(false)
  const hubCollapsed = !hubOpen
  const hubToggleRef = useRef<HTMLButtonElement>(null)
  const homeHubRef = useRef<HTMLElement>(null)
  const toggleHub = () => setHubOpen((o) => !o)
  const closeHub = () => {
    setHubOpen(false)
    hubToggleRef.current?.focus()
  }

  useEffect(() => {
    if (!hubOpen) return
    let entry = 0
    let attempts = 0
    const focusDrawer = () => {
      const hub = homeHubRef.current
      if (!hub || hub.contains(document.activeElement)) return
      const close = hub.querySelector<HTMLButtonElement>('.home-side-hub-collapse-btn')
      close?.focus()
      // The opening transition can leave the drawer temporarily non-focusable.
      if (!hub.contains(document.activeElement) && ++attempts < 24) {
        entry = window.requestAnimationFrame(focusDrawer)
      }
    }
    entry = window.requestAnimationFrame(focusDrawer)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setHubOpen(false)
        hubToggleRef.current?.focus()
        return
      }
      const hub = homeHubRef.current
      if (e.key !== 'Tab' || !hub) return

      const controls = Array.from(hub.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter((element) => element.tabIndex >= 0 && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
      const first = controls[0]
      const last = controls.at(-1)
      const active = document.activeElement
      if (!first || !last) {
        e.preventDefault()
        hub.focus()
      } else if (!hub.contains(active) || active === hub || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.cancelAnimationFrame(entry)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [hubOpen])

  return (
    <div className="home-smarttv-wrapper">
      <PageHeader
        leadingSystemControl={isTvMode ? undefined : (
          <HomeHubHeaderButton expanded={!hubCollapsed} onClick={toggleHub} buttonRef={hubToggleRef} />
        )}
      />
      <div className="home-layout-container">
        <div className="home-main-flow" inert={hubOpen}>
          <HomeHero
            slides={feed.featuredSlides}
            previewChannel={previewChannel}
          />
          <div data-tour="home-cinematic-guide" />
          {(store.setupInterruptedOperations.length > 0 || (!store.setupDone && (store.setupStatus === 'paused' || store.setupStatus === 'in_progress'))) && (
            <SetupChecklist variant="home" onSelect={() => navigate('/setup')} />
          )}
          {isTvMode && <HomeQuickJump interests={homeInterests} />}
          <div className={`page stack home-body home-density-${cardDensity}`}>
            {!isTvMode && Boolean(homeInterests?.length) && <HomeQuickJump interests={homeInterests} />}
            {!demoTitles && (
              <div className="home-rails-header">
                <span className="home-rails-kicker">Curated For You</span>
                <button
                  type="button"
                  className="home-customise-btn"
                  ref={customizeTriggerRef}
                  onClick={() => setCustomizeOpen(true)}
                  title="Personalise Discovery Rails and Display Density"
                >
                  <Icon name="cog" size={13} />
                  Personalise Home
                </button>
              </div>
            )}

            {showLocalIndex && activeSections.some(section => section.id === 'trending-popular' || section.id === 'series-rail') && <LocalVideoIndexStatus scope="home" status={catalogueStatus} hasIndexedVideo={hasLocalVideo} refresh={refreshCatalogue} />}

            {renderedSections}
            <HomeBookshelfWidget profileId={store.activeProfile?.id??'default'} isKidsMode={isKidsMode} demoTitles={demoTitles} />
            <HomeLocalMusicWidget profileId={store.activeProfile?.id??'default'} isKidsMode={isKidsMode} demoTitles={demoTitles}
              localMedia={{catalogue:localCatalogue,libraries:localLibraries,catalogueStatus,librariesStatus,catalogueHasReceipt,catalogueLimitExceeded,catalogueRevision,librariesRevision,isIndexReceiptCurrent,scanning,refreshCatalogue,refreshLibraries}} />
            <HomePodcastWidget profileId={store.activeProfile?.id??'default'} isKidsMode={isKidsMode} demoTitles={demoTitles} />
            <HomeAudiobookWidget profileId={store.activeProfile?.id??'default'} isKidsMode={isKidsMode} demoTitles={demoTitles} />

            <p className="footer-note faint">
              {channelMode === 'playlists'
                ? `Channels come from your imported playlists (${NOT_TESTED.toLowerCase()}). ${providerTitlesPresent ? 'Films and series come from your connected catalogue.' : 'No connected films or series are available right now.'}`
                : demoTitles
                  ? 'Sample mode: movies, series, channels and the guide are fictional, and nothing is streamed. Add a source, or turn sample mode off in Settings › Data.'
                  : 'Open catalogue: browsing public domain classics and curated archives. Connect a playlist or tuner in Sources for live television.'}
            </p>

            <HomeCustomizeModal open={customizeOpen} onClose={() => setCustomizeOpen(false)} />
          </div>
        </div>

        {/* Overlay backdrop when companion drawer is open */}
        {!hubCollapsed && (
          <div
            className="home-side-hub-backdrop"
            onClick={closeHub}
            aria-hidden="true"
          />
        )}

        <HomeSideHub
          panelRef={homeHubRef}
          channels={homeChannels}
          showChannelSchedule={homeHubScheduleVisible(homeSections)}
          channelScheduleSize={homeHubScheduleSize(homeSections)}
          activityVisibility={normalizeHomeHubActivityVisibility(userPreferences?.preferences.homeHubActivityVisibility)}
          now={now}
          previewChannel={previewChannel}
          totalMovies={(demoTitles ? movies.length : 0) + providerCatalogue.movies.length + (localCatalogue?.movies?.length || 0) + feed.personalServerCounts.movies + currentStalkerTitleCount}
          totalSeries={(demoTitles ? series.length : 0) + providerCatalogue.series.length + (localCatalogue?.series?.length || 0) + feed.personalServerCounts.series}
          totalChannels={homeChannels.length || (demoTitles ? 45 : 0)}
          storageText={
            storageSummary && storageSummary.totalDiskBytes > 0
              ? storageSummary.availableDiskBytes >= 1024 ** 4
                ? `${(storageSummary.availableDiskBytes / 1024 ** 4).toFixed(1)} TB Free`
                : `${Math.round(storageSummary.availableDiskBytes / 1024 ** 3)} GB Free`
              : 'Capacity unavailable'
          }
          collapsed={hubCollapsed}
          onToggleCollapse={closeHub}
        />
      </div>
    </div>
  )
}
