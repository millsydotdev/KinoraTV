// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { clientSyncManager } from '../lib/clientSync'
import { StoreProvider, type XtreamSource } from '../state/store'
import { Movies } from './Movies'

const provider: XtreamSource = { id: 'xt-movies-first', name: 'Ready fixture', addedAt: 1, lastSuccess: 1, movies: 1, series: 0, connected: true, server: null, enabled: true }
const movie = { id: '101', kind: 'movie' as const, sourceId: provider.id, name: 'Still Harbor', categoryId: 'f', categoryName: 'Documentary', year: 2025, plot: 'Natural history from this source only', extension: 'mp4', artworkKey: 'still-harbor' }

it.each(['/movies', '/movies?provider=xt-movies-offline'])(
  'shows the connected provider but excludes disconnected cache and stale provider filters at %s', (path) => {
  const film = renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>
    <ToastProvider><StoreProvider initialXtreamSources={[provider, { ...provider, id: 'xt-movies-offline', connected: false }]}
      initialXtreamCatalogue={{ movies: [movie, { ...movie, name: 'Disconnected Dunes', sourceId: 'xt-movies-offline' }], series: [] }}>
      <Movies />
    </StoreProvider></ToastProvider>
  </MemoryRouter>)
  expect(film).toContain('/movies/xt%3Axt-movies-first%3A101')
  expect(film).not.toContain('Disconnected Dunes')
})

it('shows paired-server catalogue films without an unrelated configured Xtream account', () => {
  const sync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
    ...clientSyncManager.getState(),
    status: 'connected',
    media: [{ id: 'remote-feature', kind: 'movie', title: 'Paired Server Film', genres: ['Documentary'], year: 2024 }],
  })
  try {
    const film = renderToStaticMarkup(<MemoryRouter initialEntries={['/movies']}>
      <ToastProvider><StoreProvider><Movies /></StoreProvider></ToastProvider>
    </MemoryRouter>)
    expect(film).toContain('Paired Server Film')
    expect(film).toContain('/movies/xt%3Akinora-server%3Aremote-feature')
  } finally { sync.mockRestore() }
})
