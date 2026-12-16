import { useCallback, useEffect, useRef, useState } from 'react'

export type RatingValue = 'like' | 'dislike' | 'strong-like' | 1 | 2 | 3 | 4 | 5

export type DislikeReason =
  | 'not-my-type'
  | 'already-watched'
  | 'poor-quality'
  | 'not-interested-in-genre'
  | 'dont-recommend-similar'
  | 'other'

export interface DislikeFeedback {
  reason: DislikeReason
  timestamp: number
}

export interface HomeSectionSetting {
  id: string
  title: string
  visible: boolean
  order: number
}

export interface UserPreferencesData {
  version: 1
  ratings: Record<string, RatingValue>
  dislikeFeedback: Record<string, DislikeFeedback>
  hiddenItems: string[]
  homeSectionsConfig: HomeSectionSetting[]
  /** A checked profile edit supersedes the old separate Home-only key. */
  homeSectionsCommitted?: true
  cardDensity: 'compact' | 'comfortable' | 'spacious'
  channelSortOrder: 'number' | 'name' | 'epg'
  lastActiveScreen: string
  preferredServers?: Record<string, string>
  autoFallbackEnabled?: boolean
  liveTvGroupingMode?: 'canonical' | 'provider'
  viewMode?: 'desktop' | 'tv'
}

const STORAGE_KEY = 'kinora.userPreferences.v1'

export const DEFAULT_HOME_SECTIONS: HomeSectionSetting[] = [
  { id: 'continue-watching', title: 'Continue Watching', visible: true, order: 1 },
  { id: 'live-tv-right-now', title: 'Live TV Right Now', visible: true, order: 2 },
  { id: 'trending-popular', title: 'Movies', visible: true, order: 3 },
  { id: 'series-rail', title: 'Series & TV Shows', visible: true, order: 4 },
  { id: 'explore-genres', title: 'Explore Genres', visible: true, order: 5 },
  { id: 'recommended-for-you', title: 'Recommended for You', visible: true, order: 6 },
  { id: 'because-you-watched', title: 'Because You Watched', visible: true, order: 7 },
  { id: 'cultural-vault', title: 'Archive Sources', visible: true, order: 8 },
  { id: 'radio-audio', title: 'Live Radio & Spoken Audio', visible: true, order: 9 },
  { id: 'favourites-rail', title: 'Your Favourites', visible: true, order: 10 },
  { id: 'recently-added', title: 'Recently Added', visible: true, order: 11 },
]

export function normalizeHomeSections(value: unknown): HomeSectionSetting[] | undefined {
  if (!Array.isArray(value)) return undefined
  const known = new Set(DEFAULT_HOME_SECTIONS.map(({ id }) => id))
  const seen = new Set<string>()
  const valid: HomeSectionSetting[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue
    const { id, title, visible, order } = raw as Partial<HomeSectionSetting>
    if (typeof id !== 'string' || !known.has(id) || seen.has(id) ||
        typeof title !== 'string' || !title.trim() || typeof visible !== 'boolean' ||
        typeof order !== 'number' || !Number.isFinite(order)) continue
    seen.add(id)
    valid.push({ id, title, visible, order })
  }
  return valid.length ? valid : undefined
}

export const initialUserPreferences: UserPreferencesData = {
  version: 1,
  ratings: {},
  dislikeFeedback: {},
  hiddenItems: [],
  homeSectionsConfig: DEFAULT_HOME_SECTIONS,
  cardDensity: 'comfortable',
  channelSortOrder: 'epg',
  lastActiveScreen: '/',
  preferredServers: {},
  autoFallbackEnabled: true,
  liveTvGroupingMode: 'provider',
}

