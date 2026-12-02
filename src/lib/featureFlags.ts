/**
 * Universal Feature Flagging Engine for Kinora.
 * Controls progressive rollout, experimental feature isolation,
 * and user-configurable capabilities across desktop, mobile, and 10ft TV modes.
 */
import { useEffect, useState } from 'react'

export type FeatureFlagKey =
  | 'audioEnhancer'
  | 'timeshiftLive'
  | 'smartBinge'
  | 'syncPlay'
  | 'stalkerPortal'
  | 'mediaServers'
  | 'dlnaCasting'
  | 'traktScrobble'
  | 'liveMosaic'
  | 'voiceSearch'
  | 'smartCollections'
  | 'ambientScreensaver'
  | 'deadStreamTracker'
  | 'epgChannelMapping'
  | 'sourceDiscovery'

export type FlagCategory = 'playback' | 'integrations' | 'discovery' | 'system'
export type FlagStability = 'stable' | 'beta' | 'experimental'

export interface FeatureFlagMeta {
  key: FeatureFlagKey
  name: string
  description: string
  category: FlagCategory
  stability: FlagStability
  defaultValue: boolean
}

export const FEATURE_FLAGS: FeatureFlagMeta[] = [
  // Playback
  {
    key: 'audioEnhancer',
    name: 'Audio Enhancer DSP',
    description: 'Enables Web Audio equalizer, dialogue clarity boost, and night mode normalization in the player.',
    category: 'playback',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'timeshiftLive',
    name: 'Live TV Timeshift',
    description: 'Allows pausing, rewinding, and skipping through live broadcasts with instant Jump to Live.',
    category: 'playback',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'smartBinge',
    name: 'Smart Binge Autoplay',
    description: 'Displays next episode countdown overlays and auto-advances through episodic television.',
    category: 'playback',
    stability: 'stable',
    defaultValue: true,
  },

  // Integrations
  {
    key: 'syncPlay',
    name: 'SyncPlay Watch Parties',
    description: 'Synchronizes playback position, play/pause state, and rooms across connected windows on this device.',
    category: 'integrations',
    stability: 'beta',
    defaultValue: false,
  },
  {
    key: 'stalkerPortal',
    name: 'Stalker / MAG Middleware',
    description: 'Supports Ministra and Stalker IPTV portals with token authentication and channel discovery.',
    category: 'integrations',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'mediaServers',
    name: 'Personal Media Servers',
    description: 'Connects to remote Jellyfin, Emby, and Plex libraries with server-side transcode management.',
    category: 'integrations',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'dlnaCasting',
    name: 'DLNA / UPnP Casting',
    description: 'Discovers local network media renderers and streams media to smart televisions and receivers.',
    category: 'integrations',
    stability: 'beta',
    defaultValue: false,
  },
  {
    key: 'traktScrobble',
    name: 'Trakt.tv Scrobbling',
    description: 'Synchronizes viewing progress, watched status, and ratings with your Trakt account.',
    category: 'integrations',
    stability: 'beta',
    defaultValue: false,
  },

  // Discovery & Media Management
  {
    key: 'liveMosaic',
    name: 'Multi-Screen Mosaic Grid',
    description: 'Enables multi-channel 2x2, 3x3, 1+3, or 2x1 mosaic grids with instant focus-switching and quick-tune.',
    category: 'discovery',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'sourceDiscovery',
    name: 'Source Discovery Directory',
    description: 'Browses user-provided repository manifests, Markdown indexes, and JSON sources without hardcoded endpoints.',
    category: 'discovery',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'smartCollections',
    name: 'Dynamic Smart Collections',
    description: 'Automatically curates collections based on genres, decades, providers, and watched status.',
    category: 'discovery',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'epgChannelMapping',
    name: 'Manual XMLTV Guide Mapping',
    description: 'Allows overriding and pairing playlist channels with custom XMLTV programme feed identifiers.',
    category: 'discovery',
    stability: 'stable',
    defaultValue: true,
  },

  // System & Telemetry
  {
    key: 'ambientScreensaver',
    name: 'Ambient Screensaver',
    description: 'Shows full-bleed cinema artwork during idle periods with automatic suppression during video playback.',
    category: 'system',
    stability: 'stable',
    defaultValue: true,
  },
  {
    key: 'voiceSearch',
    name: 'Voice Search & Dictation',
    description: 'Uses speech recognition for hands-free query entry across catalogue and guide search fields.',
    category: 'system',
    stability: 'beta',
    defaultValue: false,
  },
  {
    key: 'deadStreamTracker',
    name: 'Dead Stream Health Monitor',
    description: 'Monitors stream failure rates, tracks recurring timeouts, and badges unstable channels.',
    category: 'system',
    stability: 'stable',
    defaultValue: true,
  },
]

