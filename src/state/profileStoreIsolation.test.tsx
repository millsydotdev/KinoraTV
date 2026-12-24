// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProfileProvider, useProfiles } from './profiles'
import { seedProfileRegistryFixture } from './profileRegistry.fixture'
import { defaultPrefs, StoreProvider, useStore } from './store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('profile store isolation', () => {
  let root: Root
  let host: HTMLDivElement
  let profiles: ReturnType<typeof useProfiles> | null = null
  let store: ReturnType<typeof useStore> | null = null

  function Harness() {
    const profileContext = useProfiles()
    const storeContext = useStore()
    useEffect(() => {
      profiles = profileContext
      store = storeContext
    })
    return null
  }

  beforeEach(() => {
    localStorage.clear()
    seedProfileRegistryFixture()
    profiles = null
    store = null
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('switches library and preferences together without copying the previous profile', async () => {
    localStorage.setItem('kinora.library.v2', JSON.stringify({ recentSearches: ['adult'], watched: [], watchlist: [] }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, themeMode: 'light', reduceTransparency: true, appearance: { ...defaultPrefs.appearance, environmentTint: '#ff00aa' } }))
    let profileId = ''

    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Harness /></StoreProvider></ProfileProvider>)
    })
    await act(async () => {
      profileId = profiles!.addProfile('Kids', true).id
    })
    localStorage.setItem(`kinora.library.v2.${profileId}`, JSON.stringify({ recentSearches: ['kids'], watched: [], watchlist: [] }))
    localStorage.setItem(`kinora.prefs.v2.${profileId}`, JSON.stringify({ ...defaultPrefs, themeMode: 'midnight', appearance: { ...defaultPrefs.appearance, accentDistribution: 'minimal' } }))
    await act(async () => {
      profiles!.switchProfile(profileId)
    })

    expect(store?.library.recentSearches).toEqual(['kids'])
    expect(store?.prefs.themeMode).toBe('midnight')
    expect(store?.prefs.reduceTransparency).toBe(false)
    expect(store?.prefs.appearance.accentDistribution).toBe('minimal')
    expect(store?.prefs.appearance.environmentTint).toBe(defaultPrefs.appearance.environmentTint)
    expect(JSON.parse(localStorage.getItem(`kinora.library.v2.${profileId}`)!).recentSearches).toEqual(['kids'])
    expect(JSON.parse(localStorage.getItem(`kinora.prefs.v2.${profileId}`)!).themeMode).toBe('midnight')
    expect(JSON.parse(localStorage.getItem(`kinora.prefs.v2.${profileId}`)!).appearance.accentDistribution).toBe('minimal')
  })

  it('restores onboarding progress from the profile being switched to', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Harness /></StoreProvider></ProfileProvider>)
    })
    await act(async () => {
      store!.beginSetup('easy', 'appearance')
    })
    const primaryProgress = JSON.parse(localStorage.getItem('kinora.onboarding.v2')!)
    let profileId = ''

    await act(async () => { profileId = profiles!.addProfile('Kids', true).id })
    await act(async () => { profiles!.switchProfile(profileId) })
    expect(store).toMatchObject({ setupStatus: 'not_started', setupStep: 'welcome' })

    await act(async () => {
      store!.beginSetup('advanced', 'books')
    })
    await act(async () => { profiles!.switchProfile('default') })
    expect(store).toMatchObject({ setupStatus: 'in_progress', setupPath: 'easy', setupStep: 'appearance' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')!)).toMatchObject(primaryProgress)

    await act(async () => { profiles!.switchProfile(profileId) })
    expect(store).toMatchObject({ setupStatus: 'in_progress', setupPath: 'advanced', setupStep: 'books' })
    expect(JSON.parse(localStorage.getItem(`kinora.onboarding.v2.${profileId}`)!).step).toBe('books')
  })

  it('keeps a session-only setup recovery continuation scoped to its profile', async () => {
    localStorage.setItem('kinora.onboarding.v2', '{damaged')
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Harness /></StoreProvider></ProfileProvider>)
    })
    await act(async () => { store!.continueSetupRecovery() })
    expect(store).toMatchObject({ setupDone: true, setupStatus: 'recovery_required' })

    let profileId = ''
    await act(async () => { profileId = profiles!.addProfile('Kids', true).id })
    await act(async () => { profiles!.switchProfile(profileId) })
    expect(store).toMatchObject({ setupDone: false, setupStatus: 'not_started' })

    await act(async () => { profiles!.switchProfile('default') })
    expect(store).toMatchObject({ setupDone: true, setupStatus: 'recovery_required' })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')
  })

  it('applies repeated favourite and watchlist add/remove commands idempotently', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Harness /></StoreProvider></ProfileProvider>)
    })
    await act(async () => {
      store!.toggleFavourite('movie:one', 'add')
      store!.toggleFavourite('movie:one', 'add')
      store!.toggleWatchlist('movie:one', 'add')
      store!.toggleWatchlist('movie:one', 'add')
    })
    expect(store?.library.favourites).toContain('movie:one')
    expect(store?.library.favourites.filter((ref) => ref === 'movie:one')).toHaveLength(1)
    expect(store?.library.watchlist).toContain('movie:one')
    expect(store?.library.watchlist.filter((ref) => ref === 'movie:one')).toHaveLength(1)

    await act(async () => {
      store!.toggleFavourite('movie:one', 'remove')
      store!.toggleFavourite('movie:one', 'remove')
      store!.toggleWatchlist('movie:one', 'remove')
      store!.toggleWatchlist('movie:one', 'remove')
    })
    expect(store?.library.favourites).not.toContain('movie:one')
    expect(store?.library.watchlist).not.toContain('movie:one')
  })
})
