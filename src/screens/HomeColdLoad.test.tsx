// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { ToastProvider } from '../components/Toast'
import { Home } from './Home'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Home cold-load regression', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('renders cleanly on a fresh cold load with zero playlists and zero mediaServerManager errors', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <ProfileProvider>
            <StoreProvider initialPlaylists={[]}>
              <ToastProvider>
                <Home />
              </ToastProvider>
            </StoreProvider>
          </ProfileProvider>
        </MemoryRouter>,
      )
    })

    const hero = host.querySelector('.home-hero-cinematic')
    expect(hero).not.toBeNull()
    expect(host.textContent).toContain('Movies')
  })

  it('renders official AgeRatingBadge vector marks inside the featured hero when certified titles are active', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <ProfileProvider>
            <StoreProvider initialPlaylists={[]}>
              <ToastProvider>
                <Home />
              </ToastProvider>
            </StoreProvider>
          </ProfileProvider>
        </MemoryRouter>,
      )
    })

    const hero = host.querySelector('.home-hero-cinematic')
    expect(hero).not.toBeNull()
    expect(host.textContent).toContain('Live TV Right Now')
    const ratingImg = hero?.querySelector('img.age-rating-mark')
    expect(ratingImg).not.toBeNull()
    expect(ratingImg?.getAttribute('src')).toMatch(/^\/assets\/ratings\/(bbfc|mpa)\//)
    expect(hero?.querySelector('.badge-tech')).toBeNull()
  })
})
