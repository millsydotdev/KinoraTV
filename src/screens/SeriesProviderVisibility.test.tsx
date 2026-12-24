// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { clientSyncManager } from '../lib/clientSync'
import { StoreProvider, type XtreamSource } from '../state/store'
import { SeriesBrowse } from './SeriesBrowse'

const enabled: XtreamSource = { id: 'xt-series-on', name: 'Connected fixture', addedAt: 1, lastSuccess: 1, movies: 0, series: 1, connected: true, server: null, enabled: true }
const local = { id: '101', kind: 'series' as const, sourceId: enabled.id, name: 'Connected Local Series', categoryId: 'a', categoryName: 'Documentary', year: 2025, plot: 'Local authorized catalogue.', extension: 'mp4', artworkKey: 'local-fixture' }
const localSources = [enabled, { ...enabled, id: 'xt-series-offline', connected: false }, { ...enabled, id: 'xt-series-disabled', enabled: false }]
const localCatalogue = { movies: [], series: [local,
  { ...local, name: 'Offline Cache Series', sourceId: 'xt-series-offline' },
  { ...local, name: 'Disabled Cache Series', sourceId: 'xt-series-disabled' }] }
const render = (path: string, includeLocal: boolean) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>
  <ToastProvider><StoreProvider initialXtreamSources={includeLocal ? localSources : []}
    initialXtreamCatalogue={includeLocal ? localCatalogue : {movies:[],series:[]}}>
    <SeriesBrowse />
  </StoreProvider></ToastProvider>
</MemoryRouter>)

it.each(['/series', '/series?provider=xt-series-offline'])('only exposes connected enabled local series at %s', path => {
  const sync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({...clientSyncManager.getState(),status:'disconnected',media:[]})
  try {
    const html = render(path, true)
    expect(html).toContain('/series/xt%3Axt-series-on%3A101')
    expect(html).not.toContain('Offline Cache Series')
    expect(html).not.toContain('Disabled Cache Series')
  } finally {sync.mockRestore()}
})

it.each([false,true])('renders a paired series in actual StoreProvider and SeriesBrowse without depending on local accounts (local=%s)', includeLocal => {
  const id = 'xt-series-remote:900'
  const sync = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({...clientSyncManager.getState(),
    status:'connected',
    media:[
      {id,sourceId:'xt-series-remote',kind:'series',title:'Paired Owned Series',genres:['Documentary'],year:2024,artworkKey:'xt-series-remote:series:900:poster:'+ 'a'.repeat(24),backdropKey:'xt-series-remote:series:900:backdrop:'+ 'b'.repeat(24)},
      {id,sourceId:'xt-series-remote',kind:'movie',title:'Paired Same ID Film',genres:['Documentary'],year:2024},
    ]})
  try {
    const html = render('/series?provider=xt-series-offline', includeLocal)
    expect(html).toContain('aria-label="Featured TV Show"')
    expect(html).toContain('Paired Owned Series')
    expect(html).toContain('/series/xt%3Akinora-server%3Axt-series-remote%3A900')
    expect(html).toContain('Kinora Server')
    expect(html).not.toContain('Paired Same ID Film')
    expect(html).not.toContain('Connected Local Series')
    expect(html).not.toContain('Offline Cache Series')
    expect(html).not.toContain('Disabled Cache Series')
  } finally {sync.mockRestore()}
})
