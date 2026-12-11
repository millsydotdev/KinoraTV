// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { Search } from './Search'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function ProfileControls() {
  const { switchProfileWithPin } = useProfiles()
  return <button type="button" onClick={() => switchProfileWithPin('child')}>Switch profile</button>
}

describe('saved search persistence feedback', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    document.body.replaceChildren()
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
    nativeSetItem('kinora.saved_searches.v1', JSON.stringify([
      { id: 'private-search', query: 'private adult query', savedAt: 1 },
    ]))
    const getItem = localStorage.getItem.bind(localStorage)
    let failChildRead = true
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (failChildRead && key === 'kinora.saved_searches.v1.child') throw new Error('Storage unavailable')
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

      await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click() })

      expect(host.textContent).not.toContain('private adult query')
      expect(host.textContent).toContain('Saved searches for this profile could not be loaded.')
      expect(getItem('kinora.saved_searches.v1')).toContain('private adult query')

      failChildRead = false
      await act(async () => {
        [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Try again'))!.click()
      })
      expect(host.textContent).not.toContain('Saved searches for this profile could not be loaded.')
      expect(host.textContent).not.toContain('private adult query')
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
