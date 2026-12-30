// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { StoreProvider } from '../state/store'
import { DEFAULT_HOME_SECTIONS, initialUserPreferences } from '../state/userPreferences'
import { ProfileProvider } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { LocalMediaProvider } from '../state/localMedia'
import { ToastProvider } from '../components/Toast'
import { NotificationProvider } from '../components/Notifications'
import { Home } from './Home'

beforeEach(() => seedProfileRegistryFixture())
afterEach(clearProfileRegistryFixture)

describe('Home Redesign Layout and Visual Composition', () => {
  it('renders the two-column home layout container with independent content flow', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <ProfileProvider>
          <StoreProvider>
            <LocalMediaProvider>
              <NotificationProvider>
                <ToastProvider>
                  <Home />
                </ToastProvider>
              </NotificationProvider>
            </LocalMediaProvider>
          </StoreProvider>
        </ProfileProvider>
      </MemoryRouter>,
    )

    // Verify root layout container exists
    expect(html).toContain('home-layout-container')

    // Verify main flow column exists
    expect(html).toContain('home-main-flow')

    // Verify hero section is inside main flow
    expect(html).toContain('home-hero-cinematic')

    // Verify content rails are immediately inside main flow below the hero
    expect(html).toContain('home-body')

    // Live & Library drawer is in the DOM, closed by default
    expect(html).toContain('home-side-hub')
    expect(html).toContain('home-side-hub-header')
    expect(html).toContain('home-side-hub-collapse-btn')

    // Verify companion dashboard elements are present
    expect(html).toContain('home-mini-live-card')
    expect(html).toContain('Capacity unavailable')
    expect(html).not.toContain('No live feed')
    expect(html).toContain('home-quick-actions-bar')
    expect(html).toContain('home-library-hud')

    // Verify PageHeader has the hub toggle button
    expect(html).toContain('header-hub-toggle-btn')
    expect(html).toContain('home-side-hub material-surface is-collapsed')
    expect(html).not.toContain('home-side-hub-backdrop')
  })

  it('opens the Live & Library drawer, changes the actual schedule by arrow key and restores the opener', async () => {
    const prefsKey = 'kinora.prefs.v2'
    const userPrefsKey = 'kinora.userPreferences.v1.default'
    const previousPrefs = localStorage.getItem(prefsKey)
    const previousUserPrefs = localStorage.getItem(userPrefsKey)
    localStorage.setItem(prefsKey, JSON.stringify({ demoMode: true }))
    // This gesture test exercises the actual Home page, drawer, demo schedule
    // and providers. A supported customised layout hides unrelated discovery
    // rails (which the full default composition tests above/below cover).
    // Preserve every configured section ID so defaults cannot reintroduce a rail;
    // sideHubVisible is independent of the main rail visibility.
    localStorage.setItem(userPrefsKey, JSON.stringify({
      ...initialUserPreferences,
      homeSectionsCommitted: true,
      homeHubActivityVisibility: { playback: true, tasks: false },
      homeSectionsConfig: DEFAULT_HOME_SECTIONS.map((section) => ({
        ...section,
        visible: false,
        ...(section.id === 'live-tv-right-now' && { sideHubVisible: true }),
      })),
    }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/']}>
            <ProfileProvider><StoreProvider><LocalMediaProvider><NotificationProvider><ToastProvider>
              <Home />
            </ToastProvider></NotificationProvider></LocalMediaProvider></StoreProvider></ProfileProvider>
          </MemoryRouter>,
        )
      })
      const toggle = host.querySelector<HTMLButtonElement>('.header-hub-toggle-btn')!
      const hub = () => host.querySelector('.home-side-hub')!
      expect(hub().classList.contains('is-collapsed')).toBe(true)
      // The page keeps one full-width column whether the drawer is open or not
      expect(host.querySelector('.home-layout-container')!.className).toBe('home-layout-container')
      await act(async () => { toggle.focus(); toggle.click() })
      expect(hub().classList.contains('is-collapsed')).toBe(false)
      expect(hub().querySelector('[aria-label="Background tasks"]')).toBeNull()
      expect(hub().querySelector('[aria-label="Live TV playback"] [role="status"]')?.textContent).toBe('No active live TV')
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      expect(host.querySelector('.home-side-hub-backdrop')).not.toBeNull()
      expect(host.querySelector('.home-side-hub-edge-tab')).toBeNull()
      const [nowTab, nextTab] = hub().querySelectorAll<HTMLButtonElement>('[role="tab"]')
      if (!nowTab || !nextTab) throw new Error("Expected both schedule tabs")
      const panel = hub().querySelector('[role="tabpanel"]')!
      expect(nowTab.getAttribute('aria-selected')).toBe('true')
      const current = panel.textContent
      await act(async () => {
        nowTab.focus()
        nowTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      })
      expect(nextTab.getAttribute('aria-selected')).toBe('true')
      expect(nowTab.tabIndex).toBe(-1)
      expect(document.activeElement).toBe(nextTab)
      expect(panel.textContent).not.toBe(current)
      expect(panel.getAttribute('aria-labelledby')).toBe(nextTab.id)
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(hub().classList.contains('is-collapsed')).toBe(true)
      expect(host.querySelector('.home-side-hub-backdrop')).toBeNull()
      expect(document.activeElement).toBe(toggle)
      await act(async () => { toggle.click() })
      expect(hub().classList.contains('is-collapsed')).toBe(false)
      await act(async () => { host.querySelector<HTMLElement>('.home-side-hub-backdrop')!.click() })
      expect(hub().classList.contains('is-collapsed')).toBe(true)
      expect(document.activeElement).toBe(toggle)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      if (previousPrefs === null) localStorage.removeItem(prefsKey)
      else localStorage.setItem(prefsKey, previousPrefs)
      if (previousUserPrefs === null) localStorage.removeItem(userPrefsKey)
      else localStorage.setItem(userPrefsKey, previousUserPrefs)
    }
  })

  it('updates the Home hero collection action from its confirmed membership state', async () => {
    const storage = Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index)!
      return [key, localStorage.getItem(key)!] as const
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/']}>
            <ProfileProvider><StoreProvider initialDemo><LocalMediaProvider><NotificationProvider><ToastProvider>
              <Home />
            </ToastProvider></NotificationProvider></LocalMediaProvider></StoreProvider></ProfileProvider>
          </MemoryRouter>,
        )
      })
      const action = () => host.querySelector<HTMLButtonElement>('.home-btn-bookmark')!
      const initialLabel = action().getAttribute('aria-label')
      expect(['Add to Library', 'Add to favourites', 'Remove from watchlist', 'Remove from favourites']).toContain(initialLabel)
      const initialPressed = action().getAttribute('aria-pressed')
      expect(['true', 'false']).toContain(initialPressed)
      const listName = initialLabel?.includes('favourites') ? 'favourites' : 'watchlist'

      await act(async () => action().click())
      const toggledLabel = initialLabel === 'Add to favourites' ? 'Remove from favourites'
        : initialLabel === 'Remove from favourites' ? 'Add to favourites'
          : initialLabel === 'Add to Library' ? 'Remove from watchlist' : 'Add to Library'
      expect(action().getAttribute('aria-label')).toBe(toggledLabel)
      expect(action().getAttribute('aria-pressed')).toBe(initialPressed === 'true' ? 'false' : 'true')
      expect(host.querySelector('.ds-toast-stack')?.textContent).toContain(
        `${initialPressed === 'true' ? 'Removed from' : 'Added to'} ${listName}`,
      )

      await act(async () => action().click())
      expect(action().getAttribute('aria-label')).toBe(initialLabel)
      expect(action().getAttribute('aria-pressed')).toBe(initialPressed)
      expect(host.querySelector('.ds-toast-stack')?.textContent).toContain(
        `${initialPressed === 'true' ? 'Added to' : 'Removed from'} ${listName}`,
      )
    } finally {
      await act(async () => root.unmount())
      host.remove()
      for (const key of Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)) {
        localStorage.removeItem(key)
      }
      for (const [key, value] of storage) localStorage.setItem(key, value)
    }
  })

  it('renders quick action buttons for navigation without dead links', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <ProfileProvider>
          <StoreProvider>
            <LocalMediaProvider>
              <NotificationProvider>
                <ToastProvider>
                  <Home />
                </ToastProvider>
              </NotificationProvider>
            </LocalMediaProvider>
          </StoreProvider>
        </ProfileProvider>
      </MemoryRouter>,
    )

    expect(html).toContain('href="/live"')
    expect(html).toContain('href="/recordings"')
    expect(html).toContain('href="/live?tab=reminders"')
    expect(html).toContain('href="/library"')
  })
})
