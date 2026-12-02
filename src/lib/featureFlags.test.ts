// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  getDefaultFeatureFlags,
  getFeatureFlags,
  isFeatureEnabled,
  setFeatureFlag,
  setFeatureFlags,
  resetFeatureFlags,
  STORAGE_KEY,
  FEATURE_FLAGS,
  useFeatureFlag,
  type FeatureFlagKey,
} from './featureFlags'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Feature Flags Engine', () => {
  let storageDescriptor: PropertyDescriptor | undefined
  let root: Root | null = null
  let container: HTMLElement | null = null
  let observed: boolean | undefined

  beforeEach(() => {
    storageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    localStorage.clear()
    resetFeatureFlags()
    localStorage.clear()
  })

  afterEach(() => {
    if (root) {
      act(() => root?.unmount())
      root = null
    }
    container?.remove()
    container = null
    if (storageDescriptor) {
      Object.defineProperty(window, 'localStorage', storageDescriptor)
    } else {
      Reflect.deleteProperty(window, 'localStorage')
    }
    observed = undefined
  })

  function mountFlag(key: FeatureFlagKey) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    function Probe({ flagKey }: { flagKey: FeatureFlagKey }) {
      observed = useFeatureFlag(flagKey)
      return null
    }
    act(() => root?.render(createElement(Probe, { flagKey: key })))
    return (nextKey: FeatureFlagKey) => act(() => root?.render(createElement(Probe, { flagKey: nextKey })))
  }

  it('provides comprehensive default flags where core features are active', () => {
    const defaults = getDefaultFeatureFlags()
    expect(defaults.audioEnhancer).toBe(true)
    expect(defaults.timeshiftLive).toBe(true)
    expect(defaults.syncPlay).toBe(false)
    expect(defaults.stalkerPortal).toBe(true)
    expect(defaults.mediaServers).toBe(true)
    expect(defaults.liveMosaic).toBe(true)
    expect(defaults.sourceDiscovery).toBe(true)
  })

  it('reads default flags when storage is empty', () => {
    expect(isFeatureEnabled('syncPlay')).toBe(false)
    expect(isFeatureEnabled('liveMosaic')).toBe(true)
    const all = getFeatureFlags()
    expect(all.syncPlay).toBe(false)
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
    expect(isFeatureEnabled('syncPlay')).toBe(false)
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
      if (flag.stability === 'beta') expect(flag.defaultValue).toBe(false)
    }
  })

  it('ignores malformed stored values and unknown keys', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ syncPlay: 'false', liveMosaic: null, retiredFlag: false }))
    expect(getFeatureFlags().syncPlay).toBe(false)
    expect(getFeatureFlags().liveMosaic).toBe(true)
    expect(Object.keys(getFeatureFlags())).toEqual(Object.keys(getDefaultFeatureFlags()))
  })

  it('falls back to memory and reports failed writes when the storage getter throws', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Storage is blocked', 'SecurityError') },
    })
    expect(getFeatureFlags()).toEqual(getDefaultFeatureFlags())
    expect(setFeatureFlag('syncPlay', false)).toBe(false)
    expect(getFeatureFlags().syncPlay).toBe(false)
  })

  it('keeps subscribers in sync and reports a failed storage write', () => {
    const storage = window.localStorage
    const failingStorage = new Proxy(storage, {
      get(target, property) {
        if (property === 'setItem') return () => { throw new DOMException('Quota exceeded', 'QuotaExceededError') }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => failingStorage })
    mountFlag('syncPlay')
    expect(observed).toBe(false)
    let persisted = true
    act(() => { persisted = setFeatureFlag('syncPlay', false) })
    expect(persisted).toBe(false)
    expect(observed).toBe(false)
    expect(isFeatureEnabled('syncPlay')).toBe(false)
  })

  it('refreshes the observed value when its key changes', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ syncPlay: false }))
    const rerender = mountFlag('syncPlay')
    expect(observed).toBe(false)
    rerender('liveMosaic')
    expect(observed).toBe(true)
  })
})
