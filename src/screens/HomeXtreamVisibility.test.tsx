// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { NotificationProvider } from '../components/Notifications'
import { StoreProvider, useStore } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { LocalMediaProvider } from '../state/localMedia'
import { movieRef } from '../data/refs'
import { Home } from './Home'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const provider = { id: 'xt-home-main', name: 'Home synthetic source', addedAt: 1, lastSuccess: 1, movies: 1, series: 0, connected: true, server: null, enabled: true }
const film = { id: '101', kind: 'movie' as const, sourceId: provider.id, name: 'Home Harbor Dunes', categoryId: 'f', categoryName: 'Documentary', year: 2025, plot: 'Local authored fixture', extension: 'mp4', artworkKey: 'home-harbor' }
const savedProviderId = 'xt-home-old'
const otherFilm = { ...film, id: '101', sourceId: savedProviderId, name: 'Disabled Home Dunes', artworkKey: 'home-disabled' }
const savedRef = movieRef('xt:xt-home-old:101')

function HomeProbe() {
  const store = useStore()
  const isEnabled = store.xtreamSources.find((source) => source.id === savedProviderId)?.enabled !== false
  return <>
    <button id="record-home-test-progress" type="button" onClick={() => store.setProgress(savedRef, 380, 1200)}>Record</button>
    <button id="toggle-home-test-provider" type="button" onClick={() => store.toggleXtreamSource(savedProviderId, !isEnabled)}>Toggle</button>
    <output id="saved-home-test-progress">{store.library.progress[savedRef]?.pos}</output>
    <Home />
  </>
}

it('shows current Home catalogue and keeps saved resume data when a source is disabled', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(<MemoryRouter>
        <ProfileProvider>
          <StoreProvider initialXtreamSources={[provider, { ...provider, id: savedProviderId, enabled: false }]}
            initialXtreamCatalogue={{ movies: [film, otherFilm], series: [] }}>
            <LocalMediaProvider>
              <NotificationProvider><ToastProvider><HomeProbe /></ToastProvider></NotificationProvider>
            </LocalMediaProvider>
          </StoreProvider>
        </ProfileProvider>
      </MemoryRouter>)
    })
    const active = () => host.querySelector('a[href="/movies/xt%3Axt-home-main%3A101"]')
    const inactive = () => host.querySelector('a[href="/movies/xt%3Axt-home-old%3A101"]')
    const resumed = () => host.querySelector('a[href="/watch/movie%3Axt%3Axt-home-old%3A101"]')
    const moviesCount = () => [...host.querySelectorAll('.home-library-hud-label')].find((label) => label.textContent === 'Movies')?.parentElement?.querySelector('.home-library-hud-num')?.textContent
    const progress = () => host.querySelector('#saved-home-test-progress')?.textContent
    const record = host.querySelector<HTMLButtonElement>('#record-home-test-progress')!
    const toggle = host.querySelector<HTMLButtonElement>('#toggle-home-test-provider')!
    expect(active()).not.toBeNull()
    expect(inactive()).toBeNull()
    expect(moviesCount()).toBe('1')
    await act(async () => toggle.click())
    expect(inactive()).not.toBeNull()
    expect(moviesCount()).toBe('2')
    await act(async () => record.click())
    expect(progress()).toBe('380')
    expect(resumed()).not.toBeNull()
    await act(async () => toggle.click())
    expect(progress()).toBe('380')
    expect(inactive()).toBeNull()
    expect(resumed()).toBeNull()
    expect(moviesCount()).toBe('1')
    expect(active()).not.toBeNull()
    await act(async () => toggle.click())
    expect(progress()).toBe('380')
    expect(resumed()).not.toBeNull()
    expect(moviesCount()).toBe('2')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  }
})
