import { createGuideCategoryCache } from '../lib/guideCategoryCache'
import { placeGuideProgrammePreview, type GuidePreviewPlacement } from '../lib/guideProgrammePreview'
import { uiScrollBehavior } from '../lib/motion'
import { recordingFinishPending } from '../lib/recordingPlayback'
import { useTrackedRecordingChange } from '../components/useTrackedRecordingChange'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CHANNEL_GROUPS, GUIDE_DAYS, MIN, addDays, startOfDay } from '../data/channels'
import { channelRef, recordingRef } from '../data/refs'
import type { Channel, Programme } from '../data/types'
import { Dialog } from '../components/Dialog'
import { DropdownSelect } from '../components/design-system/DropdownSelect'
import { Icon } from '../components/Icon'
import { AgeRatingBadge, ratingSystemFromSource } from '../components/AgeRatingBadge'
import { TechnicalBadge } from '../components/TechnicalBadges'
import { deriveChannelBadges } from '../lib/qualityBadges'
import { useToast } from '../components/Toast'
import { useSavedMembershipAction } from '../components/useSavedMembershipAction'
import { PageHeader } from '../components/PageHeader'
import { ChannelCard } from '../components/Tiles'
import { ChannelMark, ProgressBar, ProgrammeArt, ProgrammeBackdropIfAvailable, StateBlock } from '../components/ui'
import { filterKidSafeChannels, filterKidSafeProgrammes, isChannelKidSafe } from '../lib/kidsMode'
import { useUniversalPlayback } from '../state/playbackContext'
import { clock, dayLabel, findLocalClockFold, guideClockInFold, guideDetailClock, localTimeOnDay, useNow } from '../lib/time'
import { noListingsText } from '../state/guides'
import { getCatchupWatchRef, getProgrammeCatchupAvailability, getProgrammeStartOverAvailability, isCatchupSupportedChannel } from '../lib/xtreamCatchup'
import { channelGroups, inCategory, unavailableReason, cleanChannelTitle, parseChannelMetadata } from '../state/playlists'
import { LIVE_TV_CATEGORIES, extractChannelLocation, getCategoryIcon } from '../data/channelCategories'
import { BouquetManagerModal } from '../components/BouquetManagerModal'
import { CategoryDrawer } from '../components/CategoryDrawer'
import { ChannelFavouritesDialog } from '../components/ChannelFavouritesDialog'
import { LiveMosaicGrid } from '../components/LiveMosaicGrid'
import { CatchupBrowserModal } from '../components/CatchupBrowserModal'
import { EpgStatusModal } from '../components/EpgStatusModal'
import { EpgMappingModal } from '../components/EpgMappingModal'
import { StreamCheckerModal } from '../components/StreamCheckerModal'
import { loadBouquetConfig, applyCategoryPreferences, type BouquetConfig } from '../lib/bouquetManager'
import { useProfiles } from '../state/profiles'
import { useOptionalUIState } from '../state/uiState'
import { useStore } from '../state/store'
import { guideMemberBatches, runGuideBatches } from '../state/guideReadQueue'
import { guideRetryScopeKey, useGuideRetryScope } from '../state/useGuideRetryScope'
import { useFeatureFlag } from '../lib/featureFlags'
import { MediaContextMenu } from '../components/MediaContextMenu'
import { NumericZapHUD } from '../components/NumericZapHUD'
import { issueChannelTuneRoute, readChannelTuneRoute } from '../lib/channelTuneRoute'
import { playChannelSwitchSound, playFavoriteSound, primeProgrammeReminderSound } from '../lib/soundEffects'
import { sortChannels, SORT_MODE_LABELS, type ChannelSortMode } from '../lib/channelSorting'
import { projectHomeChannelMembership, type ChannelPreferenceProjection } from '../lib/channelPreferenceProjection'
import { createChannelContextOccurrence, scheduleChannelContextFocus } from '../lib/channelContextOccurrence'
import { getOwnedStalkerEpg, parseOwnedStalkerStreamUrl, inNativeShell } from '../lib/native'
import { mapStalkerEpgToProgrammes, currentOwnedStalkerPublication } from '../lib/stalker'
import { assessStalkerLiveTune } from '../lib/stalkerLiveTune'
import { getLastInputSource, type InputSourceKind } from '../lib/inputManager'
import { getTopOverlay } from '../lib/overlayFocus'
import { focusAndReveal } from '../lib/remoteNav'
import { createGuideClockCache, createGuideViewportDecorations, createGuideFrameOwner, createGuideDecorationInvalidator, type GuideFrameReceipt, type GuideFrameMode } from '../lib/guideViewportDecorations'
import './LiveTV.css'

// Guide row height per density setting (px), mirrored by --guide-row in global.css.
const ROW_H = { compact: 52, comfortable: 64, spacious: 76 } as const
// Rows and cards rendered per page. Unbounded, 10,000 channels took seconds per render and per
// scrolled frame (D8 measurements); a virtualised guide would lift this limit.
const GUIDE_PAGE = 100
const CARD_PAGE = 120


const EPG_GENRES = [
  { name: 'All', color: undefined },
  { name: 'Movies', color: '#f59e0b' },
  { name: 'Sports', color: '#10b981' },
  { name: 'News', color: '#3b82f6' },
  { name: 'Series', color: '#e50914' },
  { name: 'Kids', color: '#ec4899' },
  { name: 'Documentary', color: '#14b8a6' },
] as const

const GUIDE_ZOOM_OPTIONS = [1, 2, 3, 4] as const

function getProgrammeGenreClass(category?: string): string {
  if (!category) return ''
  const cat = category.toLowerCase()
  if (cat.includes('movie') || cat.includes('film') || cat.includes('cinema')) return 'prog-genre-movie'
  if (cat.includes('sport') || cat.includes('football') || cat.includes('soccer')) return 'prog-genre-sport'
  if (cat.includes('news') || cat.includes('current')) return 'prog-genre-news'
  if (cat.includes('series') || cat.includes('drama') || cat.includes('comedy')) return 'prog-genre-series'
  if (cat.includes('kid') || cat.includes('child') || cat.includes('anim')) return 'prog-genre-kids'
  if (cat.includes('doc') || cat.includes('nature') || cat.includes('sci')) return 'prog-genre-doc'
  return ''
}

function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setMatch(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return match
}

