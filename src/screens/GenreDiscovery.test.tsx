// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { NotificationProvider } from '../components/Notifications'
import { StoreProvider, useStore } from '../state/store'
import { DiscoverScreen } from './DiscoverScreen'
import { GenreBrowseScreen } from './GenreBrowseScreen'
import { Settings } from './Settings'
import {
  CANONICAL_GENRES,
  PARENT_GENRES,
  getGenreById,
  getSubgenresForParent,
} from '../data/genreTaxonomy'
import { classifyGenre, classifyGenreList } from '../lib/genreClassifier'
import { clientSyncManager } from '../lib/clientSync'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
  }
  root = null
  if (host) {
    host.remove()
    host = null
  }
  document.body.replaceChildren()
})

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('Canonical Genre Taxonomy and Discovery (Findings 4 and 11)', () => {
  it('defines structured canonical genres and subgenres with ambient color palettes', () => {
    expect(PARENT_GENRES.length).toBeGreaterThanOrEqual(10)
    expect(CANONICAL_GENRES.length).toBeGreaterThanOrEqual(PARENT_GENRES.length)

    const scifi = getGenreById('science-fiction')
    expect(scifi).toBeDefined()
    expect(scifi?.name).toBe('Science Fiction')
    expect(scifi?.artwork.ambient.primaryHue).toBeGreaterThanOrEqual(0)

    const subgenres = getSubgenresForParent('science-fiction')
    expect(subgenres.length).toBeGreaterThan(0)
    expect(subgenres.some((s) => s.id === 'scifi-cyberpunk')).toBe(true)
  })

  it('accurately classifies raw category names and tags into canonical genres', () => {
    const res1 = classifyGenre('Action & Adventure')
    expect(res1.canonical?.id).toBe('action')

    const res2 = classifyGenre('Cyberpunk')
    expect(res2.canonical?.id).toBe('scifi-cyberpunk')

    const resList = classifyGenreList(['Science Fiction', 'Cyberpunk', 'Space'], 'movies')
    expect(resList.canonicalGenres.some((g) => g.id === 'science-fiction')).toBe(true)
    expect(resList.subgenres.some((s) => s.id === 'scifi-cyberpunk')).toBe(true)
  })

  it('renders DiscoverScreen with parent genre cards and search filter', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/discover']}>
          <NotificationProvider>
            <ToastProvider>
              <StoreProvider initialDemo={true}>
                <DiscoverScreen />
              </StoreProvider>
            </ToastProvider>
          </NotificationProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const cards = document.querySelectorAll('.genre-card')
    expect(cards.length).toBeGreaterThan(0)

    const header = document.querySelector('h1')
    expect(header?.textContent).toContain('Discover')
  })

  it('renders GenreBrowseScreen for a canonical parent genre with subgenre chips', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/genres/science-fiction']}>
          <NotificationProvider>
            <ToastProvider>
              <StoreProvider initialDemo={true}>
                <Routes>
                  <Route path="/genres/:genreId" element={<GenreBrowseScreen />} />
                  <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </NotificationProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const title = document.querySelector('.genre-hero-title')
    expect(title?.textContent).toContain('Science Fiction')

    const pills = document.querySelectorAll('.streaming-nav-pill')
    expect(pills.length).toBeGreaterThan(0)
  })

  it('updates genre routes when a restored provider is disabled or enabled', async () => {
    const provider = { id: 'xt-genre-main', name: 'Local fixture', addedAt: 1, lastSuccess: 1, movies: 1, series: 1, connected: true, server: null, enabled: true }
    const media = { id: '101', kind: 'movie' as const, sourceId: provider.id, name: 'Dunes Film', categoryId: 'f', categoryName: 'Documentary', year: 2025, plot: 'Natural history', extension: 'mp4', artworkKey: 'film' }
    function SwitchFixtureProvider() {
      const store = useStore()
      const enabled = store.xtreamSources.find((source) => source.id === provider.id)?.enabled !== false
      return <button type="button" onClick={() => store.toggleXtreamSource(provider.id, !enabled)}>Toggle fixture</button>
    }
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/genres/documentary?type=movies']}>
          <NotificationProvider><ToastProvider>
            <StoreProvider
              initialXtreamSources={[provider, { ...provider, id: 'xt-genre-offline', connected: false }]}
              initialXtreamCatalogue={{
                movies: [media, { ...media, sourceId: 'xt-genre-offline', name: 'Offline Dunes' }],
                series: [{ ...media, id: '201', kind: 'series', name: 'Dunes Series' }],
              }}>
              <SwitchFixtureProvider />
              <Routes><Route path="/genres/:genreId" element={<GenreBrowseScreen />} /></Routes>
            </StoreProvider>
          </ToastProvider></NotificationProvider>
        </MemoryRouter>,
      )
    })
    const activeMovie = () => host!.querySelector('a[href="/movies/xt%3Axt-genre-main%3A101"]')
    const toggle = () => Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === 'Toggle fixture')!
    expect(activeMovie()).not.toBeNull()
    expect(host!.textContent).not.toContain('Offline Dunes')
    await act(async () => toggle().click())
    expect(activeMovie()).toBeNull()
    await act(async () => toggle().click())
    expect(activeMovie()).not.toBeNull()
  })

  it('keeps an available paired-server title even without an Xtream provider record', async () => {
    const state = clientSyncManager.getState()
    const readSync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
      ...state,
      status: 'connected',
      media: [{ id: 'remote-doc-4', kind: 'movie', title: 'Remote Documentary', genres: ['Documentary'] }],
    })
    try {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/genres/documentary']}>
            <NotificationProvider><ToastProvider>
              <StoreProvider>
                <Routes><Route path="/genres/:genreId" element={<GenreBrowseScreen />} /></Routes>
              </StoreProvider>
            </ToastProvider></NotificationProvider>
          </MemoryRouter>,
        )
      })
      expect(host!.querySelector('a[href="/movies/xt%3Akinora-server%3Aremote-doc-4"]')?.textContent).toContain('Remote Documentary')
    } finally {
      readSync.mockRestore()
    }
  })

  it('renders GenreArtworkSettings inside Settings without claiming a built-in genre refresh', async () => {
    const key = 'kinora.genreCustomizations.v1'
    const saved = JSON.stringify({
      version: 1,
      lastRefreshedAt: 1_700_000_000_000,
      customNames: { 'science-fiction': 'Owned archive' },
      customArtwork: { 'science-fiction': { landscape: '/art/genres/action.jpg' } },
    })
    localStorage.setItem(key, saved)
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/genres']}>
          <NotificationProvider>
            <ToastProvider>
              <StoreProvider>
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </NotificationProvider>
        </MemoryRouter>
      )
    })
    await act(async () => { await Promise.resolve() })

    const genreWrap = document.querySelector('.genre-settings-wrap')
    expect(genreWrap).not.toBeNull()

    const cards = document.querySelectorAll('.genre-settings-card')
    expect(cards.length).toBeGreaterThan(0)
    expect(genreWrap?.querySelector('img[alt="Owned archive"]')?.getAttribute('src'))
      .toBe('/art/genres/action.jpg')
    expect(genreWrap?.querySelector('button[title*="Refresh genre"]')).toBeNull()
    expect(genreWrap?.textContent).not.toContain('Last refreshed')
    const explanation = genreWrap?.querySelector('.genre-settings-source-note')
    expect(explanation?.textContent).toContain('Built-in genres and artwork update with Kinora')
    expect(explanation?.querySelector('a')?.getAttribute('href')).toBe('/sources')
    expect(localStorage.getItem(key)).toBe(saved)

    // Use the existing saved settings owner and its real storage-event read path.
    const changed = saved.replace('Owned archive', 'Owned archive changed elsewhere')
    localStorage.setItem(key, changed)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key, oldValue: saved, newValue: changed }))
    })
    expect(genreWrap?.querySelector('img[alt="Owned archive changed elsewhere"]')?.getAttribute('src'))
      .toBe('/art/genres/action.jpg')
    expect(localStorage.getItem(key)).toBe(changed)
  })

  it('strictly adheres to the zero em-dash typography standard across discovery views', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/discover']}>
          <NotificationProvider>
            <ToastProvider>
              <StoreProvider initialDemo={true}>
                <DiscoverScreen />
              </StoreProvider>
            </ToastProvider>
          </NotificationProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const text = document.body.textContent || ''
    expect(text).not.toContain('\u2014')
  })
})
