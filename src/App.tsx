import { cataloguePublisherLabel, catalogueTrackPublisherLabel } from './data/cataloguePublisher'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { ToastProvider } from './components/Toast'
import { ProfilePreferenceFeedback } from './components/ProfilePreferenceFeedback'
import { NotificationProvider } from './components/Notifications'
import { BackgroundTaskProvider } from './components/BackgroundTaskCenter'
import { NavMenuContext, PageHeader } from './components/PageHeader'
import { Sidebar } from './components/Sidebar'
import { RouteSkeleton } from './components/design-system/Feedback'
import { StateBlock } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Home } from './screens/Home'
import { LiveTV } from './screens/LiveTV'
import { WhatsOn } from './screens/WhatsOn'

const Library = lazy(() => import('./screens/Library').then((m) => ({ default: m.Library })))
const Recordings = lazy(() => import('./screens/Recordings').then((m) => ({ default: m.Recordings })))
const MovieDetail = lazy(() => import('./screens/MovieDetail').then((m) => ({ default: m.MovieDetail })))
const Movies = lazy(() => import('./screens/Movies').then((m) => ({ default: m.Movies })))
const Player = lazy(() => import('./screens/Player').then((m) => ({ default: m.Player })))
const Search = lazy(() => import('./screens/Search').then((m) => ({ default: m.Search })))
const Setup = lazy(() => import('./screens/Setup').then((m) => ({ default: m.Setup })))
const HelpCentre = lazy(() => import('./screens/HelpCentre').then((m) => ({ default: m.HelpCentre })))
const MaterialLab = import.meta.env.DEV
  ? lazy(() => import('./screens/MaterialLab').then((m) => ({ default: m.MaterialLab })))
  : null
