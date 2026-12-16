// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { Library } from './Library'

afterEach(() => localStorage.clear())

describe('Library Xtream progress', () => {
  it('shows persisted Xtream movie progress in Continue Watching', () => {
    localStorage.setItem('kinora.library.v2', JSON.stringify({
      progress: { 'movie:xt:src-1:101': { pos: 1200, dur: 3600, at: Date.now() } },
    }))

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library?focus=continue-watching']}>
        <ProfileProvider>
          <StoreProvider
            initialXtreamCatalogue={{ movies: [{ kind: 'movie', sourceId: 'src-1', id: '101', name: 'Real Indie Documentary', categoryId: 'cat-1', year: 2024, plot: null, extension: 'mp4', artworkKey: 'xtream:vod:101' }] }}
          >
            <ToastProvider><Library /></ToastProvider>
          </StoreProvider>
        </ProfileProvider>
      </MemoryRouter>,
    )

    expect(html).toMatch(/<span class="lib-metric-num">1<\/span><\/div><span class="lib-metric-label">In Progress<\/span>/)
    expect(html).toContain('id="library-continue-watching"')
    expect(html).toContain('Continue Watching')
    expect(html).toContain('Real Indie Documentary')
  })

  it('keeps a direct resume link meaningful after the last saved position is gone', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library?focus=continue-watching']}>
        <ProfileProvider><StoreProvider initialDemo={false}>
          <ToastProvider><Library /></ToastProvider>
        </StoreProvider></ProfileProvider>
      </MemoryRouter>,
    )

    expect(html).toContain('id="library-continue-watching"')
    expect(html).toContain('Nothing to resume yet')
    expect(html).not.toContain('Nothing watched yet')
  })
})

describe('Library viewing history cleanup', () => {
  function renderHistory(library: object) {
    localStorage.setItem('kinora.library.v2', JSON.stringify(library))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ keepHistory: false }))
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library?tab=history']}>
        <ProfileProvider><StoreProvider initialDemo={false}>
          <ToastProvider><Library /></ToastProvider>
        </StoreProvider></ProfileProvider>
      </MemoryRouter>,
    )
  }

  it.each([
    { progress: { 'movie:xt:src-1:101': { pos: 1200, dur: 3600, at: Date.now() } } },
    { history: [{ ref: 'movie:xt:disconnected:101', at: Date.now() }] },
  ])('allows clearing saved viewing data even when no history titles can be shown: %o', (library) => {
    const html = renderHistory(library)
    const clear = new DOMParser().parseFromString(html, 'text/html').querySelector('.lib-toolbar button')
    expect(clear?.textContent).toBe('Clear history')
    expect(clear?.hasAttribute('disabled')).toBe(false)
  })

  it('leaves Clear history disabled when no viewing data remains', () => {
    const html = renderHistory({ collections: [{ id: 'keep', name: 'Keep', items: [] }] })
    const clear = new DOMParser().parseFromString(html, 'text/html').querySelector('.lib-toolbar button')
    expect(clear?.textContent).toBe('Clear history')
    expect(clear?.hasAttribute('disabled')).toBe(true)
  })
})

describe('saved Library titles with inaccessible sources', () => {
  const unavailableExternal = 'movie:xt:fixture-provider:101'
  const unavailableLocal = 'local-movie:fixture-disk'

  const renderSavedList = (tab: 'favourites' | 'watchlist', library: object) => {
    localStorage.setItem('kinora.library.v2', JSON.stringify(library))
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[`/library?tab=${tab}`]}>
        <ProfileProvider><StoreProvider initialDemo={false}>
          <ToastProvider><Library /></ToastProvider>
        </StoreProvider></ProfileProvider>
      </MemoryRouter>,
    )
    return new DOMParser().parseFromString(html, 'text/html').querySelector('#lib-panel')!
  }

  it('distinguishes an unavailable saved favourite from an empty profile', () => {
    const panel = renderSavedList('favourites', { favourites: [unavailableExternal] })
    expect(panel.textContent).toContain('Saved favourites unavailable')
    expect(panel.textContent).not.toContain('No favourites yet')
    expect(panel.querySelector('a[href="/sources"]')?.textContent).toBe('Manage sources')
    expect(panel.textContent).not.toContain('fixture-provider')
  })

  it('offers both reconnect paths without constructing a playable-looking card for a missing file', () => {
    const panel = renderSavedList('watchlist', { watchlist: [unavailableExternal, unavailableLocal] })
    expect(panel.textContent).toContain('Saved watchlist items unavailable')
    expect(panel.textContent).not.toContain('Local Film')
    expect(panel.querySelector('a[href="/sources"]')?.textContent).toBe('Manage sources')
    expect(panel.querySelector('a[href="/sources?section=local-folders"]')?.textContent).toBe('Manage local folders')
    expect(panel.querySelector('a[href="/library?tab=local"]')).toBeNull()
    expect(panel.querySelector('a[href*="fixture-disk"]')).toBeNull()
  })
})

it('keeps a collection rename draft until the active profile actually saves it', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const key = 'kinora.library.v2'
  const siblingKey = key + '.sibling'
  const original = { id: 'existing', name: 'Evening list', description: 'Keep this', items: ['movie:sintel'], createdAt: 1 }
  const other = { id: 'other', name: 'Other collection', items: [], createdAt: 2 }
  const library = {
    favourites: [], watchlist: ['movie:elephants-dream'], watched: [], history: [],
    reminders: [], progress: {}, recentSearches: [], collections: [original, other],
  }
  localStorage.setItem(key, JSON.stringify(library))
  localStorage.setItem(siblingKey, JSON.stringify({ ...library, watchlist: [] }))
  const sibling = localStorage.getItem(siblingKey)
  const write = Storage.prototype.setItem.bind(localStorage)
  const draft = 'Weekend list'
  let deny = true
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((target, value) => {
    if (deny && target === key && value.includes(draft)) throw new Error('Quota fixture')
    write(target, value)
  })
  const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const previousAct = actEnvironment.IS_REACT_ACT_ENVIRONMENT
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => root.render(<MemoryRouter initialEntries={['/library?tab=collections&c=existing']}>
      <ProfileProvider><StoreProvider initialDemo={false}>
        <ToastProvider><Library /></ToastProvider>
      </StoreProvider></ProfileProvider>
    </MemoryRouter>))
    const primary = localStorage.getItem(key)
    const button = Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Rename')!
    expect(button).toBeDefined()
    await act(async () => button.click())
    const form = host.querySelector<HTMLFormElement>('#collection-name')!
    const input = form.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, draft)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = () => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    await submit()
    expect(form.querySelector('[role="alert"]')?.textContent).toBe('Could not rename this collection. Check storage and try again.')
    expect(input.value).toBe(draft)
    expect(host.querySelector('.collection-head h2')?.textContent).toBe(original.name)
    expect(host.textContent).not.toContain('Collection renamed')
    expect(localStorage.getItem(key)).toBe(primary)
    expect(localStorage.getItem(siblingKey)).toBe(sibling)

    deny = false
    await submit()
    expect(host.querySelector('#collection-name')).toBeNull()
    expect(host.querySelector('.collection-head h2')?.textContent).toBe(draft)
    expect(host.textContent).toContain('Collection renamed')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
      ...library, collections: [{ ...original, name: draft }, other],
    })
    expect(localStorage.getItem(siblingKey)).toBe(sibling)
  } finally {
    await act(async () => root.unmount())
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousAct
    spy.mockRestore()
    host.remove()
  }
})
