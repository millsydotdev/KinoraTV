// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { Search } from './Search'

const localCatalogue = vi.hoisted(() => ({
  movies: [],
  series: [{
    id: 'local-series-1', libraryId: 'library-1', folderPath: '/media', title: 'North Shore', year: 2025,
    artPath: null, backdropPath: null,
    seasons: [{ seasonNumber: 2, episodes: [{
      id: 'episode-17', seriesId: 'local-series-1', filePath: '/media/north-shore-s2e3.mkv',
      seasonNumber: 2, episodeNumber: 3, title: 'The Last Crossing', fileSizeBytes: 1000,
      durationSecs: 2700, artPath: null, resolution: '1080p', container: 'mkv',
    }] }],
  }],
  totalMediaBytes: 1000,
}))

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: localCatalogue }) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Search local media episodes', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = null
    document.body.replaceChildren()
    localStorage.clear()
  })

  it('finds an indexed local episode and links to its player route', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/search?q=Last+Crossing']}>
          <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
        </MemoryRouter>,
      )
    })

    const result = document.querySelector<HTMLAnchorElement>('[data-result]')
    expect(result?.textContent).toContain('The Last Crossing')
    expect(result?.getAttribute('href')).toContain(encodeURIComponent('local-episode:episode-17'))
    expect(document.querySelector('.result-group[aria-labelledby="group-episodes"]')?.textContent).toContain('North Shore · S2 E3')
  })
})