const DiscoverScreen = lazy(() => import('./screens/DiscoverScreen').then((m) => ({ default: m.DiscoverScreen })))
const GenreBrowseScreen = lazy(() => import('./screens/GenreBrowseScreen').then((m) => ({ default: m.GenreBrowseScreen })))
const ArtworkLibraryScreen = lazy(() => import('./screens/ArtworkLibraryScreen').then((m) => ({ default: m.ArtworkLibraryScreen })))
const SeriesBrowse = lazy(() => import('./screens/SeriesBrowse').then((m) => ({ default: m.SeriesBrowse })))
const SeriesDetail = lazy(() => import('./screens/SeriesDetail').then((m) => ({ default: m.SeriesDetail })))
const Settings = lazy(() => import('./screens/Settings').then((m) => ({ default: m.Settings })))
const Sources = lazy(() => import('./screens/Sources').then((m) => ({ default: m.Sources })))
const AddSource = lazy(() => import('./screens/Sources').then((m) => ({ default: m.AddSource })))
const RadioScreen = lazy(() => import('./screens/RadioScreen').then((m) => ({ default: m.RadioScreen })))
const MusicScreen = lazy(() => import('./screens/MusicScreen').then((m) => ({ default: m.MusicScreen })))
const PodcastsScreen = lazy(() => import('./screens/PodcastsScreen').then((m) => ({ default: m.PodcastsScreen })))
const AudiobooksScreen = lazy(() => import('./screens/AudiobooksScreen').then((m) => ({ default: m.AudiobooksScreen })))
const DocumentariesScreen = lazy(() => import('./screens/DocumentariesScreen').then((m) => ({ default: m.DocumentariesScreen })))
const EducationScreen = lazy(() => import('./screens/EducationScreen').then((m) => ({ default: m.EducationScreen })))
const NewsScreen = lazy(() => import('./screens/NewsScreen').then((m) => ({ default: m.NewsScreen })))
const SportsScreen = lazy(() => import('./screens/SportsScreen').then((m) => ({ default: m.SportsScreen })))
const BooksScreen = lazy(() => import('./screens/BooksScreen').then((m) => ({ default: m.BooksScreen })))
const CultureScreen = lazy(() => import('./screens/CultureScreen').then((m) => ({ default: m.CultureScreen })))
const GamingScreen = lazy(() => import('./screens/GamingScreen').then((m) => ({ default: m.GamingScreen })))
const NatureScienceScreen = lazy(() => import('./screens/NatureScienceScreen').then((m) => ({ default: m.NatureScienceScreen })))
const LanguageScreen = lazy(() => import('./screens/LanguageScreen').then((m) => ({ default: m.LanguageScreen })))
const ArchivesScreen = lazy(() => import('./screens/ArchivesScreen').then((m) => ({ default: m.ArchivesScreen })))
const CommandPalette = lazy(() => import('./components/design-system/CommandPalette').then((m) => ({ default: m.CommandPalette })))
const ShortcutsModal = lazy(() => import('./components/design-system/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })))
const RemoteControlModal = lazy(() => import('./components/RemoteControlModal').then((m) => ({ default: m.RemoteControlModal })))
const TraktSettingsModal = lazy(() => import('./components/TraktSettingsModal').then((m) => ({ default: m.TraktSettingsModal })))
const DownloadsModal = lazy(() => import('./components/DownloadsModal').then((m) => ({ default: m.DownloadsModal })))
import { AudioPlayerBar } from './components/AudioPlayerBar'
import { OfflineBanner } from './components/OfflineBanner'
import { SkipToContent, type SkipFocusLane } from './components/SkipToContent'
import { UpdateNotificationBanner } from './components/UpdateNotificationBanner'
import { HeaderNavigationProvider } from './components/HeaderNavigation'
import { GuidedTourHost } from './components/GuidedTourHost'
import { WhatsNewModal, isWhatsNewAnnouncementResolved, prepareWhatsNewForStartup } from './components/WhatsNewModal'
import { AmbientScreensaver } from './components/AmbientScreensaver'
import { RemoteHintBar } from './components/RemoteHintBar'
import { channelRef, downloadRef } from './data/refs'
import { offlineAudioTrack } from './lib/downloadPlayback'
import { claimAutomaticSetupOpen } from './lib/onboarding'
import { useFeatureFlag } from './lib/featureFlags'
import { hydrateTraktConfig, performTraktSync, collectTraktLocalWatched } from './lib/trakt'
import { registerCommandHandler } from './lib/commands'
import { kinoraCapabilities, type LiveProgrammeHit, type MediaSearchHit } from './lib/capabilities'
import { getAllReleases, getReleaseByVersion } from './lib/changelog'
import { executeInputAction, initGlobalRemoteNav, restoreRouteFocus, saveRouteFocus } from './lib/remoteNav'
import {
  getEffectiveInputProfile,
  getLastInputSource,
  loadInputConfig,
  type InputBindingConfig,
  type InputSourceKind,
  type ResolvedInputProfile,
} from './lib/inputManager'
import { initializeRemoteControlBridge } from './lib/remoteServerSync'
import { getTopOverlay } from './lib/overlayFocus'
import { GamepadController } from './lib/gamepadNav'
import { applyThemeTokensToElement } from './lib/theme'
import { readMaterialEnvironment, resolveMaterial } from './lib/material'
import { resolveGeometry } from './lib/geometry'
import { resolveTypography } from './lib/typography'
import { resolveMotion } from './lib/motion'
import { APP_VERSION, getAppInfo, inNativeShell } from './lib/native'
import { normalizeReleaseVersion } from './lib/strictVersion'
import { useVoiceAndAgentOwner } from './lib/voiceAndAgent'
import { ProfileProvider } from './state/profiles'
import { UIStateProvider, useOptionalUIState } from './state/uiState'
import { StoreProvider, useStore } from './state/store'
import { LibraryAccessNotice } from './components/LibraryAccessNotice'
import { useUniversalPlayback } from './state/playbackContext'
import { LocalMediaProvider } from './state/localMedia'
import { UpdaterProvider, useUpdater } from './state/updater'
import { setInterfaceSoundLevel, setSoundCategoryLevels, setSoundFeedbackEnabled } from './lib/soundEffects'


// Podcasts keeps the handheld scroll owner stable as docked/minimized video arrives and leaves.
// The CSS media query in PersistentPlayerDock.css must use the same breakpoint.
const PODCAST_FOREGROUND_QUERY = '(max-width: 760px)'

function routeForegroundViewport(pathname: string): HTMLElement | null {
  // Setup owns the available viewport beneath its inline offline notice.
  if (pathname === '/setup') return document.querySelector<HTMLElement>('.shell.is-setup > main')
  if (pathname !== '/podcasts' || !window.matchMedia?.(PODCAST_FOREGROUND_QUERY).matches) return null
  return document.getElementById('main')
}

function routeScrollTo(pathname: string, top: number) {
  const foreground = routeForegroundViewport(pathname)
  if (foreground) foreground.scrollTo(0, top)
  else window.scrollTo(0, top)
}

function Shell() {
  useVoiceAndAgentOwner()
  const store = useStore()
  const currentTraktStore = useRef(store)
  currentTraktStore.current = store
  const playbackCtx = useUniversalPlayback()
  const updater = useUpdater()
  const { prefs, setViewMode, setupDone, mediaLibrary } = store
  const navigate = useNavigate()
  useEffect(() => {
    ;(window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate = (to: string | number) => {
      if (typeof to === 'number') navigate(to)
      else navigate(to)
    }
    return () => {
      delete (window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate
    }
  }, [navigate])

  useEffect(() => {
    const unregister = kinoraCapabilities.registerDelegates({
      navigate: (path) => navigate(path),
      searchMedia: (query, kind) => {
        const q = query.trim().toLowerCase()
        const hits: MediaSearchHit[] = []
        if (!kind || kind === 'channel') {
          for (const ch of store.channels) {
            if (ch.name.toLowerCase().includes(q) || (ch.group && ch.group.toLowerCase().includes(q))) {
              hits.push({
                id: ch.id,
                title: ch.name,
                kind: 'channel',
                subtitle: ch.group ?? undefined,
                route: `/watch/${encodeURIComponent(channelRef(ch.id))}`,
              })
            }
            if (hits.length >= 25) break
          }
        }
        for (const res of store.mediaLibrary.allResources) {
          if (kind && res.category !== kind && !(kind === 'podcast' && res.category === 'podcasts') && !(kind === 'book' && res.category === 'books')) {
            continue
          }
          if (res.name.toLowerCase().includes(q) || res.description.toLowerCase().includes(q) || res.provider.toLowerCase().includes(q)) {
            hits.push({
              id: res.id,
              title: res.name,
              kind: res.category === 'podcasts' ? 'podcast' : res.category === 'books' ? 'book' : res.category === 'radio' ? 'radio' : res.category === 'music' ? 'music' : 'other',
              subtitle: cataloguePublisherLabel(res),
              route: `/${res.category}`,
            })
          }
          if (hits.length >= 40) break
        }
        return hits
      },
      queryEpg: (channelName, query) => {
        const now = Date.now()
        const chFilter = channelName?.trim().toLowerCase()
        const qFilter = query?.trim().toLowerCase()
        const results: LiveProgrammeHit[] = []
        for (const ch of store.channels) {
          if (chFilter && !ch.name.toLowerCase().includes(chFilter)) continue
          const cur = store.programmeAt(ch, now)
          const nxt = store.nextProgramme(ch, now)
          if (qFilter) {
            const hay = `${ch.name} ${cur?.title ?? ''} ${nxt?.title ?? ''}`.toLowerCase()
            if (!hay.includes(qFilter)) continue
          }
          if (cur || chFilter) {
            results.push({
              channelId: ch.id,
              channelName: ch.name,
              channelNumber: ch.number,
              currentTitle: cur?.title ?? null,
              nextTitle: nxt?.title ?? null,
              startIso: cur ? new Date(cur.start).toISOString() : undefined,
              stopIso: cur ? new Date(cur.stop).toISOString() : undefined,
            })
          }
          if (results.length >= 12) break
        }
        return results
      },
      getNowPlaying: () => {
        if (mediaLibrary.currentAudio) {
          return {
            active: true,
            isPlaying: mediaLibrary.isAudioPlaying,
            title: mediaLibrary.currentAudio.name,
            subtitle: catalogueTrackPublisherLabel(mediaLibrary.currentAudio),
            isLive: mediaLibrary.currentAudio.mediaType === 'radio',
          }
        }
        const video = typeof document !== 'undefined' ? (document.querySelector('video') as HTMLVideoElement | null) : null
        if (video && (video.currentSrc || video.src)) {
          return {
            active: true,
            isPlaying: !video.paused && !video.ended,
            title: document.title || 'Active Video Stream',
            positionSec: Number.isFinite(video.currentTime) ? video.currentTime : 0,
            durationSec: Number.isFinite(video.duration) ? video.duration : 0,
            isLive: !Number.isFinite(video.duration) || video.duration === Infinity,
          }
        }
        return { active: false, isPlaying: false, title: null }
      },
      getContinueWatchingRef: () => {
        const recent = store.library.history[0]
        if (!recent) return null
        return { ref: recent.ref, title: recent.ref }
      },
      toggleFavourite: (itemRef, action = 'toggle') => {
        const result = store.setSavedMembershipChecked('favourites', itemRef, action === 'toggle' ? 'toggle' : action === 'add')
        if (result.status === 'paired-pending') void result.completion.catch(() => {})
        return result.status === 'saved' || result.status === 'unchanged' || result.status === 'paired-pending'
      },
      toggleWatchlist: (itemRef, action = 'toggle') => {
        const result = store.setSavedMembershipChecked('watchlist', itemRef, action === 'toggle' ? 'toggle' : action === 'add')
        if (result.status === 'paired-pending') void result.completion.catch(() => {})
        return result.status === 'saved' || result.status === 'unchanged' || result.status === 'paired-pending'
      },
      getSourcesSummary: () =>
        store.playlists.map((p) => ({
          id: p.id,
          name: p.name,
          kind: p.origin,
          count: p.channels.length,
        })),
      getLibraryStats: () => ({
        favourites: store.library.favourites.length,
        watchlist: store.library.watchlist.length,
        history: store.library.history.length,
        collections: store.library.collections.length,
      }),
      getLatestReleaseSummary: () => {
        const latest = getAllReleases()[0]
        if (!latest) return null
        return {
          version: latest.version,
          releaseDate: latest.releaseDate,
          title: latest.title,
        }
      },
    })
    return unregister
  }, [navigate, store, mediaLibrary])
  const { pathname } = useLocation()
  const isSetupRoute = pathname === '/setup'
  // Full-window screens: no sidebar.
  const inPlayer = pathname.startsWith('/watch/') || pathname === '/setup'
  const [skipFocusLane, setSkipFocusLane] = useState<SkipFocusLane | null>(null)
  const publishSkipFocusLane = useCallback((next: SkipFocusLane | null) => setSkipFocusLane(previous =>
    previous?.noticeTop === next?.noticeTop && previous?.viewportBottom === next?.viewportBottom &&
    previous?.viewportLeft === next?.viewportLeft && previous?.viewportWidth === next?.viewportWidth &&
    previous?.skipFocused === next?.skipFocused && previous?.constrained === next?.constrained ? previous : next), [])
  const [navOpen, setNavOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const paletteReturnFocusRef = useRef<HTMLElement | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const shortcutsReturnFocusRef = useRef<HTMLElement | null>(null)
  const [releaseVersion, setReleaseVersion] = useState<string | null>(() => inNativeShell() ? null : APP_VERSION)
  useEffect(() => {
    if (!inNativeShell()) return
    let active = true
    void getAppInfo().then(info => {
      if (active) setReleaseVersion(info ? normalizeReleaseVersion(info.version) : null)
    }).catch(() => { if (active) setReleaseVersion(null) })
    return () => { active = false }
  }, [])
  const [whatsNewRequest, setWhatsNewRequest] = useState<{ profileId: string; mode: 'automatic' | 'quiet' | 'explicit' } | null>(null)
  const whatsNewProfile = store.activeProfile.id
  const profileWhatsNewRequest = whatsNewRequest?.profileId === whatsNewProfile ? whatsNewRequest : null
  const openWhatsNew = useCallback(() => setWhatsNewRequest({ profileId: whatsNewProfile, mode: 'explicit' }), [whatsNewProfile])
  const closeWhatsNew = useCallback(() => setWhatsNewRequest(null), [])
  const [remoteModalOpen, setRemoteModalOpen] = useState(false)
  const remoteReturnFocusRef = useRef<HTMLElement | null>(null)
  const [traktModalOpen, setTraktModalOpen] = useState(false)
  const [downloadsModalOpen, setDownloadsModalOpen] = useState(false)
  const [screensaverActive, setScreensaverActive] = useState(false)
  const [inputConfig, setInputConfig] = useState<InputBindingConfig>(() => loadInputConfig())
  const [activeInputProfile, setActiveInputProfile] = useState<ResolvedInputProfile>(() => getEffectiveInputProfile())
  const [lastInputSource, setLastInputSource] = useState<InputSourceKind>(() => getLastInputSource())
  const screensaverTimerRef = useRef<number | null>(null)
  const isScreensaverEnabled = useFeatureFlag('ambientScreensaver')

  const mediaActivelyPlaying =
    inPlayer ||
    playbackCtx.playbackState.status === 'playing' ||
    playbackCtx.playbackState.status === 'buffering' ||
    playbackCtx.playbackState.status === 'loading' ||
    mediaLibrary.isAudioPlaying

  const hasLiveDomMediaPlaying = useCallback(() => {
    if (typeof document === 'undefined') return false
    const mediaEls = document.querySelectorAll<HTMLMediaElement>('video, audio')
    for (const el of mediaEls) {
      if (!el.paused && !el.ended && el.readyState >= 2) return true
    }
    return false
  }, [])

  const [releaseNoticeDomPlaying, setReleaseNoticeDomPlaying] = useState(false)
  useEffect(() => {
    let disposed = false
    const recalculate = () => {
      queueMicrotask(() => {
        if (!disposed) setReleaseNoticeDomPlaying(hasLiveDomMediaPlaying())
      })
    }
    const events = ['playing', 'pause', 'ended', 'emptied'] as const
    for (const event of events) document.addEventListener(event, recalculate, true)
    recalculate()
    return () => {
      disposed = true
      for (const event of events) document.removeEventListener(event, recalculate, true)
    }
  }, [pathname, hasLiveDomMediaPlaying])

  const releaseNoticeSafe = !mediaActivelyPlaying && !releaseNoticeDomPlaying && !paletteOpen && !shortcutsOpen && !remoteModalOpen &&
    !traktModalOpen && !downloadsModalOpen && !screensaverActive
  const whatsNewOpen = !isSetupRoute && (profileWhatsNewRequest?.mode === 'explicit' ||
    (profileWhatsNewRequest?.mode === 'automatic' && releaseNoticeSafe))
  const offerReleaseNotes = profileWhatsNewRequest?.mode === 'quiet' && releaseNoticeSafe
  const releaseNoticeSafety = useRef(releaseNoticeSafe)
  releaseNoticeSafety.current = releaseNoticeSafe && (pathname === '/' || pathname === '/help')

  useEffect(() => {
    const protectPlayback = () => {
      setWhatsNewRequest((request) => request?.mode === 'automatic' ? { ...request, mode: 'quiet' } : request)
    }
    if (!releaseNoticeSafe || hasLiveDomMediaPlaying()) protectPlayback()
    // Native DOM media can start independently of the React transport state.
    document.addEventListener('playing', protectPlayback, true)
    return () => document.removeEventListener('playing', protectPlayback, true)
  }, [releaseNoticeSafe, hasLiveDomMediaPlaying])

  const resetScreensaverTimer = useCallback(() => {
    if (screensaverTimerRef.current !== null) {
      window.clearTimeout(screensaverTimerRef.current)
      screensaverTimerRef.current = null
    }
    if (!isScreensaverEnabled || mediaActivelyPlaying) return
    // 3 minutes (180,000 ms) idle on desktop/TV when no media is playing
    screensaverTimerRef.current = window.setTimeout(() => {
      if (!hasLiveDomMediaPlaying()) {
        setScreensaverActive(true)
      }
    }, 180000)
  }, [isScreensaverEnabled, mediaActivelyPlaying, hasLiveDomMediaPlaying])

  useEffect(() => {
    if (mediaActivelyPlaying) {
      setScreensaverActive(false)
      if (screensaverTimerRef.current !== null) {
        window.clearTimeout(screensaverTimerRef.current)
        screensaverTimerRef.current = null
      }
      return
    }
    resetScreensaverTimer()
    const onActivity = () => {
      setScreensaverActive(false)
      resetScreensaverTimer()
    }
    window.addEventListener('mousemove', onActivity)
    window.addEventListener('keydown', onActivity)
    window.addEventListener('pointerdown', onActivity)
    window.addEventListener('wheel', onActivity, { passive: true })
    window.addEventListener('kinora:input-activity', onActivity)
    return () => {
      if (screensaverTimerRef.current !== null) window.clearTimeout(screensaverTimerRef.current)
      window.removeEventListener('mousemove', onActivity)
      window.removeEventListener('keydown', onActivity)
      window.removeEventListener('pointerdown', onActivity)
      window.removeEventListener('wheel', onActivity)
      window.removeEventListener('kinora:input-activity', onActivity)
    }
  }, [mediaActivelyPlaying, resetScreensaverTimer])
  const closeNav = useCallback(() => setNavOpen(false), [])
  const openNav = useCallback(() => setNavOpen(true), [])

  useEffect(() => {
    try {
      if (releaseVersion === null) return
      const lastVersion = localStorage.getItem('kinora.version.v1')
      const profileId = store.activeProfile.id
      const announcement = prepareWhatsNewForStartup(lastVersion, releaseVersion, profileId)
      setWhatsNewRequest((request) => {
        if (request?.profileId === profileId && request.mode === 'explicit') return request
        return announcement.open
          ? { profileId, mode: releaseNoticeSafety.current && !hasLiveDomMediaPlaying() ? 'automatic' : 'quiet' }
          : null
      })
      if (announcement.canRecordInstalledVersion) localStorage.setItem('kinora.version.v1', releaseVersion)
    } catch {
      // Ignore storage errors
    }
  }, [store.activeProfile.id, hasLiveDomMediaPlaying, releaseVersion])

  useEffect(() => {
    const profileId = store.activeProfile.id
    let current = true
    void hydrateTraktConfig(profileId).then((traktCfg) => {
      const latest = currentTraktStore.current
      if (current && latest.activeProfile.id === profileId && store.importTraktWatchedChecked([], profileId)
        && traktCfg.enabled && traktCfg.syncOnStartup && traktCfg.accessToken) {
        const {items, unmatchedLocal} = collectTraktLocalWatched(latest.library.watched, latest.library.history)
        return performTraktSync(() => {}, items, profileId, {
          unmatchedLocal,
          isCurrent: () => current && store.importTraktWatchedChecked([], profileId),
          commitImports: (rows) => store.importTraktWatchedChecked(rows, profileId),
        })
      }
    }).catch(() => {
      // A refused or incomplete provider sync must not prevent app startup.
    })
    return () => { current = false }
  }, [store.activeProfile.id])

  useEffect(() => {
    const el = document.documentElement
    el.dataset.theme = prefs.theme
    el.dataset.density = prefs.density
    el.dataset.text = prefs.textSize
    el.dataset.layout = prefs.layoutMode || 'standard'
    el.dataset.mode = prefs.viewMode || (prefs.layoutMode === 'tv' ? 'tv' : 'desktop')
    el.dataset.artworkBg = prefs.showArtworkBackgrounds ? 'show' : 'hide'
    el.dataset.ratings = prefs.showMediaRatings ? 'show' : 'hide'
    const geometry = resolveGeometry(prefs.geometry)
    const typography = resolveTypography(prefs.typography, prefs.textSize)
    const applyTokens = (tokens: Record<string, string>) => {
      for (const [name, value] of Object.entries(tokens)) el.style.setProperty(name, value)
    }
    el.dataset.geometryPreset = geometry.config.preset
    applyTokens(geometry.tokens)
    el.dataset.typographyDensity = typography.config.density
    applyTokens(typography.tokens)
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const syncMotion = () => {
      const motion = resolveMotion(prefs.motion, {
        reduceMotion: prefs.reduceMotion,
        animatedTransitions: prefs.animatedTransitions,
        systemReducedMotion: reducedMotion?.matches,
      })
      el.dataset.motion = motion.reduced ? 'reduce' : motion.intensity
      el.dataset.motionSource = reducedMotion?.matches ? 'system' : prefs.reduceMotion || !prefs.animatedTransitions ? 'application' : 'preference'
      applyTokens(motion.tokens)
    }
    syncMotion()
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    const syncTheme = () => {
      applyThemeTokensToElement(
        el, prefs.theme, prefs.accent, prefs.customAccent, prefs.appearance, prefs.themeMode,
        scheme?.matches ? 'dark' : 'light',
      )
      const environment = readMaterialEnvironment(prefs.reduceTransparency)
      const material = resolveMaterial(prefs.material, environment)
      el.dataset.materialStyle = material.requested.blur > 0 && material.requested.tier !== 'solid' ? 'optical' : 'solid'
      el.dataset.materialTier = material.effective.tier
      el.dataset.materialCapability = !environment.backdropFilterSupported ? 'unsupported' : material.effective.tier === 'solid' ? 'solid' : 'backdrop'
      el.dataset.materialAccessibilityFallback = environment.reducedTransparency || environment.forcedColors || environment.increasedContrast ? 'active' : 'inactive'
      for (const [name, value] of Object.entries(material.tokens)) el.style.setProperty(name, value)
    }
    scheme?.addEventListener?.('change', syncTheme)
    const transparency = window.matchMedia?.('(prefers-reduced-transparency: reduce)')
    const forcedColors = window.matchMedia?.('(forced-colors: active)')
    const increasedContrast = window.matchMedia?.('(prefers-contrast: more)')
    const syncTransparency = () => {
      el.dataset.transparency = prefs.reduceTransparency || transparency?.matches ? 'reduced' : 'full'
      syncTheme()
    }
    syncTransparency()
    transparency?.addEventListener?.('change', syncTransparency)
    reducedMotion?.addEventListener?.('change', syncMotion)
    forcedColors?.addEventListener?.('change', syncTheme)
    increasedContrast?.addEventListener?.('change', syncTheme)
    return () => {
      transparency?.removeEventListener?.('change', syncTransparency)
      reducedMotion?.removeEventListener?.('change', syncMotion)
      scheme?.removeEventListener?.('change', syncTheme)
      forcedColors?.removeEventListener?.('change', syncTheme)
      increasedContrast?.removeEventListener?.('change', syncTheme)
    }
  }, [
    prefs.theme,
    prefs.density,
    prefs.accent,
    prefs.customAccent,
    prefs.appearance,
    prefs.material,
    prefs.geometry,
    prefs.typography,
    prefs.motion,
    prefs.themeMode,
    prefs.textSize,
    prefs.layoutMode,
    prefs.viewMode,
    prefs.reduceMotion,
    prefs.reduceTransparency,
    prefs.animatedTransitions,
    prefs.showArtworkBackgrounds,
    prefs.showMediaRatings,
  ])

  useEffect(() => {
    setSoundFeedbackEnabled(prefs.soundFeedback !== false)
    setInterfaceSoundLevel(prefs.interfaceSoundLevel)
    setSoundCategoryLevels(prefs.interfaceSoundCategories)
  }, [prefs.soundFeedback, prefs.interfaceSoundLevel, prefs.interfaceSoundCategories])

  useEffect(() => {
    const unregRemote = initGlobalRemoteNav()
    const remoteBridgeCleanupPromise = initializeRemoteControlBridge()
    const handleNavigateHome = () => navigate('/')
    window.addEventListener('kinora:navigate_home', handleNavigateHome)
    const handleTuneChannel = (e: Event) => {
      const detail = (e as CustomEvent<{
        channelId?: string
        channelNumber?: number
        channelName?: string
        name?: string
      }>).detail
      if (!detail) return
      const byId = detail.channelId ? store.findChannel(detail.channelId) : undefined
      const byNum =
        !byId && typeof detail.channelNumber === 'number' && detail.channelNumber > 0
          ? store.channels.find((c) => c.number === detail.channelNumber)
          : undefined
      const queryName = (detail.channelName || detail.name || '').trim().toLowerCase()
      const byName =
        !byId && !byNum && queryName
          ? store.channels.find((c) => c.name.toLowerCase().includes(queryName))
          : undefined
      const target = byId ?? byNum ?? byName
      if (target) {
        navigate(`/watch/${encodeURIComponent(channelRef(target.id))}`)
      } else {
        navigate('/live')
      }
    }
    window.addEventListener('kinora:tune_channel', handleTuneChannel)
    const handlePlayMediaItem = (e: Event) => {
      const detail = (e as CustomEvent<{ mediaId?: string; title?: string; kind?: string }>).detail
      if (!detail) return
      const id = (detail.mediaId || '').trim()
      const kind = (detail.kind || '').trim().toLowerCase()
      const title = (detail.title || '').trim()
      e.preventDefault()
      if (id && (id.startsWith('channel:') || id.startsWith('local:') || id.startsWith('movie:') || id.startsWith('episode:'))) {
        navigate(`/watch/${encodeURIComponent(id)}`)
      } else if (id && kind === 'movie') {
        navigate(`/movies/${encodeURIComponent(id)}`)
      } else if (id && (kind === 'series' || kind === 'show')) {
        navigate(`/series/${encodeURIComponent(id)}`)
      } else if (id && kind === 'local') {
        navigate(`/watch/${encodeURIComponent(`local:${id}`)}`)
      } else if (title) {
        navigate(`/search?q=${encodeURIComponent(title)}`)
      } else {
        navigate('/movies')
      }
    }
    window.addEventListener('kinora:play_media_item', handlePlayMediaItem)
    const handleOpenMobileRemote = () => {
      if (shortcutStateRef.current.remoteModalOpen) return
      // The palette's input unmounts before this dialog opens.
      remoteReturnFocusRef.current = shortcutStateRef.current.paletteOpen ? paletteReturnFocusRef.current : null
      setRemoteModalOpen(true)
    }
    window.addEventListener('kinora:open-mobile-remote', handleOpenMobileRemote)
    const handleOpenTraktSync = () => setTraktModalOpen(true)
    window.addEventListener('kinora:open-trakt-sync', handleOpenTraktSync)
    const handleOpenDownloads = () => setDownloadsModalOpen(true)
    window.addEventListener('kinora:open-downloads', handleOpenDownloads)
    const handleOpenWhatsNew = () => setWhatsNewRequest({ profileId: store.activeProfile.id, mode: 'explicit' })
    window.addEventListener('kinora:open-whats-new', handleOpenWhatsNew)
    const handleRemoteColor = (e: Event) => {
      const custom = e as CustomEvent<{ color: string }>
      switch (custom.detail?.color) {
        case 'red':
          navigate('/library')
          break
        case 'green':
          navigate('/live')
          break
        case 'yellow':
          window.dispatchEvent(new CustomEvent('kinora:command-palette'))
          break
        case 'blue':
          navigate('/sources')
          break
      }
    }
    window.addEventListener('kinora:remote-color', handleRemoteColor)

    const syncInputProfile = () => {
      const cfg = loadInputConfig()
      setInputConfig(cfg)
      setActiveInputProfile(getEffectiveInputProfile(cfg))
    }
    const syncInputSource = () => setLastInputSource(getLastInputSource())
    window.addEventListener('kinora:input-action', syncInputSource)
    window.addEventListener('kinora:input-device-changed', syncInputSource)
    window.addEventListener('kinora:input-device-changed', syncInputProfile)
    window.addEventListener('kinora:input-config-changed', syncInputProfile)
    window.addEventListener('kinora:gamepads-changed', syncInputProfile)

    const gamepad = new GamepadController({
      onAction: (action, meta) => {
        executeInputAction(action, {
          source: 'gamepad',
          profile: meta?.profile,
          deviceLabel: meta?.gamepadId || 'Game Controller',
          rawInput: meta?.rawInput || action,
        })
      },
    })
    gamepad.start()

    return () => {
      unregRemote()
      gamepad.stop()
      window.removeEventListener('kinora:input-action', syncInputSource)
      window.removeEventListener('kinora:input-device-changed', syncInputSource)
      window.removeEventListener('kinora:input-device-changed', syncInputProfile)
      window.removeEventListener('kinora:input-config-changed', syncInputProfile)
      window.removeEventListener('kinora:gamepads-changed', syncInputProfile)
      window.removeEventListener('kinora:remote-color', handleRemoteColor)
      window.removeEventListener('kinora:navigate_home', handleNavigateHome)
      window.removeEventListener('kinora:tune_channel', handleTuneChannel)
      window.removeEventListener('kinora:play_media_item', handlePlayMediaItem)
      window.removeEventListener('kinora:open-mobile-remote', handleOpenMobileRemote)
      window.removeEventListener('kinora:open-trakt-sync', handleOpenTraktSync)
      window.removeEventListener('kinora:open-downloads', handleOpenDownloads)
      window.removeEventListener('kinora:open-whats-new', handleOpenWhatsNew)
      remoteBridgeCleanupPromise.then((unsub) => unsub?.())
    }
  }, [navigate, store])

  // Scroll memory per route: back/forward (POP) returns to where the user was; new navigation
  // starts at the top. Position is tracked live because by effect cleanup the next route has
  // already rendered and the old scroll offset may have been clamped.
  const navigationType = useNavigationType()
  const scrollMemory = useRef(new Map<string, number>())
  // Layout effect: the listener must switch routes before the browser clamps the old offset.
  useLayoutEffect(() => {
    const foreground = pathname === '/setup' || pathname === '/podcasts' ? document.getElementById('main') : null
    const media = pathname === '/podcasts' && foreground ? window.matchMedia?.(PODCAST_FOREGROUND_QUERY) : undefined
    let usesForeground = pathname === '/setup' || Boolean(media?.matches)
    let lastTop = usesForeground ? foreground?.scrollTop ?? 0 : window.scrollY
    const rememberWindow = () => {
      if (usesForeground || media?.matches) return
      lastTop = window.scrollY
      scrollMemory.current.set(pathname, lastTop)
    }
    const rememberForeground = () => {
      if (!foreground || !usesForeground || (media && !media.matches)) return
      lastTop = foreground.scrollTop
      scrollMemory.current.set(pathname, lastTop)
    }
    const transferViewport = () => {
      const next = Boolean(media?.matches)
      if (next === usesForeground) return
      usesForeground = next
      routeScrollTo(pathname, lastTop)
    }
    window.addEventListener('scroll', rememberWindow, { passive: true })
    foreground?.addEventListener('scroll', rememberForeground, { passive: true })
    media?.addEventListener?.('change', transferViewport)
    return () => {
      window.removeEventListener('scroll', rememberWindow)
      foreground?.removeEventListener('scroll', rememberForeground)
      media?.removeEventListener?.('change', transferViewport)
    }
  }, [pathname])

  useEffect(() => {
    const saved = navigationType === 'POP' ? scrollMemory.current.get(pathname) : undefined
    routeScrollTo(pathname, 0)
    let attempts = 0
    let restoreFrame: number | null = null
    // Lazy routes and artwork grow the page after mount; retry until the target fits (about 1s max).
    const restoreScroll = () => {
      restoreFrame = null
      if (saved === undefined || saved <= 0) return
      const foreground = routeForegroundViewport(pathname)
      const available = foreground ? foreground.scrollHeight - foreground.clientHeight : document.documentElement.scrollHeight - window.innerHeight
      if (available >= saved || attempts >= 60) {
        routeScrollTo(pathname, saved)
        return
      }
      attempts += 1
      restoreFrame = window.requestAnimationFrame(restoreScroll)
    }
    restoreScroll()
    const timer = setTimeout(() => {
      // An active control can own focus during a query-string update or delayed route restore.
      if (document.activeElement?.closest('[data-preserve-route-focus]')) return
      // When a scroll position is being restored, a fallback focus must not jump the page.
      restoreRouteFocus(pathname, { revealFallback: saved === undefined || saved <= 0 })
    }, 80)
    return () => {
      saveRouteFocus(pathname)
      clearTimeout(timer)
      if (restoreFrame !== null) window.cancelAnimationFrame(restoreFrame)
    }
  }, [pathname, navigationType])

  // Offer onboarding once per launch while a profile is eligible to open it automatically.
  const offeredSetup = useRef(new Set<string>())
  const setupStatus = store.setupStatus
  useEffect(() => {
    if (!claimAutomaticSetupOpen(store.activeProfile.id, setupDone, setupStatus, pathname, offeredSetup.current)) return
    navigate('/setup', { replace: true })
  }, [store.activeProfile.id, setupDone, setupStatus, pathname, navigate])

  // Session state restoration across desktop launches
  const restoredSession = useRef(false)
  useEffect(() => {
    if (restoredSession.current) return
    restoredSession.current = true
    if (setupDone && pathname === '/') {
      try {
        const last = localStorage.getItem('kinora.last_session.v1')
        if (last && last !== '/' && !last.startsWith('/watch/') && !last.startsWith('/setup')) {
          navigate(last, { replace: true })
        }
      } catch {}
    }
  }, [setupDone, pathname, navigate])

  useEffect(() => {
    if (pathname && !pathname.startsWith('/watch/') && pathname !== '/setup') {
      try {
        localStorage.setItem('kinora.last_session.v1', pathname)
      } catch {}
    }
  }, [pathname])

  const shortcutStateRef = useRef({
    pathname,
    paletteOpen,
    shortcutsOpen,
    whatsNewOpen,
    remoteModalOpen,
    traktModalOpen,
    downloadsModalOpen,
    screensaverActive,
  })
  shortcutStateRef.current = {
    pathname,
    paletteOpen,
    shortcutsOpen,
    whatsNewOpen,
    remoteModalOpen,
    traktModalOpen,
    downloadsModalOpen,
    screensaverActive,
  }

  const openCommandPalette = useCallback(() => {
    const active = document.activeElement
    paletteReturnFocusRef.current = active instanceof HTMLElement && active !== document.body
      ? active
      : document.querySelector<HTMLElement>('.header-grid-btn')
    setPaletteOpen(true)
  }, [])
  const closeCommandPalette = useCallback(() => {
    setPaletteOpen(false)
    const target = paletteReturnFocusRef.current
    window.requestAnimationFrame(() => {
      const state = shortcutStateRef.current
      if (
        !state.paletteOpen && !state.shortcutsOpen && !state.whatsNewOpen && !state.remoteModalOpen &&
        !state.traktModalOpen && !state.downloadsModalOpen && !state.screensaverActive &&
        target?.isConnected
      ) target.focus()
    })
  }, [])

  const closeShortcuts = useCallback(() => {
    setShortcutsOpen(false)
    const target = shortcutsReturnFocusRef.current
    shortcutsReturnFocusRef.current = null
    if (!target) return
    window.requestAnimationFrame(() => {
      if (target.isConnected && !document.querySelector('dialog[open], [aria-modal="true"]')) {
        target.focus()
      }
    })
  }, [])

  const closeRemoteModal = useCallback(() => {
    setRemoteModalOpen(false)
    const target = remoteReturnFocusRef.current
    remoteReturnFocusRef.current = null
    if (!target) return
    window.requestAnimationFrame(() => {
      if (target.isConnected && !shortcutStateRef.current.remoteModalOpen && !document.querySelector('dialog[open], [aria-modal="true"]')) {
        target.focus()
      }
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      const typing = Boolean(
        t instanceof Element && (
          (t instanceof HTMLElement && t.isContentEditable) ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) ||
          t.closest('input, textarea, select, [contenteditable="true"]')
        )
      )

      const cur = shortcutStateRef.current
      const hasOpenOverlay = () => Boolean(
        cur.paletteOpen ||
        cur.shortcutsOpen ||
        cur.whatsNewOpen ||
        cur.remoteModalOpen ||
        cur.traktModalOpen ||
        cur.downloadsModalOpen ||
        cur.screensaverActive ||
        [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], .modal-backdrop, .ds-command-backdrop')]
          .some((element) => !element.closest('[inert], [hidden], [aria-hidden="true"], dialog:not([open])'))
      )

      // Command palette: Ctrl+K or Cmd+K
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && !e.shiftKey) {
        e.preventDefault()
        if (cur.paletteOpen) closeCommandPalette()
        // Let the current context popup finish before opening a competing
        // window-wide palette above the user's command/menu interaction.
        else if (!hasOpenOverlay() && !getTopOverlay()?.matches('.ds-context-menu[role="menu"]')) openCommandPalette()
        return
      }

      // View mode toggle: Ctrl+Shift+T or Cmd+Shift+T
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault()
        if (!hasOpenOverlay()) setViewMode()
        return
      }

      if (typing || hasOpenOverlay()) return

      // Keyboard shortcuts: ?
      if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        setShortcutsOpen((prev) => !prev)
        return
      }

      const isZapOrFullRoute =
        cur.pathname.startsWith('/live') ||
        cur.pathname.startsWith('/watch/') ||
        cur.pathname === '/setup'

      // Quick numbers navigation 1-8 (disabled on Live TV, Player, and Setup so numeric channel zapping works)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !isZapOrFullRoute) {
        const numNav: Record<string, string> = {
          '1': '/',
          '2': '/live',
          '3': '/movies',
          '4': '/series',
          '5': '/radio',
          '6': '/library',
          '7': '/sources',
          '8': '/settings',
        }
        if (numNav[e.key]) {
          e.preventDefault()
          navigate(numNav[e.key]!)
          return
        }
      }

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !cur.pathname.startsWith('/watch/') && cur.pathname !== '/setup') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('kinora:quick-search'))
      }
    }

    const openPalette = openCommandPalette
    const openShortcuts = () => {
      if (shortcutStateRef.current.shortcutsOpen) return
      // The palette unmounts before the shortcuts dialog opens. Its active input
      // cannot be the dialog's focus return target; use the original opener.
      if (shortcutStateRef.current.paletteOpen) {
        shortcutsReturnFocusRef.current = paletteReturnFocusRef.current
      }
      setShortcutsOpen(true)
    }
    const onOnline = () => window.dispatchEvent(new CustomEvent('kinora:network-online'))

    window.addEventListener('keydown', onKey)
    window.addEventListener('kinora:command-palette', openPalette)
    window.addEventListener('kinora:shortcuts', openShortcuts)
    window.addEventListener('online', onOnline)

    const unregNav = registerCommandHandler('navigate', (cmd) => {
      if (cmd.payload?.to) {
        navigate(cmd.payload.to, { replace: cmd.payload.replace })
      }
    })
    const unregSearch = registerCommandHandler('searchMedia', (cmd) => {
      if (cmd.payload?.query) {
        const kind = cmd.payload.mediaKind ? `&type=${encodeURIComponent(cmd.payload.mediaKind)}` : ''
        navigate(`/search?q=${encodeURIComponent(cmd.payload.query)}${kind}`)
      }
    })
    const unregMode = registerCommandHandler('toggleViewMode', (cmd) => {
      setViewMode(cmd.payload?.mode)
    })
    const unregSettings = registerCommandHandler('openSettings', () => {
      navigate('/settings')
    })

    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('kinora:command-palette', openPalette)
      window.removeEventListener('kinora:shortcuts', openShortcuts)
      window.removeEventListener('online', onOnline)
      unregNav()
      unregSearch()
      unregMode()
      unregSettings()
    }
  }, [navigate, prefs.viewMode, setViewMode, openCommandPalette, closeCommandPalette])

  useEffect(() => {
    if (updater.state.stage === 'updated' && releaseVersion !== null && getReleaseByVersion(releaseVersion) && !isWhatsNewAnnouncementResolved(releaseVersion, store.activeProfile.id)) {
      const profileId = store.activeProfile.id
      setWhatsNewRequest((request) => request?.profileId === profileId
        ? request : { profileId, mode: 'quiet' })
    }
  }, [updater.state.stage, store.activeProfile.id, releaseVersion])

  const anyOverlayOpen =
    paletteOpen ||
    shortcutsOpen ||
    whatsNewOpen ||
    remoteModalOpen ||
    traktModalOpen ||
    downloadsModalOpen ||
    screensaverActive

  const uiState = useOptionalUIState()
  const setActiveModal = uiState?.setActiveModal
  const activeShellModalId = paletteOpen
    ? 'command-palette'
    : shortcutsOpen
      ? 'shortcuts'
      : whatsNewOpen && !isSetupRoute
        ? 'whats-new'
        : remoteModalOpen
          ? 'mobile-remote'
          : traktModalOpen
            ? 'trakt-settings'
            : downloadsModalOpen
              ? 'downloads'
              : screensaverActive
                ? 'screensaver'
                : null

  useEffect(() => {
    if (!setActiveModal) return
    setActiveModal(activeShellModalId)
    return () => setActiveModal(null)
  }, [setActiveModal, activeShellModalId])

  // Lock background scroll while any modal surface is open. Matches native open dialogs and
  // aria-modal surfaces only (those are mounted solely while open). Checks are batched per frame.
  useEffect(() => {
    if (typeof document === 'undefined') return
    let frame: number | null = null
    const updateModalOpen = () => {
      frame = null
      const hasOpenDialog = Boolean(document.querySelector('dialog[open], [aria-modal="true"]'))
      if (anyOverlayOpen || hasOpenDialog) {
        document.body.dataset.modalOpen = 'true'
      } else {
        delete document.body.dataset.modalOpen
      }
    }
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(updateModalOpen)
    }

    updateModalOpen()
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal'] })
    return () => {
      observer.disconnect()
      if (frame !== null) window.cancelAnimationFrame(frame)
      delete document.body.dataset.modalOpen
    }
  }, [anyOverlayOpen])

  const showRemoteHint =
    (prefs.viewMode === 'tv' || lastInputSource === 'remote' || (inputConfig.showHintsOnGamepad && lastInputSource === 'gamepad')) &&
    !inPlayer &&
    !isSetupRoute &&
    !anyOverlayOpen

  return (
    <NavMenuContext.Provider value={openNav}>
      <SkipToContent protectPlayerNotice={inPlayer && !isSetupRoute} onFocusLane={publishSkipFocusLane} />
      <div className={isSetupRoute ? 'shell is-setup' : inPlayer ? '' : `shell${pathname === '/books' ? ' is-books' : ''}${mediaLibrary.currentAudio ? ' has-audio-bar' : ''}`}>
      <OfflineBanner skipFocusLane={inPlayer && !isSetupRoute ? skipFocusLane : null} />
      {!inPlayer && !isSetupRoute && <Sidebar open={navOpen} onClose={closeNav} />}
      <main id="main" data-podcast-dock-scroll={pathname === '/podcasts' ? 'true' : undefined} className={`main${pathname === '/live' ? ' is-live-page' : ''}`} tabIndex={-1}>
        {!inPlayer && !isSetupRoute && <UpdateNotificationBanner onViewReleaseNotes={openWhatsNew} />}
        {offerReleaseNotes && pathname === '/' && (
          <aside className="whats-new-return-offer" aria-label="Release notes available">
            <button type="button" className="btn btn-secondary" onClick={openWhatsNew}>Review what’s new</button>
          </aside>
        )}
        {!inPlayer && !isSetupRoute && pathname !== '/library' && <LibraryAccessNotice />}
        <ErrorBoundary key={pathname}>
          <Suspense fallback={<RouteSkeleton pathname={pathname} />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/discover" element={<DiscoverScreen />} />
              <Route path="/genres" element={<DiscoverScreen />} />
              <Route path="/genres/:genreId" element={<GenreBrowseScreen />} />
              <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
              <Route path="/live" element={<LiveTV />} />
              <Route path="/live/whats-on" element={<WhatsOn />} />
              <Route path="/live/now-next" element={<WhatsOn nowNext />} />
              <Route path="/guide" element={<Navigate to="/live" replace />} />
              <Route path="/recordings" element={<Recordings />} />
              <Route path="/movies" element={<Movies />} />
              <Route path="/movies/:id" element={<MovieDetail />} />
              <Route path="/series" element={<SeriesBrowse />} />
              <Route path="/series/:id" element={<SeriesDetail />} />
              <Route path="/series/:id/episode/:epId" element={<SeriesDetail />} />
              <Route path="/tv-shows" element={<SeriesBrowse />} />
              <Route path="/tv-shows/:id" element={<SeriesDetail />} />
              <Route path="/tv-shows/:id/episode/:epId" element={<SeriesDetail />} />
              <Route path="/radio" element={<RadioScreen />} />
              <Route path="/music" element={<MusicScreen />} />
              <Route path="/podcasts" element={<PodcastsScreen />} />
              <Route path="/audiobooks" element={<AudiobooksScreen />} />
              <Route path="/documentaries" element={<DocumentariesScreen />} />
              <Route path="/education" element={<EducationScreen />} />
              <Route path="/news" element={<NewsScreen />} />
              <Route path="/sports" element={<SportsScreen />} />
              <Route path="/books" element={<BooksScreen />} />
              <Route path="/culture" element={<CultureScreen />} />
              <Route path="/gaming" element={<GamingScreen />} />
              <Route path="/nature-science" element={<NatureScienceScreen />} />
              <Route path="/language" element={<LanguageScreen />} />
              <Route path="/archives" element={<ArchivesScreen />} />
              <Route path="/search" element={<Search />} />
              <Route path="/library" element={<Library />} />
              <Route path="/artwork" element={<ArtworkLibraryScreen />} />
              <Route path="/manage/artwork" element={<ArtworkLibraryScreen />} />
              <Route path="/sources" element={<Sources />} />
              <Route path="/sources/add" element={<AddSource />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/settings/:section" element={<Settings />} />
              <Route path="/watch/:ref" element={<Player />} />
              <Route path="/setup" element={<Setup />} />
              <Route path="/help" element={<HelpCentre />} />
              {import.meta.env.DEV && MaterialLab && <Route path="/dev/material-lab" element={<MaterialLab />} />}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        {showRemoteHint && (
          <RemoteHintBar
            red="Library"
            green="Live TV"
            yellow="Search"
            blue="Sources"
            ok="Select"
            back="Back"
            profile={activeInputProfile}
            swapConfirmBack={inputConfig.swapConfirmBack}
          />
        )}
      </main>
      </div>
      {!inPlayer && !isSetupRoute && (
        <AudioPlayerBar
          tvMode={prefs.viewMode === 'tv'}
          profileId={store.activeProfile.id}
          track={mediaLibrary.currentAudio}
          isPlaying={mediaLibrary.isAudioPlaying}
          volume={mediaLibrary.audioVolume}
          onTogglePlay={mediaLibrary.toggleAudioPlay}
          onStop={mediaLibrary.stopAudio}
          onVolumeChange={mediaLibrary.setAudioVolume}
          queue={mediaLibrary.audioQueue}
          queueSaveStatus={mediaLibrary.audioQueueStatus}
          onRetryQueueSave={mediaLibrary.retryAudioQueue}
          canPlayPrevious={mediaLibrary.audioHistory.length > 0}
          onPlayPrevious={mediaLibrary.playPreviousTrack}
          onPlayNext={mediaLibrary.playNextInQueue}
          queuedMusicReplay={mediaLibrary.queuedMusicReplay}
          shuffle={mediaLibrary.audioShuffle}
          onToggleShuffle={mediaLibrary.toggleAudioShuffle}
          repeatMode={mediaLibrary.audioRepeatMode}
          onCycleRepeatMode={mediaLibrary.cycleAudioRepeatMode}
          onRemoveFromQueue={mediaLibrary.removeFromQueue}
          onMoveInQueue={mediaLibrary.moveInQueue}
          onPlayQueuedTrack={mediaLibrary.playQueuedTrack}
          onClearQueue={mediaLibrary.clearQueue}
          sleepTimerRemaining={mediaLibrary.sleepTimerRemaining}
          onSetSleepTimer={mediaLibrary.setSleepTimer}
          onUpdateLyrics={mediaLibrary.updateAudioLyrics}
          onRadioPlayback={mediaLibrary.reportRadioPlayback}
          musicHistoryOccurrence={mediaLibrary.musicHistoryOccurrence}
          onMusicHistoryPlayback={mediaLibrary.reportMusicHistoryPlayback}
        />
      )}
      {paletteOpen && <Suspense fallback={null}><CommandPalette open onClose={closeCommandPalette} /></Suspense>}
      {shortcutsOpen && <Suspense fallback={null}><ShortcutsModal open onClose={closeShortcuts} /></Suspense>}
      <WhatsNewModal
        key={whatsNewProfile}
        open={whatsNewOpen}
        onClose={closeWhatsNew}
        returningPresentation
        canStartFeatureTours={store.setupDone}
        profileId={store.activeProfile.id}
        version={releaseVersion}
        onlineReleaseNotice={
          updater.state.stage === 'available' && updater.state.targetVersion
            ? {
                version: updater.state.targetVersion,
                releaseDate: updater.state.releaseDate,
                notes: updater.state.releaseNotes,
              }
            : null
        }
      />
      <GuidedTourHost />
      {remoteModalOpen && <Suspense fallback={null}><RemoteControlModal open onClose={closeRemoteModal} /></Suspense>}
      {traktModalOpen && <Suspense fallback={null}><TraktSettingsModal open onClose={() => setTraktModalOpen(false)} /></Suspense>}
      {downloadsModalOpen && (
        <Suspense fallback={null}>
          <DownloadsModal
            key={store.activeProfile.id}
            open
            allowOfflineMediaPlayback={!store.isKidsMode}
            onClose={() => setDownloadsModalOpen(false)}
            onOpenBookItem={(item) => {
              setDownloadsModalOpen(false)
              navigate('/books', { state: { bookDownloadId: item.id } })
            }}
            onPlayItem={(item) => {
              if (store.isKidsMode) return
              if (item.kind === 'audio') {
                const track = offlineAudioTrack(item)
                if (!track) return
                playbackCtx.stopPlayback()
                mediaLibrary.playAudio(track)
                if (inPlayer) navigate('/library')
              } else {
                navigate(`/watch/${encodeURIComponent(downloadRef(item.id, item.extension))}`)
              }
              setDownloadsModalOpen(false)
            }}
          />
        </Suspense>
      )}
      {isScreensaverEnabled && (
        <AmbientScreensaver
          visible={screensaverActive}
          onDismiss={() => {
            setScreensaverActive(false)
            resetScreensaverTimer()
          }}
        />
      )}
    </NavMenuContext.Provider>
  )
}

function NotFound() {
  return (
    <div className="page">
      <PageHeader title="Not found" />
      <StateBlock icon="warning" title="This page does not exist" action={<Link to="/" className="btn btn-primary">Back to Home</Link>}>
        The address may be mistyped, or what it pointed to has been removed.
      </StateBlock>
    </div>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <HeaderNavigationProvider>
        <ProfileProvider>
          <UIStateProvider>
            <StoreProvider>
              <LocalMediaProvider>
                <NotificationProvider>
                  <BackgroundTaskProvider>
                    <ToastProvider>
                      <ProfilePreferenceFeedback />
                      <UpdaterProvider>
                        <Shell />
                      </UpdaterProvider>
                    </ToastProvider>
                  </BackgroundTaskProvider>
                </NotificationProvider>
              </LocalMediaProvider>
            </StoreProvider>
          </UIStateProvider>
        </ProfileProvider>
      </HeaderNavigationProvider>
    </BrowserRouter>
  )
}
