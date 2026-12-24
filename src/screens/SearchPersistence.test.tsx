// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider, emptyLibrary, useStore } from '../state/store'
import { Search } from './Search'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function ProfileControls() {
  const { switchProfileWithPin } = useProfiles()
  return <button type="button" onClick={() => switchProfileWithPin('child')}>Switch profile</button>
}

function RecentSearchControls() {
  const store = useStore()
  return <button type="button" onClick={() => {
    store.addRecentSearch('HARBOUR')
    store.addRecentSearch('New fixture ridge')
    store.addRecentSearch('New owned search')
  }}>Commit new searches</button>
}

function recentQueries(host: HTMLElement) {
  return [...host.querySelectorAll('section[aria-labelledby="recent-h"] .recent button[data-result]')]
    .map((button) => button.textContent?.trim())
}

function recentAction(host: HTMLElement, title: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.trim() === title)
  if (!button) throw new Error(`Missing Search action: ${title}`)
  return button
}

function readOwnedRecents(profileId = 'default'): string[] {
  const key = profileId === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileId}`
  return JSON.parse(localStorage.getItem(key)!).recentSearches
}

describe('saved search persistence feedback', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('restores the exact recent-search order and does not displace newer searches with Undo', async () => {
    const original = ['harbour', 'Old field tape', 'football', 'Octagon', 'kingsmoor', 'Train signal', 'Harbour', 'Sundown']
    localStorage.setItem('kinora.library.v2', JSON.stringify({ ...emptyLibrary, recentSearches: original }))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const click = async (label: string) => await act(async () => recentAction(host, label).click())
    try {
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/search']}>
          <StoreProvider><ToastProvider><RecentSearchControls /><Search /></ToastProvider></StoreProvider>
        </MemoryRouter>)
      })
      expect(recentQueries(host)).toEqual(original)
      await click('Clear all')
      expect(recentQueries(host)).toEqual([])
      expect(readOwnedRecents()).toEqual([])
      await click('Undo')
      expect(recentQueries(host)).toEqual(original)
      expect(readOwnedRecents()).toEqual(original)

      await click('Clear all')
      await click('Commit new searches')
      expect(recentQueries(host)).toEqual(['New owned search', 'New fixture ridge', 'HARBOUR'])
      await click('Undo')
      const merged = ['New owned search', 'New fixture ridge', 'HARBOUR', ...original.filter((query) => query.toLowerCase() !== 'harbour')].slice(0, 8)
      expect(recentQueries(host)).toEqual(merged)
      expect(readOwnedRecents()).toEqual(merged)
      expect(host.querySelector('.toasts button')).toBeNull()
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('does not let a prior profile’s Undo write either profile after switching', async () => {
    const owner = ['Owner history first', 'Owner history second']
    const guest = ['Guest history only']
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Migration owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'child', name: 'Migration guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.library.v2', JSON.stringify({ ...emptyLibrary, recentSearches: owner }))
    localStorage.setItem('kinora.library.v2.child', JSON.stringify({ ...emptyLibrary, recentSearches: guest }))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const click = async (label: string) => await act(async () => recentAction(host, label).click())
    try {
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/search']}>
          <ProfileProvider><StoreProvider><ToastProvider><ProfileControls /><Search /></ToastProvider></StoreProvider></ProfileProvider>
        </MemoryRouter>)
      })
      await click('Clear all')
      expect(readOwnedRecents()).toEqual([])
      await click('Switch profile')
      expect(recentQueries(host)).toEqual(guest)
      await click('Undo')
      expect(recentQueries(host)).toEqual(guest)
      expect(readOwnedRecents()).toEqual([])
      expect(readOwnedRecents('child')).toEqual(guest)
      expect(host.textContent).toContain('This change can no longer be undone')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('does not mark a search as saved when local storage rejects the write', async () => {
    localStorage.clear()
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/search?q=signal']}>
            <StoreProvider><ToastProvider><Search /></ToastProvider></StoreProvider>
          </MemoryRouter>,
        )
      })
      const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key.startsWith('kinora.saved_searches.v1')) throw new Error('Storage unavailable')
        nativeSetItem(key, value)
      })

      await act(async () => {
        host.querySelector<HTMLButtonElement>('.search-save-btn')!.click()
      })
      expect(setItem.mock.calls.some(([key]) => key.startsWith('kinora.saved_searches.v1'))).toBe(true)
      expect(host.querySelector('.search-save-btn')?.textContent).toContain('Save search')
      expect(host.textContent).toContain('Could not save search changes')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
      vi.restoreAllMocks()
    }
  })

  it('keeps searches for the same words in different result types separate', async () => {
    const nativeSetItem = Storage.prototype.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(nativeSetItem)
    nativeSetItem('kinora.active_profile.v1','default')
    nativeSetItem('kinora.saved_searches.v1', JSON.stringify([
      { id: 'saved-books', query: 'orbit', type: 'books', savedAt: 1 },
    ]))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/search?q=orbit&type=films']}>
            <StoreProvider initialDemo={true}><ToastProvider><Search /></ToastProvider></StoreProvider>
          </MemoryRouter>,
        )
      })
      const save = host.querySelector<HTMLButtonElement>('.search-save-btn')!
      expect(save.getAttribute('aria-pressed')).toBe('false')
      await act(async () => save.click())
      expect(save.getAttribute('aria-pressed')).toBe('true')
      expect(JSON.parse(localStorage.getItem('kinora.saved_searches.v1')!)).toEqual(expect.arrayContaining([
        expect.objectContaining({ query: 'orbit', type: 'books' }),
        expect.objectContaining({ query: 'orbit', type: 'films' }),
      ]))
      await act(async () => save.click())
      expect(JSON.parse(localStorage.getItem('kinora.saved_searches.v1')!)).toEqual([
        expect.objectContaining({ query: 'orbit', type: 'books' }),
      ])
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('restores refinements, keeps same-query scopes distinct and removes only the current preset', async () => {
    const key = 'kinora.saved_searches.v1'
    const original = [
      { id: 'legacy', query: 'legacy', type: 'films', savedAt: 1 },
      { id: 'refined', query: 'orbit', type: 'films', hdOnly: true, scope: 'library', unwatchedOnly: true, minYear: 2020, sort: 'newest', savedAt: 2 },
      { id: 'unknown', query: 'other', minYear: 2099, sort: 'unknown', scope: 'future', unwatchedOnly: 'true', savedAt: 3 },
    ]
    localStorage.setItem(key, JSON.stringify(original))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === label)!
    const openSaved = (query: string) => [...host.querySelectorAll<HTMLButtonElement>('.saved-search-open')].find((el) => el.querySelector('strong')?.textContent === query)!
    const input = () => host.querySelector<HTMLInputElement>('input[aria-label="Search the catalogue and guide"]')!
    const saveToggle = () => host.querySelector<HTMLButtonElement>('.search-save-btn')!
    const stored = () => JSON.parse(localStorage.getItem(key)!)
    const clearQuery = async () => {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click())
    }
    try {
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/search']}>
          <StoreProvider initialDemo={true}><ToastProvider><Search /></ToastProvider></StoreProvider>
        </MemoryRouter>)
      })
      expect(openSaved('orbit').textContent).toContain('My Library Only · Unwatched · 2020+ · Newest')
      expect(openSaved('other').textContent).not.toMatch(/2099|future|unknown/)
      await act(async () => openSaved('orbit').click())
      expect(input().value).toBe('orbit')
      expect(button('My Library Only').getAttribute('aria-pressed')).toBe('true')
      expect(button('Unwatched').getAttribute('aria-pressed')).toBe('true')
      expect(button('HD live TV only').getAttribute('aria-pressed')).toBe('true')
      expect(host.querySelector('[aria-label="Filter by release year"]')?.textContent).toContain('2020+')
      expect(host.querySelector('[aria-label="Sort results"]')?.textContent).toContain('Newest')
      expect(saveToggle().getAttribute('aria-pressed')).toBe('true')
      expect(stored()).toEqual(original)

      await act(async () => button('All Content').click())
      expect(saveToggle().getAttribute('aria-pressed')).toBe('false')
      await act(async () => saveToggle().click())
      expect(stored().filter((entry: { query: string }) => entry.query === 'orbit')).toHaveLength(2)
      await act(async () => saveToggle().click())
      expect(stored()).toEqual(original)

      await clearQuery()
      await act(async () => openSaved('legacy').click())
      expect(input().value).toBe('legacy')
      expect(button('All Content').getAttribute('aria-pressed')).toBe('true')
      expect(button('Unwatched').getAttribute('aria-pressed')).toBe('false')
      expect(button('HD live TV only').getAttribute('aria-pressed')).toBe('false')
      expect(host.querySelector('[aria-label="Filter by release year"]')?.textContent).toContain('Any Year')
      expect(host.querySelector('[aria-label="Sort results"]')?.textContent).toContain('Best Match')

      await clearQuery()
      await act(async () => openSaved('other').click())
      expect(input().value).toBe('other')
      expect(button('All Content').getAttribute('aria-pressed')).toBe('true')
      expect(button('Unwatched').getAttribute('aria-pressed')).toBe('false')
      expect(host.querySelector('[aria-label="Filter by release year"]')?.textContent).toContain('Any Year')
      expect(host.querySelector('[aria-label="Sort results"]')?.textContent).toContain('Best Match')
      expect(stored()).toEqual(original)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('shows scoped recovery when only a different result type matches the query', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/search?q=Low+Orbit&type=books']}>
            <StoreProvider initialDemo={true}><ToastProvider><Search /></ToastProvider></StoreProvider>
          </MemoryRouter>,
        )
      })
      expect(host.querySelector('.search-filters .chip[aria-pressed="true"]')?.textContent).toMatch(/Books\s*0/)
      expect(host.querySelector('.state h3')?.textContent).toContain('No matches in Books')
      expect(host.querySelector('.result-group')).toBeNull()
      const showAll = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Show results in all categories')!
      await act(async () => showAll.click())
      expect(host.querySelector('.result-group')?.textContent).toContain('Low Orbit')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('does not show the previous profile searches when the next profile storage read fails', async () => {
    const nativeSetItem = Storage.prototype.setItem.bind(localStorage)
    localStorage.clear()
    nativeSetItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'child', name: 'Child', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    // A valid current registry and active marker are independent of saved-search read access.
    nativeSetItem('kinora.active_profile.v1', 'default')
    nativeSetItem('kinora.saved_searches.v1', JSON.stringify([
      { id: 'private-search', query: 'private adult query', savedAt: 1 },
    ]))
    const getItem = localStorage.getItem.bind(localStorage)
    let failChildRead = true
    let deniedChildReads = 0
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (failChildRead && key === 'kinora.saved_searches.v1.child') { deniedChildReads++; throw new Error('Storage unavailable') }
      return getItem(key)
    })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/search']}>
            <ProfileProvider>
              <StoreProvider><ToastProvider><ProfileControls /><Search /></ToastProvider></StoreProvider>
            </ProfileProvider>
          </MemoryRouter>,
        )
      })
      expect(host.textContent).toContain('private adult query')

      expect(getItem('kinora.active_profile.v1')).toBe('default')
      await act(async () => { recentAction(host, 'Switch profile').click() })
      expect(getItem('kinora.active_profile.v1')).toBe('child')
      expect(deniedChildReads).toBeGreaterThan(0)

      expect(host.textContent).not.toContain('private adult query')
      expect(host.textContent).toContain('Saved searches for this profile could not be loaded.')
      expect(getItem('kinora.saved_searches.v1')).toContain('private adult query')

      failChildRead = false
      await act(async () => {
        [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Try again'))!.click()
      })
      expect(host.textContent).not.toContain('Saved searches for this profile could not be loaded.')
      expect(host.textContent).not.toContain('private adult query')
      expect(getItem('kinora.active_profile.v1')).toBe('child')
      expect(getItem('kinora.saved_searches.v1.child')).toBeNull()
      expect(getItem('kinora.saved_searches.v1')).toContain('private adult query')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('reports corrupt saved search data and preserves it when a save is attempted', async () => {
    const nativeSetItem = Storage.prototype.setItem.bind(localStorage)
    localStorage.clear()
    nativeSetItem('kinora.saved_searches.v1', '{broken')
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/search?q=signal']}>
            <StoreProvider><ToastProvider><Search /></ToastProvider></StoreProvider>
          </MemoryRouter>,
        )
      })
      expect(host.textContent).toContain('Saved searches for this profile could not be loaded.')
      await act(async () => { host.querySelector<HTMLButtonElement>('.search-save-btn')!.click() })
      expect(localStorage.getItem('kinora.saved_searches.v1')).toBe('{broken')
      expect(host.textContent).toContain('Retry before changing them.')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
