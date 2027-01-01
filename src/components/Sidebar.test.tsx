// @vitest-environment happy-dom
import { act, useCallback, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { SidebarCustomizationSettings } from '../screens/settings/SidebarCustomizationSettings'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Kinora Premium Sidebar Component Suite', () => {
  let container: HTMLDivElement
  let root: Root
  let opener: HTMLButtonElement | null = null

  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    opener?.remove()
    opener = null
    vi.restoreAllMocks()
  })

  const mount = async (initialPath = '/') => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={[initialPath]}>
            <Sidebar open={false} onClose={() => {}} />
          </MemoryRouter>
        </StoreProvider>
      )
    })
  }

  it('renders Kinora branding area with logo mark, wordmark and TV badge', async () => {
    await mount('/')
    const brand = container.querySelector('.sidebar-brand')
    expect(brand).not.toBeNull()

    const word = container.querySelector('.logo-word')
    expect(word?.textContent).toBe('KINORA')

    const badge = container.querySelector('.logo-badge')
    expect(badge?.textContent).toBe('TV')
  })

  it('renders grouped navigation structure with primary, audio/books and discover sections', async () => {
    await mount('/')
    const labels = Array.from(container.querySelectorAll('.sidebar-group-label')).map((el) => el.textContent?.trim())
    expect(labels).toContain('Audio & Books')
    expect(labels).toContain('Discover')

    // Primary items present
    expect(container.textContent).toContain('Home')
    expect(container.textContent).toContain('Live TV')
    expect(container.textContent).toContain('Movies & Series')
    expect(container.textContent).toContain('Media Library')
    expect(container.textContent).toContain('Sources')
  })

  it('provides stable group and link tour targets for Books', async () => {
    await mount('/books')

    expect(container.querySelector('[data-tour="nav-group-reading"]')).not.toBeNull()
    expect(container.querySelector('a[data-tour="nav-books"][href="/books"]')).not.toBeNull()
  })

  it('renders Movies & Series as an expandable navigation group', async () => {
    await mount('/movies')
    // On /movies, movies-series should be auto-expanded
    const moviesLink = container.querySelector('a[href="/movies"]')
    const seriesLink = container.querySelector('a[href="/series"]')

    expect(moviesLink).not.toBeNull()
    expect(seriesLink).not.toBeNull()
    expect(moviesLink?.classList.contains('is-active')).toBe(true)
    expect(seriesLink?.classList.contains('is-active')).toBe(false)
  })

  it('prevents multiple active items when a child item is active and group is expanded', async () => {
    await mount('/live')
    // On /live with TV Guide active and Live TV expanded
    const activeItems = container.querySelectorAll('.is-active')
    // Only the TV Guide link should be active, not the parent button
    const activeTexts = Array.from(activeItems).map((el) => el.textContent?.trim())
    expect(activeTexts).toContain('TV Guide')
    expect(activeTexts).not.toContain('Live TV')
  })

  it('keeps Browse Genres as the only active destination on its route', async () => {
    await mount('/discover')

    const activeItems = Array.from(container.querySelectorAll('.is-active'))
      .map((el) => el.textContent?.trim())
    expect(activeItems).toEqual(['Browse Genres'])
  })

  it.each([
    ['/', '/'],
    ['/live', '/live'],
    ['/live?channel=ch-1', '/live'],
    ['/live?view=channels', '/live?view=channels'],
    ['/live?view=channels&group=News', '/live?view=channels'],
    ['/live?tab=catchup', '/live?tab=catchup'],
    ['/live?view=channels&tab=catchup', '/live?view=channels'],
    ['/live?tab=catchup&group=News', '/live'],
    ['/live?group=Catch-up', '/live?tab=catchup'],
    ['/recordings', '/recordings'],
    ['/movies', '/movies'],
    ['/movies/example', '/movies'],
    ['/series', '/series'],
    ['/tv-shows', '/series'],
    ['/series/example', '/series'],
    ['/library', '/library'],
    ['/sources', '/sources'],
    ['/sources/discovery', '/sources'],
    ['/help', '/help'],
    ['/radio', '/radio'],
    ['/music', '/music'],
    ['/podcasts', '/podcasts'],
    ['/audiobooks', '/audiobooks'],
    ['/books', '/books'],
    ['/discover', '/discover'],
    ['/documentaries', '/documentaries'],
    ['/news', '/news'],
    ['/sports', '/sports'],
    ['/education', '/education'],
    ['/culture', '/culture'],
    ['/nature-science', '/nature-science'],
    ['/gaming', '/gaming'],
    ['/language', '/language'],
    ['/archives', '/archives'],
    ['/settings', '/settings'],
    ['/settings/parents', '/settings'],
  ])('marks only the active destination as current at %s', async (path, expectedHref) => {
    await mount(path)

    const current = Array.from(container.querySelectorAll<HTMLAnchorElement>('.sidebar [aria-current="page"]'))

    expect(current.map((link) => link.getAttribute('href'))).toEqual([expectedHref])
  })

  it('toggles collapse mode via the collapse button', async () => {
    await mount('/')
    const sidebar = container.querySelector('.sidebar')
    expect(sidebar?.classList.contains('is-collapsed')).toBe(false)

    const toggleBtn = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')
    expect(toggleBtn).not.toBeNull()

    await act(async () => {
      toggleBtn?.click()
    })

    expect(sidebar?.classList.contains('is-collapsed')).toBe(true)
  })

  it('opens a labelled grouped-route flyout from the icon dock and restores focus on Escape', async () => {
    await mount('/live')
    const collapseButton = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!
    await act(async () => collapseButton.click())

    const liveButton = container.querySelector<HTMLButtonElement>('.sidebar-section-wrap button[aria-label="Live TV"]')!
    expect(liveButton.getAttribute('aria-expanded')).toBe('false')

    await act(async () => liveButton.click())

    const flyout = document.querySelector<HTMLElement>('#sidebar-flyout-live')
    expect(flyout?.getAttribute('aria-label')).toBe('Live TV navigation')
    expect(flyout?.querySelectorAll('a[href]').length).toBe(4)
    expect(document.activeElement?.textContent).toContain('TV Guide')
    expect(liveButton.getAttribute('aria-expanded')).toBe('true')
    expect(liveButton.getAttribute('aria-controls')).toBe('sidebar-flyout-live')

    await act(async () => flyout?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(document.activeElement?.textContent).toContain('Channels')
    await act(async () => flyout?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })))
    expect(document.activeElement?.textContent).toContain('Recordings')
    await act(async () => flyout?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })))
    expect(document.activeElement?.textContent).toContain('TV Guide')
    await act(async () => flyout?.dispatchEvent(new Event('scroll', { bubbles: true })))
    expect(document.querySelector('#sidebar-flyout-live')).toBe(flyout)

    await act(async () => {
      flyout?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    expect(document.querySelector('#sidebar-flyout-live')).toBeNull()
    expect(document.activeElement).toBe(liveButton)
  })

  it('places a low flyout above the measured audio bar while leaving focus in its own links', async () => {
    const initialHeight = window.innerHeight
    const rootStyle = document.documentElement.style
    const priorReservation = rootStyle.getPropertyValue('--audio-bar-height')
    const getRect = HTMLElement.prototype.getBoundingClientRect
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 640 })
    rootStyle.setProperty('--audio-bar-height', '136px')
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.id === 'sidebar-flyout-discover') return new DOMRect(241, 0, 232, 420)
      if (this.getAttribute('aria-label') === 'Discover') return new DOMRect(16, 455, 210, 44)
      return getRect.call(this)
    })
    try {
      await mount('/archives')
      await act(async () => container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!.click())
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Discover"]')!
      await act(async () => trigger.click())
      const flyout = document.querySelector<HTMLElement>('#sidebar-flyout-discover')!
      expect(flyout.style.top).toBe('76px')
      expect(document.activeElement?.getAttribute('href')).toBe('/archives')
      await act(async () => flyout.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
      expect(document.activeElement).toBe(trigger)
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: initialHeight })
      if (priorReservation) rootStyle.setProperty('--audio-bar-height', priorReservation)
      else rootStyle.removeProperty('--audio-bar-height')
    }
  })

  it('shows a real tooltip on compact keyboard focus and keeps the same trigger through Escape and expand', async () => {
    await mount('/')
    const toggle = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!
    await act(async () => toggle.click())
    const sources = container.querySelector<HTMLAnchorElement>('a[aria-label="Sources"]')!
    expect(sources.hasAttribute('title')).toBe(false)
    await act(async () => sources.focus())
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Sources')
    expect(sources.getAttribute('aria-describedby')).toBe(document.querySelector('[role="tooltip"]')?.id)
    await act(async () => sources.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
    expect(document.activeElement).toBe(sources)
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', {key:'b',ctrlKey:true})))
    expect(container.querySelector('a[aria-label="Sources"]')).toBe(sources)
    expect(document.activeElement).toBe(sources)
  })

  it('applies the saved order, favourites and visibility to the icon dock flyout, retaining an active item', async () => {
    localStorage.setItem('kinora.sidebar.customization.v1.default', JSON.stringify({
      order: ['live:/recordings', 'live:/live?tab=catchup', 'live:/live'],
      favorites: ['live:/recordings'],
      hidden: ['sources', 'help', 'live:/live?view=channels', 'live:/live'],
      density: 'compact',
    }))
    await mount('/live')
    await act(async () => container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!.click())
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Live TV"]')!
    await act(async () => trigger.click())
    const flyout = document.querySelector<HTMLElement>('#sidebar-flyout-live')!
    expect([...flyout.querySelectorAll<HTMLAnchorElement>('a')].map((link) => link.getAttribute('href'))).toEqual(['/recordings', '/live?tab=catchup', '/live'])
    expect(flyout.querySelector('a[href="/recordings"] .sidebar-favorite-mark')).not.toBeNull()
    expect(flyout.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/live')
    expect(container.querySelector('a[aria-label="Sources"]')).not.toBeNull()
    expect(container.querySelector('a[aria-label="Help & Learning"]')).not.toBeNull()
    expect(container.querySelector('a[aria-label="Settings"]')).not.toBeNull()
  })

  it('does not duplicate inline routes when a compact overlay flyout is open', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/live')
    const liveButton = container.querySelector<HTMLButtonElement>('.sidebar-section-wrap button[aria-label="Live TV"]')!

    await act(async () => liveButton.focus())
    await act(async () => liveButton.click())

    expect(document.querySelector('#sidebar-flyout-live')).not.toBeNull()
    expect(container.querySelector('#sidebar-children-live')).toBeNull()
    expect(document.querySelectorAll('#sidebar-flyout-live a[href="/live"]')).toHaveLength(1)
    expect(document.querySelectorAll('.sidebar a[href="/live"]')).toHaveLength(0)
  })

  it('keeps a combined Live TV URL in one active context and restores the compact opener', async () => {
    await mount('/live?view=channels&tab=catchup')
    await act(async () => container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!.click())
    const opener = container.querySelector<HTMLButtonElement>('.sidebar-section-wrap button[aria-label="Live TV"]')!
    await act(async () => opener.click())
    const flyout = document.querySelector('#sidebar-flyout-live')!
    expect([...flyout.querySelectorAll('[aria-current="page"]')].map(link => link.textContent?.trim())).toEqual(['Channels'])
    expect(flyout.querySelector('a[href="/live?view=channels"]')).toBe(document.activeElement)
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.querySelector('#sidebar-flyout-live')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('returns focus to the dock trigger when its active flyout route is selected', async () => {
    await mount('/live')
    await act(async () => container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!.click())
    const liveButton = container.querySelector<HTMLButtonElement>('.sidebar-section-wrap button[aria-label="Live TV"]')!
    await act(async () => liveButton.click())
    const activeLink = document.querySelector<HTMLAnchorElement>('#sidebar-flyout-live a[aria-current="page"]')!

    await act(async () => activeLink.click())

    expect(document.querySelector('#sidebar-flyout-live')).toBeNull()
    expect(document.activeElement).toBe(liveButton)
  })

  it('reveals the compact rail as an overlay on keyboard focus without moving focus', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/')

    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const home = container.querySelector<HTMLAnchorElement>('a[title="Home"]')!
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)
    expect(container.querySelector('.sidebar-resize-handle')).toBeNull()

    await act(async () => home.focus())

    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    expect(sidebar.classList.contains('is-collapsed')).toBe(false)
    expect(document.activeElement).toBe(home)
  })

  it('announces expanded nested routes while the compact overlay shows them inline', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    localStorage.setItem('kinora.sidebar.sections.v2', JSON.stringify({ audio: true }))
    await mount('/music')

    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const audioButton = container.querySelector<HTMLButtonElement>('button[aria-label="Audio"]')!
    await act(async () => sidebar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))

    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    expect(audioButton.getAttribute('aria-expanded')).toBe('true')
    expect(audioButton.getAttribute('aria-controls')).toBe('sidebar-children-audio')
    expect(container.querySelector('#sidebar-children-audio a[href="/music"]')).not.toBeNull()
  })

  it('auto-hides the compact overlay after the pointer leaves', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/')
    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const home = container.querySelector<HTMLAnchorElement>('a[title="Home"]')!

    await act(async () => sidebar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    await act(async () => sidebar.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })))
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(false)

    await act(async () => home.focus())
    await act(async () => sidebar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))
    await act(async () => sidebar.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })))
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    await act(async () => home.blur())
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(false)
  })

  it('owns the temporary compact reveal through a flyout, but releases it on outside click and navigation', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/')
    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const trigger = sidebar.querySelector<HTMLButtonElement>('button[aria-label="Live TV"]')!
    const flyout = () => document.querySelector<HTMLElement>('#sidebar-flyout-live')
    const moveIn = () => act(async () => { sidebar.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    const moveOut = () => act(async () => { sidebar.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })) })

    await act(async () => trigger.click())
    expect(flyout()).not.toBeNull()
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)
    await act(async () => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))

    await moveIn()
    await act(async () => trigger.click())
    expect(flyout()?.contains(document.activeElement)).toBe(true)
    await moveOut()
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    expect(sidebar.querySelector('[aria-label="Pin sidebar open"]')?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
    expect(flyout()).toBeNull()
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)

    await moveIn()
    await act(async () => trigger.click())
    await moveOut()
    const channels = flyout()?.querySelector<HTMLAnchorElement>('a[href="/live?view=channels"]')
    expect(channels).toBeTruthy()
    await act(async () => channels!.click())
    expect(flyout()).toBeNull()
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)
    expect(localStorage.getItem('kinora.sidebar.pinned.v1.default')).toBeNull()
  })

  it('pins compact navigation open per profile and unpins it on request', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px') && !query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/')

    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const toggle = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!
    expect(toggle.getAttribute('aria-label')).toBe('Pin sidebar open')
    await act(async () => toggle.click())
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(true)
    expect(toggle.getAttribute('aria-label')).toBe('Unpin sidebar')
    expect(localStorage.getItem('kinora.sidebar.pinned.v1.default')).toBe('true')

    await act(async () => toggle.click())
    expect(sidebar.classList.contains('is-compact-overlay')).toBe(false)
    expect(localStorage.getItem('kinora.sidebar.pinned.v1.default')).toBe('false')
  })

  it('resizes with keyboard and stores the width for the active profile', async () => {
    await mount('/')
    const handle = container.querySelector<HTMLElement>('.sidebar-resize-handle')!
    expect(handle.getAttribute('role')).toBe('separator')
    expect(Number(handle.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(244)

    await act(async () => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))

    expect(handle.getAttribute('aria-valuenow')).toBe('360')
    expect(localStorage.getItem('kinora.sidebar.width.v1.default')).toBe('360')
    expect(document.documentElement.style.getPropertyValue('--side-w')).toBe('360px')
  })

  it('customizes navigation in Settings while omitting customize controls from Sidebar and preserving saved state', async () => {
    const savedBeforeMove = {
      order: ['movies-series', 'library'],
      favorites: ['help'],
      hidden: ['live:/live?view=channels'],
      density: 'compact',
    }
    localStorage.setItem('kinora.sidebar.customization.v1.default', JSON.stringify(savedBeforeMove))
    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/']}>
            <Sidebar open={false} onClose={() => {}} />
            <SidebarCustomizationSettings />
          </MemoryRouter>
        </StoreProvider>
      )
    })
    const panel = container.querySelector<HTMLElement>('.settings-navigation-customization')!
    expect(container.querySelector('.sidebar-customize-trigger')).toBeNull()
    expect(container.querySelector('#sidebar-customize-panel')).toBeNull()
    expect(panel).not.toBeNull()
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Hide Home"]')?.disabled).toBe(true)
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Hide Sources"]')?.disabled).toBe(true)
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Hide Help & Learning"]')?.disabled).toBe(true)
    expect(panel.querySelector<HTMLSelectElement>('select')?.value).toBe('compact')
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Remove Help & Learning from favourites"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Channels"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.sidebar')?.getAttribute('data-density')).toBe('compact')
    expect(JSON.parse(localStorage.getItem('kinora.sidebar.customization.v1.default')!)).toEqual(savedBeforeMove)

    await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Hide Discover"]')!.click())
    await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Add TV Guide to favourites"]')!.click())
    await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Move Media Library up"]')!.click())

    const saved = JSON.parse(localStorage.getItem('kinora.sidebar.customization.v1.default')!)
    expect(saved.favorites).toContain('help')
    expect(saved.favorites).toContain('live:/live')
    expect(saved.hidden).toContain('discover')
    expect(saved.hidden).toContain('live:/live?view=channels')
    expect(saved.order.indexOf('library')).toBeLessThan(saved.order.indexOf('movies-series'))
    expect(container.querySelector('.sidebar')?.getAttribute('data-density')).toBe('compact')
    expect(container.querySelector('button[aria-label="Discover"]')).toBeNull()
    expect(container.querySelector('a[title^="Sources"]')).not.toBeNull()
    expect(container.querySelector('a[href="/live?view=channels"]')).toBeNull()
    expect(container.querySelector('a[href="/live"] .sidebar-favorite-mark')).not.toBeNull()

    await act(async () => {
      const resetBtn = [...panel.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Reset navigation'))!
      resetBtn.click()
    })
    expect(container.querySelector('.sidebar')?.getAttribute('data-density')).toBe('comfortable')
    expect(container.querySelector('button[aria-label="Discover"]')).not.toBeNull()

    const primaryOrder = () => [...panel.querySelectorAll<HTMLElement>('.settings-navigation-group:first-of-type .settings-navigation-row:not(.is-child)')]
      .map((row) => row.dataset.navigationItem)
    const shellPrimaryOrder = () => [...container.querySelectorAll<HTMLElement>('.sidebar-group-block:first-child .sidebar-root-btn')]
      .map((button) => button.getAttribute('aria-label'))
    const moveHome = (direction: 'up' | 'down') => panel.querySelector<HTMLButtonElement>(`[aria-label="Move Home ${direction}"]`)!
    expect(primaryOrder().slice(0, 3)).toEqual(['home', 'live', 'movies-series'])
    expect(moveHome('up').disabled).toBe(true)

    moveHome('down').focus()
    await act(async () => moveHome('down').click())
    expect(primaryOrder().slice(0, 3)).toEqual(['live', 'home', 'movies-series'])
    expect(shellPrimaryOrder().slice(0, 3)).toEqual(['Live TV', 'Home', 'Movies & Series'])
    expect(document.activeElement).toBe(moveHome('down'))

    await act(async () => moveHome('down').click())
    expect(primaryOrder().slice(0, 3)).toEqual(['live', 'movies-series', 'home'])
    expect(shellPrimaryOrder().slice(0, 3)).toEqual(['Live TV', 'Movies & Series', 'Home'])
    expect(moveHome('up').disabled).toBe(false)

    moveHome('up').focus()
    await act(async () => moveHome('up').click())
    await act(async () => moveHome('up').click())
    expect(primaryOrder().slice(0, 3)).toEqual(['home', 'live', 'movies-series'])
    expect(moveHome('up').disabled).toBe(true)
    expect(document.activeElement).toBe(moveHome('down'))

    const unrelated = JSON.stringify({ density: 'compact', hidden: ['discover'] })
    await act(async () => {
      localStorage.setItem('kinora.sidebar.customization.v1.guest', unrelated)
      window.dispatchEvent(new StorageEvent('storage', { key: 'kinora.sidebar.customization.v1.guest', newValue: unrelated }))
    })
    expect(panel.querySelector<HTMLSelectElement>('select')?.value).toBe('comfortable')
    expect(container.querySelector('.sidebar')?.getAttribute('data-density')).toBe('comfortable')
    const activeWrite = JSON.stringify({ density: 'compact' })
    await act(async () => {
      localStorage.setItem('kinora.sidebar.customization.v1.default', activeWrite)
      window.dispatchEvent(new StorageEvent('storage', { key: 'kinora.sidebar.customization.v1.default', newValue: activeWrite }))
    })
    expect(panel.querySelector<HTMLSelectElement>('select')?.value).toBe('compact')
    expect(container.querySelector('.sidebar')?.getAttribute('data-density')).toBe('compact')
    expect(localStorage.getItem('kinora.sidebar.customization.v1.guest')).toBe(unrelated)

    const favouriteLibrary = panel.querySelector<HTMLButtonElement>('[aria-label="Add Media Library to favourites"]')!
    favouriteLibrary.focus()
    await act(async () => favouriteLibrary.click())
    expect(primaryOrder().slice(0, 2)).toEqual(['library', 'home'])
    expect(shellPrimaryOrder().slice(0, 2)).toEqual(['Media Library', 'Home'])
    expect(moveHome('up').disabled).toBe(true)
    expect(document.activeElement).toBe(panel.querySelector('[aria-label="Remove Media Library from favourites"]'))
  })

  it('keeps sidebar changes unconfirmed on storage failure, then recovers after profile switching without cross-writing', async () => {
    const key = 'kinora.sidebar.customization.v1.default'
    const guestKey = 'kinora.sidebar.customization.v1.guest'
    const original = JSON.stringify({ order: [], favorites: [], hidden: ['live:/live?view=channels'], density: 'comfortable' })
    const guest = JSON.stringify({ order: [], favorites: [], hidden: ['discover'], density: 'compact' })
    const profiles = ['default', 'guest'].map(id => ({
      id, name: id, avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1,
    }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem(key, original)
    localStorage.setItem(guestKey, guest)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    const originalSetItem = localStorage.setItem
    let refuse = true
    Object.defineProperty(localStorage, 'setItem', {
      configurable: true,
      writable: true,
      value: (storageKey: string, value: string) => {
        if (storageKey === key && refuse) throw new Error('Storage unavailable')
        nativeSetItem(storageKey, value)
      },
    })
    function SwitchProfile() {
      const { switchProfile } = useProfiles()
      return <button onClick={() => switchProfile('guest')}>Switch profile</button>
    }
    function SwitchBack() {
      const { switchProfile } = useProfiles()
      return <button onClick={() => switchProfile('default')}>Switch back</button>
    }
    try {
      await act(async () => {
        root.render(
          <ProfileProvider>
            <StoreProvider>
              <MemoryRouter initialEntries={['/']}>
                <Sidebar open={false} onClose={() => {}} />
                <SidebarCustomizationSettings />
                <SwitchProfile />
                <SwitchBack />
              </MemoryRouter>
            </StoreProvider>
          </ProfileProvider>
        )
      })
      const panel = container.querySelector<HTMLElement>('.settings-navigation-customization')!
      const hideDiscover = () => panel.querySelector<HTMLButtonElement>('[aria-label="Hide Discover"]')!
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Channels"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(container.querySelector('button[aria-label="Discover"]')).not.toBeNull()

      await act(async () => hideDiscover().click())
      expect(panel.querySelector('[role="status"]')?.textContent).toContain('Save not confirmed')
      expect(hideDiscover().getAttribute('aria-pressed')).toBe('false')
      expect(container.querySelector('button[aria-label="Discover"]')).not.toBeNull()
      expect(localStorage.getItem(key)).toBe(original)
      expect(localStorage.getItem(guestKey)).toBe(guest)
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Channels"]')?.getAttribute('aria-pressed')).toBe('true')

      await act(async () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Switch profile')!.click())
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Discover"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(panel.querySelector<HTMLSelectElement>('select')?.value).toBe('compact')
      expect(panel.querySelector('[role="status"]')).toBeNull()
      expect(localStorage.getItem(guestKey)).toBe(guest)
      expect(localStorage.getItem(key)).toBe(original)

      await act(async () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Switch back')!.click())
      expect(panel.querySelector('[role="status"]')?.textContent).toContain('Save not confirmed')
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Hide Discover"]')?.getAttribute('aria-pressed')).toBe('false')
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Channels"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(localStorage.getItem(key)).toBe(original)
      expect(localStorage.getItem(guestKey)).toBe(guest)

      refuse = false
      await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Hide Discover"]')!.click())
      expect(panel.querySelector('[role="status"]')).toBeNull()
      expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show Discover"]')?.getAttribute('aria-pressed')).toBe('true')
      expect(container.querySelector('button[aria-label="Discover"]')).toBeNull()
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
        order: [], favorites: [], hidden: ['live:/live?view=channels', 'discover'], density: 'comfortable',
      })
      expect(localStorage.getItem(guestKey)).toBe(guest)
    } finally {
      Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: originalSetItem })
    }
  })

  it('keeps a dock flyout open after the queued focus scroll but closes on further rail movement', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 1100px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    await mount('/')
    const rail = container.querySelector<HTMLElement>('.sidebar-scrollable')!
    const discover = rail.querySelector<HTMLButtonElement>('button[aria-label="Discover"]')!

    // Focusing an initially clipped trigger scrolls the rail synchronously;
    // Chromium may deliver that scroll notification after activation.
    discover.focus()
    rail.scrollTop = 108
    await act(async () => discover.click())
    await act(async () => rail.dispatchEvent(new Event('scroll')))
    expect(discover.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement?.textContent).toBe('Documentaries')

    rail.scrollTop = 90
    await act(async () => rail.dispatchEvent(new Event('scroll')))
    expect(discover.getAttribute('aria-expanded')).toBe('false')
  })

  it('supports Ctrl+B keyboard shortcut to toggle sidebar collapse', async () => {
    await mount('/')
    const sidebar = container.querySelector('.sidebar')
    expect(sidebar?.classList.contains('is-collapsed')).toBe(false)

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))
    })

    expect(sidebar?.classList.contains('is-collapsed')).toBe(true)

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))
    })

    expect(sidebar?.classList.contains('is-collapsed')).toBe(false)
  })

  it('closes a focused flyout when the desktop shortcut expands the sidebar, restores its trigger and does not reopen stale navigation', async () => {
    await mount('/live?view=channels')
    const toggle = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!
    await act(async () => toggle.click())
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Live TV"]')!
    await act(async () => trigger.click())
    const current = document.querySelector<HTMLAnchorElement>('#sidebar-flyout-live [aria-current="page"]')!
    expect(document.activeElement).toBe(current)

    await act(async () => current.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'b', ctrlKey: true, bubbles: true, cancelable: true,
    })))
    expect(document.querySelector('#sidebar-flyout-live')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(container.querySelector('.sidebar')?.classList.contains('is-collapsed')).toBe(false)

    await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'b', metaKey: true, bubbles: true, cancelable: true,
    })))
    expect(container.querySelector('.sidebar')?.classList.contains('is-collapsed')).toBe(true)
    expect(document.querySelector('#sidebar-flyout-live')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('preserves editable or already-handled shortcuts and toggles only once per press', async () => {
    await mount('/')
    const target = document.createElement('div')
    const nested = document.createElement('span')
    target.setAttribute('contenteditable', 'true')
    nested.tabIndex = 0
    target.appendChild(nested)
    container.appendChild(target)

    function send(element: HTMLElement, repeat = false) {
      const event = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true, repeat })
      element.dispatchEvent(event)
      return event.defaultPrevented
    }

    const sidebar = container.querySelector('.sidebar')!
    await act(async () => {
      nested.focus()
      expect(send(nested)).toBe(false)
    })
    expect(sidebar.classList.contains('is-collapsed')).toBe(false)
    const toggle = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')!
    toggle.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
    await act(async () => {
      toggle.focus()
      send(toggle)
    })
    expect(sidebar.classList.contains('is-collapsed')).toBe(false)
    await act(async () => { expect(send(toggle)).toBe(true) })
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)
    await act(async () => { expect(send(toggle, true)).toBe(true) })
    expect(sidebar.classList.contains('is-collapsed')).toBe(true)
  })

  it('contains focus in the mobile navigation drawer and restores its opener', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    opener = document.createElement('button')
    opener.textContent = 'Open menu'
    document.body.appendChild(opener)
    opener.focus()

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter>
            <Sidebar open onClose={() => {}} />
          </MemoryRouter>
        </StoreProvider>,
      )
    })

    const sidebar = container.querySelector<HTMLElement>('.sidebar')!
    const closeButton = container.querySelector<HTMLButtonElement>('.sidebar-mobile-close')!
    expect(sidebar.getAttribute('role')).toBe('dialog')
    expect(sidebar.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(closeButton)

    const focusable = Array.from(sidebar.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => getComputedStyle(el).display !== 'none')
    const first = focusable[0]!
    const last = focusable[focusable.length - 1]!

    await act(async () => {
      first.focus()
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(last)

    await act(async () => {
      last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(first)

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter>
            <Sidebar open={false} onClose={() => {}} />
          </MemoryRouter>
        </StoreProvider>,
      )
    })
    expect(document.activeElement).toBe(opener)
  })

  it('closes the mobile drawer and restores its opener when the active route is selected', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    opener = document.createElement('button')
    opener.textContent = 'Open menu'
    document.body.appendChild(opener)
    opener.focus()
    const onClose = vi.fn()

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/books']}>
            <Sidebar open onClose={onClose} />
          </MemoryRouter>
        </StoreProvider>,
      )
    })
    onClose.mockClear()

    await act(async () => container.querySelector<HTMLAnchorElement>('a[data-tour="nav-books"]')!.click())
    expect(onClose).toHaveBeenCalledOnce()

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/books']}>
            <Sidebar open={false} onClose={onClose} />
          </MemoryRouter>
        </StoreProvider>,
      )
    })
    expect(document.activeElement).toBe(opener)
  })

  it('closes the mobile drawer when the active query route is selected', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    const onClose = vi.fn()

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/live?view=channels']}>
            <Sidebar open onClose={onClose} />
          </MemoryRouter>
        </StoreProvider>,
      )
    })
    onClose.mockClear()

    await act(async () => container.querySelector<HTMLAnchorElement>('a[href="/live?view=channels"]')!.click())

    expect(onClose).toHaveBeenCalledOnce()
  })

  it('moves focus to main after a mobile navigation route change', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    const Navigation = () => {
      const [open, setOpen] = useState(false)
      const close = useCallback(() => setOpen(false), [])
      const { pathname } = useLocation()
      return <>
        <button onClick={() => setOpen(true)}>Open menu</button>
        <main id="main" tabIndex={-1} data-path={pathname} />
        <Sidebar open={open} onClose={close} />
      </>
    }

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/books']}>
            <Navigation />
          </MemoryRouter>
        </StoreProvider>,
      )
    })

    const openButton = container.querySelector('button')!
    await act(async () => openButton.click())
    await act(async () => container.querySelector<HTMLAnchorElement>('a[href="/settings"]')!.click())

    expect(container.querySelector('#main')?.getAttribute('data-path')).toBe('/settings')
    expect(document.activeElement).toBe(container.querySelector('#main'))
  })

  it('displays group divider lines when collapsed', async () => {
    await mount('/')
    const toggleBtn = container.querySelector<HTMLButtonElement>('.sidebar-collapse-btn')

    await act(async () => {
      toggleBtn?.click()
    })

    const dividers = container.querySelectorAll('.sidebar-group-divider')
    expect(dividers.length).toBeGreaterThan(0)
  })

  it('closes the mobile drawer on Escape and restores its opener', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    const Navigation = () => {
      const [open, setOpen] = useState(false)
      const close = useCallback(() => setOpen(false), [])
      const { pathname } = useLocation()
      return <>
        <button data-testid="open-mobile-drawer" onClick={() => setOpen(true)}>Open menu</button>
        <main id="main" tabIndex={-1} data-open={String(open)} data-path={pathname} />
        <Sidebar open={open} onClose={close} />
      </>
    }

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/']}>
            <Navigation />
          </MemoryRouter>
        </StoreProvider>,
      )
    })

    const openBtn = container.querySelector<HTMLButtonElement>('[data-testid="open-mobile-drawer"]')!
    openBtn.focus()
    await act(async () => openBtn.click())
    expect(container.querySelector('#main')?.getAttribute('data-open')).toBe('true')
    expect(document.activeElement).toBe(container.querySelector('.sidebar-mobile-close'))

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

    expect(container.querySelector('#main')?.getAttribute('data-open')).toBe('false')
    expect(document.activeElement).toBe(openBtn)
  })

  it('closes an open mobile drawer first on browser Back while keeping the current route', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    const Navigation = () => {
      const [open, setOpen] = useState(false)
      const close = useCallback(() => setOpen(false), [])
      const { pathname } = useLocation()
      return <>
        <button data-testid="open-mobile-drawer" onClick={() => setOpen(true)}>Open menu</button>
        <main id="main" tabIndex={-1} data-path={pathname} data-open={String(open)} />
        <Sidebar open={open} onClose={close} />
      </>
    }

    await act(async () => {
      root.render(
        <StoreProvider>
          <MemoryRouter initialEntries={['/', '/live']} initialIndex={1}>
            <Navigation />
          </MemoryRouter>
        </StoreProvider>,
      )
    })

    const openBtn = container.querySelector<HTMLButtonElement>('[data-testid="open-mobile-drawer"]')!
    await act(async () => openBtn.click())
    expect(container.querySelector('#main')?.getAttribute('data-open')).toBe('true')
    expect(window.history.state?.kinoraMobileDrawer).toBe(true)

    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })

    expect(container.querySelector('#main')?.getAttribute('data-open')).toBe('false')
    expect(container.querySelector('#main')?.getAttribute('data-path')).toBe('/live')
  })
})
