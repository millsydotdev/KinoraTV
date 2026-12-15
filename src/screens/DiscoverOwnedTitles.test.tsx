// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import * as native from '../lib/native'
import { LocalMediaProvider } from '../state/localMedia'
import { StoreProvider } from '../state/store'
import { DiscoverScreen } from './DiscoverScreen'

vi.mock('../lib/native', async (original) => ({
  ...await original<typeof native>(),
  getLocalMediaCatalogue: vi.fn(),
}))

const local: native.LocalMediaCatalogue = {
  movies: [{
    id: 'film-proof', libraryId: 'film-folder', filePath: '/fixture-owned/field.webm', title: 'Field Station',
    year: 2021, edition: null, resolution: null, container: 'webm', fileSizeBytes: 1,
    durationSecs: null, artPath: null, backdropPath: null, discoveredAt: 1, modifiedAt: 1,
  }],
  series: [{
    id: 'series-proof', libraryId: 'tv-folder', folderPath: '/fixture-owned/field-tv', title: 'Field Station',
    year: null, artPath: null, backdropPath: null,
    seasons: [{ seasonNumber: 2, episodes: [{
      id: 'episode-proof', seriesId: 'series-proof', filePath: '/fixture-owned/field-tv/2-4.webm',
      seasonNumber: 2, episodeNumber: 4, title: 'Paper Bearings', fileSizeBytes: 1,
      durationSecs: null, artPath: null, resolution: null, container: 'webm',
    }] }],
  }],
  totalMediaBytes: 2,
}
const moviePath = '/movies/local-movie%3Afilm-proof'
const seriesPath = '/series/local-series%3Aseries-proof'
const available = '[data-rail-id=discover-recommended-rail]'
const genrePaths = (host: HTMLElement) => [...host.querySelectorAll('.discover-genre-grid a')]
  .map((el) => el.getAttribute('href'))

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.mocked(native.getLocalMediaCatalogue).mockResolvedValue(local)
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it.each([false, true])('keeps exact local titles without fabricated genre associations (demo=%s)', async (demo) => {
  const div = document.createElement('div')
  document.body.append(div)
  const root = createRoot(div)
  const switchTo = (format: string) => act(async () => {
    div.querySelector<HTMLButtonElement>('[data-tab-id="' + format + '"]')!.click()
  })
  const movie = () => div.querySelector(available + ' a[href="' + moviePath + '"]')
  const series = () => div.querySelector(available + ' a[href="' + seriesPath + '"]')
  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/discover']}>
        <StoreProvider initialDemo={demo}><LocalMediaProvider><ToastProvider>
          <DiscoverScreen />
        </ToastProvider></LocalMediaProvider></StoreProvider>
      </MemoryRouter>,
    ))
    await vi.waitFor(() => expect(native.getLocalMediaCatalogue).toHaveBeenCalled())
    expect(Boolean(movie())).toBe(!demo)
    expect(Boolean(series())).toBe(!demo)
    if (!demo) {
      expect(movie()?.getAttribute('aria-label')).toContain('Local film')
      expect(series()?.getAttribute('aria-label')).toContain('Local series')
    }
    await switchTo('series')
    expect(movie()).toBeNull()
    expect(Boolean(series())).toBe(!demo)
    expect(genrePaths(div).every((href) => href?.includes('?type=series'))).toBe(true)
    if (!demo) {
      expect(div.querySelector('.discover-availability-note')?.textContent).toContain('No genre-tagged media in this format')
      expect(div.querySelector('.discover-genre-grid')?.textContent).not.toContain('Field Station')
    }
    await switchTo('movies')
    expect(Boolean(movie())).toBe(!demo)
    expect(series()).toBeNull()
    await switchTo('books')
    expect(div.querySelector(available)).toBeNull()
  } finally {
    await act(async () => root.unmount())
    div.remove()
  }
})