export function LiveTV() {
  const now = useNow(15_000)
  const store = useStore()
  const { activeStream, currentChannelReturn, playbackState, pipMode, playStream, setPipMode, hasTimeshiftWindow, isTimeshiftDelayed } = useUniversalPlayback()
  const { isKidsMode, activeProfile, getProfileOwnershipSnapshot } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const [bouquetConfig, setBouquetConfig] = useState<BouquetConfig>(() => loadBouquetConfig(profileId))
  const [bouquetModalOpen, setBouquetModalOpen] = useState(false)
  const [categoryDrawerOpen, setCategoryDrawerOpen] = useState(false)
  const favouriteEditorProfile = JSON.stringify([profileId, activeProfile?.createdAt ?? null])
  const [favouriteEditorActor, setFavouriteEditorActor] = useState<string | null>(null)
  const favouriteEditorTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    setFavouriteEditorActor(current => current === favouriteEditorProfile ? current : null)
  }, [favouriteEditorProfile])
  const [mosaicOpen, setMosaicOpen] = useState(false)
  const isLiveMosaicEnabled = useFeatureFlag('liveMosaic')
  const isEpgMappingEnabled = useFeatureFlag('epgChannelMapping')
  const isDeadStreamTrackerEnabled = useFeatureFlag('deadStreamTracker')
  const [streamCheckerOpen, setStreamCheckerOpen] = useState(false)
  const [catchupModalOpen, setCatchupModalOpen] = useState(false)
  const [epgStatusOpen, setEpgStatusOpen] = useState(false)
  const [openMenu, setOpenMenu] = useState<'time' | 'filters' | 'tools' | null>(null)
  const utilityBarRef = useRef<HTMLDivElement>(null)
  const timeMenuRef = useRef<HTMLDivElement>(null)
  const timeTriggerRef = useRef<HTMLButtonElement>(null)
  const filterMenuRef = useRef<HTMLDivElement>(null)
  const filterTriggerRef = useRef<HTMLButtonElement>(null)
  const toolsMenuRef = useRef<HTMLDivElement>(null)
  const liveToolsTriggerRef = useRef<HTMLButtonElement>(null)
  const requestedPopoverFocus = useRef<'filters' | 'tools' | null>(null)
  // Raw keydown and the unified window action have different targets. The
  // latter dispatches from window, so its owner is the active element.
  const ownsGuideUtilityInput = useCallback((focus: EventTarget | null) =>
    openMenu !== null && focus instanceof Element &&
    focus.closest('[data-guide-utility-owner]')?.getAttribute('data-guide-utility-owner') === openMenu, [openMenu])
  const [popoverPlacement, setPopoverPlacement] = useState<{ menu: NonNullable<typeof openMenu>; left: number; width: number; maxHeight: number; above: boolean } | null>(null)
  const activePopoverPlacement = popoverPlacement?.menu === openMenu ? popoverPlacement : null
  const popoverStyle = activePopoverPlacement
    ? { left: activePopoverPlacement.left, width: activePopoverPlacement.width, maxHeight: activePopoverPlacement.maxHeight }
    : undefined
  const popoverSide = activePopoverPlacement?.above ? 'above' : undefined

  useLayoutEffect(() => {
    if (!openMenu) return
    const anchorRef = openMenu === 'time' ? timeMenuRef : openMenu === 'filters' ? filterMenuRef : toolsMenuRef
    const place = () => {
      const anchor = anchorRef.current?.getBoundingClientRect()
      if (!anchor) return
      const sidebarRight = document.querySelector<HTMLElement>('.sidebar')?.getBoundingClientRect().right ?? 0
      const gutter = 12
      const edge = window.innerWidth - gutter
      const minLeft = Math.min(Math.max(gutter, sidebarRight + 8), Math.max(gutter, edge - 180))
      const width = Math.min(openMenu === 'time' ? 320 : openMenu === 'filters' ? 320 : 288, edge - minLeft)
      const origin = openMenu === 'time' ? anchor.left : anchor.right - width
      const left = Math.max(minLeft, Math.min(origin, edge - width))
      const below = window.innerHeight - anchor.bottom - 6 - gutter
      const above = anchor.top - 6 - gutter
      const openAbove = below < 280 && above > below
      setPopoverPlacement({ menu: openMenu, left: left - anchor.left, width, maxHeight: Math.max(0, openAbove ? above : below), above: openAbove })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [openMenu])

  useLayoutEffect(() => {
    if (!openMenu || requestedPopoverFocus.current !== openMenu || activePopoverPlacement?.menu !== openMenu) return
    requestedPopoverFocus.current = null
    const wrap = openMenu === 'filters' ? filterMenuRef.current : toolsMenuRef.current
    const selector = openMenu === 'filters' ? 'select:not(:disabled)' : '[role="menuitem"]:not(:disabled)'
    wrap?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
  }, [openMenu, activePopoverPlacement])

  function toggleSidebarPopover(menu: 'filters' | 'tools', event: MouseEvent<HTMLButtonElement>) {
    const opening = openMenu !== menu
    requestedPopoverFocus.current = opening && event.detail === 0 ? menu : null
    setOpenMenu(opening ? menu : null)
  }

  function moveWithinTools(event: KeyboardEvent<HTMLDivElement>) {
    if (openMenu !== 'tools') return
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // Reverse Tab from an actual menuitem returns to its opener inside this
      // wrapper. Forward Tab remains native; leaving the wrapper closes Tools.
      if (event.shiftKey && event.target instanceof Element && event.target.closest('[role="menuitem"]')) {
        event.preventDefault()
        liveToolsTriggerRef.current?.focus({ preventScroll: true })
        setOpenMenu(null)
      }
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]
    const current = items.findIndex(item => item === document.activeElement)
    if (!items.length || current < 0) return
    event.preventDefault()
    event.stopPropagation()
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[target]?.focus()
  }

  useEffect(() => {
    setBouquetConfig(loadBouquetConfig(profileId))
  }, [profileId])

  useEffect(() => {
    if (!openMenu) return
    const onPointerDown = (e: PointerEvent) => {
      const owner = openMenu === 'tools' ? toolsMenuRef.current : utilityBarRef.current
      if (owner && !owner.contains(e.target as Node)) setOpenMenu(null)
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      // The global keyboard mapper sees Alt+Left as directional focus
      // before the Guide's raw recall listener. Keep hardware/canonical
      // handling below, but contain physical key aliases at capture.
      if (ownsGuideUtilityInput(e.target) &&
          (e.key === 'PageUp' || e.key === 'PageDown' ||
            e.key.toLowerCase() === 'p' || (e.altKey && e.key === 'ArrowLeft'))) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        const trigger = openMenu === 'time' ? timeTriggerRef : openMenu === 'filters' ? filterTriggerRef : liveToolsTriggerRef
        trigger.current?.focus({ preventScroll: true })
        setOpenMenu(null)
      }
    }
    const retainUnifiedChannel = (event: Event) => {
      if (event.defaultPrevented) return
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if (action !== 'channelUp' && action !== 'channelDown' && action !== 'recall') return
      // The global input handler dispatches this event synchronously before
      // invoking the command bus. A raw keydown guard alone is too late.
      if (ownsGuideUtilityInput(document.activeElement)) event.preventDefault()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('kinora:input-action', retainUnifiedChannel)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('kinora:input-action', retainUnifiedChannel)
    }
  }, [openMenu, ownsGuideUtilityInput])

  const refreshBouquetConfig = () => {
    setBouquetConfig(loadBouquetConfig(profileId))
  }
  const rawChannels = store.channels
  const channels = useMemo(() => filterKidSafeChannels(rawChannels, isKidsMode), [rawChannels, isKidsMode])
  const { prefs, library, findChannel, channelMode, requestGuideWindow, orderGuideChannelsBySource } = store
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const [params, setParams] = useSearchParams()
  const compactCol = useMedia('(max-width: 640px)')

  // Only a channel the user chose: nothing is tuned just because it is first in the list.
  const candidatePlaying = findChannel(params.get('channel') ?? '')
  const isPlayingBlocked = isKidsMode && candidatePlaying && !isChannelKidSafe(candidatePlaying)
  const playing = isPlayingBlocked ? null : candidatePlaying
  const returnId = params.get('fromPlayer') === '1' && playing
    ? currentChannelReturn(channelRef(playing.id), playing) : undefined

  const userPreferences = store.userPreferences
  const groupingMode = userPreferences?.preferences.liveTvGroupingMode ?? 'provider'
  const [countryFilter, setCountryFilter] = useState<string>('All')
  const [sourceFilter, setSourceFilter] = useState<string>('All')
  const [sortMode, setSortMode] = useState<ChannelSortMode>(() => {
    try {
      const saved = localStorage.getItem('kinora.epg_sort.v1') as ChannelSortMode | null
      if (saved && ['default', 'number', 'name-asc', 'name-desc', 'favorites-first'].includes(saved)) {
        return saved
      }
    } catch {}
    return 'default'
  })

  useEffect(() => {
    try {
      localStorage.setItem('kinora.epg_sort.v1', sortMode)
    } catch {}
  }, [sortMode])

  const hiddenItems = userPreferences?.preferences.hiddenItems ?? []
  const hiddenItemSet = useMemo(() => new Set(hiddenItems), [hiddenItems])
  const projection = store.homeChannelPreferenceProjection
  const localMembership = useMemo(() => projection
    ? projectHomeChannelMembership(channels, projection, hiddenItems, library.favourites) : undefined,
  [channels, projection, hiddenItems, library.favourites])
  const notHidden = useMemo(
    () => localMembership?.channels ?? channels.filter(c => !hiddenItemSet.has(channelRef(c.id))),
    [localMembership, channels, hiddenItemSet],
  )
  const notHiddenById = useMemo(() => new Map(notHidden.map(c => [c.id, c])), [notHidden])
  // Presentation only. The existing route/active decoder uses the independent
  // raw channel catalogue and is never retuned by this display projection.
  const presentationChannels = localMembership ? notHidden : channels
  const favIds = useMemo(() => localMembership ? [...localMembership.favouriteIds]
    : library.favourites.filter(r => r.startsWith('channel:')).map(r => r.slice(8)), [localMembership, library.favourites])
  const favIdSet = useMemo(() => new Set(favIds), [favIds])
  const hasStoredFavourites = library.favourites.some(ref => ref.startsWith('channel:'))
  const recentChannelIds = useMemo(() => {
    const rawIds = library.history.filter(r => r.ref.startsWith('channel:')).map(r => r.ref.slice(8))
    return projection ? [...projection.visibleIds(rawIds)].filter(id => notHiddenById.has(id)) : rawIds
  }, [projection, library.history, notHiddenById])
  const favouriteWritable = (id: string) => !projection || projection.favouriteState(id, library.favourites).writable
  const favouriteActionCurrent = (id: string, present: boolean) => !projection
    || store.canChangeHomeChannelFavourite(id, present)
  const heldFavouriteLabel = 'Favourite belongs to another or multiple channel sources. This combined row cannot safely change it.'

  const providerCategories = useMemo(
    () => (channelMode === 'playlists' ? channelGroups(presentationChannels) : CHANNEL_GROUPS.filter(g => presentationChannels.some(c => inCategory(c, g))))
      .filter(category => category.toLowerCase() !== 'catch-up'),
    [channelMode, presentationChannels],
  )
  const tabParam = params.get('tab')
  const requestedGroup = params.get('group') ?? (tabParam === 'catchup' ? 'Catch-up' : tabParam === 'reminders' ? 'Reminders' : null)
  const needsCanonicalScan = groupingMode === 'canonical' || (
    Boolean(requestedGroup) &&
    !['All', 'Favourites', 'Recently Watched', 'Catch-up', 'Reminders'].includes(requestedGroup!) &&
    !requestedGroup!.startsWith('bouquet:') &&
    !providerCategories.includes(requestedGroup!)
  )
  const classifyGuideChannel = useMemo(() => createGuideCategoryCache(), [presentationChannels])
  const canonicalCategories = useMemo(() => {
    if (!needsCanonicalScan) return []
    const present = new Set<string>()
    for (const c of presentationChannels) {
      const cat = classifyGuideChannel(c)
      present.add(cat.category)
    }
    return LIVE_TV_CATEGORIES.map((def) => def.name).filter((name) => present.has(name))
  }, [presentationChannels, needsCanonicalScan, classifyGuideChannel])


  const activeCategories = useMemo(() => {
    const base = groupingMode === 'canonical' ? canonicalCategories : providerCategories
    return applyCategoryPreferences(base, bouquetConfig)
  }, [groupingMode, canonicalCategories, providerCategories, bouquetConfig])

  const bouquetGroupIds = useMemo(() => bouquetConfig.bouquets.map((b) => `bouquet:${b.id}`), [bouquetConfig.bouquets])

  const allSelectableGroups = useMemo(
    () => Array.from(new Set(['All', 'Favourites', 'Recently Watched', 'Catch-up', 'Reminders', ...bouquetGroupIds, ...canonicalCategories, ...providerCategories])),
    [bouquetGroupIds, canonicalCategories, providerCategories],
  )
  const group = requestedGroup && allSelectableGroups.includes(requestedGroup) ? requestedGroup : 'All'
  const hasCatchupChannels = useMemo(() => notHidden.some(isCatchupSupportedChannel), [notHidden])
  const hasReminders = (library.reminders ?? []).length > 0
  const groups = [
    'All',
    'Favourites',
    ...(recentChannelIds.length > 0 ? ['Recently Watched'] : []),
    ...(hasCatchupChannels || group === 'Catch-up' ? ['Catch-up'] : []),
    ...(hasReminders || group === 'Reminders' ? ['Reminders'] : []),
    ...bouquetGroupIds,
    ...activeCategories,
  ]
  const view = params.get('view') === 'channels' ? 'channels' : 'guide'
  const [dayOffset, setDayOffset] = useState(() => {
    const requested = Number(params.get('guideDay') ?? 0)
    return Number.isInteger(requested) ? Math.max(-6, Math.min(GUIDE_DAYS - 1, requested)) : 0
  })
  // Local midnights, so a day with a clock change is 23 or 25 hours long.
  const dayStart = addDays(startOfDay(now), dayOffset)
  const dayEnd = addDays(dayStart, 1)
  const guideFold = useMemo(() => findLocalClockFold(dayStart, dayEnd), [dayStart, dayEnd])
  const gridClock = useCallback((instant: number) => guideClockInFold(instant, prefs.timeFormat, guideFold), [guideFold, prefs.timeFormat])
  const programmeClock = useMemo(() => createGuideClockCache(gridClock), [gridClock])
  const guideTimeZone = view === 'guide' && prefs.guideShowOverview ? Intl.DateTimeFormat().resolvedOptions().timeZone : ''
  const selectionActor = JSON.stringify([profileId, activeProfile?.createdAt ?? null, getProfileOwnershipSnapshot()?.epoch ?? null])
  type ProgrammeSelection = { programme: Programme; day: number; stage: 'preview' | 'details'; actor: string; localChannel?: Channel }
  // Guide retries can refresh programme metadata without replacing channel
  // ownership. Compare the exact selected primary and source alternatives,
  // not an alias lookup or a guessed successor. URLs stay in memory only.
  const sameSelectionChannel = (a: Channel, b: Channel) =>
    a.id === b.id && a.sourceId === b.sourceId && a.streamUrl === b.streamUrl &&
    a.xtreamPlaybackPublication === b.xtreamPlaybackPublication &&
    JSON.stringify(a.memberIds ?? [a.id]) === JSON.stringify(b.memberIds ?? [b.id]) &&
    JSON.stringify((a.streamOptions ?? []).map(option => [option.id,option.channelId,option.sourceId,option.streamUrl])) ===
      JSON.stringify((b.streamOptions ?? []).map(option => [option.id,option.channelId,option.sourceId,option.streamUrl]))
  type ProgrammeReturn = { origin: HTMLElement | null; programmeId: string; channelId: string; actor: string; day: number; grid: boolean; scroll: { left: number; top: number } | null }
  const [selection, setSelection] = useState<ProgrammeSelection | null>(null)
  const focusedChannelParam = params.get('focusChannel')
  const programmeParam = params.get('programme')
  const matchingSelection = selection?.actor === selectionActor && selection.programme.channelId === focusedChannelParam &&
    selection.programme.id === programmeParam
  const selectedLocalRow = selection && projection ? notHiddenById.get(selection.programme.channelId) : undefined
  const currentSelectionOwner = projection
    ? Boolean(selection?.localChannel && selectedLocalRow && sameSelectionChannel(selection.localChannel, selectedLocalRow))
    : !selection?.localChannel
  const selected = selection && matchingSelection && currentSelectionOwner ? selection.programme : null
  const programmePreview = selected !== null && selection?.stage === 'preview'
  const programmeDetailsOpen = Boolean(selected && !programmePreview)
  const programmeDialogRef = useRef<HTMLDialogElement>(null)
  const programmeOriginRef = useRef<ProgrammeReturn | null>(null)
  const localProgrammeSelectionRef = useRef<{ actor: string; programmeId: string; channelId: string } | null>(null)
  const pendingSelectionReturn = useRef<ProgrammeReturn | null>(null)
  const [previewPlacement, setPreviewPlacement] = useState<GuidePreviewPlacement | null>(null)
  const expandProgramme = () => setSelection(current => current?.actor === selectionActor ? { ...current, stage: 'details' } : current)
  const programmeOpen = selected !== null
  useEffect(() => {
    if (!programmeOpen) return
    const onAction = (event: Event) => {
      if (event.defaultPrevented) return
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if (action !== 'channelUp' && action !== 'channelDown' && action !== 'recall') return
      if (getTopOverlay()?.dataset.inputScope === 'live-guide-programme') event.preventDefault()
    }
    window.addEventListener('kinora:input-action', onAction)
    return () => window.removeEventListener('kinora:input-action', onAction)
  }, [programmeOpen])
  const uiState = useOptionalUIState()
  const setDrawerOpen = uiState?.setDrawerOpen
  useEffect(() => {
    if (!setDrawerOpen) return
    setDrawerOpen('live-programme-sheet', programmeDetailsOpen, 'right', 420)
    return () => setDrawerOpen('live-programme-sheet', false)
  }, [setDrawerOpen, programmeDetailsOpen])
  const [matchingChannel, setMatchingChannel] = useState<Channel | null>(null)
  useEffect(() => {
    if (!isEpgMappingEnabled) setMatchingChannel(null)
  }, [isEpgMappingEnabled])
  const dockPlaying = activeStream !== null && pipMode !== 'hidden'
  // "Watching" follows the media element's real state in the unified dock, never just selection.
  const reallyPlaying = dockPlaying && ['playing', 'buffering', 'paused'].includes(playbackState.status)
  const [focusId, setFocusId] = useState<string | null>(() => params.get('programme'))
  const [focusChannelId, setFocusChannelId] = useState<string | null>(() => params.get('focusChannel'))
  const [guideFocused, setGuideFocused] = useState(false)

  const [filterQuery, setFilterQuery] = useState(() => params.get('q') ?? '')
  const [manageMode, setManageMode] = useState(false)
  const [selectedChannels, setSelectedChannels] = useState<string[]>([])
  useEffect(() => setSelectedChannels([]), [store.activeProfile.id, store.demoTitles])
  type ChannelContextReceipt = {
    channel: Channel; x: number; y: number; anchor: HTMLButtonElement | null
    projection?: ChannelPreferenceProjection
    owner: typeof store.sourceEditOwner
  }
  const contextRowAuthority = useRef({ projection, owner: store.sourceEditOwner, rows: notHiddenById })
  contextRowAuthority.current = { projection, owner: store.sourceEditOwner, rows: notHiddenById }
  const [contextChannel, setContextChannel] = useState<(ChannelContextReceipt & { serial: number }) | null>(null)
  const occurrence = useMemo(() => createChannelContextOccurrence<ChannelContextReceipt>(), [])
  useLayoutEffect(() => () => occurrence.retire(), [occurrence])
  const contextRowCurrent = (receipt: ChannelContextReceipt): boolean => {
    const current = contextRowAuthority.current
    if (current.projection !== receipt.projection || current.owner !== receipt.owner ||
        current.rows.get(receipt.channel.id) !== receipt.channel) return false
    return !receipt.projection || (store.canWriteSourceOwner() && store.canPresentHomeChannel(receipt.projection) && contextRowAuthority.current === current)
  }
  const contextCurrent = (receipt: ChannelContextReceipt): boolean =>
    occurrence.isCurrent(receipt) && contextRowCurrent(receipt) && occurrence.isCurrent(receipt)
  const openChannelContext = (receipt: ChannelContextReceipt) => {
    if (!contextRowCurrent(receipt)) return
    setContextChannel(occurrence.open(receipt))
  }
  const channelContextOpen = contextChannel !== null
  useEffect(() => {
    if (contextChannel && !contextCurrent(contextChannel) && occurrence.close(contextChannel)) setContextChannel(null)
  }, [contextChannel, projection, store.sourceEditOwner, notHiddenById])
  useEffect(() => {
    if (!channelContextOpen) return
    const onAction = (event: Event) => {
      if (event.defaultPrevented) return
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if (action !== 'channelUp' && action !== 'channelDown' && action !== 'recall') return
      if (getTopOverlay()?.closest('[data-input-scope="live-guide-channel-context"]')) event.preventDefault()
    }
    window.addEventListener('kinora:input-action', onAction)
    return () => window.removeEventListener('kinora:input-action', onAction)
  }, [channelContextOpen])

  const dismissChannelContext = (receipt: ChannelContextReceipt) => {
    if (!occurrence.close(receipt)) return
    const anchor = receipt.anchor
    setContextChannel(null)
    if (!anchor) return
    // The menu has been synchronously closed, so check the row owner rather
    // than the now-retired active menu occurrence at the deferred focus point.
    scheduleChannelContextFocus(anchor, () => occurrence.mayRestoreFocus(receipt),
      () => contextRowCurrent(receipt), () => Boolean(getTopOverlay()))
  }
  const prevChannelRef = useRef<Channel | null>(null)
  const handledTuneRouteRef = useRef<string | null>(null)
  const manualTuneTargetRef = useRef<string | null>(null)
  const pendingOwnedTuneRef = useRef<{
    route: string; identity: string; publication?: number
    manual?: { token: string; actor: typeof store.sourceEditOwner; source: (typeof store.playlists)[number]; outgoing?: URLSearchParams }
  } | null>(null)
  const previousTuneProfileRef = useRef(selectionActor)
  const [stalkerPublicationRevision, setStalkerPublicationRevision] = useState(0)
  useEffect(() => {
    const onPublication = () => setStalkerPublicationRevision(value => value + 1)
    window.addEventListener('kinora:stalker-vod-updated', onPublication)
    return () => window.removeEventListener('kinora:stalker-vod-updated', onPublication)
  }, [])
  const restoredChannelRef = useRef<string | null>(null)
  const restoredProgrammeRef = useRef<string | null>(null)
  const dismissedProgrammeRef = useRef<string | null>(null)
  const priorSelectionActor = useRef(selectionActor)
  useEffect(() => {
    if (priorSelectionActor.current === selectionActor) return
    priorSelectionActor.current = selectionActor
    programmeOriginRef.current = null
    localProgrammeSelectionRef.current = null
    pendingSelectionReturn.current = null
    setSelection(null)
    restoredProgrammeRef.current = null
    dismissedProgrammeRef.current = params.get('programme')
  }, [selectionActor, params])

  const primeTimeHour = prefs.guidePrimeTimeHour
  const [customJumpDraft, setCustomJumpDraft] = useState<{ profileId: string; day: number; value: string } | null>(null)
  const customJumpValue = customJumpDraft?.profileId === profileId && customJumpDraft.day === dayStart
    ? customJumpDraft.value : String(primeTimeHour)
  const pendingScrollTargetRef = useRef<number | null>(null)
  const [epgSearchOpen, setEpgSearchOpen] = useState(false)
  const [epgSearchQuery, setEpgSearchQuery] = useState('')
  const [epgGenre, setEpgGenre] = useState<string>('All')


  const availableCountries = useMemo(() => {
    if (openMenu !== 'filters' && countryFilter === 'All') return []
    const set = new Set<string>()
    for (const c of notHidden) {
      const loc = extractChannelLocation(c)
      if (loc.country) set.add(loc.country)
      for (const opt of c.streamOptions ?? []) {
        if (opt.country) set.add(opt.country)
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [notHidden, openMenu, countryFilter])

  const availableSources = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of store.playlists) {
      if (s.channels.length > 0) map.set(s.id, s.name)
    }
    for (const x of store.xtreamSources) {
      if (x.enabled !== false && !map.has(x.id)) map.set(x.id, x.name)
    }
    for (const c of notHidden) {
      for (const opt of c.streamOptions ?? []) {
        if (opt.sourceId && opt.sourceName && !map.has(opt.sourceId)) {
          map.set(opt.sourceId, opt.sourceName)
        }
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [store.playlists, store.xtreamSources, notHidden])

  const { reminderChannelIds, hasRemindersOnSelectedDay } = useMemo(() => {
    const ids = new Set<string>()
    let hasRemindersOnSelectedDay = false
    for (const reminder of library.reminders) {
      const at = reminder.lastIndexOf('@')
      if (at <= 0) continue
      const timestamp = reminder.slice(at + 1)
      if (!/^\d+$/.test(timestamp)) continue
      const start = Number(timestamp)
      if (!Number.isSafeInteger(start) || start < dayStart || start >= dayEnd) continue

      // Scope from saved identity before fetching listings. Waiting for an EPG match here
      // hides a cold deep channel, so the Guide's bounded viewport requests never reach it.
      hasRemindersOnSelectedDay = true
      const channel = findChannel(reminder.slice(0, at))
      if (channel && notHiddenById.has(channel.id)) ids.add(channel.id)
    }
    return { reminderChannelIds: ids, hasRemindersOnSelectedDay }
  }, [library.reminders, dayStart, dayEnd, findChannel, notHiddenById])

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    counts.set('All', notHidden.length)
    let favCount = 0
    let catchupCount = 0
    for (const c of notHidden) {
      if (favIdSet.has(c.id)) favCount++
      if (isCatchupSupportedChannel(c)) catchupCount++
      if (groupingMode === 'canonical') {
        const cat = classifyGuideChannel(c)
        counts.set(cat.category, (counts.get(cat.category) ?? 0) + 1)
      } else {
        const catList = c.categories && c.categories.length > 0 ? c.categories : c.group ? [c.group] : ['General']
        for (const g of catList) {
          counts.set(g, (counts.get(g) ?? 0) + 1)
        }
      }
    }
    counts.set('Favourites', favCount)
    counts.set('Recently Watched', recentChannelIds.filter((id) => notHiddenById.has(id)).length)
    counts.set('Catch-up', catchupCount)
    counts.set('Reminders', reminderChannelIds.size)
    return counts
  }, [notHidden, favIdSet, recentChannelIds, notHiddenById, reminderChannelIds, groupingMode, classifyGuideChannel])

  const baseVisible = useMemo(() => {
    let list: Channel[]
    if (group === 'All') {
      list = notHidden
    } else if (group === 'Favourites') {
      list = notHidden.filter((c) => favIdSet.has(c.id))
    } else if (group === 'Recently Watched') {
      list = recentChannelIds
        .map((id) => notHiddenById.get(id))
        .filter((c): c is Channel => Boolean(c))
    } else if (group === 'Catch-up') {
      list = notHidden.filter(isCatchupSupportedChannel)
    } else if (group === 'Reminders') {
      list = reminderChannelIds.size === 0 ? [] : notHidden.filter((c) => reminderChannelIds.has(c.id))
    } else if (group.startsWith('bouquet:')) {
      const bqId = group.replace('bouquet:', '')
      const targetBouquet = bouquetConfig.bouquets.find((b) => b.id === bqId)
      if (targetBouquet) {
        const bqSet = projection ? projection.visibleIds(targetBouquet.channelIds) : new Set(targetBouquet.channelIds)
        list = notHidden.filter(c => bqSet.has(c.id))
      } else {
        list = notHidden
      }
    } else {
      list = notHidden.filter((c) => {
        if (inCategory(c, group)) return true
        const classified = classifyGuideChannel(c)
        return classified.category === group || classified.subcategory === group
      })
    }

    if (countryFilter !== 'All') {
      list = list.filter((c) => {
        const loc = extractChannelLocation(c)
        if (loc.country === countryFilter) return true
        return (c.streamOptions ?? []).some((opt) => opt.country === countryFilter)
      })
    }

    if (sourceFilter !== 'All') {
      list = list.filter((c) => {
        if (c.sourceId === sourceFilter) return true
        return (c.streamOptions ?? []).some((opt) => opt.sourceId === sourceFilter)
      })
    }

    return list
  }, [notHidden, notHiddenById, group, favIdSet, recentChannelIds, countryFilter, sourceFilter, reminderChannelIds, bouquetConfig.bouquets, classifyGuideChannel, projection])
  const programmeAt = store.programmeAt
  const schedule = store.schedule
  const filtered = useMemo(() => {
    const needle = filterQuery.trim().toLowerCase()
    if (!needle) return baseVisible
    return baseVisible.filter((c) => {
      // Channel identity/title/number hits need no programme projection.
      if (c.id === focusedChannelParam || c.name.toLowerCase().includes(needle) || String(c.number).includes(needle)) return true
      return programmeAt(c, now)?.title.toLowerCase().includes(needle) ?? false
    })
  }, [baseVisible, filterQuery, focusedChannelParam, programmeAt, now])

  const visible = useMemo(() => {
    if (view === 'guide' && sortMode === 'default' && group !== 'Recently Watched') {
      return orderGuideChannelsBySource(filtered)
    }
    return sortChannels(filtered, sortMode, favIds)
  }, [filtered, sortMode, favIds, group, orderGuideChannelsBySource, view])

  // How many of `visible` to render; back to one page whenever the view or category changes.
  const [paged, setPaged] = useState({ key: '', count: 0 })
  const pageKey = `${view}:${group}:${countryFilter}:${sourceFilter}:${sortMode}`
  const pageSize = view === 'guide' ? GUIDE_PAGE : CARD_PAGE
  const shownCount = paged.key === pageKey ? paged.count : pageSize
  const shown = useMemo(() => visible.slice(0, shownCount), [visible, shownCount])
  const shownChannelIds = useMemo(() => new Set(shown.map(channel => channel.id)), [shown])
  const visibleSelectedChannels = selectedChannels.filter(id => shownChannelIds.has(id))
  const more = visible.length - shown.length

  useEffect(() => {
    if (params.has('guideDay')) return
    const day = String(dayOffset)
    const next = new URLSearchParams(params)
    next.set('guideDay', day)
    setParams(next, { replace: true })
  }, [dayOffset, params, setParams])

  useEffect(() => {
    const query = filterQuery.trim()
    if ((params.get('q') ?? '') === query) return
    const next = new URLSearchParams(params)
    if (query) next.set('q', query)
    else next.delete('q')
    setParams(next, { replace: true })
  }, [filterQuery, params, setParams])

  const scheduleSearchResults = useMemo(() => {
    if (!epgSearchQuery.trim() || epgSearchQuery.length < 2) return []
    const q = epgSearchQuery.toLowerCase()
    const results: { programme: Programme; channel: Channel }[] = []
    const searchPool = visible.slice(0, 300)
    for (const c of searchPool) {
      const progs = filterKidSafeProgrammes(schedule(c, dayStart), isKidsMode)
      for (const p of progs) {
        if (
          p.title.toLowerCase().includes(q) ||
          (p.desc && p.desc.toLowerCase().includes(q)) ||
          (p.category && p.category.toLowerCase().includes(q))
        ) {
          results.push({ programme: p, channel: c })
          if (results.length >= 50) break
        }
      }
      if (results.length >= 50) break
    }
    return results
  }, [visible, epgSearchQuery, schedule, dayStart, isKidsMode])

  // Geometry: the visible window shows `guideZoom` hours across whatever width the guide has.
  const scroller = useRef<HTMLDivElement>(null)
  const scrollLeftRef = useRef(0)
  const overviewWindowRef = useRef<HTMLSpanElement>(null)
  const overviewRangeRef = useRef<HTMLInputElement>(null)
  const overviewReadoutRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (view !== 'guide' || !prefs.guideShowOverview) return
    const retainTimelineOwner = (event: Event) => {
      const range = overviewRangeRef.current
      if (event.defaultPrevented || !range || range.disabled ||
          document.activeElement !== range || getTopOverlay()) return
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if (action === 'channelUp' || action === 'channelDown' || action === 'recall') {
        event.preventDefault()
      }
    }
    window.addEventListener('kinora:input-action', retainTimelineOwner)
    return () => window.removeEventListener('kinora:input-action', retainTimelineOwner)
  }, [view, prefs.guideShowOverview])
  const [scrollState, setScrollState] = useState({
    left: 0,
    top: 0,
    clientWidth: 1200,
    clientHeight: 0,
  })
  const rowH = ROW_H[prefs.density]
  const preferredColW = { narrow: 184, standard: 248, wide: 312 }[prefs.guideColumnWidth]
  const colW = compactCol ? Math.max(92, Math.min(preferredColW, Math.round((scrollState.clientWidth || 350) * 0.32))) : preferredColW
  const rawPpm = (scrollState.clientWidth - colW) / (prefs.guideZoom * 60)
  const ppm = Number.isFinite(rawPpm) && rawPpm > 0 ? rawPpm : 0.1
  const dayMinutes = (dayEnd - dayStart) / MIN
  const geometryRef = useRef({ left: scrollState.left, width: scrollState.clientWidth, colW, ppm })

  const syncOverviewFromLeft = useCallback((owner: HTMLElement, leftPx: number, exact: () => boolean) => {
    if (!exact()) return
    if (!overviewWindowRef.current && !overviewRangeRef.current && !overviewReadoutRef.current) return
    const trackW = Math.max(0, (owner.clientWidth || scrollState.clientWidth) - colW)
    const totalW = ppm * dayMinutes
    if (totalW <= 0) return
    const scrollWidth = owner.scrollWidth
    const maxLeft = Math.max(0, scrollWidth > 0 ? scrollWidth - (trackW + colW) : totalW - trackW)
    const visibleMins = trackW / ppm
    const windowW = Math.min(100, (visibleMins / dayMinutes) * 100)
    const windowL = Math.min(100 - windowW, Math.max(0, (leftPx / totalW) * 100))
    const startMs = dayStart + (leftPx / ppm) * MIN
    const endMs = leftPx >= maxLeft - 1 ? dayEnd : Math.min(dayEnd, dayStart + ((leftPx + trackW) / ppm) * MIN)
    const label = `${gridClock(startMs)} to ${gridClock(endMs)}`
    if (!exact()) return
    if (overviewWindowRef.current && overviewWindowRef.current.style.left !== `${windowL}%`) {
      overviewWindowRef.current.style.left = `${windowL}%`
    }
    if (overviewReadoutRef.current && overviewReadoutRef.current.textContent !== label) {
      overviewReadoutRef.current.textContent = label
    }
    if (overviewRangeRef.current) {
      const nextVal = String(maxLeft > 0 ? leftPx >= maxLeft - 1 ? 1000 : Math.max(0, leftPx / maxLeft * 1000) : 0)
      if (overviewRangeRef.current.value !== nextVal) {
        overviewRangeRef.current.value = nextVal
      }
      if (overviewRangeRef.current.getAttribute('aria-valuetext') !== label) overviewRangeRef.current.setAttribute('aria-valuetext', label)
    }
  }, [colW, dayEnd, dayMinutes, dayStart, gridClock, ppm, scrollState.clientWidth])

  const viewportDecorations = useMemo(() => createGuideViewportDecorations(), [])
  const guideFrames = useMemo(() => createGuideFrameOwner(
    callback => window.requestAnimationFrame(callback), id => window.cancelAnimationFrame(id),
  ), [])
  const decorationInvalidator = useMemo(() => createGuideDecorationInvalidator(
    callback => new ResizeObserver(callback), document.fonts,
    owner => { const receipt = guideFrames.forOwner(owner); if (receipt) guideFrames.enqueue(receipt, 'invalidate') },
  ), [guideFrames])
  const applyGuideFrame = useCallback((receipt: GuideFrameReceipt, mode: GuideFrameMode) => {
    const exact = () => scroller.current === receipt.owner && guideFrames.isCurrent(receipt)
    const frame = guideFrames.read(receipt)
    if (!frame || !exact()) return
    scrollLeftRef.current = frame.left
    // Retain the old committed geometry's anchor until the zoom effect has
    // projected it onto the new width/scale. Never substitute a requested target.
    const previousGeometry = geometryRef.current
    if (previousGeometry.width === scrollState.clientWidth && previousGeometry.colW === colW && previousGeometry.ppm === ppm) {
      previousGeometry.left = frame.left
    }
    if (mode === 'observe') return
    viewportDecorations.sync(receipt.owner, frame.left, frame.width,
      left => syncOverviewFromLeft(receipt.owner, left, exact), mode !== 'scroll', exact)
    if (!exact()) return
    if (mode === 'commit' && frame.width === scrollState.clientWidth && frame.height === scrollState.clientHeight) return
    const hStep = Math.max(360, Math.round(Math.max(240, frame.width - colW) * 0.55))
    setScrollState(prev => {
      // A deferred React updater must not publish a retired occurrence.
      if (!exact()) return prev
      const sameSize = prev.clientWidth === frame.width && prev.clientHeight === frame.height
      if (mode === 'commit' && sameSize) return prev
      if (mode === 'jump') {
        if (sameSize && prev.left === frame.left && prev.top === frame.top) return prev
      } else if (sameSize && Math.ceil(prev.top / rowH) === Math.ceil(frame.top / rowH) && Math.abs(prev.left - frame.left) < hStep) {
        return prev
      }
      return { left: frame.left, top: frame.top, clientWidth: frame.width, clientHeight: frame.height }
    })
  }, [guideFrames, viewportDecorations, syncOverviewFromLeft, colW, rowH, ppm, scrollState.clientWidth, scrollState.clientHeight])

  // Only the latest committed callback may observe the actual scroller. A
  // pending rAF on a reused element is retired/reissued after a zoom/day
  // change; the first/late size or font notification uses the same frame gate.
  useLayoutEffect(() => {
    const owner = scroller.current
    const previous = guideFrames.forOwner(owner)
    const receipt = guideFrames.commit(owner, applyGuideFrame)
    if (receipt) receipt.apply(receipt, previous ? 'commit' : 'jump')
    else viewportDecorations.clear()
    decorationInvalidator.commit(owner)
  })
  useLayoutEffect(() => () => {
    decorationInvalidator.clear()
    guideFrames.clear()
    viewportDecorations.clear()
  }, [decorationInvalidator, guideFrames, viewportDecorations])

  const onGridScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const receipt = guideFrames.forOwner(e.currentTarget)
    if (!receipt || scroller.current !== receipt.owner) return
    // Preserve actual synchronous refs for remote/key repeat without doing
    // timeline layout work until the owning frame. DOM test mode stays synchronous.
    if (typeof window !== 'undefined' && (window as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT) {
      receipt.apply(receipt, 'jump')
      return
    }
    receipt.apply(receipt, 'observe')
    guideFrames.enqueue(receipt)
  }, [guideFrames])

  const x = (t: number) => {
    const val = ((t - dayStart) / MIN) * ppm
    return Number.isFinite(val) ? val : 0
  }

  const scrollToTime = (t: number, smooth = true) => {
    const el = scroller.current
    const receipt = guideFrames.forOwner(el)
    if (!el || !receipt || receipt.apply !== applyGuideFrame) return
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth)
    const targetLeft = Math.min(maxLeft, Math.max(0, x(t) - 30 * ppm))
    guideFrames.scroll(receipt, { left: targetLeft, behavior: uiScrollBehavior(smooth) }, smooth ? 'scroll' : 'jump')
  }

  const changeGuideDay = (offset: number, pendingTarget?: number) => {
    const nextOffset = Math.max(-6, Math.min(GUIDE_DAYS - 1, offset))
    if (nextOffset === dayOffset) return
    setDayOffset(nextOffset)
    setSelection(null)
    setFocusId(null)
    pendingScrollTargetRef.current = pendingTarget ?? null
    const next = new URLSearchParams(params)
    next.set('guideDay', String(nextOffset))
    next.delete('programme')
    setParams(next, { replace: true })
  }

  const jumpToNow = () => {
    if (dayOffset !== 0) {
      changeGuideDay(0, now)
    } else scrollToTime(now, true)
  }

  const jumpToDayTime = (offset: number, hour: number, minute = 0) => {
    const target = localTimeOnDay(addDays(startOfDay(now), offset), hour, minute)
    if (dayOffset !== offset) {
      changeGuideDay(offset, target)
    } else scrollToTime(target, true)
  }

  useLayoutEffect(() => {
    const el = scroller.current
    const receipt = guideFrames.forOwner(el)
    if (!el || !receipt || receipt.apply !== applyGuideFrame || el.clientWidth !== scrollState.clientWidth || !guideFrames.isCurrent(receipt)) return
    const previous = geometryRef.current
    if (previous.width !== scrollState.clientWidth || previous.colW !== colW || previous.ppm !== ppm) {
      const previousVisibleWidth = previous.width - previous.colW
      const centerMinute = (previous.left + previousVisibleWidth / 2) / previous.ppm
      const nextLeft = centerMinute * ppm - (el.clientWidth - colW) / 2
      const target = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, nextLeft))
      if (!guideFrames.isCurrent(receipt)) return
      el.scrollLeft = target
      if (!guideFrames.isCurrent(receipt)) return
      receipt.apply(receipt, 'jump')
    }
    const actual = guideFrames.read(receipt)
    if (actual) geometryRef.current = { left: actual.left, width: actual.width, colW, ppm }
  }, [ppm, colW, scrollState.clientWidth, guideFrames, applyGuideFrame])

  // Position once per day and presentation, preserving user navigation across filtering and zoom.
  const positioned = useRef('')
  const positionKey = `${view}:${dayStart}`
  useEffect(() => {
    const el = scroller.current
    if (!el || el.clientWidth === 0 || el.clientWidth !== scrollState.clientWidth || el.scrollWidth <= el.clientWidth) return
    if (positioned.current === positionKey) return
    positioned.current = positionKey
    const pendingTarget = pendingScrollTargetRef.current
    pendingScrollTargetRef.current = null
    if (pendingTarget !== null) scrollToTime(pendingTarget, false)
    else if (dayOffset === 0) scrollToTime(prefs.guideStart === 'now' ? now : dayStart + 30 * MIN, false)
    else scrollToTime(localTimeOnDay(dayStart, 18, 30), false)
  })

  useLayoutEffect(() => {
    const local = localProgrammeSelectionRef.current
    if (local && (local.channelId !== focusedChannelParam || local.programmeId !== programmeParam)) {
      localProgrammeSelectionRef.current = null
      programmeOriginRef.current = null
    }
    setSelection(previous => previous?.programme.channelId === focusedChannelParam &&
      previous.programme.id === programmeParam ? previous : null)
  }, [focusedChannelParam, programmeParam])

  useEffect(() => {
    const programmeId = params.get('programme')
    const channelId = params.get('focusChannel')
    const key = `${dayStart}:${channelId}:${programmeId}`
    if (restoredProgrammeRef.current !== key) restoredProgrammeRef.current = null
    if (!programmeId) {
      dismissedProgrammeRef.current = null
    }
    if (!channelId || !channels.some((channel) => channel.id === channelId)) return
    const channel = projection ? notHiddenById.get(channelId) : findChannel(channelId)
    if (!channel) return
    const rowKey = `${dayStart}:${channelId}`
    if (restoredChannelRef.current !== rowKey) {
      restoredChannelRef.current = rowKey
      setFocusChannelId(channel.id)
      const rowIndex = visible.findIndex((item) => item.id === channel.id)
      const element = scroller.current
      if (rowIndex >= 0 && element) {
        const top = Math.max(0, rowIndex * rowH - Math.max(0, (element.clientHeight - rowH) / 2))
        element.scrollTop = top
        setScrollState((prev) => ({ ...prev, top }))
      }
    }

    // Do not restore the outgoing selection while the router commits its replacement URL.
    if (!programmeId || dismissedProgrammeRef.current === programmeId) return
    if (restoredProgrammeRef.current === key) return
    const programme = channel && store.schedule(channel, dayStart).find((item) => item.id === programmeId)
    if (!channel || !programme) return

    restoredProgrammeRef.current = key
    const localSelection = localProgrammeSelectionRef.current
    if (!(localSelection?.actor === selectionActor && localSelection.programmeId === programmeId && localSelection.channelId === channelId)) {
      programmeOriginRef.current = { origin: null, programmeId: programme.id, channelId: programme.channelId, actor: selectionActor, day: dayStart, grid: false, scroll: null }
    }
    setSelection({ programme, day: dayStart, stage: 'details', actor: selectionActor,
      ...(projection ? { localChannel: channel } : {}) })
    setFocusId(programme.id)
    setFocusChannelId(channel.id)
    scrollToTime(programme.start, false)
  }, [channels, dayStart, findChannel, params, rowH, selectionActor, store, visible, projection, notHiddenById])

  const startDockedChannel = useCallback((c: Channel, notifyUnavailable = false, expected?: { identity: string; publication?: number }, routeOwner?: () => Channel | undefined) => {
    const options = c.streamOptions?.length
      ? c.streamOptions
      : c.sourceId
        ? [{
            id: c.id,
            channelId: c.id,
            sourceId: c.sourceId,
            sourceName: store.playlists.find((s) => s.id === c.sourceId)?.name ?? 'Source',
            name: store.playlists.find((s) => s.id === c.sourceId)?.name ?? 'Source',
            streamUrl: c.streamUrl,
          }]
        : []
    const preferredOption = store.getPreferredServer(c)
    const chosen = preferredOption
      ?? options.find((opt) => opt.sourceId === c.sourceId)
      ?? options[0]
    const prog = store.programmeAt(c, now)
    const owned = assessStalkerLiveTune(c, chosen, store.playlists, currentOwnedStalkerPublication)
    if (owned.state === 'refused' || (expected && (!('identity' in owned) || owned.identity !== expected.identity || (expected.publication !== undefined && owned.publication !== expected.publication)))) {
      if (notifyUnavailable) toast('This Stalker channel owner is unavailable. Refresh the exact source in Sources.')
      return { state: 'refused' as const }
    }
    if (owned.state === 'waiting') {
      const source = store.playlists.find(row => row.id === chosen?.sourceId)
      if (!source) return { state: 'refused' as const }
      if (notifyUnavailable) toast('Waiting for this Stalker source to finish checking its channel list…')
      return { ...owned, state: 'waiting' as const, source }
    }

    if (chosen?.streamUrl) {
      const resolve = store.captureChannelTune({ id: c.id, sourceId: c.sourceId })
      if (resolve() !== c || (routeOwner && routeOwner() !== c) ||
          assessStalkerLiveTune(c, chosen, store.playlists, currentOwnedStalkerPublication).state === 'refused') {
        if (notifyUnavailable) toast('Channel source changed. Select the channel again.')
        return { state: 'refused' as const }
      }
      playStream({
        ref: channelRef(c.id),
        streamUrl: chosen.streamUrl,
        title: c.name,
        subtitle: prog?.title,
        channel: c,
        sourceAdmission: owned.state === 'ready' && owned.publication !== undefined
          ? () => resolve.retainsStalker(c, chosen.sourceId, owned.publication!)
          : () => resolve.retainsStream(c),
        sourceAdmissionDiagnostics: () => resolve.diagnoseStreamRetention(c),
        sourceOwner: resolve.owner,
        isLive: true,
        sourceId: owned.state === 'ready' ? chosen.sourceId : c.sourceId ?? undefined,
        streamOptions: options,
        selectedServerId: chosen.id,
      })
      setPipMode('docked')
      return { state: 'started' as const }
    }

    if (notifyUnavailable) {
      const reason = c.sourceId
        ? unavailableReason(store.playlists.find((s) => s.id === chosen?.sourceId)) ?? 'This channel has no playable stream address.'
        : 'Sample channel: connect a playlist in Sources to watch live streams.'
      toast(reason)
    }
    return { state: 'refused' as const }
  }, [store, now, playStream, setPipMode, toast])

  // A route is consumed only once it starts or is refused. Cold Stalker
  // metadata may render before its native publication; keep the exact owner
  // pending, never tune a different variant or restart when the source refreshes.
  useEffect(() => {
    const route = params.get('channel')
    const token = params.get('channelTuneToken')
    if (previousTuneProfileRef.current !== selectionActor) {
      previousTuneProfileRef.current = selectionActor
      pendingOwnedTuneRef.current = null
      manualTuneTargetRef.current = null
      handledTuneRouteRef.current = route
      return
    }
    const routeOwner = token ? readChannelTuneRoute(token) : undefined
    const pending = pendingOwnedTuneRef.current
    // The waiting notice may commit before React Router applies the new URL.
    if (pending?.manual?.outgoing === params && pending.manual.token !== token && readChannelTuneRoute(pending.manual.token)) return
    // Full Guide carries the current channel for context and the preview
    // for focus. Neither is a new tune. An explicit Watch issues its own token.
    if (!token && params.get('fromPlayer') === '1') {
      // A later, explicit channel card can target this very same ID.
      handledTuneRouteRef.current = null
      pendingOwnedTuneRef.current = null
      manualTuneTargetRef.current = null
      return
    }
    const manual = pending?.route === route ? pending.manual : undefined
    // A cold publication replaces the original row. Continue only this mounted
    // request, its still-current token, and the exact source refresh it observed.
    // startDockedChannel also checks raw identity, publication and fresh admission.
    const current = manual && store.playlists.find(row => row.id === manual.source.id)
    const continuing = manual && current && manual.token === token && routeOwner &&
      manual.actor === store.sourceEditOwner && current.label === 'Stalker Portal' &&
      current.addedAt === manual.source.addedAt && (
        current === manual.source ||
        (manual.source.status === 'saved' && current.status === 'importing' && current.channels === manual.source.channels) ||
        (manual.source.status === 'importing' && current.op === manual.source.op && current.status === 'parsed')
      )
    if (manual ? !continuing || !playing : token && (!playing || routeOwner?.() !== playing)) {
      handledTuneRouteRef.current = route
      pendingOwnedTuneRef.current = null
      return
    }
    if (pendingOwnedTuneRef.current?.route !== route) pendingOwnedTuneRef.current = null
    if (!route) {
      handledTuneRouteRef.current = null
      return
    }
    if (handledTuneRouteRef.current === route) return
    if (!playing) {
      // An already observed exact owner disappeared (or is now restricted).
      if (pendingOwnedTuneRef.current?.route === route) {
        pendingOwnedTuneRef.current = null
        handledTuneRouteRef.current = route
      }
      return
    }
    if (manualTuneTargetRef.current === playing.id) {
      manualTuneTargetRef.current = null
      handledTuneRouteRef.current = route
      return
    }
    manualTuneTargetRef.current = null
    if (!pendingOwnedTuneRef.current && activeStream?.ref === channelRef(playing.id) && pipMode !== 'hidden') {
      handledTuneRouteRef.current = route
      return
    }
    const result = startDockedChannel(playing, false, pendingOwnedTuneRef.current ?? undefined,
      continuing ? undefined : routeOwner)
    if (result.state === 'waiting') {
      pendingOwnedTuneRef.current = { route, identity: result.identity, publication: result.publication,
        manual: manual && { token: manual.token, actor: manual.actor, source: result.source } }
      return
    }
    pendingOwnedTuneRef.current = null
    handledTuneRouteRef.current = route
  }, [playing, params, selectionActor, activeStream?.ref, pipMode, startDockedChannel, stalkerPublicationRevision])

  const tune = (c: Channel, announce = true) => {
    const current = store.captureChannelTune({ id: c.id, sourceId: c.sourceId })()
    if (!current || current !== c) return
    if (store.getStreamFailure(c.id)) {
      store.clearStreamFailure(c.id)
    }
    if (playing && playing.id !== c.id) {
      prevChannelRef.current = playing
    }
    // The decoder updates immediately; BrowserRouter can still be rendering the outgoing URL.
    // Only the route effect may mark a route as observed.
    const next = new URLSearchParams(params)
    next.set('channel', c.id)
    const token = issueChannelTuneRoute(store.captureChannelTune({ id: c.id, sourceId: c.sourceId }))
    next.set('channelTuneToken', token)
    setParams(next, { replace: true })
    setSelection(null)
    const result = startDockedChannel(c, announce, undefined, readChannelTuneRoute(token))
    pendingOwnedTuneRef.current = result.state === 'waiting' ? {
      route: c.id, identity: result.identity, publication: result.publication,
      manual: { token, actor: store.sourceEditOwner, source: result.source, outgoing: params },
    } : null
    manualTuneTargetRef.current = result.state === 'waiting' || playing?.id === c.id ? null : c.id
    if (result.state === 'waiting' && handledTuneRouteRef.current === c.id) handledTuneRouteRef.current = null
    store.recordView(channelRef(c.id))
    if (announce && result.state === 'started') {
      toast(`Switched to ${c.number} ${c.name}`, { dedupeKey: 'live-channel-switch' })
      playChannelSwitchSound()
    }
  }
  const step = (dir: number) => {
    const list = visible.length ? visible : channels
    const activeId = playing?.id ?? (activeStream?.channel?.id)
    const i = list.findIndex((c) => c.id === activeId)
    const c = list[(i + dir + list.length) % list.length]
    if (c) tune(c)
  }
  const setGroup = (g: string) => {
    if (g !== group && view === 'guide') {
      if (scroller.current) scroller.current.scrollTop = 0
      setScrollState((prev) => prev.top === 0 ? prev : { ...prev, top: 0 })
    }
    const next = new URLSearchParams(params)
    next.delete('tab')
    if (g === 'All') next.delete('group')
    else next.set('group', g)
    setParams(next, { replace: true })
  }

  // Channel up/down and previous channel from anywhere on the page.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || document.querySelector('dialog[open]')) return
      if (catchupModalOpen && !(e.altKey && e.key.toLowerCase() === 'u')) return
      if (contextChannel && getTopOverlay()?.closest('[data-input-scope="live-guide-channel-context"]')) return
      // Categories is a custom dialog, so the native dialog selector above cannot see it.
      if (categoryDrawerOpen && getTopOverlay()?.dataset.inputScope === 'live-guide-categories' &&
          !(e.altKey && e.key.toLowerCase() === 'c')) return
      if (e.key === 'PageUp') { e.preventDefault(); step(-1) }
      if (e.key === 'PageDown') { e.preventDefault(); step(1) }
      if ((e.key === 'p' || e.key === 'P' || (e.altKey && e.key === 'ArrowLeft')) && prevChannelRef.current) {
        e.preventDefault()
        tune(prevChannelRef.current)
      }
      if (e.altKey && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault()
        setCategoryDrawerOpen((prev) => !prev)
      }
      if (isLiveMosaicEnabled && e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault()
        setMosaicOpen((prev) => !prev)
      }
      if (e.altKey && (e.key === 'u' || e.key === 'U')) {
        e.preventDefault()
        setCatchupModalOpen((prev) => !prev)
      }
      if (/^[a-zA-Z]$/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey && !openMenu && !epgSearchOpen && !bouquetModalOpen && !categoryDrawerOpen && !mosaicOpen && !catchupModalOpen && !epgStatusOpen) {
        const letter = e.key.toUpperCase()
        const matchIdx = visible.findIndex((c) => cleanChannelTitle(c.name).toUpperCase().startsWith(letter))
        if (matchIdx >= 0) {
          const matchChan = visible[matchIdx]
          if (matchChan) {
            if (view === 'guide' && scrollState.clientHeight > 0 && visible.length > 15) {
              const targetTop = Math.max(0, matchIdx * ROW_H[prefs.density] - (scrollState.clientHeight || 600) / 3)
              scroller.current?.scrollTo({ top: targetTop, behavior: uiScrollBehavior() })
              setFocusChannelId(matchChan.id)
            } else {
              if (matchIdx >= shownCount) {
                setPaged({ key: pageKey, count: Math.ceil((matchIdx + 1) / pageSize) * pageSize })
              }
              window.setTimeout(() => {
                const row = document.getElementById(`guide-row-${matchChan.id}`)
                row?.scrollIntoView({ block: 'center', behavior: uiScrollBehavior() })
              }, 40)
            }
            toast(`Jumped to '${letter}': ${matchChan.name}`, { dedupeKey: 'live-letter-jump' })
          }
        }
      }
    }
    const onRecallChannel = () => {
      if (prevChannelRef.current) {
        tune(prevChannelRef.current)
      }
    }
    const onChangeChannelCmd = (e: Event) => {
      const detail = (e as CustomEvent<{ payload?: { direction?: 'up' | 'down' } }>).detail
      const dir = detail?.payload?.direction
      if (dir === 'up') step(-1)
      else if (dir === 'down') step(1)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('kinora:recall-channel', onRecallChannel)
    window.addEventListener('kinora:command:changeChannel', onChangeChannelCmd)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('kinora:recall-channel', onRecallChannel)
      window.removeEventListener('kinora:command:changeChannel', onChangeChannelCmd)
    }
  })

  const dismissProgramme = () => {
    // Native dialog.close() also fires after Tune or a day step already changed the route.
    // That late event must not replace the newer URL with a snapshot from the old drawer.
    if (!selected) return
    const oldProgramme = params.get('programme')
    if (oldProgramme) dismissedProgrammeRef.current = oldProgramme
    pendingSelectionReturn.current = programmeOriginRef.current?.actor === selectionActor ? programmeOriginRef.current :
      { origin: null, programmeId: selected.id, channelId: selected.channelId, actor: selectionActor, day: dayStart, grid: false, scroll: null }
    programmeOriginRef.current = null
    localProgrammeSelectionRef.current = null
    setSelection(null)
    if (oldProgramme) {
      const next = new URLSearchParams(params)
      next.delete('programme')
      setParams(next, { replace: true })
    }
  }

  useEffect(() => {
    if (selected || !pendingSelectionReturn.current) return
    let focusFrame = 0
    const frame = window.requestAnimationFrame(() => {
      const pending = pendingSelectionReturn.current
      if (!pending || pending.actor !== selectionActor || pending.day !== dayStart || getTopOverlay()) {
        pendingSelectionReturn.current = null
        return
      }
      const guide = scroller.current
      const needsScroll = Boolean(pending.scroll && guide && (guide.scrollLeft !== pending.scroll.left || guide.scrollTop !== pending.scroll.top))
      if (needsScroll && pending.scroll && guide) {
        guide.scrollLeft = pending.scroll.left
        guide.scrollTop = pending.scroll.top
      }
      const restoreFocus = () => {
        if (pendingSelectionReturn.current !== pending || getTopOverlay()) return
        pendingSelectionReturn.current = null
        const channelRow = document.getElementById(`guide-row-${pending.channelId}`)
        const row = channelRow && scroller.current?.contains(channelRow) ? channelRow : null
        const validOrigin = pending.origin?.isConnected && pending.origin !== document.body && !pending.origin.closest('dialog, [hidden], [inert]')
          && (!pending.grid || (row?.contains(pending.origin) && pending.origin.dataset.pid === pending.programmeId))
        const cell = row && Array.from(row.querySelectorAll<HTMLElement>('button.prog[data-pid]'))
          .find(button => button.dataset.pid === pending.programmeId)
        const channel = row?.querySelector<HTMLElement>('.guide-channel-tune')
        const destination = (validOrigin ? pending.origin : null) ?? cell ?? channel ?? liveToolsTriggerRef.current
        destination?.focus({ preventScroll: true })
      }
      if (needsScroll) focusFrame = window.requestAnimationFrame(restoreFocus)
      else restoreFocus()
    })
    return () => { window.cancelAnimationFrame(frame); window.cancelAnimationFrame(focusFrame) }
  }, [selected, selectionActor, dayStart])

  const select = (p: Programme, preserveReturnFocus = false, listingDay = dayStart, gridOrigin?: HTMLButtonElement) => {
    const localChannel = projection ? notHiddenById.get(p.channelId) : undefined
    if (projection && !localChannel) return
    dismissedProgrammeRef.current = null
    if (!preserveReturnFocus) {
      const guide = scroller.current
      programmeOriginRef.current = { origin: gridOrigin ?? (document.activeElement as HTMLElement | null), programmeId: p.id, channelId: p.channelId, actor: selectionActor, day: dayStart, grid: Boolean(gridOrigin),
        scroll: gridOrigin && guide ? { left: guide.scrollLeft, top: guide.scrollTop } : null }
    }
    if (gridOrigin) {
      // This exact selection already owns the cell: do not recenter from its own URL echo.
      restoredChannelRef.current = `${dayStart}:${p.channelId}`
      restoredProgrammeRef.current = `${dayStart}:${p.channelId}:${p.id}`
      setPreviewPlacement(null)
    }
    localProgrammeSelectionRef.current = { actor: selectionActor, programmeId: p.id, channelId: p.channelId }
    setSelection({ programme: p, day: listingDay, stage: gridOrigin ? 'preview' : 'details', actor: selectionActor,
      ...(localChannel ? { localChannel } : {}) })
    setFocusId(p.id)
    setFocusChannelId(p.channelId)
    const next = new URLSearchParams(params)
    next.set('programme', p.id)
    next.set('focusChannel', p.channelId)
    setParams(next, { replace: true })
  }

  useLayoutEffect(() => {
    if (!programmePreview) return
    const origin = programmeOriginRef.current
    const dialog = programmeDialogRef.current
    const guide = scroller.current
    if (!dialog || !origin || origin.actor !== selectionActor) return
    const place = () => {
      if (!dialog.open) return
      const viewport = window.visualViewport
      const bounds = { left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        right: (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth),
        bottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) }
      const anchor = origin.origin?.isConnected && guide?.contains(origin.origin) && origin.origin.dataset.pid === origin.programmeId
        ? origin.origin.getBoundingClientRect() : null
      const naturalHeight = Math.max(dialog.getBoundingClientRect().height, dialog.scrollHeight,
        [...dialog.children].reduce((height, child) => height + (child as HTMLElement).scrollHeight, 2))
      const guideRect = guide?.getBoundingClientRect()
      const channelEdge = origin.origin?.closest('.guide-row')?.querySelector('.guide-channel-tune')?.getBoundingClientRect().right
      const clip = guideRect ? { left: Math.max(guideRect.left, channelEdge ?? guideRect.left), top: guideRect.top, right: guideRect.right, bottom: guideRect.bottom } : null
      const next = placeGuideProgrammePreview(bounds, anchor, clip, naturalHeight)
      setPreviewPlacement(previous => previous && previous.left === next.left && previous.top === next.top && previous.width === next.width && previous.maxHeight === next.maxHeight ? previous : next)
    }
    const frame = window.requestAnimationFrame(place)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(dialog)
    if (origin.origin?.isConnected) observer?.observe(origin.origin)
    guide?.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      guide?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [programmePreview, selectionActor, selected?.id])
  const programmePreviewStyle = programmePreview ? (previewPlacement ? {
    '--guide-preview-left': `${previewPlacement.left}px`, '--guide-preview-top': `${previewPlacement.top}px`,
    '--guide-preview-width': `${previewPlacement.width}px`, '--guide-preview-max-height': `${previewPlacement.maxHeight}px`,
  } as CSSProperties : { opacity: 0 }) : undefined

  // Use a conservative first window before the scroller is measured. Otherwise
  // the first commit builds a whole 100-row page, only to tear most of it down
  // synchronously when the Guide's existing layout measurement arrives.
  const isVirtualised = view === 'guide' && visible.length > 10
  const guideChannels = isVirtualised ? visible : shown
  const totalRowCount = guideChannels.length
  const provisionalHeight = typeof window === 'undefined' ? 768 : window.innerHeight || 768
  const measuredHeight = scrollState.clientHeight
  const visibleRowCount = isVirtualised ? Math.ceil((measuredHeight || provisionalHeight) / rowH) : totalRowCount
  // A shorter source/category can arrive before the browser clamps scrollTop.
  const firstVisibleRow = measuredHeight > 0
    ? Math.max(0, Math.min(Math.floor(scrollState.top / rowH), totalRowCount - 1)) : 0
  // Overscan rows are mounted but can be hidden behind the scrollport.
  // A tour should offer the first whole visible tune control, not one of
  // those rows or the partially clipped row above it.
  const tourChannelIndex = isVirtualised && measuredHeight > 0
    ? Math.max(0, Math.min(Math.ceil(scrollState.top / rowH), totalRowCount - 1)) : 0
  const rowBuffer = 8

  let startRowIdx = 0
  let endRowIdx = totalRowCount

  if (isVirtualised) {
    startRowIdx = Math.max(0, firstVisibleRow - rowBuffer)
    endRowIdx = Math.min(totalRowCount, startRowIdx + visibleRowCount + rowBuffer * 2)

    // Ensure focused channel's row is included in the rendered slice if nearby
    if (focusChannelId) {
      const fIdx = guideChannels.findIndex((c) => c.id === focusChannelId)
      if (fIdx >= 0 && Math.abs(fIdx - firstVisibleRow) <= visibleRowCount + rowBuffer * 2) {
        if (fIdx < startRowIdx) startRowIdx = Math.max(0, fIdx - 1)
        if (fIdx >= endRowIdx) endRowIdx = Math.min(totalRowCount, fIdx + 2)
      }
    }
  }

  const topPadHeight = isVirtualised ? startRowIdx * rowH : 0
  const bottomPadHeight = isVirtualised ? Math.max(0, (totalRowCount - endRowIdx) * rowH) : 0
  const renderedChannels = useMemo(
    () => (isVirtualised ? guideChannels.slice(startRowIdx, endRowIdx) : shown),
    [isVirtualised, guideChannels, startRowIdx, endRowIdx, shown],
  )
  const guideRequestStart = Math.floor(startRowIdx / GUIDE_PAGE) * GUIDE_PAGE
  const guideRequestEnd = isVirtualised
    ? Math.ceil(endRowIdx / GUIDE_PAGE) * GUIDE_PAGE
    : endRowIdx
  // Rows are logical stations, and the viewport may straddle two pages.
  // Query all raw owners in the rendered range, within the existing IPC limit.
  const guideRequestBatches = useMemo(() => guideMemberBatches(visible, guideRequestStart, guideRequestEnd, GUIDE_PAGE),
    [visible, guideRequestStart, guideRequestEnd])
  const listingsDay = view === 'channels' ? startOfDay(now) : dayStart
  const followingListingsDay = view === 'channels' ? addDays(listingsDay, 1) : dayEnd
  const selectionDay = selection?.day
  const retainGuideDays = store.retainGuideDays
  useLayoutEffect(() => retainGuideDays?.(selectionDay === undefined
    ? [listingsDay, followingListingsDay] : [listingsDay, followingListingsDay, selectionDay]),
  [retainGuideDays, listingsDay, followingListingsDay, selectionDay])
  useEffect(() => {
    let active = true
    const loadListings = () => {
      void runGuideBatches(guideRequestBatches, [listingsDay, followingListingsDay],
        requestGuideWindow, () => active)
    }
    const isTestEnv = typeof window !== 'undefined' && Boolean((window as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT)
    if (guideRequestStart === 0 || isTestEnv) {
      loadListings()
      return () => { active = false }
    }
    // Debounce guide fetches while actively scrolling so scroll frames stay smooth.
    const timer = window.setTimeout(loadListings, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [requestGuideWindow, listingsDay, followingListingsDay, guideRequestBatches, guideRequestStart])
  const countSummaryTitle = group === 'All'
    ? `Showing ${isVirtualised ? visible.length : shown.length} of ${visible.length} unique ${visible.length === 1 ? 'channel' : 'channels'}${store.totalRawTvEntries > channels.length ? ` (${store.totalRawTvEntries} TV entries before filtering/deduplication)` : ''}`
    : `Showing ${isVirtualised ? visible.length : shown.length} of ${visible.length} ${visible.length === 1 ? 'channel' : 'channels'} in ${group} (${presentationChannels.length} unique ${presentationChannels.length === 1 ? 'channel' : 'channels'} total)`

  const showMore = (
    !isVirtualised && more > 0 && (
      <button type="button" className="btn btn-secondary btn-small live-more" onClick={() => setPaged({ key: pageKey, count: shownCount + pageSize })}>
        Show {Math.min(pageSize, more)} more of {more} channels ({shown.length} of {visible.length} shown)
      </button>
    )
  )
  const [stalkerEpg,setStalkerEpg]=useState<Record<string,{key:string;programmes:Programme[]}>>({})
  const playingOwnedStalker=playing?.streamUrl?parseOwnedStalkerStreamUrl(playing.streamUrl):null
  const playingOwner=playingOwnedStalker?.role==='live'?playingOwnedStalker.ownerId:null
  const playingItem=playingOwnedStalker?.role==='live'?playingOwnedStalker.itemId:null
  const playingPublication=playingOwner&&playingOwnedStalker?.publication===currentOwnedStalkerPublication(playingOwner)?playingOwnedStalker.publication:null
  const playingId=playing?.id??null
  const hasMappedGuide=Boolean(playing&&store.schedule(playing,dayStart).length)
  useEffect(()=>{
    if(!playingId||!playingOwner||!playingItem||playingPublication===null||hasMappedGuide)return
    const key=JSON.stringify([playingOwner,playingItem,playingPublication,dayStart])
    let active=true
    void getOwnedStalkerEpg(playingOwner,playingItem,playingPublication).then(entries=>{
      if(!active||currentOwnedStalkerPublication(playingOwner)!==playingPublication)return
      const programmes=mapStalkerEpgToProgrammes(entries,playingId).filter(row=>row.start<addDays(dayStart,1)&&row.stop>dayStart)
      setStalkerEpg(previous=>({...previous,[playingId]:{key,programmes}}))
    },()=>{})
    return()=>{active=false}
  },[playingId,playingOwner,playingItem,playingPublication,dayStart,hasMappedGuide])

  const renderedRows = useMemo(() => {
    // Card mode requests the same guide batches but renders current/next point
    // lookups below. It never needs to project every complete Guide row.
    if (view !== 'guide') return []
    return renderedChannels.map((c) => {
      const base = schedule(c, dayStart)
      const owned=c.streamUrl?parseOwnedStalkerStreamUrl(c.streamUrl):null
      const publication=owned?.role==='live'&&owned.publication===currentOwnedStalkerPublication(owned.ownerId)?owned.publication:null
      const key=owned&&publication!==null?JSON.stringify([owned.ownerId,owned.itemId,publication,dayStart]):null
      const fallback=stalkerEpg[c.id]
      const list=base.length>0?base:key!==null&&fallback?.key===key?fallback.programmes:[]
      return {
        channel: c,
        programmes: filterKidSafeProgrammes(list, isKidsMode),
      }
    })
  }, [view, renderedChannels, schedule, dayStart, isKidsMode, stalkerEpg])

  // Roving focus across the grid: arrows move between programmes, like a remote.
  const effectiveFocus = useMemo(() => {
    if (focusId) {
      const inRendered = renderedRows.some((r) => r.programmes.some((p) => p.id === focusId))
      if (inRendered) return focusId
    }
    const playingRow = renderedRows.find((r) => r.channel.id === playing?.id)
    const anchorRow = playingRow ?? renderedRows[0]
    if (!anchorRow) return null
    const prog = anchorRow.programmes.find((p) => p.start <= Math.max(now, dayStart) && Math.max(now, dayStart) < p.stop)
    return prog?.id ?? anchorRow.programmes[0]?.id ?? null
  }, [focusId, renderedRows, playing?.id, now, dayStart])

  const pendingProgrammeFocus = useRef<{ id: string; origin: HTMLElement; source: InputSourceKind } | null>(null)
  const moveProgrammeFocus = (key: string, origin: HTMLElement, source: InputSourceKind): boolean => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return false
    const activeId = origin.dataset.pid
    if (!activeId || !scroller.current?.contains(origin) || getTopOverlay()) return false
    const row = renderedRows.find((item) => item.programmes.some((p) => p.id === activeId))
    if (!row) return false
    const i = row.programmes.findIndex((p) => p.id === activeId)
    const current = row.programmes[i]
    if (!current) return false
    let target: Programme | undefined
    if (key === 'ArrowLeft') target = row.programmes[i - 1]
    if (key === 'ArrowRight') target = row.programmes[i + 1]
    if (key === 'Home') target = row.programmes[0]
    if (key === 'End') target = row.programmes[row.programmes.length - 1]
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const channelIdx = guideChannels.findIndex((c) => c.id === row.channel.id)
      if (channelIdx < 0) return false
      const nextIndex = channelIdx + (key === 'ArrowUp' ? -1 : 1)
      const nextChannel = guideChannels[nextIndex]
      if (nextChannel) {
        const programmes = filterKidSafeProgrammes(store.schedule(nextChannel, dayStart), isKidsMode)
        const anchor = Math.max(current.start, dayStart) + MIN
        target = programmes.find((p) => p.start <= anchor && anchor < p.stop) ?? programmes[0]
        if (target && isVirtualised) {
          const targetTop = nextIndex * rowH
          if (targetTop < scrollState.top || targetTop > scrollState.top + scrollState.clientHeight - rowH) {
            scroller.current?.scrollTo({ top: Math.max(0, targetTop - scrollState.clientHeight / 2 + rowH / 2), behavior: 'auto' })
          }
        }
      }
    }
    if (!target) return false
    if (target.id === activeId) return true
    pendingProgrammeFocus.current = { id: target.id, origin, source }
    setFocusId(target.id)
    setFocusChannelId(target.channelId)
    // A jump can land outside the currently mounted horizontal window.
    if (!scroller.current.querySelector(`[data-pid="${CSS.escape(target.id)}"]`)) {
      scrollToTime(Math.max(target.start, dayStart), false)
    }
    return true
  }

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || !(event.target instanceof HTMLElement)) return
    const origin = event.target.closest<HTMLElement>('button.prog[data-pid]')
    if (origin && moveProgrammeFocus(event.key, origin, 'keyboard')) event.preventDefault()
  }

  useEffect(() => {
    const directions = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' } as const
    const onDirection = (event: Event) => {
      if (event.defaultPrevented) return
      const detail = (event as CustomEvent<{ action?: keyof typeof directions; source?: InputSourceKind }>).detail
      if (!detail?.action || !(detail.source === 'remote' || detail.source === 'gamepad')) return
      const key = directions[detail.action]
      const active = document.activeElement
      if (!key || !(active instanceof HTMLElement) || !active.matches('button.prog[data-pid]')) return
      const source = getLastInputSource() === detail.source ? detail.source : 'keyboard'
      if (moveProgrammeFocus(key, active, source)) event.preventDefault()
    }
    window.addEventListener('kinora:input-action', onDirection)
    return () => window.removeEventListener('kinora:input-action', onDirection)
  })

  useLayoutEffect(() => {
    const pending = pendingProgrammeFocus.current
    if (!pending) return
    const active = document.activeElement
    if (getTopOverlay() || (active !== pending.origin && (active !== document.body || pending.origin.isConnected))) {
      pendingProgrammeFocus.current = null
      return
    }
    const destination = scroller.current?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(pending.id)}"]`)
    if (!destination) return
    pendingProgrammeFocus.current = null
    focusAndReveal(destination, true, pending.source)
  })

  const gridHasFocusRef = useRef(false)
  useEffect(() => {
    if (!gridHasFocusRef.current || pendingProgrammeFocus.current) return
    const inGrid = scroller.current?.contains(document.activeElement)
    if (inGrid) return

    // Active element was unmounted or focus was lost during virtual row recycling
    let targetEl: HTMLElement | null = null
    if (focusId) {
      targetEl = scroller.current?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(focusId)}"]`) ?? null
    }
    if (!targetEl && focusChannelId) {
      const row = document.getElementById(`guide-row-${focusChannelId}`)
      if (row && scroller.current?.contains(row)) {
        targetEl = row.querySelector<HTMLElement>('.prog, .guide-channel-tune')
      }
    }
    if (!targetEl) {
      targetEl = scroller.current?.querySelector<HTMLElement>('.guide-row .prog, .guide-row .guide-channel-tune') ?? null
    }
    if (targetEl) {
      targetEl.focus({ preventScroll: true })
    }
  }, [focusId, focusChannelId, renderedRows])

  const minorTickInterval = [5, 10, 15, 30, 60, 120, 180, 360].find((minutes) => minutes * ppm >= 36) ?? 360
  const tickInterval = [30, 60, 120, 180, 360].find((minutes) => minutes * ppm >= 108) ?? 360
  const ticks = Array.from({ length: Math.ceil(dayMinutes / minorTickInterval) + 1 }, (_, i) => Math.min(dayEnd, dayStart + i * minorTickInterval * MIN))
  const innerW = colW + x(dayEnd)
  const showNow = dayOffset === 0
  const maxScroll = Math.max(0, innerW - scrollState.clientWidth)
  const visibleTrackLeft = scrollState.left
  const visibleTrackRight = scrollState.left + scrollState.clientWidth - colW
  const overviewValue = maxScroll > 0 ? visibleTrackLeft >= maxScroll - 1 ? 1000 : Math.max(0, visibleTrackLeft / maxScroll * 1000) : 0
  const moveOverview = (left: number) => {
    const owner = scroller.current
    const receipt = guideFrames.forOwner(owner)
    if (!owner || !receipt || receipt.apply !== applyGuideFrame) return
    const boundary = Math.max(0, owner.scrollWidth - owner.clientWidth)
    const target = Math.max(0, Math.min(boundary, left))
    guideFrames.scroll(receipt, { left: target, behavior: 'auto' }, 'jump')
  }
  const visibleDayMinutes = Math.max(0, (scrollState.clientWidth - colW) / ppm)
  const overviewReadout = `${gridClock(dayStart + (visibleTrackLeft / ppm) * MIN)} to ${gridClock(visibleTrackLeft >= maxScroll - 1 ? dayEnd : Math.min(dayEnd, dayStart + (visibleTrackRight / ppm) * MIN))}`
  const overviewWindowWidth = Math.min(100, (visibleDayMinutes / dayMinutes) * 100)
  const overviewWindowLeft = Math.min(100 - overviewWindowWidth, (visibleTrackLeft / ppm / dayMinutes) * 100)
  const nowDayPosition = Math.max(0, Math.min(100, ((now - dayStart) / (dayEnd - dayStart)) * 100))
  const overviewTicks = [0, 6, 12, 18, 24].map((hour) => ({
    hour,
    label: gridClock(localTimeOnDay(dayStart, hour)),
    position: ((localTimeOnDay(dayStart, hour) - dayStart) / (dayEnd - dayStart)) * 100,
  }))
  const railGroups = [...new Set(['All', 'Favourites', ...(group !== 'All' && group !== 'Favourites' ? [group] : [])])]

  // Horizontal time-window for 2D programme virtualisation: +/- 3 hours (180 min) of visible scroll range
  const horizontalOverscanPx = Math.max(Math.round(scrollState.clientWidth || 1200), Math.round(3 * 60 * ppm))
  const minProgX = isVirtualised ? Math.max(0, scrollState.left - horizontalOverscanPx) : 0
  const maxProgX = isVirtualised ? scrollState.left + (scrollState.clientWidth || 1200) + horizontalOverscanPx : Number.POSITIVE_INFINITY

  const selectedChannel = selected ? (projection ? notHiddenById.get(selected.channelId) : findChannel(selected.channelId)) : undefined
  const selectionReadiness = selection && selectedChannel ? store.guideWindowReadiness(selection.day, selectedChannel) : 'unavailable'
  const confirmedProgramme = selection && selectedChannel && selectionReadiness === 'ready'
    ? store.schedule(selectedChannel, selection.day).find(programme => programme.id === selection.programme.id &&
      (!projection || (programme.channelId === selection.programme.channelId &&
        programme.start === selection.programme.start && programme.stop === selection.programme.stop)))
    : undefined
  const retiredSelection = Boolean(selection && matchingSelection &&
    (!currentSelectionOwner || (projection && selectionReadiness === 'ready' && !confirmedProgramme)))
  useLayoutEffect(() => {
    if (!retiredSelection || !selection) return
    // Do not leave a stale read-only fallback open or let a URL echo reacquire
    // an old logical-channel selection. Never change the active tune route.
    dismissedProgrammeRef.current = selection.programme.id
    programmeOriginRef.current = null
    localProgrammeSelectionRef.current = null
    pendingSelectionReturn.current = null
    setSelection(null)
    const next = new URLSearchParams(params)
    next.delete('programme')
    setParams(next, { replace: true })
  }, [retiredSelection, selection, params, setParams])
  // A retry may restore the regular pane without closing the parent modal.
  useLayoutEffect(() => {
    if (!selected) return
    const dialog = programmeDialogRef.current
    const focused = document.activeElement
    if (dialog?.open && (focused === dialog || !dialog.contains(focused))) {
      dialog.querySelector<HTMLElement>('.panel-title')?.focus({ preventScroll: true })
    }
  }, [selected?.id, confirmedProgramme?.id, confirmedProgramme?.artworkOrigin?.publication, programmePreview])

  const panel = !retiredSelection && selected && selection && (confirmedProgramme ? (
    <ProgrammePanel
      programme={confirmedProgramme}
      channel={selectedChannel}
      now={now}
      hasActiveStreamSession={activeStream?.ref === channelRef(confirmedProgramme.channelId)}
      isSelection
      compact={programmePreview}
      onMore={expandProgramme}
      onTune={(c) => { tune(c); setSelection(null) }}
      onClear={dismissProgramme}
      onSelect={(programme) => select(programme, true, startOfDay(programme.start))}
    />
  ) : (
    <ReadOnlyProgrammePanel
      key={selection.day + ':' + selection.programme.id}
      programme={selection.programme}
      readiness={selectionReadiness}
      compact={programmePreview}
      onMore={expandProgramme}
      onClear={dismissProgramme}
      now={now}
      timeFormat={prefs.timeFormat}
      onRetry={selectedChannel && selectionReadiness === 'failed'
        ? () => store.requestGuideWindow(selection.day, selectedChannel.memberIds ?? [selectedChannel.id], true)
        : undefined}
    />
  ))

  const activeFilterCount =
    (countryFilter !== 'All' ? 1 : 0) +
    (sourceFilter !== 'All' ? 1 : 0) +
    (sortMode !== 'default' ? 1 : 0) +
    (view === 'guide' && epgGenre !== 'All' ? 1 : 0)

  const clearAllFilters = () => {
    setCountryFilter('All')
    setSourceFilter('All')
    setSortMode('default')
    setEpgGenre('All')
  }

  const guideDateControls = (
    <div className="guide-overview-date">
      <span className="guide-overview-kicker">DAY</span>
      <button type="button" className="guide-overview-step" onClick={() => changeGuideDay(dayOffset - 1)} disabled={dayOffset <= -6} aria-label="Previous day"><Icon name="left" size={14} /></button>
      <DropdownSelect
        variant="ghost"
        className="date-select-dropdown"
        value={String(dayOffset)}
        onChange={(val) => changeGuideDay(Number(val))}
        ariaLabel="Guide day"
        options={Array.from({ length: GUIDE_DAYS + 6 }, (_, idx) => {
          const offset = idx - 6
          const formatted = new Date(addDays(startOfDay(now), offset)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
          const suffix = offset === 0 ? ' (Today)' : offset === -1 ? ' (Yesterday)' : offset === 1 ? ' (Tomorrow)' : ''
          return { value: String(offset), label: `${formatted}${suffix}` }
        })}
      />
      <button type="button" className="guide-overview-step" onClick={() => changeGuideDay(dayOffset + 1)} disabled={dayOffset === GUIDE_DAYS - 1} aria-label="Next day"><Icon name="right" size={14} /></button>
    </div>
  )
  const closeTimeMenu = (event?: { detail: number }) => {
    setOpenMenu(null)
    if (event?.detail === 0) timeTriggerRef.current?.focus({ preventScroll: true })
  }

  function wallHourLabel(hour: number) {
    if (prefs.timeFormat === '24h') return String(hour).padStart(2, '0') + ':00'
    return (hour % 12 || 12) + ':00 ' + (hour < 12 ? 'am' : 'pm')
  }
  const customJumpOptions = openMenu === 'time' && view === 'guide'
    ? Array.from({ length: 24 }, (_, hour) => hour).flatMap<{ value: string; label: string; instant: number | null }>((hour) => {
      const first = localTimeOnDay(dayStart, hour)
      const civil = new Date(first)
      if (civil.getHours() !== hour || civil.getMinutes() !== 0) {
        return [{ value: String(hour), label: wallHourLabel(hour), instant: null }]
      }
      if (guideFold && first >= guideFold.first && first < guideFold.transition) {
        const second = first + (guideFold.transition - guideFold.first)
        const laterCivil = new Date(second)
        if (second < dayEnd && second < guideFold.end && laterCivil.getHours() === hour && laterCivil.getMinutes() === 0) {
          return [
            { value: String(hour), label: gridClock(first), instant: first },
            { value: String(hour) + '-later', label: gridClock(second), instant: second },
          ]
        }
      }
      return [{ value: String(hour), label: wallHourLabel(hour), instant: first }]
    }) : []
  const customJumpInstant = customJumpOptions.find((option) => option.value === customJumpValue)?.instant ?? null
  const customHourExists = customJumpInstant !== null

  // Time jumps and zoom live beside search; date selection moves here when the overview is hidden.
  const guideActions = view === 'guide' && (
    <div className="guide-actions">
      {!prefs.guideShowOverview && <div className="guide-date-inline">{guideDateControls}</div>}
      <button type="button" className="now-btn" onClick={() => { setOpenMenu(null); jumpToNow() }} aria-label="Jump to current time">
        <Icon name="clock" size={14} />
        <span>Now</span>
      </button>

      <div
        className="live-popover-wrap"
        ref={timeMenuRef}
        data-guide-utility-owner={openMenu === 'time' ? 'time' : undefined}
        onBlurCapture={(event) => {
          const next = event.relatedTarget
          if (!(next instanceof Node) || !event.currentTarget.contains(next)) setOpenMenu(null)
        }}
      >
        <button
          type="button"
          ref={timeTriggerRef}
          className={`now-btn${openMenu === 'time' ? ' is-open' : ''}`}
          aria-expanded={openMenu === 'time'}
          aria-controls={openMenu === 'time' ? 'guide-time-controls' : undefined}
          aria-label="Time jump and timeline zoom"
          onClick={() => {
            setCustomJumpDraft(null)
            setOpenMenu((m) => (m === 'time' ? null : 'time'))
          }}
        >
          <Icon name="guide" size={14} />
          <span>Time</span>
          <Icon name="down" size={12} />
        </button>

        {openMenu === 'time' && (
          <div id="guide-time-controls" className="live-popover live-popover-left guide-time-popover material-surface"
            style={popoverStyle}
            data-side={popoverSide}
            data-material-surface="popover" role="region" aria-label="Timeline controls"
          >
            <div className="live-popover-section">
              <span className="live-popover-heading">Jump to time</span>
              <div className="live-popover-grid">
                <button
                  type="button"
                  className="live-popover-chip"
                  onClick={(event) => {
                    jumpToNow()
                    closeTimeMenu(event)
                  }}
                >
                  Now
                </button>
                <button
                  type="button"
                  className="live-popover-chip"
                  onClick={(event) => {
                    const target = now + 120 * MIN
                    const targetOffset = target < addDays(startOfDay(now), 1) ? 0 : 1
                    if (dayOffset === targetOffset) scrollToTime(target, true)
                    else changeGuideDay(targetOffset, target)
                    closeTimeMenu(event)
                  }}
                >
                  In 2 hours
                </button>
                <button
                  type="button"
                  className="live-popover-chip"
                  onClick={(event) => {
                    jumpToDayTime(dayOffset, primeTimeHour)
                    closeTimeMenu(event)
                  }}
                >
                  Prime Time ({gridClock(localTimeOnDay(dayStart, primeTimeHour))})
                </button>
                <button
                  type="button"
                  className="live-popover-chip"
                  onClick={(event) => {
                    jumpToDayTime(dayOffset, 23)
                    closeTimeMenu(event)
                  }}
                >
                  Late Night ({gridClock(localTimeOnDay(dayStart, 23))})
                </button>
                <button
                  type="button"
                  className="live-popover-chip live-popover-chip-wide"
                  onClick={(event) => {
                    jumpToDayTime(1, primeTimeHour)
                    closeTimeMenu(event)
                  }}
                >
                  Tomorrow Prime Time ({guideDetailClock(localTimeOnDay(addDays(startOfDay(now), 1), primeTimeHour), prefs.timeFormat)})
                </button>
              </div>
            </div>

            <div className="live-popover-section">
              <label className="live-popover-heading" htmlFor="custom-jump-hour">Custom hour</label>
              <div className="live-popover-row">
                <select
                  id="custom-jump-hour"
                  className="live-filter-select"
                  value={customJumpValue}
                  aria-describedby={!customHourExists ? 'guide-jump-unavailable' : undefined}
                  onChange={(e) => setCustomJumpDraft({ profileId, day: dayStart, value: e.target.value })}
                >
                  {customJumpOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary btn-small live-popover-jump"
                  disabled={!customHourExists}
                  onClick={(event) => {
                    if (customJumpInstant === null) return
                    const instant = customJumpInstant
                    scrollToTime(instant, true)
                    closeTimeMenu(event)
                    toast(`Jumped to ${gridClock(instant)}`)
                  }}
                >
                  Jump
                </button>
              </div>
              {!customHourExists && <p className="faint" role="status" id="guide-jump-unavailable">This local hour is skipped by a clock change. Choose another hour.</p>}
            </div>

            <div className="live-popover-section">
              <span className="live-popover-heading">Timeline window</span>
              <div className="live-zoom-seg" role="group" aria-label="Hours visible">
                {GUIDE_ZOOM_OPTIONS.map((hrs) => (
                  <button
                    key={hrs}
                    type="button"
                    className={`live-zoom-seg-btn${prefs.guideZoom === hrs ? ' is-active' : ''}`}
                    aria-pressed={prefs.guideZoom === hrs}
                    onClick={() => store.setPref('guideZoom', hrs)}
                  >
                    {hrs}h
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )

  const noPlaylistChannels = channelMode === 'none' ? (
    <div className="live-empty-guide-stage" aria-label="No channels connected">
      <StateBlock
        icon="sources"
        title="No channels yet"
        action={(
          <div className="live-empty-actions">
            <Link to="/setup" className="btn btn-primary">
              <Icon name="cog" size={16} />
              Set up Kinora
            </Link>
            <Link to="/sources/add" className="btn btn-secondary">
              <Icon name="plus" size={16} />
              Add M3U Playlist
            </Link>
            <Link to="/sources?tab=discovery" className="btn btn-ghost">
              <Icon name="search" size={16} />
              Browse Public Discovery
            </Link>
          </div>
        )}
      >
        Kinora plays the television sources you supply. Add an M3U playlist you are allowed to use, your own tuner lineup, or an XMLTV guide feed.
      </StateBlock>
      <div className="live-empty-specs-grid">
        <div className="live-spec-card">
          <Icon name="tv" size={20} />
          <strong>M3U & M3U8 Lineups</strong>
          <span className="faint">Standard IPTV channel playlists with #EXTINF metadata and category tagging.</span>
        </div>
        <div className="live-spec-card">
          <Icon name="calendar" size={20} />
          <strong>XMLTV Programme Guides</strong>
          <span className="faint">Electronic programme guides in raw XML or compressed .xml.gz formats matched automatically.</span>
        </div>
        <div className="live-spec-card">
          <Icon name="shield" size={20} />
          <strong>Local-Only Streaming Privacy</strong>
          <span className="faint">Zero tracking or remote telemetry. Tuner proxying and playback verification run strictly on this machine.</span>
        </div>
      </div>
    </div>
  ) : (
    <div className="live-empty-guide-stage">
      <StateBlock
        icon="sources"
        title="No channels to show yet"
        action={(
          <div className="live-empty-actions">
            <Link to="/sources" className="btn btn-primary">Open Sources</Link>
            <Link to="/sources/add" className="btn btn-secondary">Add Another Source</Link>
          </div>
        )}
      >
        {store.playlists.some((s) => s.status === 'importing')
          ? 'A playlist is currently being imported in the background.'
          : 'None of your imported playlists has produced any channels. Open Sources to see diagnostic status, refresh a source, or verify stream URLs.'}
      </StateBlock>
    </div>
  )

  const visibleFavouritesExist = (categoryCounts.get('Favourites') ?? 0) > 0
  const emptyGroupView = store.libraryAccess === 'unavailable' && ['Favourites', 'Reminders'].includes(group) ? (
    <StateBlock icon="warning" title="Saved channel activity unavailable" action={<button type="button" className="btn btn-ghost" onClick={() => setGroup('All')}>Show all channels</button>}>
      Retry library access before viewing or changing saved channels and reminders.
    </StateBlock>
  ) : group === 'Favourites' ? (
    <StateBlock icon="heart"
      title={visibleFavouritesExist ? 'No favourites match these filters' : hasStoredFavourites ? 'Saved favourite channels unavailable' : 'No favourite channels set yet'}
      action={<button type="button" className="btn btn-ghost" onClick={() => setGroup('All')}>Show all channels</button>}>
      {visibleFavouritesExist ? 'Clear a search or filter to see these channels.' : hasStoredFavourites
        ? 'Your choices are still saved, but none are in this profile’s visible lineup.'
        : notHidden.length > 0 ? 'Choose Edit favourites to add channels without starting playback.'
          : 'No channels are available to favourite in this profile.'}
    </StateBlock>
  ) : group === 'Catch-up' ? (
    <StateBlock icon="rotateCw" title="No catch-up channels found" action={<button type="button" className="btn btn-ghost" onClick={() => setGroup('All')}>Show all channels</button>}>
      None of your active channels currently report catch-up or archive support.
    </StateBlock>
  ) : group === 'Reminders' ? (
    <StateBlock icon="bell"
      title={!hasReminders ? 'No programme reminders set' : !hasRemindersOnSelectedDay ? 'No programme reminders for this day' :
        reminderChannelIds.size === 0 ? 'Saved reminder channels unavailable' : 'No reminders match these filters'}
      action={<button type="button" className="btn btn-ghost" onClick={() => setGroup('All')}>Show all channels</button>}
    >
      {!hasReminders ? 'Choose Remind me on an upcoming programme in the guide.' :
        !hasRemindersOnSelectedDay ? 'Saved reminders are available on their scheduled days.' :
        reminderChannelIds.size === 0 ? 'Your reminders are still saved, but their channels are not in this profile\'s visible lineup.' :
        'Clear the search or channel filters to see the reminders for this day.'}
    </StateBlock>
  ) : filterQuery.trim() ? (
    <StateBlock icon="search" title="No matching channels" action={<button type="button" className="btn btn-ghost" onClick={() => setFilterQuery('')}>Clear search</button>}>
      {`No channels or current programmes matched "${filterQuery}".`}
    </StateBlock>
  ) : (
    <StateBlock icon="folder" title={`No channels in ${group}`} action={<button type="button" className="btn btn-ghost" onClick={() => setGroup('All')}>Show all channels</button>}>
      Try selecting another category or check your imported playlists.
    </StateBlock>
  )

  // Saved choices retain their explanation if every source is disconnected.
  const hasSavedUnavailableGroup = (group === 'Reminders' && hasReminders) || (group === 'Favourites' && hasStoredFavourites)
  const emptyView = channels.length === 0 && !hasSavedUnavailableGroup ? noPlaylistChannels : emptyGroupView

  if (isPlayingBlocked) {
    return (
      <>
        <PageHeader title="Live TV" />
        <div className="page live" style={{ display: 'grid', placeItems: 'center', minHeight: '60vh', padding: '24px' }}>
          <div className="state">
            <div style={{ display: 'grid', placeItems: 'center', marginBottom: '16px', color: 'var(--accent)' }}>
              <Icon name="lock" size={48} />
            </div>
            <h2 className="title-m" style={{ marginBottom: '8px' }}>Restricted in Kids Mode</h2>
            <p>
              This channel is restricted and unavailable in Kids Mode.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: '16px' }}
              onClick={() => {
                const next = new URLSearchParams(params)
                next.delete('channel')
                setParams(next)
              }}
            >
              Back to Channels
            </button>
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={<span className="live-page-title"><span>Live TV</span>{channelMode === 'demo' && <span className="live-sample-label" title="Fictional demonstration channels and schedules">Demo</span>}</span>}
        search={false}
      />
      <div className={`page live${view === 'guide' ? ' is-timetable' : ''}${reallyPlaying ? ' is-docked-playing' : ''}`}>
        <div className="live-utility-bar" ref={utilityBarRef}>
          <div className="live-utility-left" role="group" aria-label="Guide navigation">
            {guideActions}
          </div>

          <div className="live-utility-right" role="group" aria-label="Find and filter channels">
            {returnId && playing && (
              <Link className="btn btn-secondary btn-small" to={`/watch/${encodeURIComponent(channelRef(playing.id))}`}
                state={{ returnToActiveChannel: returnId }}
                onClick={(event) => { if (currentChannelReturn(channelRef(playing.id), playing) !== returnId) event.preventDefault() }}>
                <Icon name="play" size={14} /> Return to Player
              </Link>
            )}
            <div className="live-search-box">
              <Icon name="search" size={15} />
              <input
                type="search"
                placeholder="Filter channels or on air..."
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                aria-label="Filter channels or programmes"
                data-tour="live-filter"
              />
              {filterQuery && (
                <button type="button" className="icon-btn" onClick={() => setFilterQuery('')} aria-label="Clear filter">
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>

            <div className="live-popover-wrap" ref={filterMenuRef} data-guide-utility-owner={openMenu === 'filters' ? 'filters' : undefined} data-preserve-route-focus={openMenu === 'filters' ? true : undefined}>
              <button
                type="button"
                ref={filterTriggerRef}
                className={`now-btn live-toolbar-extra${openMenu === 'filters' ? ' is-open' : ''}${activeFilterCount > 0 ? ' has-active' : ''}`}
                aria-expanded={openMenu === 'filters'}
                aria-controls={openMenu === 'filters' ? 'guide-filter-controls' : undefined}
                aria-label="Open channel filters"
                onClick={(event) => toggleSidebarPopover('filters', event)}
              >
                <Icon name="filter" size={14} />
                <span className="live-toolbar-extra-label">Filters</span>
                {activeFilterCount > 0 && <span className="live-filter-badge tnum">{activeFilterCount}</span>}
                <Icon name="down" size={12} />
              </button>

              {openMenu === 'filters' && (
                <div id="guide-filter-controls" className="live-popover guide-side-popover guide-filters-popover material-surface"
                  data-side={popoverSide} style={popoverStyle} data-material-surface="popover" role="region" aria-label="Channel and guide filters"
                  onBlurCapture={(event) => {
                    const next = event.relatedTarget
                    if (next instanceof Node && !filterMenuRef.current?.contains(next)) setOpenMenu((menu) => menu === 'filters' ? null : menu)
                  }}
                >
                  <p className="guide-popover-title">Channel filters</p>
                  {availableCountries.length > 1 && (
                    <div className="live-popover-section">
                      <span className="live-popover-heading">Country</span>
                      <select
                        className="live-filter-select"
                        value={countryFilter}
                        onChange={(e) => setCountryFilter(e.target.value)}
                        aria-label="Filter by country"
                      >
                        <option value="All">All countries ({availableCountries.length})</option>
                        {availableCountries.map((country) => (
                          <option key={country} value={country}>{country}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {availableSources.length > 1 && (
                    <div className="live-popover-section">
                      <span className="live-popover-heading">Provider</span>
                      <select
                        className="live-filter-select"
                        value={sourceFilter}
                        onChange={(e) => setSourceFilter(e.target.value)}
                        aria-label="Filter by provider"
                      >
                        <option value="All">All providers ({availableSources.length})</option>
                        {availableSources.map((src) => (
                          <option key={src.id} value={src.id}>{src.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="live-popover-section">
                    <span className="live-popover-heading">Sort order</span>
                    <select
                      className="live-filter-select"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as ChannelSortMode)}
                      aria-label="Sort channels"
                    >
                      <option value="default">{SORT_MODE_LABELS['default']}</option>
                      <option value="number">{SORT_MODE_LABELS['number']}</option>
                      <option value="name-asc">{SORT_MODE_LABELS['name-asc']}</option>
                      <option value="name-desc">{SORT_MODE_LABELS['name-desc']}</option>
                      <option value="favorites-first">{SORT_MODE_LABELS['favorites-first']}</option>
                    </select>
                  </div>

                  <div className="live-popover-section">
                    <span className="live-popover-heading">Category grouping</span>
                    <button
                      type="button"
                      className="btn btn-small btn-secondary live-popover-full-btn"
                      onClick={() => {
                        const next = groupingMode === 'canonical' ? 'provider' : 'canonical'
                        if (!userPreferences?.setLiveTvGroupingMode(next)) toast('Category grouping change could not be confirmed.')
                      }}
                      aria-label="Switch category grouping mode"
                    >
                      <Icon name="folder" size={14} />
                      <span>{groupingMode === 'canonical' ? 'Standard Categories' : 'Provider Groups'}</span>
                    </button>
                  </div>

                  {view === 'guide' && (
                    <div className="live-popover-section">
                      <span className="live-popover-heading">Highlight EPG genre</span>
                      <div className="live-genre-grid" role="group" aria-label="EPG genre filter">
                        {EPG_GENRES.map((g) => (
                          <button
                            key={g.name}
                            type="button"
                            className={`epg-genre-pill${epgGenre === g.name ? ' is-active' : ''}`}
                            onClick={() => setEpgGenre(g.name)}
                            aria-pressed={epgGenre === g.name}
                          >
                            {g.color && <span className="epg-genre-pill-dot" style={{ background: g.color }} aria-hidden="true" />}
                            <span>{g.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="guide-filter-footer">
                    <button
                      type="button"
                      className="live-menu-item"
                      onClick={() => {
                        filterTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                        setBouquetModalOpen(true)
                      }}
                      aria-label="Manage categories and bouquets"
                    >
                      <Icon name="edit" size={15} />
                      <span>Organize categories</span>
                    </button>

                    {activeFilterCount > 0 && (
                      <button type="button" className="btn btn-small btn-ghost" onClick={clearAllFilters}>
                        Reset filters
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div
              className="live-popover-wrap"
              ref={toolsMenuRef}
              onKeyDown={moveWithinTools}
              onBlurCapture={(event) => {
                const next = event.relatedTarget
                if (next instanceof Node && !event.currentTarget.contains(next)) setOpenMenu((menu) => menu === 'tools' ? null : menu)
              }}
              data-guide-utility-owner={openMenu === 'tools' ? 'tools' : undefined}
              data-preserve-route-focus={openMenu === 'tools' ? true : undefined}
            >
              <button
                type="button"
                className={`now-btn live-toolbar-extra${openMenu === 'tools' || manageMode ? ' is-open' : ''}`}
                aria-expanded={openMenu === 'tools'}
                aria-haspopup="menu"
                aria-controls={openMenu === 'tools' ? 'guide-tools-menu' : undefined}
                ref={liveToolsTriggerRef}
                aria-label="Live TV tools"
                onClick={(event) => toggleSidebarPopover('tools', event)}
              >
                <Icon name="adjustments" size={14} />
                <span className="live-toolbar-extra-label">Tools</span>
                <Icon name="down" size={12} />
              </button>

              {openMenu === 'tools' && (
                <div id="guide-tools-menu" className="live-popover guide-side-popover live-popover-menu material-surface"
                  data-side={popoverSide} style={popoverStyle} data-material-surface="menu" role="menu" aria-label="Live TV tools menu"
                >
                  <div className="guide-tool-group" role="group" aria-label="Find and watch">
                    <span className="live-popover-heading" aria-hidden="true">Find and watch</span>
                    {view === 'guide' && (
                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="live-menu-item"
                        onClick={() => {
                          liveToolsTriggerRef.current?.focus({ preventScroll: true })
                          setOpenMenu(null)
                          setEpgSearchOpen(true)
                        }}
                        aria-label="Search guide schedule"
                      >
                        <Icon name="search" size={15} />
                        <span>Find Show</span>
                      </button>
                    )}
                    <Link
                      role="menuitem"
                      tabIndex={-1}
                      className="live-menu-item"
                      to="/live/now-next"
                      state={{ returnTo: `/live?${params.toString()}` }}
                      onClick={() => {
                        liveToolsTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                      }}
                    >
                      <Icon name="clock" size={15} />
                      <span>Now &amp; Next listings</span>
                    </Link>
                    <Link
                      role="menuitem"
                      tabIndex={-1}
                      className="live-menu-item"
                      to="/live/whats-on"
                      state={{ returnTo: `/live?${params.toString()}` }}
                      onClick={() => {
                        liveToolsTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                      }}
                    >
                      <Icon name="calendar" size={15} />
                      <span>What's On</span>
                    </Link>
                    {isLiveMosaicEnabled && (
                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="live-menu-item"
                        onClick={() => {
                          liveToolsTriggerRef.current?.focus({ preventScroll: true })
                          setOpenMenu(null)
                          setMosaicOpen(true)
                        }}
                        aria-label="Open multi-screen mosaic"
                      >
                        <Icon name="grid" size={15} />
                        <span>Multi-Screen Mosaic</span>
                        <kbd>Alt+M</kbd>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="live-menu-item"
                      onClick={() => {
                        liveToolsTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                        setCatchupModalOpen(true)
                      }}
                      aria-label="Open Catch-up TV Hub"
                    >
                      <Icon name="history" size={15} />
                      <span>Catch-up Hub</span>
                      <kbd>Alt+U</kbd>
                    </button>
                  </div>
                  <div className="guide-tool-group" role="group" aria-label="Channels and listings">
                    <span className="live-popover-heading" aria-hidden="true">Channels and listings</span>
                    {isDeadStreamTrackerEnabled && channels.length > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="live-menu-item"
                        onClick={() => {
                          liveToolsTriggerRef.current?.focus({ preventScroll: true })
                          setOpenMenu(null)
                          setStreamCheckerOpen(true)
                        }}
                        aria-label="Check stream health"
                      >
                        <Icon name="activity" size={15} />
                        <span>Check Stream Health</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="live-menu-item"
                      onClick={() => {
                        liveToolsTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                        setEpgStatusOpen(true)
                      }}
                      aria-label="View EPG guide diagnostics and channel mapping"
                    >
                      <Icon name="info" size={15} />
                      <span>EPG Health</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className={`live-menu-item${manageMode ? ' is-active' : ''}`}
                      onClick={() => {
                        liveToolsTriggerRef.current?.focus({ preventScroll: true })
                        setOpenMenu(null)
                        setManageMode(!manageMode)
                        setSelectedChannels([])
                      }}
                    >
                      <Icon name="command" size={15} />
                      <span>{manageMode ? 'Done Managing Channels' : 'Manage Channels'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {manageMode && (
          <div className="live-manage-bar" role="toolbar" aria-label="Bulk channel actions">
            <input
              type="checkbox"
              className="live-bulk-check"
              checked={visibleSelectedChannels.length === shown.length && shown.length > 0}
              onChange={(e) => {
                if (e.target.checked) setSelectedChannels(shown.map((c) => c.id))
                else setSelectedChannels([])
              }}
              aria-label="Select all visible channels"
            />
            <span className="tnum">
              <strong>{visibleSelectedChannels.length}</strong> of {shown.length} selected
            </span>
            {visibleSelectedChannels.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  disabled={membership.unavailable || membership.isBatchPending('favourites') || visibleSelectedChannels.some(id => !favouriteWritable(id))}
                  title={visibleSelectedChannels.some(id => !favouriteWritable(id)) ? heldFavouriteLabel : undefined}
                  onClick={() => {
                    if (visibleSelectedChannels.some(id => !favouriteWritable(id) || !favouriteActionCurrent(id, favIdSet.has(id)))) return
                    const { confirmed } = membership.changeBatch('favourites', visibleSelectedChannels.map(channelRef), true)
                    const done = new Set(confirmed)
                    setSelectedChannels(current => current.filter(id => !done.has(channelRef(id))))
                  }}
                >
                  <Icon name="heart" size={14} />
                  Favourite
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  disabled={Boolean(projection)}
                  title={projection ? 'Bulk hiding combined local channels is unavailable until exact source membership can be confirmed.' : undefined}
                  onClick={() => {
                    if (projection) return
                    const done = new Set(visibleSelectedChannels.filter(id => userPreferences?.hideItem(channelRef(id))))
                    toast(done.size === visibleSelectedChannels.length ? `Hidden ${done.size} channels` : `Hidden ${done.size} of ${visibleSelectedChannels.length} channels. Remaining changes could not be confirmed.`)
                    setSelectedChannels(current => current.filter(id => !done.has(id)))
                  }}
                >
                  <Icon name="eyeOff" size={14} />
                  Hide
                </button>
              </>
            )}
          </div>
        )}

        <div className="live-category-rail">
            <div className="chips live-chips" role="group" aria-label="Channel category">
            <button
              type="button"
              className="chip-action-btn chip-category-drawer"
              onClick={() => setCategoryDrawerOpen(true)}
              title="Open Category Drawer (Alt+C)"
              aria-label="Open Category Drawer"
              aria-haspopup="dialog"
              aria-expanded={categoryDrawerOpen}
            >
              <Icon name="layoutSidebar" size={14} />
              <span>Categories</span>
            </button>
            {railGroups.map((g) => {
              const isBouquet = g.startsWith('bouquet:')
              const bId = isBouquet ? g.replace('bouquet:', '') : ''
              const bq = isBouquet ? bouquetConfig.bouquets.find((b) => b.id === bId) : null
              const iconName = isBouquet ? ((bq?.icon as any) || 'sparkles') : getCategoryIcon(g)
              const label = isBouquet ? (bq?.name || 'Bouquet') : g

              const chip = (
                <button
                  key={g}
                  type="button"
                  className={isBouquet ? 'chip chip-bouquet' : 'chip'}
                  title={label}
                  aria-pressed={group === g}
                  onClick={() => setGroup(g)}
                >
                  <Icon name={iconName} size={14} />
                  <span>{label}</span>
                </button>
              )
              if (g !== 'Favourites') return chip
              const canEdit = group === g && notHidden.length > 0 && !membership.unavailable
              return (
                <div key={g} className={canEdit ? 'live-favourites-cluster' : undefined}>
                  {chip}
                  {canEdit && (
                    <button type="button" ref={favouriteEditorTrigger} className="chip-action-btn live-favourites-trigger"
                      data-favourites-profile={favouriteEditorProfile} aria-haspopup="dialog" aria-label="Edit favourites"
                      onClick={() => setFavouriteEditorActor(favouriteEditorProfile)}>
                      <Icon name="edit" size={14} />
                      <span>Edit</span>
                    </button>
                  )}
                </div>
              )
            })}
            </div>
        </div>

        {view === 'guide' && prefs.guideShowOverview && (
          <div className="guide-overview" role="group" aria-label="Full-day guide navigation">
            {guideDateControls}
            <div className="guide-overview-navigator">
              <div className="guide-overview-scale" aria-hidden="true">
                {overviewTicks.map((tick) => <span key={tick.hour} className={`guide-overview-tick${tick.hour === 0 ? ' is-first' : tick.hour === 24 ? ' is-last' : ''}`} style={{ left: `${tick.position}%` }}>{tick.label}</span>)}
              </div>
              <div className="guide-overview-track">
                {showNow && <span className="guide-overview-current" data-edge={nowDayPosition <= 0 ? 'start' : nowDayPosition >= 100 ? 'end' : undefined} style={{ left: `${nowDayPosition}%` }} aria-hidden="true" />}
                <span ref={overviewWindowRef} className="guide-overview-window" style={{ left: `${overviewWindowLeft}%`, width: `${overviewWindowWidth}%` }} aria-hidden="true" />
              <input
                ref={overviewRangeRef}
                type="range"
                min="0"
                max="1000"
                step="any"
                disabled={maxScroll <= 0}
                value={overviewValue}
                aria-label="Move through the full day"
                aria-valuetext={overviewReadout}
                onChange={(event) => {
                  const boundary = scroller.current ? Math.max(0, scroller.current.scrollWidth - scroller.current.clientWidth) : maxScroll
                  moveOverview(Number(event.currentTarget.value) / 1000 * boundary)
                }}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey) return
                  const from = scrollLeftRef.current
                  let target: number
                  switch (event.key) {
                    case 'Home': target = 0; break
                    case 'End': target = Number.POSITIVE_INFINITY; break
                    case 'PageUp': target = from + 60 * ppm; break
                    case 'PageDown': target = from - 60 * ppm; break
                    case 'ArrowLeft':
                    case 'ArrowDown': target = from - 15 * ppm; break
                    case 'ArrowRight':
                    case 'ArrowUp': target = from + 15 * ppm; break
                    default: return
                  }
                  event.preventDefault()
                  event.stopPropagation()
                  moveOverview(target)
                }}
              />
              </div>
            </div>
            <div className="guide-overview-readout">
              <span className="guide-overview-kicker">SHOWING</span>
              <strong ref={overviewReadoutRef} className="tnum">{overviewReadout}</strong>
              <span className="guide-overview-zone">{guideTimeZone}</span>
            </div>
          </div>
        )}

        {view === 'channels' ? (
          <>
            {visible.length === 0 ? emptyView : (
              <>
                <div className="grid-cards">
                  {shown.map((c, index) => {
                    const current = store.programmeAt(c, now)
                    const upcoming = store.nextProgramme(c, now)
                    const nowConfirmed = store.guideWindowReadiness(listingsDay, c) === 'ready'
                    // The next item can belong to tomorrow, whose Guide receipt is separate.
                    const nextConfirmed = upcoming && store.guideWindowReadiness(startOfDay(upcoming.start), c) === 'ready'
                    return <ChannelCard key={c.id} dataTour={index === 0 ? 'live-channel' : undefined} channel={c} now={current} nowConfirmed={nowConfirmed} next={nextConfirmed ? upcoming : undefined} to={`/live?channel=${c.id}`} format={prefs.timeFormat} selected={reallyPlaying && (c.id === playing?.id || activeStream?.ref === channelRef(c.id))} at={now} />
                  })}
                </div>
                {showMore}
              </>
            )}
          </>
        ) : visible.length === 0 ? (
          emptyView
        ) : (
          <section className="guide" aria-label="TV guide">
            {channelMode !== 'demo' && store.guides.length === 0 && (
              <div className="live-no-guide-banner" role="status">
                <div className="live-no-guide-info">
                  <Icon name="info" size={16} />
                  <span><strong>No programme guide connected.</strong> Channels are available, but listings require an XMLTV guide.</span>
                </div>
                <Link to="/sources" className="btn btn-secondary btn-small">
                  <Icon name="plus" size={14} />
                  <span>Add XMLTV Guide</span>
                </Link>
              </div>
            )}
            <div
              className="guide-scroll"
              data-virtualized={isVirtualised ? 'true' : undefined}
              ref={scroller}
              onScroll={onGridScroll}
              onFocusCapture={() => { gridHasFocusRef.current = true; setGuideFocused(true) }}
              onBlurCapture={(e) => {
                if (!e.relatedTarget || !scroller.current?.contains(e.relatedTarget as Node)) {
                  gridHasFocusRef.current = false
                  setGuideFocused(false)
                }
              }}
              style={{
                ['--col-w' as string]: `${colW}px`,
                ['--row-h' as string]: `${ROW_H[prefs.density]}px`,
                ['--guide-track-w' as string]: `${Math.max(120, scrollState.clientWidth - colW - 18)}px`,
                ['--guide-status-w' as string]: `${Math.max(0, scrollState.clientWidth - colW - 12)}px`,
              }}
            >
              {showNow && <span className="sr-only guide-current-time-note" role="note">Current time {gridClock(now)}.</span>}
              <div className="guide-inner" style={{ width: innerW }} role="grid" aria-label={`Programme guide, ${dayLabel(dayStart, now)}`} aria-rowcount={(isVirtualised ? visible.length : shown.length) + 1} onKeyDown={onGridKey}>
                <div className="guide-head" role="row">
                  <div className="guide-corner" role="columnheader">
                    <span className="guide-corner-label" title={channelMode === 'demo' ? 'Fictional demonstration listings' : countSummaryTitle}>
                      <Icon name="tv" size={14} /><span className="guide-corner-caption">Channels</span><span className="guide-corner-count tnum">{visible.length}</span>
                      <span className="live-count-summary sr-only" role="status">{countSummaryTitle}{channelMode === 'demo' ? '. Fictional demonstration listings.' : ''}</span>
                    </span>
                  </div>
                  <div className="guide-ticks" role="presentation">
                    {ticks.map((t) => {
                      const tickDate = new Date(t)
                      const isHour = tickDate.getMinutes() === 0
                      const isMajor = isHour && tickDate.getHours() % 6 === 0
                      const isLabeled = Math.round((t - dayStart) / MIN) % tickInterval === 0
                      const tickX = x(t)
                      if (isVirtualised && (tickX < minProgX - 120 || tickX > maxProgX + 120)) {
                        return null
                      }
                      return (
                        <span
                          key={t}
                          className={`tick tnum${isHour ? ' is-hour' : ' is-minor'}${isMajor ? ' is-major' : ''}${isLabeled ? ' is-labeled' : ''}${t === dayEnd ? ' is-terminal' : ''}`}
                          style={{ left: tickX }}
                        >
                          <span className="tick-mark" aria-hidden="true" />
                          {isLabeled && <span className="tick-label">{programmeClock(t)}</span>}
                        </span>
                      )
                    })}
                    {showNow && <span className="guide-now-indicator tnum" style={{ left: x(now) }} aria-hidden="true"><span className="guide-now-label">{gridClock(now)}</span></span>}
                  </div>
                </div>
                {topPadHeight > 0 && <div className="guide-spacer-top" style={{ height: topPadHeight }} aria-hidden="true" />}
                {renderedRows.map(({ channel: c, programmes }, idx) => {
                  const fav = favIdSet.has(c.id)
                  const favHeld = !favouriteWritable(c.id)
                  const isActiveInDock = dockPlaying && activeStream?.ref === channelRef(c.id)
                  const isTuned = c.id === playing?.id || isActiveInDock
                  const isPlaying = reallyPlaying && isActiveInDock && playbackState.status === 'playing'
                  const isBuffering = isActiveInDock && playbackState.status === 'buffering'
                  const isPaused = isActiveInDock && playbackState.status === 'paused'
                  const delayed = isActiveInDock && isTimeshiftDelayed
                  const playbackLabel = isPlaying ? 'Playing' : isBuffering ? 'Buffering' : isPaused ? 'Paused' : null
                  const playbackAnnouncement = isPlaying
                    ? ', currently playing'
                    : isBuffering ? ', playback buffering' : isPaused ? ', playback paused' : ''
                  const cleanName = c.cleanName || cleanChannelTitle(c.name)
                  const badges = c.badges ?? parseChannelMetadata(c.name).badges
                  const failure = store.getStreamFailure(c.id)
                  const listingReadiness = c.sourceId !== null ? store.guideWindowReadiness(dayStart, c) : 'ready'
                  const guideMatch = programmes.length === 0 && c.sourceId !== null ? store.guideMatch(c) : undefined
                  const retainedListing = listingReadiness !== 'ready'
                  const canMatchGuide = isEpgMappingEnabled && c.sourceId !== null && store.guides.some((g) => g.summary) && listingReadiness !== 'loading' && listingReadiness !== 'failed' && ['unmatched', 'no-id', 'match-lost'].includes(guideMatch?.state ?? '')
                  const noInfo = c.sourceId === null ? 'No guide information' : noListingsText(
                    listingReadiness === 'unavailable' && guideMatch?.state === 'matched' ? undefined : guideMatch,
                    listingReadiness === 'loading', listingReadiness === 'failed',
                  )
                  const compactMatchInfo = guideMatch?.state === 'no-id' ? 'No guide ID' : guideMatch?.state === 'match-lost' ? 'Guide match lost' : 'No guide match'
                  return (
                    <div key={c.id} id={`guide-row-${c.id}`} className={`guide-row${isTuned ? ' is-tuned' : ''}${playbackLabel ? ` is-${playbackLabel.toLowerCase()}` : ''}`} role="row" aria-rowindex={(isVirtualised ? startRowIdx : 0) + idx + 2}>
                      <div
                        className="guide-channel"
                        role="rowheader"
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          const anchor = e.currentTarget.querySelector<HTMLButtonElement>('.guide-channel-tune')
                          anchor?.focus({ preventScroll: true })
                          openChannelContext({ channel: c, x: e.clientX, y: e.clientY, anchor, projection, owner: store.sourceEditOwner })
                        }}
                      >
                        {manageMode && (
                          <input
                            type="checkbox"
                            className="live-bulk-check"
                            checked={selectedChannels.includes(c.id)}
                            onChange={(e) => {
                              e.stopPropagation()
                              setSelectedChannels((prev) =>
                                e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id),
                              )
                            }}
                            aria-label={`Select ${c.name}`}
                          />
                        )}
                        <button
                          type="button"
                          className="guide-channel-tune"
                          data-tour={(isVirtualised ? startRowIdx : 0) + idx === tourChannelIndex ? 'live-channel' : undefined}
                          data-tour-scroll-owner={isVirtualised ? 'guide' : undefined}
                          onClick={() => tune(c)}
                          onKeyDown={(event) => {
                            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                            event.preventDefault()
                            event.stopPropagation()
                            const anchor = event.currentTarget
                            const bounds = anchor.getBoundingClientRect()
                            openChannelContext({ channel: c, x: bounds.left + bounds.width / 2, y: bounds.bottom, anchor, projection, owner: store.sourceEditOwner })
                          }}
                          onFocus={() => {
                            setFocusChannelId(c.id)
                            gridHasFocusRef.current = true
                          }}
                          aria-label={`Watch ${c.number} ${c.name}${isPlaying ? delayed ? ', watching delayed playback' : ', now watching' : ''}${failure ? `, offline (${failure.message})` : ''}`}
                          aria-current={isTuned ? 'true' : undefined}
                        >
                          <ChannelMark channel={c} size={compactCol ? 24 : 34} />
                          <span className="guide-channel-name">
                            <strong title={c.name}>{cleanName}</strong>
                            {c.name !== cleanName && <span className="sr-only">{c.name}</span>}
                            {!compactCol && (
                              <span className="guide-channel-subline">
                                {playbackLabel && <span className={`watching is-${playbackLabel.toLowerCase()}`}><Icon name={isPlaying ? 'play' : isBuffering ? 'refresh' : 'pause'} size={9} />{isPlaying && delayed ? 'Delayed playback' : playbackLabel}</span>}
                                {failure && (
                                  <span
                                    className="guide-channel-tag tag-offline"
                                    title={`Offline: ${failure.message}`}
                                    data-testid="guide-channel-offline-badge"
                                  >
                                    <Icon name="warning" size={9} /> Offline
                                  </span>
                                )}
                                {prefs.guideShowMetadata && <>
                                  {badges.map((b, idx) => (
                                    <span key={`${b.kind}-${idx}`} className={`guide-channel-tag tag-${b.kind}`} title={`Source label: ${b.label}. This does not confirm detected stream quality or device output.`} aria-label={`Advertised source metadata: ${b.label}`}>
                                      {b.label}
                                    </span>
                                  ))}
                                  {isCatchupSupportedChannel(c) && <span className="guide-channel-tag" title="Catch-up TV available">Catch-up</span>}
                                  {(c.streamOptions?.length ?? 0) > 1 && (
                                    <span className="guide-channel-tag" title="Available stream servers">
                                      {c.streamOptions?.length} servers
                                    </span>
                                  )}
                                </>}
                              </span>
                            )}
                          </span>
                          {!compactCol && <span className="guide-channel-no tnum">{c.number}</span>}
                        </button>
                        {!compactCol && (
                          <button type="button" className={`icon-btn fav-btn${fav ? ' is-fav' : ''}`} aria-pressed={store.libraryAccess === 'unavailable' ? undefined : fav} aria-label={favHeld ? heldFavouriteLabel : fav ? `Remove ${c.name} from favourites` : `Add ${c.name} to favourites`} title={favHeld ? heldFavouriteLabel : undefined} disabled={membership.unavailable || favHeld || membership.isPending('favourites', channelRef(c.id))} onClick={(event) => {
                            if (favHeld || !favouriteActionCurrent(c.id, fav)) return
                            const result = membership.change('favourites', channelRef(c.id), !fav)
                            // The cue belongs to an admitted direct local add, not a failed write or pending server request.
                            if (result === 'saved' && !fav && event.nativeEvent.isTrusted) playFavoriteSound()
                          }}>
                            <Icon name="heart" size={14} />
                          </button>
                        )}
                      </div>
                      <div className="guide-track">
                        {programmes.length === 0 ? (
                          <>
                            <div
                              className="prog prog-gap prog-gap-full"
                              style={{ left: 0, width: Math.max(0, x(dayEnd)) }}
                              aria-hidden="true"
                            />
                            <span className="guide-noinfo faint">
                              {compactCol && canMatchGuide ? <>
                                <span className="sr-only">{noInfo}</span>
                                <span className="guide-noinfo-label" aria-hidden="true">{compactMatchInfo}</span>
                              </> : <span className="guide-noinfo-label">{noInfo}</span>}
                              {listingReadiness === 'failed' && (
                                <button type="button" className="text-link guide-match-btn" onClick={() => store.requestGuideDay(dayStart, c.memberIds ?? [c.id], true)} aria-label={`Retry guide for ${c.name}`}>
                                  Retry
                                </button>
                              )}
                              {canMatchGuide && (
                                <button type="button" className="text-link guide-match-btn" onClick={() => setMatchingChannel(c)} aria-label={`Match ${c.name} to an XMLTV guide`}>
                                  Match guide
                                </button>
                              )}
                            </span>
                          </>
                        ) : (
                          (() => {
                            const elements: React.ReactNode[] = []
                            let cursor = dayStart
                            for (const p of programmes) {
                              if (p.stop <= dayStart || p.start >= dayEnd) continue
                              const effStart = Math.max(p.start, dayStart)
                              const effStop = Math.min(p.stop, dayEnd)
                              if (effStart > cursor + 2 * MIN) {
                                const gapLeft = x(cursor)
                                const gapW = x(effStart) - gapLeft
                                const isGapVisible = (gapLeft + gapW >= minProgX) && (gapLeft <= maxProgX)
                                if (isGapVisible) {
                                  elements.push(
                                    <div
                                      key={`gap-${c.id}-${cursor}`}
                                      className="prog prog-gap"
                                      data-p-left={Math.round(gapLeft)}
                                      data-p-width={Math.round(Math.max(0, gapW))}
                                      style={{ left: gapLeft, width: Math.max(0, gapW) }}
                                      aria-hidden="true"
                                    >
                                      {gapW >= 70 && (
                                        <span className="prog-label">
                                          <span className="prog-title prog-gap-title">No listings</span>
                                        </span>
                                      )}
                                    </div>
                                  )
                                }
                              }
                              const onNow = !retainedListing && p.start <= now && now < p.stop
                              // Decoding a station without a known live position does not identify its programme.
                              const nowAtLiveEdge = onNow && hasTimeshiftWindow && !delayed
                              const past = p.stop <= now
                              const catchupAvailability = !retainedListing && past ? getProgrammeCatchupAvailability(c, p, now) : 'unavailable'
                              const catchupLabel = catchupAvailability === 'available'
                                ? ', catch-up available'
                                : catchupAvailability === 'unknown'
                                  ? ', catch-up window not reported by source'
                                  : ''
                              const left = x(effStart)
                              const w = x(effStop) - left
                              const isProgVisible = (left + w >= minProgX) && (left <= maxProgX)
                              if (!isProgVisible && p.id !== effectiveFocus && selected?.id !== p.id) {
                                cursor = Math.max(cursor, effStop)
                                continue
                              }
                              const startClock = programmeClock(p.start)
                              const stopClock = programmeClock(p.stop)
                              const progRec = retainedListing ? undefined : store.getRecordingForProgramme(p, c.id)
                              const recordingLabel = progRec?.status === 'recording'
                                ? ', recording in progress'
                                : progRec?.status === 'scheduled'
                                  ? ', recording scheduled'
                                  : progRec?.status === 'completed' ? ', recording completed' : ''
                              const recordingIcon = progRec?.status === 'recording' ? 'record'
                                : progRec?.status === 'scheduled' ? 'clock'
                                  : progRec?.status === 'completed' ? 'checkCircle' : null
                              const hasReminder = !retainedListing && library.reminders.includes(p.id)
                              const genreClass = getProgrammeGenreClass(p.category)
                              const genreMatches = epgGenre === 'All' ? false : (
                                (epgGenre === 'Movies' && genreClass === 'prog-genre-movie') ||
                                (epgGenre === 'Sports' && genreClass === 'prog-genre-sport') ||
                                (epgGenre === 'News' && genreClass === 'prog-genre-news') ||
                                (epgGenre === 'Series' && genreClass === 'prog-genre-series') ||
                                (epgGenre === 'Kids' && genreClass === 'prog-genre-kids') ||
                                (epgGenre === 'Documentary' && genreClass === 'prog-genre-doc')
                              )
                              const isDimmed = epgGenre !== 'All' && !genreMatches
                              elements.push(
                                <button
                                  key={p.id}
                                  type="button"
                                  role="gridcell"
                                  data-pid={p.id}
                                  data-p-left={Math.round(left)}
                                  data-p-width={Math.round(Math.max(0, w))}
                                  tabIndex={p.id === effectiveFocus ? 0 : -1}
                                  aria-selected={selected?.id === p.id}
                                  aria-haspopup="dialog"
                                  aria-expanded={selected?.id === p.id && selected.channelId === p.channelId}
                                  className={`prog${onNow ? ' is-now' : ''}${nowAtLiveEdge && isPlaying ? ' is-playing' : ''}${nowAtLiveEdge && isBuffering ? ' is-buffering' : ''}${nowAtLiveEdge && isPaused ? ' is-paused' : ''}${past || retainedListing ? ' is-past' : ''}${retainedListing ? ' is-retained' : ''}${selected?.id === p.id ? ' is-selected' : ''}${genreClass ? ` ${genreClass}` : ''}${genreMatches ? ' is-genre-matched' : ''}${isDimmed ? ' is-genre-dimmed' : ''}`}
                                  style={{ left, width: Math.max(0, w) }}
                                  onClick={(event) => select(p, false, dayStart, event.currentTarget)}
                                  onFocus={() => {
                                    setFocusId(p.id)
                                    setFocusChannelId(c.id)
                                  }}
                                  title={`${p.title} (${startClock} - ${stopClock})`}
                                  aria-label={`${p.title}, ${c.name}, ${startClock} to ${stopClock}${onNow ? ', scheduled now' : ''}${nowAtLiveEdge ? playbackAnnouncement : ''}${retainedListing ? ', last available listing, read-only details' : ''}${catchupLabel}${recordingLabel}${hasReminder ? ', reminder set' : ''}`}
                                >
                                  <span className="prog-label">
                                    {prefs.guideArt && w >= 180 && (
                                      <ProgrammeBackdropIfAvailable programme={p} channel={c} className="prog-thumb-art" />
                                    )}
                                    <span className="prog-title-line">
                                    <span className="prog-title">
                                      {nowAtLiveEdge && isPlaying && <Icon name="play" size={10} className="prog-playing" aria-hidden="true" />}
                                      {nowAtLiveEdge && isBuffering && <Icon name="refresh" size={10} className="prog-playback-state is-buffering" aria-hidden="true" />}
                                      {nowAtLiveEdge && isPaused && <Icon name="pause" size={10} className="prog-playback-state is-paused" aria-hidden="true" />}
                                      {past && catchupAvailability !== 'unavailable' && (
                                        <span
                                          title={catchupAvailability === 'available' ? 'Catch-up available' : 'Catch-up window not reported by source'}
                                          className={`prog-catchup-indicator is-${catchupAvailability}`}
                                          aria-hidden="true"
                                          style={{
                                            color: catchupAvailability === 'available' ? 'var(--accent)' : 'currentColor',
                                            marginRight: 4, display: 'inline-flex', alignItems: 'center',
                                          }}
                                        >
                                          <Icon name={catchupAvailability === 'available' ? 'history' : 'info'} size={10} />
                                        </span>
                                      )}
                                      {p.title}
                                    </span>
                                    {(recordingIcon || hasReminder) && (
                                      <span className="prog-indicators" aria-hidden="true">
                                        {recordingIcon && <span className={`prog-indicator is-${progRec?.status}`}
                                          title={recordingLabel.slice(2)} data-guide-recording-state={progRec?.status}>
                                          <Icon name={recordingIcon} size={12} />
                                        </span>}
                                        {hasReminder && <span className="prog-indicator is-reminder" title="Reminder set" data-guide-reminder="set">
                                          <Icon name="bell" size={12} />
                                        </span>}
                                      </span>
                                    )}
                                    </span>
                                    {w >= 70 && (retainedListing
                                      ? <span className="prog-time">Last available</span>
                                      : <span className="prog-time tnum">{w >= 120 ? `${startClock} - ${stopClock}` : startClock}</span>)}
                                  </span>
                                </button>
                              )
                              cursor = Math.max(cursor, effStop)
                            }
                            if (cursor < dayEnd - 2 * MIN) {
                              const gapLeft = x(cursor)
                              const gapW = x(dayEnd) - gapLeft
                              const isGapVisible = (gapLeft + gapW >= minProgX) && (gapLeft <= maxProgX)
                              if (isGapVisible) {
                                elements.push(
                                  <div
                                    key={`gap-${c.id}-${cursor}`}
                                    className="prog prog-gap"
                                    style={{ left: gapLeft, width: Math.max(0, gapW) }}
                                    aria-hidden="true"
                                  >
                                    {gapW >= 70 && (
                                      <span className="prog-label">
                                        <span className="prog-title prog-gap-title">No listings</span>
                                      </span>
                                    )}
                                  </div>
                                )
                              }
                            }
                            return elements
                          })()
                        )}
                      </div>
                    </div>
                  )
                })}
                {bottomPadHeight > 0 && <div className="guide-spacer-bottom" style={{ height: bottomPadHeight }} aria-hidden="true" />}
              </div>
            </div>
            {showMore}
            <p className={`guide-hint faint${guideFocused ? ' is-visible' : ''}`} aria-live="polite">
              Arrow keys move between programmes. Enter opens a programme preview. Page Up or Page Down changes channel.
              {channelMode === 'demo' ? ' Sample mode: channels and schedules are fictional.' : ''}
            </p>
          </section>
        )}

        <Dialog
          open={!!selected && !retiredSelection}
          onClose={dismissProgramme}
          title="Programme"
          inputScope="live-guide-programme"
          variant={programmePreview ? 'dialog' : 'sheet'}
          className={programmePreview ? 'guide-programme-preview' : undefined}
          style={programmePreviewStyle}
          dialogRef={programmeDialogRef}
        >
          {panel}
        </Dialog>

        {isEpgMappingEnabled && matchingChannel && (
          <EpgMappingModal
            open={Boolean(matchingChannel)}
            channel={matchingChannel}
            currentMapping={store.mappings.find((m) => m.channel === matchingChannel.id)}
            onClose={() => setMatchingChannel(null)}
            onSaveMapping={(channelId, guideId, xmltvId) => {
              store.setMapping(channelId, guideId, xmltvId)
              toast(`Mapped ${matchingChannel.name} to ${xmltvId}`)
            }}
            onClearMapping={(channelId) => {
              store.clearMapping(channelId)
              toast(`Cleared guide mapping for ${matchingChannel.name}`)
            }}
          />
        )}

        <StreamCheckerModal
          key={`stream-checker:${profileId}`}
          open={streamCheckerOpen}
          onClose={() => setStreamCheckerOpen(false)}
          channels={channels}
          profileId={profileId}
          onBouquetCreated={(bName) => toast(`Saved verified streams to bouquet "${bName}"`)}
        />

        {contextChannel && contextCurrent(contextChannel) && (
          <MediaContextMenu
            key={contextChannel.serial}
            isOpen={Boolean(contextChannel)}
            position={{ x: contextChannel.x, y: contextChannel.y }}
            onClose={() => dismissChannelContext(contextChannel)}
            occurrenceCurrent={() => contextCurrent(contextChannel)}
            inputScope="live-guide-channel-context"
            itemRef={channelRef(contextChannel.channel.id)}
            title={contextChannel.channel.name}
            kind="channel"
            playUrl={contextChannel.channel.streamUrl ? `/watch/${encodeURIComponent(channelRef(contextChannel.channel.id))}` : undefined}
            channelAuthority={contextChannel.projection ? {
              favourite: contextChannel.projection.favouriteState(contextChannel.channel.id, library.favourites),
              isCurrent: () => contextCurrent(contextChannel),
              canChangeFavourite: present => contextCurrent(contextChannel) &&
                store.canChangeHomeChannelFavourite(contextChannel.channel.id, present),
            } : undefined}
            onPlayAction={contextChannel.channel.streamUrl ? () => {
              if (!contextCurrent(contextChannel)) { dismissChannelContext(contextChannel); return }
              tune(contextChannel.channel); dismissChannelContext(contextChannel)
            } : undefined}
          />
        )}

        {/* In-EPG Schedule Search Dialog */}
        <Dialog open={epgSearchOpen} onClose={() => { setEpgSearchOpen(false); setEpgSearchQuery('') }} title="Search Today's Schedule">
          <div className="epg-search-dialog">
            <div className="epg-search-input-wrap">
              <Icon name="search" size={16} />
              <input
                type="search"
                className="epg-search-input"
                placeholder="Search programme titles, categories or descriptions..."
                value={epgSearchQuery}
                onChange={(e) => setEpgSearchQuery(e.target.value)}
                autoFocus
              />
              {epgSearchQuery && (
                <button type="button" className="icon-btn" onClick={() => setEpgSearchQuery('')} aria-label="Clear search">
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>

            <div className="epg-search-results">
              {epgSearchQuery.trim().length >= 2 ? (
                scheduleSearchResults.length > 0 ? (
                  scheduleSearchResults.map(({ programme: p, channel: c }) => (
                    <button
                      key={`${c.id}-${p.id}`}
                      type="button"
                      className="epg-search-item"
                      onClick={() => {
                        const channelIndex = visible.findIndex((item) => item.id === c.id)
                        if (isVirtualised) {
                          const targetTop = Math.max(0, channelIndex * rowH - (scrollState.clientHeight || 600) / 3)
                          scroller.current?.scrollTo({ top: targetTop, behavior: uiScrollBehavior() })
                          scrollToTime(p.start, true)
                          setFocusChannelId(c.id)
                          setFocusId(p.id)
                        } else {
                          if (channelIndex >= shownCount) {
                            setPaged({ key: pageKey, count: Math.ceil((channelIndex + 1) / pageSize) * pageSize })
                          }
                          select(p)
                          window.setTimeout(() => {
                            scrollToTime(p.start, true)
                            const row = document.getElementById(`guide-row-${c.id}`)
                            row?.scrollIntoView({ block: 'nearest', behavior: uiScrollBehavior() })
                          }, 50)
                        }
                        setEpgSearchOpen(false)
                        setEpgSearchQuery('')
                        toast(`Jumped to ${p.title} on ${c.name}`)
                      }}
                    >
                      <span className="epg-search-time tnum">{clock(p.start, prefs.timeFormat)}</span>
                      <span className="epg-search-info">
                        <strong className="epg-search-title">{p.title}</strong>
                        <span className="epg-search-channel">{c.name} · {p.category || 'General'}</span>
                      </span>
                      <Icon name="right" size={14} />
                    </button>
                  ))
                ) : (
                  <p className="faint" style={{ textAlign: 'center', padding: '24px 0', fontSize: '0.875rem' }}>
                    No programmes found matching "{epgSearchQuery}".
                  </p>
                )
              ) : (
                <p className="faint" style={{ textAlign: 'center', padding: '24px 0', fontSize: '0.875rem' }}>
                  Type at least 2 characters to search across today's schedule.
                </p>
              )}
            </div>
          </div>
        </Dialog>
        <NumericZapHUD
          channels={channels}
          onTune={(ch) => tune(ch, true)}
        />
        {bouquetModalOpen && <BouquetManagerModal
          key={`bouquet-manager:${profileId}`}
          open={true}
          onClose={() => setBouquetModalOpen(false)}
          categories={activeCategories}
          channels={notHidden}
          onConfigChange={refreshBouquetConfig}
        />}
        {group === 'Favourites' && favouriteEditorActor === favouriteEditorProfile && notHidden.length > 0 && (
          <ChannelFavouritesDialog
            channels={notHidden}
            favourites={favIdSet}
            owner={store.favouritesOwner}
            isHeld={projection ? id => !favouriteWritable(id) : undefined}
            onSet={(id, checked) => favouriteEditorActor === favouriteEditorProfile && notHiddenById.has(id) &&
              favouriteWritable(id) && favouriteActionCurrent(id, favIdSet.has(id))
              ? store.setLocalFavouriteChecked(channelRef(id), checked) : 'storage'}
            onClose={() => {
              setFavouriteEditorActor(null)
              requestAnimationFrame(() => {
                const trigger = favouriteEditorTrigger.current
                if (!getTopOverlay() && trigger?.dataset.favouritesProfile === favouriteEditorProfile) trigger.focus({ preventScroll: true })
              })
            }}
          />
        )}
        <CategoryDrawer
          open={categoryDrawerOpen}
          onClose={() => setCategoryDrawerOpen(false)}
          groups={groups}
          activeGroup={group}
          onSelectGroup={(g) => setGroup(g)}
          categoryCounts={categoryCounts}
          onOpenManager={() => setBouquetModalOpen(true)}
          bouquets={bouquetConfig.bouquets}
        />
        <LiveMosaicGrid
          open={mosaicOpen}
          onClose={() => setMosaicOpen(false)}
          channels={channels}
          initialChannel={playing}
          onTuneFullChannel={(ch) => tune(ch, true)}
        />
        <CatchupBrowserModal
          open={catchupModalOpen}
          onClose={() => setCatchupModalOpen(false)}
        />
        <EpgStatusModal
          open={epgStatusOpen}
          onClose={() => setEpgStatusOpen(false)}
          channels={store.channels}
          guides={store.guides}
          mappings={store.mappings}
          getMatch={store.guideMatch}
          onOpenManualMap={isEpgMappingEnabled ? (channel: Channel) => {
            setEpgStatusOpen(false)
            setMatchingChannel(channel)
          } : undefined}
          onClearMapping={isEpgMappingEnabled ? (channelId: string) => {
            store.clearMapping(channelId)
          } : undefined}
          onApplyBulkMappings={isEpgMappingEnabled ? (pairs) => {
            for (const pair of pairs) {
              store.setMapping(pair.channelId, pair.guideId, pair.guideChannelId)
            }
            toast(`Applied ${pairs.length} automatic EPG ${pairs.length === 1 ? 'match' : 'matches'}.`)
          } : undefined}
        />
      </div>
    </>
  )
}

function ReadOnlyProgrammePanel({ programme, now, timeFormat, readiness, onRetry, compact = false, onMore, onClear }: {
  programme: Programme
  now: number
  timeFormat: '24h' | '12h'
  readiness: 'ready' | 'loading' | 'failed' | 'unavailable'
  onRetry?: () => Promise<void> | undefined
  compact?: boolean
  onMore?: () => void
  onClear?: () => void
}) {
  const [checking, setChecking] = useState(false)
  const pending = useRef(false)
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    title.current?.focus({ preventScroll: true })
  }, [])

  const retry = () => {
    if (pending.current) return
    const request = onRetry?.()
    if (!request) return
    pending.current = true
    setChecking(true)
    void request.finally(() => {
      pending.current = false
      setChecking(false)
    })
  }
  return (
    <div className="panel-inner">
      <div className="panel-head"><span className="label">Last available listing</span>{onClear && <button type="button" className="text-link" onClick={onClear}>Back to guide</button>}</div>
      <h2 className="panel-title" ref={title} tabIndex={-1} data-dialog-initial-focus>{programme.title}</h2>
      <div className="meta">
        <span className="panel-time-pill tnum">
          <Icon name="clock" size={13} />
          {dayLabel(programme.start, now)}, {guideDetailClock(programme.start, timeFormat)} to {guideDetailClock(programme.stop, timeFormat)}
        </span>
      </div>
      <p className="faint" role="status">
        {checking || readiness === 'loading'
          ? 'Checking the guide. Programme actions are unavailable until the listing is confirmed.'
          : readiness === 'ready'
            ? 'This programme is no longer in the checked schedule.'
            : 'The guide could not confirm this listing. Programme actions are unavailable.'}
      </p>
      {programme.desc && <p className="panel-desc">{programme.desc}</p>}
      {(onRetry || (compact && onMore)) && (
        <div className="panel-actions">
          {onRetry && <button type="button" className="btn btn-secondary" aria-disabled={checking} onClick={retry}>Retry listings</button>}
          {compact && onMore && <button type="button" className="btn btn-secondary" onClick={onMore}>More details<Icon name="right" size={16} /></button>}
        </div>
      )}
    </div>
  )
}

function revealInProgrammeDetails(element: HTMLElement, fallback = element) {
  const owner = element.closest<HTMLElement>('.dialog-body')
  if (!owner) return
  const inset = 8
  const top = owner.getBoundingClientRect().top + owner.clientTop + inset
  const bottom = top + owner.clientHeight - inset * 2
  const whole = element.getBoundingClientRect()
  const target = whole.height <= bottom - top ? whole : fallback.getBoundingClientRect()
  // Scroll only the Programme Details body, not the Guide timeline or page.
  if (target.bottom > bottom) owner.scrollTop += target.bottom - bottom
  else if (target.top < top) owner.scrollTop += target.top - top
}

export function ProgrammePanel({ programme: p, channel, now: guideNow, hasActiveStreamSession, isSelection, onTune, onClear, onSelect, compact = false, onMore }: {
  programme: Programme; channel?: Channel; now: number; hasActiveStreamSession: boolean; isSelection: boolean
  onTune: (c: Channel) => void; onClear: () => void; onSelect: (p: Programme) => void
  compact?: boolean; onMore?: () => void
}) {
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const { prefs } = store
  const runRecording = useTrackedRecordingChange(store.activeProfile.id)
  const recordingProfiles = useProfiles()
  const dvrIdentity = JSON.stringify([p.channelId, p.id, p.start])
  const pendingDvrRef = useRef(new Set<string>())
  const [pendingDvr, setPendingDvr] = useState<ReadonlySet<string>>(() => new Set())
  const [dvrError, setDvrError] = useState<{ identity: string; message: string } | null>(null)
  const [scheduleReview, setScheduleReview] = useState<string | null>(null)
  useEffect(() => setScheduleReview(null), [dvrIdentity])
  const dvrBusy = pendingDvr.has(dvrIdentity)
  const dvrActionError = dvrError?.identity === dvrIdentity ? dvrError.message : null
  const [timeCheck, setTimeCheck] = useState<{ tick: number; at: number } | null>(null)
  const now = timeCheck?.tick === guideNow ? timeCheck.at : guideNow
  const onNow = p.start <= now && now < p.stop
  const ended = p.stop <= now
  const checkAiring = (expected: 'upcoming' | 'current') => {
    const at = Date.now()
    if (expected === 'upcoming' ? at < p.start : p.start <= at && at < p.stop) return at
    setTimeCheck({ tick: guideNow, at })
    setScheduleReview(null)
    toast(at >= p.stop ? 'This programme has ended.' : at >= p.start ? 'This programme has started.' : 'This programme has not started yet.')
    return null
  }
  const reminded = store.library.reminders.includes(p.id)
  const programmeFavourite = channel && store.homeChannelPreferenceProjection
    ? store.homeChannelPreferenceProjection.favouriteState(channel.id, store.library.favourites) : undefined
  const isFav = channel ? programmeFavourite?.present ?? store.library.favourites.includes(channelRef(channel.id)) : false
  const programmeFavouriteHeld = programmeFavourite !== undefined && !programmeFavourite.writable
  const mins = Math.round((p.stop - p.start) / MIN)
  const existingRec = store.getRecordingForProgramme(p, channel?.id)
  const ambiguousRecording = existingRec === null
  const needsCaptureReview = Boolean(existingRec && (recordingFinishPending(existingRec) || store.recordingCaptureReviewIds?.has(existingRec.id)))
  const previousAttempt = existingRec !== undefined ? undefined : store.recordings
    .filter((rec) => rec.channelId === channel?.id && rec.programmeId === p.id && (rec.status === 'failed' || rec.status === 'cancelled'))
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  const titleKey = p.title.trim().toLowerCase()
  const matchesSeries = (r: (typeof store.seriesRules)[number]) => r.isActive && r.title.trim().toLowerCase() === titleKey
  const existingRule = channel && store.seriesRules.find((r) => r.channelId === channel.id && matchesSeries(r))
  const globalRule = store.seriesRules.find((r) => r.channelId === null && matchesSeries(r))
  const catchupAvailability = getProgrammeCatchupAvailability(channel, p, now)
  const startOverAvailability = getProgrammeStartOverAvailability(channel, p, now)
  const catchupWatchRef = channel ? getCatchupWatchRef(channel, p) : null
  const canCatchup = ended && catchupAvailability === 'available'
  const replayAvailability = onNow ? startOverAvailability : catchupAvailability
  const dvrChannelReady = Boolean(channel?.sourceId && (channel.streamUrl || channel.xtreamStreamId))
  const canManageRecording = inNativeShell() && store.dvrAvailability === 'available'
  const dvrReady = Boolean(dvrChannelReady && canManageRecording && store.dvrConfig)
  const canRecord = dvrReady && !ambiguousRecording
  const dvrUnavailableMessage = !dvrChannelReady
    ? 'Recording unavailable for this channel.'
    : !inNativeShell()
      ? 'Recording is available in the desktop app.'
      : store.dvrAvailability === 'checking'
        ? 'Checking DVR availability…'
        : store.dvrAvailability === 'unavailable' || !store.dvrConfig
          ? 'DVR status unavailable.'
          : null
  const runDvrAction = async (
    action: Parameters<typeof runRecording>[1],
    success: string,
    expectation?: Parameters<typeof runRecording>[0],
  ) => {
    if (pendingDvrRef.current.has(dvrIdentity)) return
    pendingDvrRef.current.add(dvrIdentity)
    setPendingDvr(new Set(pendingDvrRef.current))
    setDvrError((previous) => previous?.identity === dvrIdentity ? null : previous)
    try {
      if (!expectation) {
        await action()
        toast(success)
        return
      }
      const result = await runRecording(expectation, action)
      if (!result.isCurrent()) return
      if (result.ok) toast(result.warning ? result.message : success)
      else {
        const message = result.message
        setDvrError({ identity: dvrIdentity, message })
      }
    } catch (error) {
      setDvrError({ identity: dvrIdentity, message: error instanceof Error ? error.message : 'DVR action failed.' })
    } finally {
      pendingDvrRef.current.delete(dvrIdentity)
      setPendingDvr(new Set(pendingDvrRef.current))
    }
  }

  const reviewCurrentCapture = async (recording: NonNullable<typeof existingRec>) => {
    const owner = recordingProfiles.getProfileOwnershipSnapshot()
    const currentOwner = () => {
      const current = recordingProfiles.getProfileOwnershipSnapshot()
      return recordingProfiles.isProfileOwnershipCurrent() && current?.profileId === owner?.profileId && current?.epoch === owner?.epoch
    }
    if (!currentOwner() || pendingDvrRef.current.has(dvrIdentity)) return
    pendingDvrRef.current.add(dvrIdentity)
    setPendingDvr(new Set(pendingDvrRef.current))
    try {
      const checked = await store.reviewRecordingCapture(recording, recording.status === 'scheduled' ? 'cancel' : 'stop')
      if (currentOwner()) setDvrError({ identity: dvrIdentity, message: checked.message })
    } catch {
      if (currentOwner()) setDvrError({ identity: dvrIdentity, message: 'Recording state could not be checked. Try again before retrying.' })
    } finally {
      pendingDvrRef.current.delete(dvrIdentity)
      if (currentOwner()) setPendingDvr(new Set(pendingDvrRef.current))
    }
  }

  const scheduleStart = Math.floor(p.start / 1000)
  const scheduleEnd = Math.floor(p.stop / 1000)
  const paddingStart = store.dvrConfig?.defaultPaddingStartMins ?? 0
  const paddingEnd = store.dvrConfig?.defaultPaddingEndMins ?? 0
  const overlaps = canRecord && !existingRec && !onNow && !ended
    ? store.recordings.filter(rec =>
      (rec.status === 'scheduled' || rec.status === 'recording') &&
      rec.startTime - rec.paddingStartMins * 60 < scheduleEnd + paddingEnd * 60 &&
      rec.endTime + rec.paddingEndMins * 60 > scheduleStart - paddingStart * 60,
    )
    : []
  const showingScheduleReview = scheduleReview === dvrIdentity && overlaps.length > 0
  const scheduleButtonRef = useRef<HTMLButtonElement>(null)
  const scheduleReviewRef = useRef<HTMLElement>(null)
  const scheduleReviewActionsRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const review = scheduleReviewRef.current
    if (!showingScheduleReview || !review) return
    review.focus({ preventScroll: true })
    revealInProgrammeDetails(review, scheduleReviewActionsRef.current ?? review)
  }, [showingScheduleReview])
  const scheduleProgramme = () => {
    if (!channel || !canRecord || existingRec || onNow || ended || checkAiring('upcoming') === null) return
    if (overlaps.length && !showingScheduleReview) {
      setScheduleReview(dvrIdentity)
      return
    }
    void runDvrAction(() => store.scheduleRecording(channel.id, channel.name, p.title, scheduleStart, scheduleEnd, {
      channelLogo: channel.logoUrl, programmeId: p.id, description: p.desc, paddingStart, paddingEnd,
    }), `Scheduled recording for "${p.title}"`, {
      action: 'schedule', channelId: channel.id, programmeId: p.id, startTime: scheduleStart,
    })
  }

  const recordNow = () => {
    if (!channel || !canRecord || existingRec) return
    const at = checkAiring('current')
    if (at === null) return
    void runDvrAction(() => store.startRecording(channel.id, channel.name, p.title, {
      channelLogo: channel.logoUrl,
      programmeId: p.id,
      description: p.desc,
      durationSecs: Math.max(60, Math.round((p.stop - at) / 1000)),
    }), `Recording "${p.title}" on ${channel.name}`, {
      action: 'start', channelId: channel.id, programmeId: p.id,
    })
  }

  const ratings = p.ratings ?? (p.rating ? [{value:p.rating,system:p.ratingSystem}] : [])


  const panelBadges = deriveChannelBadges(channel, p, { canCatchup })
  const panelFormats = panelBadges.filter((badge) => badge !== 'Catch-up')
  const canTune = Boolean(channel?.streamUrl || channel?.xtreamStreamId)

  const primaryLaterDay = startOfDay(p.stop)
  const followingLaterDay = addDays(primaryLaterDay, 1)
  const selectedProgrammeDay = startOfDay(p.start)
  const channelScope = useMemo(() => channel ? (channel.memberIds ?? [channel.id]) : [], [channel])
  const { requestGuideWindow, retainGuideDays } = store
  const primaryLaterState = !compact && channel ? store.guideWindowReadiness(primaryLaterDay, channel) : 'unavailable'
  const followingLaterState = !compact && channel ? store.guideWindowReadiness(followingLaterDay, channel) : 'unavailable'
  const primaryLaterItems = channel && primaryLaterState === 'ready'
    ? store.schedule(channel, primaryLaterDay).filter((item) => item.start >= p.stop && item.start < followingLaterDay)
    : []
  // The following day remains relevant until a confirmed first-day answer
  // contains four later listings. A primary retry loading state is not a result.
  const needsFollowingDay = !compact && (primaryLaterState !== 'ready' || primaryLaterItems.length < 4)
  const followingStop = addDays(followingLaterDay, 1)
  const followingLaterItems = channel && needsFollowingDay && followingLaterState === 'ready'
    ? store.schedule(channel, followingLaterDay).filter((item) => item.start >= followingLaterDay && item.start < followingStop)
    : []
  const upcoming = [...new Map([...primaryLaterItems, ...followingLaterItems].map((item) => [item.id, item])).values()]
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
    .slice(0, 4)
  const upcomingLoading = primaryLaterState === 'loading' || (needsFollowingDay && followingLaterState === 'loading')
  const upcomingFailed=primaryLaterState==='failed'||(needsFollowingDay&&followingLaterState==='failed')
  const programmeGuideActor=JSON.stringify([store.activeProfile.id,recordingProfiles.getProfileOwnershipSnapshot()?.epoch??null,p.id,compact,store.guideAuthorityEpoch])
  const programmeGuideScopeKey=guideRetryScopeKey(programmeGuideActor,[primaryLaterDay,followingLaterDay],channelScope)
  const programmeGuideRetry=useGuideRetryScope(programmeGuideScopeKey)
  const [laterRetryContinuation,setLaterRetryContinuation]=useState<{ticket:symbol;date:number;members:string[]}|null>(null)
  const retryUpcoming=async()=>{
    const ticket=programmeGuideRetry.start()
    if(!ticket)return
    const retryPrimary=primaryLaterState==='failed'
    const retryFollowing=needsFollowingDay&&followingLaterState==='failed'
    const members=[...channelScope]
    const batches=Array.from({length:Math.ceil(members.length/100)},(_,i)=>members.slice(i*100,(i+1)*100))
    let deferred=false
    try{
      if(retryPrimary)await runGuideBatches(batches,[primaryLaterDay],(day,ids)=>requestGuideWindow(day,ids,true),()=>programmeGuideRetry.current(ticket))
      if(retryFollowing&&programmeGuideRetry.current(ticket)){
        if(retryPrimary||primaryLaterState==='loading'){
          // Wait for the committed first-day readiness, not the stale closure
          // or an intermediate loading state. Preserve the exact second-day intent.
          deferred=true
          setLaterRetryContinuation({ticket,date:followingLaterDay,members})
        }else await runGuideBatches(batches,[followingLaterDay],(day,ids)=>requestGuideWindow(day,ids,true),()=>programmeGuideRetry.current(ticket))
      }
    }finally{if(!deferred)programmeGuideRetry.finish(ticket)}
  }
  useEffect(()=>{
    const continuation=laterRetryContinuation
    if(!continuation)return
    const {ticket,date,members}=continuation
    if(!programmeGuideRetry.current(ticket)){setLaterRetryContinuation(null);return}
    if(primaryLaterState==='loading')return
    setLaterRetryContinuation(null)
    if(primaryLaterState==='ready'&&primaryLaterItems.length>=4){programmeGuideRetry.finish(ticket);return}
    const batches=Array.from({length:Math.ceil(members.length/100)},(_,i)=>members.slice(i*100,(i+1)*100))
    void runGuideBatches(batches,[date],(day,ids)=>requestGuideWindow(day,ids,true),()=>programmeGuideRetry.current(ticket))
      .finally(()=>programmeGuideRetry.finish(ticket))
  },[laterRetryContinuation,primaryLaterState,primaryLaterItems.length,requestGuideWindow,programmeGuideScopeKey])
  useLayoutEffect(() => {
    if (compact || !channelScope.length) return
    return retainGuideDays?.(needsFollowingDay ? [primaryLaterDay, followingLaterDay] : [primaryLaterDay])
  }, [compact, channelScope.length, retainGuideDays, needsFollowingDay, primaryLaterDay, followingLaterDay])
  useEffect(() => {
    if (compact) return
    const date = primaryLaterState === 'loading' ? primaryLaterDay
      : needsFollowingDay && followingLaterState === 'loading' ? followingLaterDay : null
    if (date === null) return
    let active = true
    const batches = Array.from({ length: Math.ceil(channelScope.length / 100) }, (_, i) => channelScope.slice(i * 100, (i + 1) * 100))
    void runGuideBatches(batches, [date], requestGuideWindow, () => active)
    return () => { active = false }
  }, [compact, channelScope, followingLaterDay, followingLaterState, needsFollowingDay, primaryLaterDay, primaryLaterState, requestGuideWindow])
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [programmeRetryTarget,setProgrammeRetryTarget]=useState<HTMLDivElement|null>(null)
  const nextTitleRequest = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (nextTitleRequest.current !== p.id) return
    nextTitleRequest.current = null
    titleRef.current?.focus({ preventScroll: true })
    const content = titleRef.current?.closest<HTMLElement>('.dialog-body')
    if (content) content.scrollTop = 0
  }, [p.id])

  return (
    <div className="panel-inner">
      <div className="panel-head">
        <span className="label">{compact ? 'Programme preview' : 'Selected programme'}</span>
        {isSelection && <button type="button" className="text-link" onClick={onClear}>Back to guide</button>}
      </div>

      {!compact && prefs.guideArt && (
        <div className="panel-art-frame">
          <ProgrammeArt programme={p} channel={channel} className="panel-art" retryControlTarget={programmeRetryTarget} />
        </div>
      )}

      {!compact && prefs.guideArt && <div className="programme-art-retry-slot" ref={setProgrammeRetryTarget} />}
      {channel && (
        <p className="panel-channel">
          {!compact && <ChannelMark channel={channel} size={28} />}
          <span>{channel.number} {channel.name}</span>
        </p>
      )}

      <h2 className="panel-title" ref={titleRef} tabIndex={-1} data-dialog-initial-focus>{p.title}</h2>
      {!compact && p.subtitle && <p className="panel-subtitle">{p.subtitle}</p>}

      {!compact && <div className="panel-badges">
        {prefs.showMediaRatings && ratings.map((entry,index) => (
          <AgeRatingBadge key={index} rating={entry.value} system={ratingSystemFromSource(entry.system)} showSourceLabel />
        ))}
        {p.isNew && <span className="pill badge-new">NEW</span>}
        {p.isRepeat && <span className="pill">Repeat</span>}
        {panelFormats.length > 0 && <span className="panel-badge-provenance">Source labels</span>}
        {panelFormats.map((b) => (
          <TechnicalBadge key={b} format={b} compact title={`Advertised source metadata: ${b}. This is not detected stream or device output.`} />
        ))}
        {replayAvailability === 'available' && <span className="pill">{onNow ? 'Start Over available' : 'Catch-up available'}</span>}
        {replayAvailability === 'unknown' && <span className="pill">{onNow ? 'Start-over archive window not reported by source' : 'Catch-up window not reported by source'}</span>}
      </div>}

      <div className="meta">
        <span className="panel-time-pill tnum">
          <Icon name="clock" size={13} />
          {dayLabel(p.start, now)}, {guideDetailClock(p.start, prefs.timeFormat)} to {guideDetailClock(p.stop, prefs.timeFormat)}
        </span>
        <span>{mins} min</span>
        {!compact && p.category && <span>{p.category}</span>}
        {!compact && p.episode && <span>{p.episode}</span>}
      </div>

      {p.stopEstimated && <p className="faint">The guide gives no end time; this is when the next programme starts.</p>}
      {!compact && onNow && <div className="panel-schedule-progress"><span>Scheduled progress</span><ProgressBar value={(now - p.start) / (p.stop - p.start)} label="Scheduled programme progress" /></div>}
      {p.desc && <p className="panel-desc">{p.desc}</p>}
      {!compact && p.credits && p.credits.length > 0 && (
        <p className="faint" style={{ fontSize: '0.82rem', marginTop: 6 }}>
          <strong>Credits:</strong> {p.credits.join(', ')}
        </p>
      )}

      {!compact && channel?.streamOptions && channel.streamOptions.length > 1 && (
        <div className="panel-servers-section">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            <Icon name="sources" size={14} />
            <span>Available Stream Servers ({channel.streamOptions.length})</span>
          </div>
          <div className="panel-servers-list">
            {channel.streamOptions.map((opt) => {
              const preferred = store.getPreferredServer(channel)?.id === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`panel-server-btn${preferred ? ' is-preferred' : ''}`}
                  onClick={() => {
                    const saved=store.setPreferredServer(channel.id, opt.id)
                    toast(saved?`Preferred server set to ${opt.name || opt.sourceName}`:store.userPreferences?.isWriteUnconfirmed?.()?'Preferred server change could not be confirmed. Reload this profile before retrying.':'Preferred server could not be saved. Last confirmed default retained.',{level:saved?'info':'error'})
                  }}
                >
                  <div className="panel-server-info">
                    <strong>{opt.name || opt.sourceName}</strong>
                    <span className="panel-server-meta">{opt.format ? opt.format.toUpperCase() : 'HLS Direct'}</span>
                  </div>
                  <span className="panel-server-badge">
                    {preferred ? 'Active' : opt.quality || opt.format?.toUpperCase() || 'HLS'}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="panel-actions">
        {onNow && channel && !hasActiveStreamSession && canTune && (
          <button type="button" className="btn btn-primary" onClick={() => onTune(channel)}>
            <Icon name="play" size={18} />Watch {channel.name}
          </button>
        )}
        {onNow && channel && !hasActiveStreamSession && !canTune && <span className="faint" role="status">No playable source connected</span>}
        {onNow && hasActiveStreamSession && channel && (
          <Link to={`/watch/${encodeURIComponent(channelRef(channel.id))}`} className="btn btn-primary">
            <Icon name="play" size={16} />Open player
          </Link>
        )}
        {existingRec?.status === 'completed' && (
          <Link to={`/watch/${encodeURIComponent(recordingRef(existingRec.id))}`} className="btn btn-primary">
            <Icon name="play" size={16} />Watch Recording
          </Link>
        )}
        {!compact && previousAttempt && (
          <div role="status">
            {previousAttempt.status === 'failed'
              ? `Recording failed${previousAttempt.errorMessage ? `: ${previousAttempt.errorMessage}` : '.'}`
              : 'Scheduled recording was cancelled.'}
            {previousAttempt.status === 'failed' && <Link to={`/recordings?diagnostic=${encodeURIComponent(previousAttempt.id)}`} className="text-link">View recording diagnostics</Link>}
          </div>
        )}
        {canManageRecording && ambiguousRecording && (
          <Link to="/recordings" className="btn btn-ghost">Review recordings</Link>
        )}
        {channel && !dvrReady && (!existingRec || !canManageRecording) && (
          <span className="faint" role="status">
            {dvrUnavailableMessage}
            {inNativeShell() && store.dvrAvailability === 'unavailable' && (
              <button type="button" className="text-link" onClick={() => { void store.refreshDvrState() }} aria-label="Retry DVR status check">
                Retry
              </button>
            )}
          </span>
        )}
        {dvrActionError && !showingScheduleReview && <span role="alert">{dvrActionError}</span>}
        {ended && (!compact || canCatchup) && (
          catchupAvailability !== 'unavailable' && catchupWatchRef ? (
            <Link
              to={`/watch/${encodeURIComponent(catchupWatchRef)}`}
              className="btn btn-primary"
            >
              <Icon name="play" size={16} />{catchupAvailability === 'unknown' ? 'Try Catch-up' : 'Watch on Catch-up'}
            </Link>
          ) : (
            <span className="faint">Catch-up unavailable for this broadcast</span>
          )
        )}
        {!compact && onNow && channel && startOverAvailability !== 'unavailable' && catchupWatchRef && (
          <Link
            to={`/watch/${encodeURIComponent(catchupWatchRef)}`}
            className="btn btn-secondary"
          >
            <Icon name="rotateCw" size={16} />{startOverAvailability === 'unknown' ? 'Try Start Over' : 'Start Over'}
          </Link>
        )}
        {canManageRecording && existingRec && needsCaptureReview && (
          <button type="button" className="btn btn-ghost" disabled={dvrBusy || store.recordingScheduleChangeIds.has(existingRec.id)}
            onClick={() => void reviewCurrentCapture(existingRec)}>
            <Icon name="refresh" size={16} />Check recording state
          </button>
        )}
        {canManageRecording && !needsCaptureReview && existingRec?.status === 'recording' && (
          <button type="button" className="btn btn-ghost" disabled={dvrBusy || store.recordingScheduleChangeIds.has(existingRec.id)}
            onClick={() => void runDvrAction(() => store.changeRecordingCapture(existingRec, 'stop'), `Stopped recording "${p.title}"`, {
              action: 'stop', channelId: existingRec.channelId, recordingId: existingRec.id, captureExpected: existingRec,
            })}>
            <Icon name="close" size={16} />Stop Recording
          </button>
        )}
        {canManageRecording && !needsCaptureReview && existingRec?.status === 'scheduled' && (
          <button type="button" className="btn btn-ghost" disabled={dvrBusy || store.recordingScheduleChangeIds.has(existingRec.id)}
            onClick={() => void runDvrAction(() => store.changeRecordingCapture(existingRec, 'cancel'), `Cancelled scheduled recording for "${p.title}"`, {
              action: 'cancel', channelId: existingRec.channelId, recordingId: existingRec.id, captureExpected: existingRec,
            })}>
            <Icon name="close" size={16} />Cancel Recording
          </button>
        )}
        {!existingRec && !ended && channel && canRecord && (onNow ? (
          <button type="button" className="btn btn-ghost" disabled={dvrBusy} onClick={recordNow}>
            <Icon name="record" size={16} />Record Now
          </button>
        ) : (
          showingScheduleReview ? (
            <section className="guide-overlap-review" ref={scheduleReviewRef} tabIndex={-1} aria-label="Review recording overlap">
              <h3>Recording times overlap</h3>
              <p>Including recording padding, this overlaps with:</p>
              <ul className="guide-overlap-list" tabIndex={overlaps.length > 2 ? 0 : undefined} aria-label="Overlapping recordings">
                {overlaps.map(rec => (
                  <li key={rec.id}>
                    <span className="guide-overlap-identity"><strong>{rec.title}</strong><span>{rec.channelName}</span></span>
                    <span className="guide-overlap-time">
                      {clock((rec.startTime - rec.paddingStartMins * 60) * 1000, prefs.timeFormat)}–{clock((rec.endTime + rec.paddingEndMins * 60) * 1000, prefs.timeFormat)}
                    </span>
                  </li>
                ))}
              </ul>
              <p>Your provider’s simultaneous recording limit is unknown. Scheduling does not change your existing recordings.</p>
              {dvrActionError && <p className="guide-overlap-error" role="alert">{dvrActionError}</p>}
              <div className="guide-overlap-actions" ref={scheduleReviewActionsRef}>
                <button type="button" className="btn btn-ghost" disabled={dvrBusy} onClick={() => {
                  setScheduleReview(null)
                  requestAnimationFrame(() => {
                    const trigger = scheduleButtonRef.current
                    if (!trigger) return
                    trigger.focus({ preventScroll: true })
                    revealInProgrammeDetails(trigger)
                  })
                }}>
                  Back without scheduling
                </button>
                <button type="button" className="btn btn-secondary" disabled={dvrBusy} onClick={scheduleProgramme}>
                  Schedule Anyway
                </button>
              </div>
            </section>
          ) : (
            <button ref={scheduleButtonRef} type="button" className="btn btn-ghost" disabled={dvrBusy}
              onClick={scheduleProgramme}>
              <Icon name="record" size={16} />Schedule Recording
            </button>
          )
        ))}
        {!compact && !ended && channel && dvrReady && !existingRule && globalRule && (
          <Link to="/recordings" className="btn btn-ghost">
            <Icon name="check" size={16} />Manage All-Channel Series Rule
          </Link>
        )}
        {!compact && !ended && channel && dvrReady && (existingRule || !globalRule) && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={dvrBusy}
            aria-pressed={Boolean(existingRule)}
            onClick={() => void runDvrAction(async () => {
              if (existingRule) {
                await store.deleteSeriesRule(existingRule.id)
              } else {
                const nowSecs = Math.floor(Date.now() / 1000)
                await store.saveSeriesRule({
                  id: `rule_${nowSecs}_${Math.random().toString(16).slice(2, 7)}`,
                  title: p.title,
                  channelId: channel.id,
                  recordType: 'all_episodes',
                  paddingStartMins: store.dvrConfig?.defaultPaddingStartMins ?? 2,
                  paddingEndMins: store.dvrConfig?.defaultPaddingEndMins ?? 5,
                  retentionDays: store.dvrConfig?.retentionDays ?? 30,
                  keepMaxEpisodes: null,
                  isActive: true,
                  createdAt: nowSecs,
                })
              }
            }, existingRule ? `Removed series rule for "${p.title}"` : `Created series recording rule for "${p.title}"`)}
          >
            <Icon name={existingRule ? 'check' : 'plus'} size={16} />
            {existingRule ? 'Series Rule Active' : 'Record Series'}
          </button>
        )}
        {!compact && !onNow && !ended && (
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={store.libraryAccess === 'unavailable' ? undefined : reminded}
            disabled={store.libraryAccess === 'unavailable'}
            onClick={(event) => {
              if (!reminded && checkAiring('upcoming') === null) return
              if (!reminded && store.prefs.reminderAlerts && event.nativeEvent.isTrusted) primeProgrammeReminderSound()
              if (store.toggleReminder(p.id) === false) { toast('Could not save the reminder.'); return }
              toast(reminded ? 'Reminder removed' : `Reminder saved for ${p.title}. Alerts arrive with the playback service.`)
            }}
          >
            <Icon name={reminded ? 'check' : 'bell'} size={18} />
            {reminded ? 'Reminder set' : 'Remind me'}
          </button>
        )}
        {!compact && channel && (
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={store.libraryAccess === 'unavailable' ? undefined : isFav}
            disabled={membership.unavailable || programmeFavouriteHeld || membership.isPending('favourites', channelRef(channel.id))}
            title={programmeFavouriteHeld ? 'Favourite belongs to another or multiple channel sources. This combined row cannot safely change it.' : undefined}
            onClick={() => {
              if (programmeFavouriteHeld || (programmeFavourite && !store.canChangeHomeChannelFavourite(channel.id, isFav))) return
              membership.change('favourites', channelRef(channel.id), !isFav,
                isFav ? `Removed ${channel.name} from favourites` : `Added ${channel.name} to favourites`)
            }}
          >
            <Icon name={isFav ? 'check' : 'heart'} size={16} />
            {isFav ? 'Favourited' : 'Add Favourite'}
          </button>
        )}
        {compact && onMore && <button type="button" className="btn btn-secondary" onClick={onMore}>More details<Icon name="right" size={16} /></button>}
      </div>

      {!compact && channel && (upcoming.length > 0 || upcomingLoading || upcomingFailed || programmeGuideRetry.pending) && (
        <div className="later">
          <h3 className="label">Later on {channel.name}</h3>
          {(upcomingLoading||programmeGuideRetry.pending) && <p className="panel-upcoming-status faint" role="status">Checking later listings…</p>}
          {upcomingFailed && <div className="panel-upcoming-status">
            <p className="faint" role="status">Could not check all later listings. Confirmed listings are retained.</p>
            <button type="button" className="btn btn-secondary" disabled={programmeGuideRetry.pending} onClick={()=>{void retryUpcoming()}}>Retry later listings</button>
          </div>}
          {upcoming.length > 0 && (
            <ul className="panel-upcoming-list">
              {upcoming.map((item) => (
                <li key={item.id}>
                  <button type="button" className="panel-upcoming-item" onClick={() => {
                    nextTitleRequest.current = item.id
                    onSelect(item)
                  }}>
                    <span className="panel-upcoming-when tnum faint">
                      {startOfDay(item.start) !== selectedProgrammeDay && <span>{dayLabel(item.start, now)}</span>}
                      <time dateTime={new Date(item.start).toISOString()}>{guideDetailClock(item.start, prefs.timeFormat)}</time>
                    </span>
                    <span className="panel-upcoming-title">{item.title}</span>
                    {store.library.reminders.includes(item.id) && <Icon name="bell" size={14} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
