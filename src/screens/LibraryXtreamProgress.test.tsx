// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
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
      <MemoryRouter initialEntries={['/library']}>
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
    expect(html).toContain('Continue Watching')
    expect(html).toContain('Real Indie Documentary')
  })
})
