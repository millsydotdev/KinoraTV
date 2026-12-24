import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  findContentWidgetPlacement, HOME_CONTINUATION_WIDGET, HOME_EPG_WIDGET,
  isHomeHubScheduleSize, type HomeHubScheduleSize,
} from '../lib/contentWidgetRegistry'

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
  /** Independent visibility of the optional Live & Library schedule. */
  sideHubVisible?: boolean
  sideHubSize?: HomeHubScheduleSize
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
  { id: HOME_CONTINUATION_WIDGET.id, title: HOME_CONTINUATION_WIDGET.pickerTitle, visible: true, order: 1 },
  { id: HOME_EPG_WIDGET.id, title: HOME_EPG_WIDGET.pickerTitle, visible: true, order: 2 },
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
    const { id, title, visible, order, sideHubVisible, sideHubSize } = raw as Partial<HomeSectionSetting>
    if (typeof id !== 'string' || !known.has(id) || seen.has(id) ||
        typeof title !== 'string' || !title.trim() || typeof visible !== 'boolean' ||
        typeof order !== 'number' || !Number.isFinite(order)) continue
    seen.add(id)
    valid.push({
      id, title, visible, order,
      ...(id === HOME_EPG_WIDGET.id && typeof sideHubVisible === 'boolean' ? { sideHubVisible } : {}),
      ...(id === HOME_EPG_WIDGET.id && isHomeHubScheduleSize(sideHubSize) ? { sideHubSize } : {}),
    })
  }
  return valid.length ? valid : undefined
}

export function homeHubScheduleVisible(config: readonly HomeSectionSetting[]): boolean {
  return config.find(section => section.id === HOME_EPG_WIDGET.id)?.sideHubVisible ?? true
}

export function homeHubScheduleSize(config: readonly HomeSectionSetting[]): HomeHubScheduleSize {
  const size = config.find(section => section.id === HOME_EPG_WIDGET.id)?.sideHubSize
  return isHomeHubScheduleSize(size) ? size : 'standard'
}

function nextHomeSectionOrder(config: readonly HomeSectionSetting[]) {
  return config.reduce((last, section) => Math.max(last, section.order), 0) + 1
}

export function withHomeWidgetVisibility(config: HomeSectionSetting[], id: string, visible: boolean): HomeSectionSetting[] {
  const placement = findContentWidgetPlacement(id, 'home')
  if (!placement) return config
  const entry = config.find(section => section.id === id)
  if (Boolean(entry?.visible) === visible) return config
  return entry
    ? config.map(section => section.id === id ? { ...section, visible } : section)
    : [...config, { id, title: placement.pickerTitle, order: nextHomeSectionOrder(config), visible }]
}

function updateHomeHubSchedule(config: HomeSectionSetting[], patch: Pick<HomeSectionSetting, 'sideHubVisible' | 'sideHubSize'>): HomeSectionSetting[] {
  if (config.some(section => section.id === HOME_EPG_WIDGET.id)) {
    return config.map(section => section.id === HOME_EPG_WIDGET.id ? { ...section, ...patch } : section)
  }
  // A legacy partial layout did not mount the missing main rail. Editing
  // the side panel must not introduce it or fill other missing rows.
  return [...config, {
    id: HOME_EPG_WIDGET.id, title: HOME_EPG_WIDGET.pickerTitle, visible: false,
    order: nextHomeSectionOrder(config), ...patch,
  }]
}

export function withHomeHubScheduleVisibility(config: HomeSectionSetting[], visible: boolean): HomeSectionSetting[] {
  return homeHubScheduleVisible(config) === visible ? config : updateHomeHubSchedule(config, { sideHubVisible: visible })
}

