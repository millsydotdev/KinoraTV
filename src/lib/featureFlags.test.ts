// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import {
  getDefaultFeatureFlags,
  getFeatureFlags,
  isFeatureEnabled,
  setFeatureFlag,
  setFeatureFlags,
  resetFeatureFlags,
  STORAGE_KEY,
  FEATURE_FLAGS,
} from './featureFlags'

describe('Feature Flags Engine', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('provides comprehensive default flags where core features are active', () => {
    const defaults = getDefaultFeatureFlags()
    expect(defaults.audioEnhancer).toBe(true)
    expect(defaults.timeshiftLive).toBe(true)
    expect(defaults.syncPlay).toBe(true)
    expect(defaults.stalkerPortal).toBe(true)
    expect(defaults.mediaServers).toBe(true)
    expect(defaults.liveMosaic).toBe(true)
    expect(defaults.sourceDiscovery).toBe(true)
  })

  it('reads default flags when storage is empty', () => {
    expect(isFeatureEnabled('syncPlay')).toBe(true)
    expect(isFeatureEnabled('liveMosaic')).toBe(true)
    const all = getFeatureFlags()
    expect(all.syncPlay).toBe(true)
  })

  it('updates a single flag and persists to localStorage', () => {
    setFeatureFlag('syncPlay', false)
    expect(isFeatureEnabled('syncPlay')).toBe(false)

    const raw = localStorage.getItem(STORAGE_KEY)
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!)
    expect(parsed.syncPlay).toBe(false)
  })

  it('batch updates flags cleanly', () => {
    setFeatureFlags({
      syncPlay: false,
      voiceSearch: false,
    })

    expect(isFeatureEnabled('syncPlay')).toBe(false)
    expect(isFeatureEnabled('voiceSearch')).toBe(false)
    expect(isFeatureEnabled('audioEnhancer')).toBe(true)
  })

  it('resets all flags back to defaults', () => {
    setFeatureFlags({
      syncPlay: false,
      liveMosaic: false,
      stalkerPortal: false,
    })

    expect(isFeatureEnabled('syncPlay')).toBe(false)
    resetFeatureFlags()
    expect(isFeatureEnabled('syncPlay')).toBe(true)
    expect(isFeatureEnabled('liveMosaic')).toBe(true)
    expect(isFeatureEnabled('stalkerPortal')).toBe(true)
  })

  it('contains valid metadata for all feature flags', () => {
    for (const flag of FEATURE_FLAGS) {
      expect(flag.key).toBeTruthy()
      expect(flag.name).toBeTruthy()
      expect(flag.description).toBeTruthy()
      expect(['playback', 'integrations', 'discovery', 'system']).toContain(flag.category)
      expect(['stable', 'beta', 'experimental']).toContain(flag.stability)
    }
  })
})
