import { uiScrollBehavior } from '../lib/motion'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type Ref, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { movies, series } from '../data/catalog'
import { addDays, startOfDay } from '../data/channels'
import type { Channel } from '../data/types'
import { Icon, type IconName } from '../components/Icon'
import type { OnboardingInterest } from '../lib/onboarding'
import { navigationTourTarget } from '../lib/tourNavigationTargets'
import { Card } from '../components/design-system/Card'
import { PageHeader } from '../components/PageHeader'
import { useOpticalLayerSettings } from '../components/OpticalSearchLayer'
import type { GlassLayerOptions } from '../vendor/liquid-glass/glass-layer'
import { SetupChecklist } from '../components/SetupChecklist'
import { ChannelCard, PosterCard, WideCard, XtreamArt, XtreamPosterCard, idleLabel } from '../components/Tiles'
import { ContentRail } from '../components/ContentRail'
import { useToast } from '../components/Toast'
import { ChannelMark, Art } from '../components/ui'
import { AgeRatingBadge } from '../components/AgeRatingBadge'
import { TechnicalBadge, type TechnicalFormat } from '../components/TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { useNow, clock } from '../lib/time'
import { NOT_TESTED } from '../state/playlists'
import { useProfiles } from '../state/profiles'
import { useStore } from '../state/store'
import { browsableXtreamCatalogue } from '../lib/browsableXtreamCatalogue'
import { useUniversalPlayback } from '../state/playbackContext'
import { useLocalMedia } from '../state/localMedia'
import { inNativeShell } from '../lib/native'
import { LocalVideoIndexStatus } from '../components/LocalVideoIndexStatus'
import { useMediaServers } from '../state/mediaServers'
import { loadStalkerVodItems, type StalkerVodEntry } from '../lib/stalker'
import { isLogoArtwork } from '../components/ResourceCard'
import { radioStationDetailsHref } from '../lib/radioStationLinks'
import type { MediaResource } from '../data/personalLibrary'
import { HomeCustomizeModal } from '../components/HomeCustomizeModal'
import { HomeSampleStatus } from '../components/HomeSampleStatus'
import { GenreCard } from '../components/GenreCard'
import { DEFAULT_HOME_SECTIONS, normalizeHomeSections } from '../state/userPreferences'
import {
  buildHomeFeed,
  type FeaturedSlide,
  type HomeFeedData,
} from '../lib/homeFeed'
import { bundledEditorialStill } from '../lib/bundledEditorialStill'
import { useArtwork } from '../lib/useArtwork'
import { isGenericOrPromoGraphic } from '../data/artworkEngine'
import './Home.css'

const HubGlassLayer = lazy<React.ComponentType<GlassLayerOptions>>(() => import('../vendor/liquid-glass/glass-layer').then(
  ({ GlassLayer }) => ({ default: GlassLayer }),
  () => ({ default: () => null }),
))

// Same pinned kit as the header search. Keep the layer decorative and the native trigger stable.
const HUB_OPTICS = { cursorLight: false, reflection: 0.1, rim: 0.24, shadow: 0.25 } satisfies GlassLayerOptions['optics']

