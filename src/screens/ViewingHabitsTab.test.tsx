// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreContext, StoreProvider, useStore, type XtreamSource, type XtreamTitle } from '../state/store'
import { ViewingHabitsTab } from './ViewingHabitsTab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ViewingHabitsTab screen', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('resolves real cached provider episodes by exact source and leaves unavailable titles in the activity count', async () => {
    const now = Date.now()
    const labels = ['Alpha', 'Beta', 'Disabled']
    const ids = ['xt-alpha', 'xt-beta', 'xt-disabled']
    const sources: XtreamSource[] = ids.map((id, index) => ({
      id, name: labels[index]!, addedAt: now - 1234, lastSuccess: now - 1234,
      movies: 0, series: 1, connected: index !== 1, enabled: index !== 2, server: null,
    }))
    const parents: XtreamTitle[] = ids.map((sourceId, index) => ({
      id: '800', kind: 'series', name: labels[index]! + ' Harbour', sourceId,
      categoryId: 'series', year: null, plot: null, extension: 'mp4', artworkKey: 'fixture-art',
    }))
    const cached = vi.fn((sourceId: string, seriesId: string | number, episodeId: string | number) =>
      String(seriesId) === '800' && String(episodeId) === '19' ? {
        id: String(episodeId), number: 1, seasonNumber: 1, title: sourceId === 'xt-alpha' ? 'Alpha Watch' : 'Beta Watch',
        plot: null, runtimeSeconds: null, releaseDate: null, extension: 'mp4', artworkKey: 'fixture-art',
      } : undefined,
    )
    localStorage.setItem('kinora.library.v2', JSON.stringify({
      history: ids.map((id, index) => ({ ref: 'episode:xt:' + id + ':800/19', at: now - 1000 * (index + 1) }))
        .concat({ ref: 'episode:xt:xt-alpha:800/99', at: now - 4000 }),
    }))
    function Fixture() {
      const store = useStore()
      return <StoreContext.Provider value={{ ...store, findXtreamEpisode: cached }}><ViewingHabitsTab /></StoreContext.Provider>
    }
    try {
      await act(async () => root.render(<StoreProvider initialDemo={false} initialXtreamSources={sources} initialXtreamCatalogue={{ series: parents }}>
        <Fixture />
      </StoreProvider>))
      expect([...host.querySelectorAll('.vh-top-item-title')].map((node) => node.textContent)).toEqual([
        'Alpha Harbour: Alpha Watch', 'Beta Harbour: Beta Watch', 'Unavailable title', 'Unavailable title',
      ])
      expect(host.querySelector('.vh-format-time')?.textContent).toContain('4 titles')
      expect(cached).toHaveBeenCalledWith('xt-alpha', '800', '19')
      expect(cached).toHaveBeenCalledWith('xt-beta', '800', '19')
      expect(cached).not.toHaveBeenCalledWith('xt-disabled', '800', '19')
    } finally {
      localStorage.clear()
    }
  })

  it('renders analytics dashboard, metric cards and charts', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <ViewingHabitsTab />
        </StoreProvider>
      )
    })

    const dashboard = host.querySelector('[data-testid="viewing-habits-dashboard"]')
    expect(dashboard).toBeTruthy()

    const title = host.querySelector('.vh-header-title')
    expect(title?.textContent).toContain('Viewing Habits & Analytics')

    const statCards = host.querySelectorAll('.vh-stat-card')
    expect(statCards.length).toBe(6)

    const barChart = host.querySelector('.vh-bar-chart')
    expect(barChart).toBeTruthy()

    const formatList = host.querySelector('.vh-format-list')
    expect(formatList).toBeTruthy()
  })
})
