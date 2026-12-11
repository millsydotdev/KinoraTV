// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { movieRef, resolve } from '../data/refs'
import { clientSyncManager } from '../lib/clientSync'
import { StoreProvider, useStore } from '../state/store'

it('resolves synced Movies identities to the connected server stream, preserving the full remote id', () => {
  const mediaId = 'xt-harbor:101'
  const ref = movieRef(`xt:kinora-server:${mediaId}`)
  const connected = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
    ...clientSyncManager.getState(),
    status: 'connected',
    media: [{ id: mediaId, kind: 'movie', title: 'Upstream Harbor Dunes', genres: ['Documentary'], year: 2024 }],
  })
  try {
    const movie = () => {
      const store = useStore()
      const item = resolve(ref, Date.now(), store.findChannel, store.programmeAt, store.demoTitles, store.findXtreamMovie, store.findXtreamSeries, store.findXtreamEpisode)
      return <output>{item?.title}:{item?.kind === 'movie' ? item.streamUrl : ''}</output>
    }
    const BrowseThenPlay = movie
    const html = renderToStaticMarkup(<StoreProvider><BrowseThenPlay /></StoreProvider>)
    expect(html).toContain(`Upstream Harbor Dunes:client-sync-media://${mediaId}`)
  } finally {
    connected.mockRestore()
  }
})

it('does not resolve a stale paired movie after the paired server disconnects', () => {
  const mediaId = 'xt-harbor:101'
  const ref = movieRef(`xt:kinora-server:${mediaId}`)
  const disconnected = vi.spyOn(clientSyncManager, 'getState').mockReturnValue({
    ...clientSyncManager.getState(),
    status: 'disconnected',
    media: [{ id: mediaId, kind: 'movie', title: 'Stale paired movie', genres: ['Documentary'], year: 2024 }],
  })
  try {
    function Resume() {
      const store = useStore()
      const item = resolve(ref, Date.now(), store.findChannel, store.programmeAt, store.demoTitles, store.findXtreamMovie)
      return <output>{item?.title ?? 'No paired playback'}</output>
    }
    expect(renderToStaticMarkup(<StoreProvider><Resume /></StoreProvider>)).toContain('No paired playback')
  } finally {
    disconnected.mockRestore()
  }
})