function HomeHubHeaderButton({ expanded, onClick, buttonRef }: {
  expanded: boolean
  onClick: () => void
  buttonRef: Ref<HTMLButtonElement>
}) {
  const glass = useOpticalLayerSettings('command')
  return (
    <span className="header-hub-toolbar-control">
      {glass && <span className="header-hub-glass-backdrop" aria-hidden="true" />}
      <button
        type="button"
        ref={buttonRef}
        className="header-hub-toggle-btn"
        aria-label={expanded ? 'Close Live & Library panel' : 'Open Live & Library panel'}
        aria-expanded={expanded}
        aria-controls="home-side-hub"
        title="Live & Library"
        onClick={onClick}
        data-glass-host={glass ? '' : undefined}
      >
        <Icon name="live" size={18} />
        <span className="header-hub-btn-label">Live &amp; Library</span>
        {glass && (
          <Suspense fallback={null}>
            <HubGlassLayer material="clear" backdrop=".header-hub-toolbar-control"
              tint={glass.tint} blur={glass.blur} live={false} swell={false} optics={HUB_OPTICS}
            />
          </Suspense>
        )}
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
  const toast = useToast()
  const [carouselIndex, setCarouselIndex] = useState(0)
  const heroTabsId = useId()
  const selectedSlide = carouselIndex % Math.max(1, slides.length)

  const currentSlide = slides[selectedSlide]
  const sampleMode = store.demoTitles

  const isLiveMovie = currentSlide?.kind === 'live' && Boolean(
    (currentSlide.genres && currentSlide.genres.some((g) => /movie|film|cinema/i.test(g))) ||
    (currentSlide.programme?.category && /movie|film|cinema/i.test(currentSlide.programme.category))
  )
  const heroArtType = currentSlide?.kind === 'series'
    ? 'series-backdrop'
    : (currentSlide?.kind === 'live' && !isLiveMovie)
      ? 'series-backdrop'
      : 'movie-backdrop'
  const resolvedHero = useArtwork({
    contentId: currentSlide?.ref,
    title: currentSlide?.title || '',
    type: heroArtType,
    providerArt: currentSlide?.backdropUrl,
    imdbId: currentSlide?.imdbId,
    year: typeof currentSlide?.yearOrYears === 'number' ? currentSlide.yearOrYears : Number(String(currentSlide?.yearOrYears ?? '').slice(0, 4)) || null,
    autoEnrich: Boolean(currentSlide && (currentSlide.kind === 'movie' || currentSlide.kind === 'series' || (currentSlide.kind === 'live' && currentSlide.title))),
  })

  // Guard against title logos, wordmarks, promotional franchise graphics, or portrait covers being enlarged to fill the hero background.
  // Backdrops must strictly be genuine landscape visuals.
  // For live slides, prioritize the broadcaster's authentic 16:9 episode still when available.
  const liveBroadcasterStill = (currentSlide?.kind === 'live' && currentSlide?.backdropUrl && !isGenericOrPromoGraphic(currentSlide.backdropUrl, currentSlide.title))
    ? currentSlide.backdropUrl
    : null
  const sampleStill = sampleMode && currentSlide ? bundledEditorialStill(currentSlide.art) : undefined
  const candidateHeroArt = liveBroadcasterStill || resolvedHero.src || currentSlide?.backdropUrl || sampleStill
  const isInvalidBackdrop = Boolean(
    candidateHeroArt && (
      /\/logos?\/|title[-_]logo|wordmark|clearart|ncisverse/i.test(candidateHeroArt) ||
      (/\/cover$|poster|folder\.jpg/i.test(candidateHeroArt) && !candidateHeroArt.includes('/16-9') && !candidateHeroArt.includes('backdrop')) ||
      isGenericOrPromoGraphic(candidateHeroArt, currentSlide?.title)
    )
  )
  const effectiveHeroArt = isInvalidBackdrop ? null : candidateHeroArt

  // Only genuine transparent wordmarks and clearart graphics can serve as hero title logos.
  // Posters, album covers, and photographic stills must never be used as title logos.
  const isWordmarkLogo = (url?: string | null): boolean => {
    if (!url) return false
    if (/poster|cover|backdrop|still|thumb|fanart|banner|folder|\.jpg|\.jpeg/i.test(url)) return false
    return /\/logos?\/|title[-_]logo|wordmark|clearart|\.svg/i.test(url)
  }
  const heroTitleLogo = isWordmarkLogo(currentSlide?.logoUrl)
    ? currentSlide?.logoUrl
    : (isWordmarkLogo(candidateHeroArt) ? candidateHeroArt : null)

  const inLibrary = currentSlide ? (
    currentSlide.kind === 'live'
      ? store.library.favourites.includes(currentSlide.ref)
      : store.library.watchlist.includes(currentSlide.ref)
  ) : false

  return (
    <section className={`hero home-hero-cinematic${effectiveHeroArt || currentSlide?.artworkKey ? ' has-editorial-art' : ' is-art-free'}`} aria-labelledby="hero-title" data-tour="home-featured" tabIndex={-1}>
      {currentSlide && (
        <div className="home-hero-art-layer" aria-hidden="true">
          {effectiveHeroArt ? (
            <Art src={effectiveHeroArt} fitMode="backdrop" focus={currentSlide.focus} contentId={currentSlide.ref} eager className="home-hero-art" />
          ) : currentSlide.artworkKey ? (
            <XtreamArt
              artworkKey={currentSlide.artworkKey}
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
          {currentSlide?.certificate && (
            <AgeRatingBadge rating={currentSlide.certificate} />
          )}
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
        <div className="home-hero-btns">
          <Link
            to={sampleMode ? currentSlide?.to ?? '/live' : currentSlide?.playUrl ?? (previewChannel ? `/live?channel=${previewChannel.id}` : '/live')}
            className="home-btn-watch"
          >
            <Icon name={sampleMode ? currentSlide?.kind === 'live' ? 'calendar' : 'info' : 'play'} size={18} />
            <span>{sampleMode ? currentSlide?.kind === 'live' ? 'View schedule' : 'View title' : currentSlide?.kind === 'live' || !currentSlide ? 'Watch Live' : 'Watch Now'}</span>
          </Link>
          {!sampleMode && <Link to={currentSlide?.to ?? '/live'} className="home-btn-info material-surface" data-material-surface="homeControls" title="More Info" aria-label="More Info">
            <Icon name="info" size={18} />
            <span className="home-btn-info-text">More Info</span>
            <span className="sr-only">View Details</span>
          </Link>}
          <button
            type="button"
            className={`home-btn-bookmark${inLibrary ? ' is-active' : ''}`}
            aria-pressed={inLibrary}
            title={
              currentSlide?.kind === 'live'
                ? (inLibrary ? 'Remove from favourites' : 'Add to favourites')
                : (inLibrary ? 'Remove from watchlist' : 'Add to Library')
            }
            aria-label={
              currentSlide?.kind === 'live'
                ? (inLibrary ? 'Remove from favourites' : 'Add to favourites')
                : (inLibrary ? 'Remove from watchlist' : 'Add to Library')
            }
            onClick={() => {
              if (!currentSlide) return
              if (currentSlide.kind === 'live') {
                store.toggleFavourite(currentSlide.ref)
                toast(inLibrary ? 'Removed from favourites' : 'Added to favourites')
              } else {
                store.toggleWatchlist(currentSlide.ref)
                toast(inLibrary ? 'Removed from watchlist' : 'Added to watchlist')
              }
            }}
          >
            <Icon name={inLibrary ? 'check' : 'plus'} size={18} />
            <span className="sr-only">{currentSlide?.kind === 'live' ? 'Toggle Favourite' : 'Add to Library'}</span>
          </button>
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
  const [channelsTab, setChannelsTab] = useState<'now' | 'next'>('now')

  const scheduleId = useId()
  const scheduleTabRefs = useRef<Record<'now' | 'next', HTMLButtonElement | null>>({ now: null, next: null })
  const previewProg = previewChannel ? store.programmeAt(previewChannel, now) : undefined
  const isThisActive = Boolean(previewChannel && playbackCtx.activeStream?.channel?.id === previewChannel.id)
  const isPlaying = isThisActive && playbackCtx.playbackState.status === 'playing'
  const canTune = Boolean(previewChannel?.streamUrl) && !store.demoTitles
  const isConnecting = isThisActive && ['loading', 'buffering'].includes(playbackCtx.playbackState.status)
  const liveStatus = isPlaying ? 'Playing' : isConnecting ? 'Connecting' : previewProg ? 'On schedule' : 'Schedule unavailable'
  const scheduleProgress = previewProg && previewProg.stop > previewProg.start
    ? Math.min(1, Math.max(0, (now - previewProg.start) / (previewProg.stop - previewProg.start)))
    : null

  const moveScheduleTab = (event: ReactKeyboardEvent<HTMLButtonElement>, current: 'now' | 'next') => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    const target = event.key === 'Home' ? 'now' : event.key === 'End' ? 'next' : current === 'now' ? 'next' : 'now'
    setChannelsTab(target)
    scheduleTabRefs.current[target]?.focus()
  }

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
            {previewChannel && <span className={`home-mini-schedule-status${isPlaying ? ' is-playing' : ''}`}>{liveStatus}</span>}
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

      {channels.length > 0 && (
        <section className="home-channels-box" aria-label="Channel schedules">
          <div className="home-channels-subtabs" role="tablist" aria-label="Programme timing">
            {(['now', 'next'] as const).map(key => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`${scheduleId}-${key}`}
                aria-controls={`${scheduleId}-panel`}
                tabIndex={channelsTab === key ? 0 : -1}
                ref={el => { scheduleTabRefs.current[key] = el }}
                className={`home-channels-tab-btn${channelsTab === key ? ' is-active' : ''}`}
                onClick={() => setChannelsTab(key)}
                onKeyDown={event => moveScheduleTab(event, key)}
                aria-selected={channelsTab === key}
              >
                {key === 'now' ? 'On Now' : 'Next'}
              </button>
            ))}
          </div>
          <div className="home-channels-list" id={`${scheduleId}-panel`} role="tabpanel" aria-labelledby={`${scheduleId}-${channelsTab}`}>
            {channels.slice(0, 4).map((c) => {
              const prog = channelsTab === 'now' ? store.programmeAt(c, now) : store.nextProgramme(c, now)
              return (
                <Link key={c.id} to={`/live?channel=${encodeURIComponent(c.id)}`} className="home-quick-channel-row">
                  <ChannelMark channel={c} size={30} />
                  <div className="home-quick-ch-info">
                    <span className="home-quick-ch-title">{prog?.title ?? c.name}</span>
                    <span className="home-quick-ch-time">{prog ? `${c.name} · ${clock(prog.start, store.prefs.timeFormat)} – ${clock(prog.stop, store.prefs.timeFormat)}` : 'Schedule unavailable'}</span>
                  </div>
                  <Icon name="chevronRight" size={14} className="home-quick-channel-chevron" />
                </Link>
              )
            })}
          </div>
        </section>
      )}

      <div className="home-quick-actions-bar" role="group" aria-label="Quick Navigation">
        <Link to="/live" className="home-quick-act-btn"><Icon name="calendar" size={17} /> <span>TV Guide</span></Link>
        <Link to="/recordings" className="home-quick-act-btn"><Icon name="record" size={17} /> <span>Recordings</span></Link>
        <Link to="/live?tab=reminders" className="home-quick-act-btn"><Icon name="bell" size={17} /> <span>Reminders</span></Link>
        <Link to="/library?tab=favourites" className="home-quick-act-btn"><Icon name="star" size={17} /> <span>Favourites</span></Link>
      </div>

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
        aria-label={`${resource.name}, ${resource.provider || 'Radio'}${isPlaying ? ', playing' : isTuning ? ', tuning' : ''}`}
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
            <span className="faint">{resource.provider || 'Live Broadcast'}</span>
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

export function Home() {
  const now = useNow()
  const store = useStore()
  const navigate = useNavigate()
  const toast = useToast()
  const {
    storageSummary, catalogue: localCatalogue, libraries: localLibraries,
    catalogueStatus, catalogueHasReceipt, librariesStatus, refreshCatalogue,
  } = useLocalMedia()
  const { items: mediaServerItems } = useMediaServers()
  const [stalkerVodItems, setStalkerVodItems] = useState<StalkerVodEntry[]>(() => loadStalkerVodItems())

  useEffect(() => {
    const refresh = () => setStalkerVodItems(loadStalkerVodItems())
    window.addEventListener('kinora:stalker-vod-updated', refresh)
    return () => window.removeEventListener('kinora:stalker-vod-updated', refresh)
  }, [])
  const {
    library,
    prefs,
    setPref,
    channels,
    requestGuideDay,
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
  const providerTitlesPresent = providerCatalogue.movies.length > 0 || providerCatalogue.series.length > 0

  const [customizeOpen, setCustomizeOpen] = useState(false)
  const { isKidsMode } = useProfiles()
  const hasLocalVideo = (localCatalogue?.movies?.length ?? 0) + (localCatalogue?.series?.length ?? 0) > 0
  const showLocalIndex = !demoTitles && !isKidsMode && inNativeShell() &&
    (hasLocalVideo || localLibraries.some(library => (library.mediaType === 'movies' || library.mediaType === 'tv') && library.folders.length > 0))

  const guideDay = startOfDay(now)
  useEffect(() => {
    const ids = channels.slice(0, 16).map((c) => c.id)
    requestGuideDay(guideDay, ids)
    requestGuideDay(addDays(guideDay, 1), ids)
  }, [requestGuideDay, guideDay, channels])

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

  const previewChannel = useMemo(() => {
    return feed.liveChannels[0]?.channel ?? channels[0]
  }, [feed.liveChannels, channels])

  // Map section IDs to renderers, strictly adhering to deduplicated feed data
  const sectionRenderers: Record<string, () => React.ReactNode> = {
    'continue-watching': () => {
      if (feed.continueWatching.length === 0) {
        return null
      }
      return (
        <ContentRail
          key="continue-watching"
          id="continue-watching"
          icon="play"
          title={demoTitles ? 'Sample activity' : 'Jump Back In'}
          sub={demoTitles ? 'Simulated progress, separate from your history' : 'Pick up where you left off'}
          viewAll="/library?focus=continue-watching"
          layout="wide"
        >
          {feed.continueWatching.map((r) => (
            <WideCard
              key={r.ref}
              to={demoTitles ? r.href : r.play}
              title={r.title}
              sub={`${r.kind === 'episode' ? r.meta : 'Movie'} · ${r.remainingFormatted}`}
              backdropUrl={demoTitles ? bundledEditorialStill(r.art) : undefined}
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
                // Preserve paired-library handling; local storage is not its authority.
                const saved = library.progress[r.ref]
                store.removeProgress(r.ref)
                toast(`Removed “${r.title}” from Jump Back In`, {
                  label: 'Undo',
                  run: () => {
                    if (saved) {
                      store.restoreProgress(r.ref, saved)
                      toast(`Restored “${r.title}” to Jump Back In`)
                    }
                  },
                })
              }}
              playable={!demoTitles}
            />
          ))}
        </ContentRail>
      )
    },

    'live-tv-right-now': () => {
      if (feed.liveChannels.length > 0) {
        return (
          <ContentRail
            key="live-tv-right-now"
            id="live-tv-right-now"
            icon="live"
            title="Live TV Right Now"
            sub="Broadcasts on air right now"
            viewAll="/live"
            layout="wide"
          >
            {feed.liveChannels.slice(0, 16).map((item) => (
              <ChannelCard
                key={item.channel.id}
                channel={item.channel}
                now={item.now}
                next={item.next}
                to={`/live?channel=${item.channel.id}`}
                format={prefs.timeFormat}
                at={now}
              />
            ))}
          </ContentRail>
        )
      }
      if (!demoTitles) {
        return (
          <HomeLiveTvSetupBanner
            key="live-tv-setup"
            onLookAround={() => {
              setPref('demoMode', true)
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
          channels={channels}
          now={now}
          previewChannel={previewChannel}
          totalMovies={(demoTitles ? movies.length : 0) + providerCatalogue.movies.length + (localCatalogue?.movies?.length || 0)}
          totalSeries={(demoTitles ? series.length : 0) + providerCatalogue.series.length + (localCatalogue?.series?.length || 0)}
          totalChannels={channels.length || (demoTitles ? 45 : 0)}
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
