// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { emptyLibrary, StoreProvider } from '../state/store'
import { readProfileLibrary } from '../state/profileLibraryStorage'
import type { Library as LibraryData } from '../data/types'
import { Library } from './Library'
import { clientSyncManager } from '../lib/clientSync'

beforeEach(() => seedProfileRegistryFixture('sibling'))
afterEach(() => localStorage.clear())

// Render tests that exercise a readable current profile must author a valid
// storage record. An unknown field or malformed collection belongs in the
// dedicated unavailable-library tests, not these artwork/history tests.
function seedReadyPrimaryLibrary(overrides: Partial<LibraryData>) {
  const library = { ...emptyLibrary, ...overrides }
  localStorage.setItem('kinora.active_profile.v1', 'default')
  localStorage.setItem('kinora.library.v2', JSON.stringify(library))
  expect(readProfileLibrary(localStorage, 'default')).toEqual({
    status: 'ready', profileId: 'default', raw: JSON.stringify(library),
    legacyRaw: null, value: library,
  })
}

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

  it('routes paired resume backdrop and history poster to the same exact owner, falling back only to its own poster', async () => {
    const id = 'xt-library-art:101'
    const ref = `movie:xt:kinora-server:${id}`
    const seriesRef = `series:xt:kinora-server:${id}`
    const poster = 'xt-library-art:movie:101:poster:' + '1'.repeat(24)
    const backdrop = 'xt-library-art:movie:101:backdrop:' + '2'.repeat(24)
    const seriesPoster = 'xt-library-art:series:101:poster:' + '3'.repeat(24)
    const movieIdentity = { kind: 'movie', mediaId: id }
    const seriesIdentity = { kind: 'series', mediaId: id }
    seedReadyPrimaryLibrary({
      progress: { [ref]: { pos: 1200, dur: 3600, at: Date.now() } },
      history: [{ ref, at: Date.now() }, { ref: seriesRef, at: Date.now() - 1 }],
    })
    const sync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
      ...clientSyncManager.getState(), status:'connected',
      media: [
        { kind:'movie', id, sourceId: 'xt-library-art', title:'Owned Film', genres:[], artworkKey: poster, backdropKey: backdrop },
        { kind:'series', id, sourceId: 'xt-library-art', title:'Owned Series', genres:[], artworkKey: seriesPoster },
      ],
    })
    // Valid authored 2 × 3 raster; Happy DOM may decode it before the assertion.
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAHUlEQVR4nGM4I2gs6DKTQSm0PLRDkME4raN8lQsAPvgGYVwTRuQAAAAASUVORK5CYII='
    const acknowledgeOwnDecode = async (scope: Element, expectedRole: string) => {
      const img = scope.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
      const renderedRole = () => scope.querySelector('.xtream-art')?.getAttribute('data-artwork-role')
      expect(img.getAttribute('src')).toBe(image)
      if (renderedRole() === expectedRole) {
        // Some Happy DOM versions decode valid data URLs automatically. Only
        // accept that path with the exact intrinsic image dimensions.
        expect(img.complete).toBe(true)
        expect([img.naturalWidth, img.naturalHeight]).toEqual([2, 3])
      } else {
        expect(renderedRole()).toBe('artwork-loading')
        Object.defineProperties(img, { naturalWidth: { value: 2 }, naturalHeight: { value: 3 } })
        await act(async () => img.dispatchEvent(new Event('load')))
      }
      expect(renderedRole()).toBe(expectedRole)
      expect(scope.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')?.getAttribute('src')).toBe(image)
    }
    const fetchArt = vi.spyOn(clientSyncManager, 'fetchPairedMediaArtwork')
      .mockImplementation(async (identity, key) => identity.kind === 'movie' && key === poster ? image : null)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const previousAct = actEnv.IS_REACT_ACT_ENVIRONMENT
    actEnv.IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('IntersectionObserver', undefined)
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={['/library?focus=continue-watching']}>
        <ProfileProvider><StoreProvider initialDemo={false}>
          <ToastProvider><Library /></ToastProvider>
        </StoreProvider></ProfileProvider>
      </MemoryRouter>))
      const resume = host.querySelector('#library-continue-watching')!
      expect(resume.querySelector('.xtream-art')?.getAttribute('data-artwork-request-role')).toBe('movie-backdrop')
      await acknowledgeOwnDecode(resume, 'source-portrait-fallback')
      expect(resume.querySelector('.xtream-art')?.getAttribute('data-artwork-role')).toBe('source-portrait-fallback')
      expect(resume.querySelector('img')?.getAttribute('src')).toBe(image)
      expect(fetchArt).toHaveBeenCalledWith(movieIdentity, backdrop)
      expect(fetchArt).toHaveBeenCalledWith(movieIdentity, poster)

      fetchArt.mockClear()
      await act(async () => { host.querySelector<HTMLButtonElement>('#lib-tab-history')!.click() })
      const history = Array.from(host.querySelectorAll('.history-link'))
      const film = history.find(row => row.textContent?.includes('Owned Film'))
      const show = history.find(row => row.textContent?.includes('Owned Series'))
      expect(film?.querySelector('.xtream-art')?.getAttribute('data-artwork-request-role')).toBe('movie-poster')
      await acknowledgeOwnDecode(film!, 'movie-poster')
      expect(film?.querySelector('.xtream-art')?.getAttribute('data-artwork-role')).toBe('movie-poster')
      expect(film?.querySelector('img')?.getAttribute('src')).toBe(image)
      expect(show?.querySelector('.xtream-art')?.getAttribute('data-artwork-request-role')).toBe('series-poster')
      expect(show?.querySelector('.xtream-art')?.getAttribute('data-artwork-role')).toBe('artwork-unavailable')
      expect(show?.querySelector('.xtream-art-fallback')?.getAttribute('aria-label')).toBe('Owned Series, artwork unavailable')
      expect(show?.querySelector('img')).toBeNull()
      expect(fetchArt).toHaveBeenCalledWith(movieIdentity, poster)
      expect(fetchArt).toHaveBeenCalledWith(seriesIdentity, seriesPoster)
      expect(fetchArt).not.toHaveBeenCalledWith(seriesIdentity, poster)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      actEnv.IS_REACT_ACT_ENVIRONMENT = previousAct
      vi.unstubAllGlobals()
      fetchArt.mockRestore()
      sync.mockRestore()
    }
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
  function renderHistory(library: Partial<LibraryData>) {
    seedReadyPrimaryLibrary(library)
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
    const html = renderHistory({ collections: [{ id: 'keep', name: 'Keep', items: [], createdAt: 1 }] })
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
