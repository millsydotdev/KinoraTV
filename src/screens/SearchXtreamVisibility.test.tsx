// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { QuickSearchModal } from '../components/QuickSearchModal'
import { StoreProvider, useStore } from '../state/store'
import { Search } from './Search'
import { clientSyncManager } from '../lib/clientSync'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const source = { id: 'xt-search-main', name: 'Local fixture', addedAt: 1, lastSuccess: 1, movies: 1, series: 1, connected: true, server: null, enabled: true }
const movie = { id: '101', kind: 'movie' as const, sourceId: source.id, name: 'Cairn Dunes', categoryId: 'f', categoryName: 'Documentary', year: 2025, plot: 'Natural history', extension: 'mp4', artworkKey: 'film' }
const inactiveId = 'xt-search-disabled'
const unavailableRoute = '/movies/xt%3Axt-search-disabled%3A101'
const other = { ...movie, categoryName: null, sourceId: inactiveId, name: 'Cached Dunes' }

function SourceToggle() {
  const store = useStore()
  const enabled = store.xtreamSources.find((entry) => entry.id === inactiveId)?.enabled !== false
  return <button id="toggle-provider" type="button" onClick={() => store.toggleXtreamSource(inactiveId, !enabled)}>Toggle provider</button>
}

it.each(['Search', 'Quick Search'])('%s excludes a disabled provider and reads its intact cache when enabled', async (screen) => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const consoleError = vi.spyOn(console, 'error')
  try {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/search?q=dunes']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[source, { ...source, id: inactiveId, name: 'Cached fixture', enabled: false }]}
            initialXtreamCatalogue={{ movies: [movie, other], series: [], vodCategories: [
              { id: 'f', name: 'Natural history', parentId: null, sourceId: source.id },
              { id: 'f', name: 'Historic footage', parentId: null, sourceId: inactiveId },
            ] }}>
            <SourceToggle />
            <Routes>
              <Route path="/search" element={screen === 'Search' ? <Search /> : <QuickSearchModal open initialQuery="dunes" onClose={() => {}} />} />
            </Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>)
    })
    const displayed = (name: string) => screen === 'Search'
      ? [...host.querySelectorAll('.result-group a')].some((item) => item.textContent?.includes(name))
      : [...document.querySelectorAll('.quick-search-results-list [role=option]')].some((item) => item.textContent?.includes(name))
    expect(displayed('Cairn Dunes')).toBe(true)
    expect(displayed('Cached Dunes')).toBe(false)
    const provider = host.querySelector<HTMLButtonElement>('#toggle-provider')!
    await act(async () => provider.click())
    expect(displayed('Cairn Dunes')).toBe(true)
    expect(displayed('Cached Dunes')).toBe(true)
    if (screen === 'Quick Search') expect([...document.querySelectorAll('[role=option]')].find(item => item.textContent?.includes('Cached Dunes'))?.textContent).toContain('Historic footage · Cached fixture')
    expect(consoleError.mock.calls.some(([value]) => String(value).includes('same key'))).toBe(false)
    if (screen === 'Search') expect(host.querySelector(`.result-group a[href="${unavailableRoute}"]`)).not.toBeNull()
    await act(async () => provider.click())
    expect(displayed('Cached Dunes')).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    consoleError.mockRestore()
    localStorage.clear()
  }
})


it('uses the same paired source item ID with distinct movie and series poster roles and accessible missing artwork', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const sync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
    ...clientSyncManager.getState(), status:'connected',
    media:[
      {kind:'movie', id:'xt-search-remote:900', sourceId:'xt-search-remote', title:'Paired Search Film', genres:[], artworkKey:null},
      {kind:'series', id:'xt-search-remote:900', sourceId:'xt-search-remote', title:'Paired Search Series', genres:[], artworkKey:null},
    ],
  })
  try {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/search?q=Paired%20Search']}>
        <ToastProvider><StoreProvider>
          <Routes><Route path="/search" element={<Search />} /></Routes>
        </StoreProvider></ToastProvider>
      </MemoryRouter>)
    })
    for (const [path, role, name] of [['movies','movie-poster','Paired Search Film'],['series','series-poster','Paired Search Series']] as const) {
      const result = host.querySelector(`a.card.result[href="/${path}/xt%3Akinora-server%3Axt-search-remote%3A900"]`)
      expect(result).not.toBeNull()
      expect(result?.querySelector('.xtream-art')?.getAttribute('data-artwork-request-role')).toBe(role)
      expect(result?.querySelector('.xtream-art')?.getAttribute('data-artwork-role')).toBe('artwork-unavailable')
      expect(result?.querySelector('.xtream-art-fallback')?.getAttribute('aria-label')).toBe(`${name}, artwork unavailable`)
      expect(result?.querySelector('img')).toBeNull()
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
    sync.mockRestore()
    localStorage.clear()
  }
})
