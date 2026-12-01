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
    description: 'Synchronizes playback position, play/pause state, and rooms across connected client devices.',
    category: 'integrations',
    stability: 'beta',
    defaultValue: true,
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
    defaultValue: true,
  },
  {
    key: 'traktScrobble',
    name: 'Trakt.tv Scrobbling',
    description: 'Synchronizes viewing progress, watched status, and ratings with your Trakt account.',
    category: 'integrations',
    stability: 'beta',
    defaultValue: true,
  },

  // Discovery & Media Management
  {
    key: 'liveMosaic',
    name: 'Multi-Screen Mosaic Grid',
    description: 'Enables concurrent multi-channel playback in a 2x2 or 3x3 mosaic grid with quick-tune.',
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
    defaultValue: true,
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
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<Record<FeatureFlagKey, boolean>>
    return { ...defaults, ...parsed }
  } catch {
    return defaults
  }
}

/** Checks whether a specific feature flag is currently active */
export function isFeatureEnabled(key: FeatureFlagKey): boolean {
  const flags = getFeatureFlags()
  return flags[key] ?? true
}

/** Updates a single feature flag and notifies all listeners */
export function setFeatureFlag(key: FeatureFlagKey, enabled: boolean): void {
  const current = getFeatureFlags()
  const updated = { ...current, [key]: enabled }
  saveAndDispatch(updated)
}

/** Batch updates feature flags and notifies all listeners */
export function setFeatureFlags(partial: Partial<Record<FeatureFlagKey, boolean>>): void {
  const current = getFeatureFlags()
  const updated = { ...current, ...partial }
  saveAndDispatch(updated)
}

/** Resets all feature flags to their standard defaults */
export function resetFeatureFlags(): void {
  saveAndDispatch(getDefaultFeatureFlags())
}

function saveAndDispatch(flags: Record<FeatureFlagKey, boolean>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(flags))
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENT_CHANGE, { detail: flags }))
}

/** React hook for observing a single feature flag */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const [enabled, setEnabled] = useState(() => isFeatureEnabled(key))

  useEffect(() => {
    const onUpdate = () => {
      setEnabled(isFeatureEnabled(key))
    }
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