export function withHomeHubScheduleSize(config: HomeSectionSetting[], size: unknown): HomeSectionSetting[] {
  if (!isHomeHubScheduleSize(size) || homeHubScheduleSize(config) === size) return config
  return updateHomeHubSchedule(config, { sideHubSize: size })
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
  const ownerToken = useMemo(() => ({}), [profileId])
  const latestOwnerData = useRef({ owner: ownerToken, loadedProfile, data })
  useLayoutEffect(() => { latestOwnerData.current = { owner: ownerToken, loadedProfile, data } }, [ownerToken, loadedProfile, data])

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

  /** Explicit resource visibility action, checked against the current profile and authoritative write. */
  const setItemHiddenChecked = useCallback((ref: string, hidden: boolean): boolean => {
    const latest = latestOwnerData.current
    if (latest.owner !== ownerToken || latest.loadedProfile !== profileId) return false
    const previous = latest.data
    if (previous.hiddenItems.includes(ref) === hidden) return true
    const next = { ...previous, hiddenItems: hidden ? [...previous.hiddenItems, ref] : previous.hiddenItems.filter(id => id !== ref) }
    cancelSavedTimer()
    try { localStorage.setItem(`kinora.userPreferences.v1.${profileId}`, JSON.stringify(next)) }
    catch { setSaveState('error'); return false }
    if (profileId === 'default') { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {} }
    latestOwnerData.current = { owner: ownerToken, loadedProfile: profileId, data: next }
    setData(next)
    publishSaved()
    return true
  }, [ownerToken, profileId, cancelSavedTimer, publishSaved])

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

  /** A preferred server is a durable profile choice, not an optimistic
   * decoder selection. Preserve the current canonical record and unrelated
   * preferences, and only publish a read-back-confirmed owner write. */
  const commitPreferredServer = useCallback((channelId:string,variantId:string|null,authorize:()=>boolean):boolean=>{
    const admitted=()=>authorize()&&latestOwnerData.current.owner===ownerToken&&latestOwnerData.current.loadedProfile===profileId
    if(!channelId||['__proto__','constructor','prototype'].includes(channelId)||variantId===''||!admitted())return false
    const key=`kinora.userPreferences.v1.${profileId}`
    let previousRaw:string|null=null,written:string|undefined
    cancelSavedTimer()
    try{
      previousRaw=localStorage.getItem(key)
      const current=previousRaw===null?latestOwnerData.current.data:JSON.parse(previousRaw)
      if(!current||typeof current!=='object'||Array.isArray(current)||current.version!==1)throw new Error('Invalid canonical preferences')
      const map=Object.prototype.hasOwnProperty.call(current,'preferredServers')?current.preferredServers:{}
      if(!map||typeof map!=='object'||Array.isArray(map)||Object.entries(map).some(([k,v])=>
        !k||['__proto__','constructor','prototype'].includes(k)||typeof v!=='string'||!v))
        throw new Error('Invalid preferred server preferences')
      const nextPreferred={...map}
      if(variantId===null)delete nextPreferred[channelId]
      else nextPreferred[channelId]=variantId
      const next={...current,preferredServers:nextPreferred}
      const json=JSON.stringify(next)
      if(!admitted()||localStorage.getItem(key)!==previousRaw)throw new Error('Preferred server owner or record changed')
      if(json!==previousRaw){
        written=json
        localStorage.setItem(key,json)
      }
      if(localStorage.getItem(key)!==json||!admitted())throw new Error('Preferred server write not confirmed')
      const model={...latestOwnerData.current.data,preferredServers:nextPreferred}
      // Canonical profile is authoritative. Alias remains compatibility only.
      if(profileId==='default'&&admitted())try{localStorage.setItem(STORAGE_KEY,json)}catch{}
      if(!admitted())throw new Error('Preferred server owner changed after confirmation')
      latestOwnerData.current={owner:ownerToken,loadedProfile:profileId,data:model}
      setData(model)
      publishSaved()
      return true
    }catch{
      // Roll back only our exact bytes. Never overwrite another writer or an
      // unreadable outcome. The last confirmed in-memory preference remains.
      try{
        if(written!==undefined&&localStorage.getItem(key)===written){
          if(previousRaw===null)localStorage.removeItem(key)
          else localStorage.setItem(key,previousRaw)
        }
      }catch{}
      if(admitted())setSaveState('error')
      return false
    }
  },[ownerToken,profileId,cancelSavedTimer,publishSaved])
  const setPreferredServer=useCallback((channelId:string,variantId:string,authorize:()=>boolean)=>
    commitPreferredServer(channelId,variantId,authorize),[commitPreferredServer])
  const resetPreferredServer=useCallback((channelId:string,authorize:()=>boolean)=>
    commitPreferredServer(channelId,null,authorize),[commitPreferredServer])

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
    setItemHiddenChecked,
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