function readLegacyHomeSections(profileId: string): HomeSectionSetting[] | undefined {
  try {
    const raw = localStorage.getItem(`kinora.home_sections.v1.${profileId}`)
    return raw ? normalizeHomeSections(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

export function loadUserPreferences(profileId = 'default'): UserPreferencesData {
  try {
    const key = profileId ? `kinora.userPreferences.v1.${profileId}` : STORAGE_KEY
    let raw = localStorage.getItem(key)
    if (!raw && profileId === 'default') {
      // Seamlessly migrate legacy global preferences into default profile
      raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        try {
          localStorage.setItem(key, raw)
        } catch {}
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferencesData>
      if (parsed && parsed.version === 1) {
        const ratings = parsed.ratings ?? {}
        const dislikeFeedback = Object.fromEntries(
          Object.entries(parsed.dislikeFeedback ?? {}).filter(([ref]) => ratings[ref] === 'dislike'),
        )
        return {
          version: 1,
          ratings,
          dislikeFeedback,
          hiddenItems: Array.isArray(parsed.hiddenItems) ? parsed.hiddenItems : [],
          homeSectionsConfig: (parsed.homeSectionsCommitted === true ? undefined : readLegacyHomeSections(profileId)) ??
            normalizeHomeSections(parsed.homeSectionsConfig) ?? DEFAULT_HOME_SECTIONS,
          ...(parsed.homeSectionsCommitted === true && { homeSectionsCommitted: true as const }),
          cardDensity: parsed.cardDensity ?? 'comfortable',
          channelSortOrder: parsed.channelSortOrder ?? 'epg',
          lastActiveScreen: parsed.lastActiveScreen ?? '/',
          preferredServers: typeof parsed.preferredServers === 'object' && parsed.preferredServers !== null ? parsed.preferredServers : {},
          autoFallbackEnabled: typeof parsed.autoFallbackEnabled === 'boolean' ? parsed.autoFallbackEnabled : true,
          liveTvGroupingMode: parsed.liveTvGroupingMode === 'canonical' ? 'canonical' : 'provider',
        }
      }
    }
  } catch {
    // Fallback on corrupt or unavailable storage
  }
  const legacySections = readLegacyHomeSections(profileId)
  return legacySections ? { ...initialUserPreferences, homeSectionsConfig: legacySections } : initialUserPreferences
}

export function useUserPreferencesStore(profileId = 'default') {
  const [data, setData] = useState<UserPreferencesData>(() => loadUserPreferences(profileId))
  const [loadedProfile, setLoadedProfile] = useState(profileId)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

  const savedTimer = useRef<number | undefined>(undefined)
  const cancelSavedTimer = useCallback(() => {
    window.clearTimeout(savedTimer.current)
    savedTimer.current = undefined
  }, [])
  const publishSaved = useCallback(() => {
    cancelSavedTimer()
    setSaveState('saved')
    savedTimer.current = window.setTimeout(() => setSaveState('idle'), 1500)
  }, [cancelSavedTimer])

  useEffect(() => {
    setData(loadUserPreferences(profileId))
    setLoadedProfile(profileId)
    setSaveState('idle')
    return cancelSavedTimer
  }, [profileId, cancelSavedTimer])

  const persist = useCallback((next: UserPreferencesData) => {
    setData(next)
    cancelSavedTimer()
    setSaveState('saving')
    try {
      const key = profileId ? `kinora.userPreferences.v1.${profileId}` : STORAGE_KEY
      const json = JSON.stringify(next)
      localStorage.setItem(key, json)
      if (profileId === 'default') {
        localStorage.setItem(STORAGE_KEY, json)
      }
      publishSaved()
    } catch {
      setSaveState('error')
    }
  }, [profileId, cancelSavedTimer, publishSaved])

  const refreshRestoredPreferences = useCallback(() => {
    setData(loadUserPreferences(profileId))
    setSaveState('saved')
  }, [profileId])

  const restorePreferences = useCallback((value: unknown): boolean => {
    if (!value || typeof value !== 'object' || (value as Partial<UserPreferencesData>).version !== 1) return false
    try {
      localStorage.setItem(`kinora.userPreferences.v1.${profileId}`, JSON.stringify(value))
    } catch {
      setSaveState('error')
      return false
    }
    refreshRestoredPreferences()
    return true
  }, [profileId, refreshRestoredPreferences])

  const setRating = useCallback(
    (ref: string, val: RatingValue | null) => {
      setData((prev) => {
        const nextRatings = { ...prev.ratings }
        if (val === null) {
          delete nextRatings[ref]
        } else {
          nextRatings[ref] = val
        }
        const dislikeFeedback = { ...prev.dislikeFeedback }
        if (val !== 'dislike') delete dislikeFeedback[ref]
        const next = { ...prev, ratings: nextRatings, dislikeFeedback }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const setDislikeFeedback = useCallback(
    (ref: string, reason: DislikeReason) => {
      setData((prev) => {
        const nextDislike = {
          ...prev.dislikeFeedback,
          [ref]: { reason, timestamp: Date.now() },
        }
        const nextRatings = {
          ...prev.ratings,
          [ref]: 'dislike' as const,
        }
        const next = { ...prev, dislikeFeedback: nextDislike, ratings: nextRatings }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const hideItem = useCallback(
    (ref: string) => {
      setData((prev) => {
        if (prev.hiddenItems.includes(ref)) return prev
        const next = { ...prev, hiddenItems: [...prev.hiddenItems, ref] }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const unhideItem = useCallback(
    (ref: string) => {
      setData((prev) => {
        const next = { ...prev, hiddenItems: prev.hiddenItems.filter((id) => id !== ref) }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const isItemHidden = useCallback(
    (ref: string) => data.hiddenItems.includes(ref),
    [data.hiddenItems],
  )

  const commitHomeSettings = useCallback((patch: Partial<Pick<UserPreferencesData,
    'cardDensity' | 'homeSectionsConfig' | 'homeSectionsCommitted'>>): boolean => {
    if (loadedProfile !== profileId) return false
    const next = { ...data, ...patch }
    cancelSavedTimer()
    try {
      localStorage.setItem(`kinora.userPreferences.v1.${profileId}`, JSON.stringify(next))
    } catch {
      setSaveState('error')
      return false
    }
    if (profileId === 'default') {
      // Compatibility alias isn't the authoritative Home write.
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
    }
    setData(next)
    publishSaved()
    return true
  }, [data, loadedProfile, profileId, cancelSavedTimer, publishSaved])

  const setHomeSectionsConfig = useCallback(
    (config: HomeSectionSetting[]): boolean => commitHomeSettings({ homeSectionsConfig: config, homeSectionsCommitted: true }),
    [commitHomeSettings],
  )

  const setCardDensity = useCallback(
    (density: UserPreferencesData['cardDensity'], resetSections?: HomeSectionSetting[]): boolean => commitHomeSettings({
      cardDensity: density,
      ...(resetSections && { homeSectionsConfig: resetSections, homeSectionsCommitted: true as const }),
    }),
    [commitHomeSettings],
  )

  const setChannelSortOrder = useCallback(
    (order: 'number' | 'name' | 'epg') => {
      setData((prev) => {
        const next = { ...prev, channelSortOrder: order }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const setLastActiveScreen = useCallback(
    (screen: string) => {
      setData((prev) => {
        const next = { ...prev, lastActiveScreen: screen }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const setPreferredServer = useCallback(
    (channelId: string, variantId: string) => {
      setData((prev) => {
        const nextPreferred = { ...(prev.preferredServers ?? {}), [channelId]: variantId }
        const next = { ...prev, preferredServers: nextPreferred }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const resetPreferredServer = useCallback(
    (channelId: string) => {
      setData((prev) => {
        const nextPreferred = { ...(prev.preferredServers ?? {}) }
        delete nextPreferred[channelId]
        const next = { ...prev, preferredServers: nextPreferred }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const setAutoFallbackEnabled = useCallback(
    (enabled: boolean) => {
      setData((prev) => {
        const next = { ...prev, autoFallbackEnabled: enabled }
        persist(next)
        return next
      })
    },
    [persist],
  )

  const setLiveTvGroupingMode = useCallback(
    (mode: 'canonical' | 'provider') => {
      setData((prev) => {
        const next = { ...prev, liveTvGroupingMode: mode }
        persist(next)
        return next
      })
    },
    [persist],
  )

  return {
    preferences: loadedProfile === profileId ? data : initialUserPreferences,
    saveState: loadedProfile === profileId ? saveState : 'idle' as const,
    restorePreferences,
    refreshRestoredPreferences,
    setRating,
    setDislikeFeedback,
    hideItem,
    unhideItem,
    isItemHidden,
    setHomeSectionsConfig,
    setCardDensity,
    setChannelSortOrder,
    setLastActiveScreen,
    setPreferredServer,
    resetPreferredServer,
    setAutoFallbackEnabled,
    setLiveTvGroupingMode,
  }
}