export const STORAGE_KEY = 'kinora.feature_flags.v1'
export const EVENT_CHANGE = 'kinora-feature-flags-changed'
let inMemoryFlags: Record<FeatureFlagKey, boolean> | null = null
let persistenceFailed = false

/** Returns default flags mapping */
export function getDefaultFeatureFlags(): Record<FeatureFlagKey, boolean> {
  const defaults = {} as Record<FeatureFlagKey, boolean>
  for (const meta of FEATURE_FLAGS) {
    defaults[meta.key] = meta.defaultValue
  }
  return defaults
}

/** Reads current flags from storage, falling back to defaults */
export function getFeatureFlags(): Record<FeatureFlagKey, boolean> {
  const defaults = getDefaultFeatureFlags()
  try {
    const storage = getStorage()
    if (!storage) return inMemoryFlags ?? defaults
    if (persistenceFailed && inMemoryFlags) return inMemoryFlags
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return defaults
    const flags = { ...defaults }
    for (const meta of FEATURE_FLAGS) {
      const value = (parsed as Record<string, unknown>)[meta.key]
      if (typeof value === 'boolean') flags[meta.key] = value
    }
    return flags
  } catch {
    return inMemoryFlags ?? defaults
  }
}

/** Checks whether a specific feature flag is currently active */
export function isFeatureEnabled(key: FeatureFlagKey): boolean {
  const flags = getFeatureFlags()
  return flags[key] ?? true
}

/** Updates a single feature flag and notifies all listeners */
export function setFeatureFlag(key: FeatureFlagKey, enabled: boolean): boolean {
  const current = getFeatureFlags()
  const updated = { ...current, [key]: enabled }
  return saveAndDispatch(updated)
}

/** Batch updates feature flags and notifies all listeners */
export function setFeatureFlags(partial: Partial<Record<FeatureFlagKey, boolean>>): boolean {
  const current = getFeatureFlags()
  const updated = { ...current }
  for (const meta of FEATURE_FLAGS) {
    const value = partial[meta.key]
    if (typeof value === 'boolean') updated[meta.key] = value
  }
  return saveAndDispatch(updated)
}

/** Resets all feature flags to their standard defaults */
export function resetFeatureFlags(): boolean {
  return saveAndDispatch(getDefaultFeatureFlags())
}

function getStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function saveAndDispatch(flags: Record<FeatureFlagKey, boolean>): boolean {
  inMemoryFlags = { ...flags }
  const storage = getStorage()
  let persisted = false
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(flags))
      persisted = true
      persistenceFailed = false
    } catch {
      persistenceFailed = true
    }
  } else {
    persistenceFailed = true
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_CHANGE, { detail: { ...flags } }))
  }
  return persisted
}

/** React hook for observing a single feature flag */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const [enabled, setEnabled] = useState(() => isFeatureEnabled(key))

  useEffect(() => {
    const onUpdate = () => {
      setEnabled(isFeatureEnabled(key))
    }
    onUpdate()
    window.addEventListener(EVENT_CHANGE, onUpdate)
    window.addEventListener('storage', onUpdate)
    return () => {
      window.removeEventListener(EVENT_CHANGE, onUpdate)
      window.removeEventListener('storage', onUpdate)
    }
  }, [key])

  return enabled
}

/** React hook for managing all feature flags */
export function useAllFeatureFlags() {
  const [flags, setFlags] = useState(() => getFeatureFlags())

  useEffect(() => {
    const onUpdate = () => {
      setFlags(getFeatureFlags())
    }
    window.addEventListener(EVENT_CHANGE, onUpdate)
    window.addEventListener('storage', onUpdate)
    return () => {
      window.removeEventListener(EVENT_CHANGE, onUpdate)
      window.removeEventListener('storage', onUpdate)
    }
  }, [])

  return {
    flags,
    definitions: FEATURE_FLAGS,
    setFlag: setFeatureFlag,
    setFlags: setFeatureFlags,
    resetFlags: resetFeatureFlags,
  }
}
