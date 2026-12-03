// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { ToastProvider } from '../components/Toast'
import { PlaybackProvider } from '../state/playbackContext'
import { Player } from './Player'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Player overlay architecture and conflict-free keyboard shortcuts', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true, subtitles: false }))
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

  function mountPlayer(route: string) {
    return act(async () => {
      root.render(
        <MemoryRouter initialEntries={[route]}>
          <ProfileProvider>
            <StoreProvider initialPlaylists={[]}>
              <ToastProvider>
                <PlaybackProvider>
                  <Routes>
                    <Route path="/watch/:ref" element={<Player />} />
                  </Routes>
                </PlaybackProvider>
              </ToastProvider>
            </StoreProvider>
          </ProfileProvider>
        </MemoryRouter>,
      )
    })
  }

  it('toggles Cinema Mode with Shift+H and unwinds it cleanly with Escape', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    const playerEl = host.querySelector('.player')
    expect(playerEl).not.toBeNull()
    expect(playerEl?.classList.contains('is-cinema-mode')).toBe(false)

    // Press Shift+H -> enters Cinema Mode
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', shiftKey: true, bubbles: true }))
    })
    expect(host.querySelector('.player')?.classList.contains('is-cinema-mode')).toBe(true)

    // Press Escape -> unwinds Cinema Mode without leaving the Player
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.player')?.classList.contains('is-cinema-mode')).toBe(false)
  })

  it('guards Alt+S snapshot from opening the Servers drawer while plain S opens Servers', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    // Alt+S should NOT open the Servers drawer
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }))
    })
    expect(host.querySelector('.player-drawer')).toBeNull()

    // Plain S opens the Servers drawer and sets measured drawer state
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }))
    })
    expect(host.querySelector('.player-drawer')).not.toBeNull()
    expect(host.querySelector('.player')?.classList.contains('has-drawer')).toBe(true)

    // Escape closes the drawer cleanly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.player-drawer')).toBeNull()
  })

  it('guards Shift+C quick channel drawer from toggling subtitles on Live TV', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')

    // Shift+C opens QuickChannelDrawer without flipping subtitles pref
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'C', shiftKey: true, bubbles: true }))
    })
    expect(host.querySelector('.quick-channel-drawer')).not.toBeNull()
    const storedAfterShiftC = JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}')
    expect(storedAfterShiftC.subtitles).toBe(false)

    // Plain C toggles subtitles without closing/colliding with Shift+C
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }))
    })
    const storedAfterPlainC = JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}')
    expect(storedAfterPlainC.subtitles).toBe(true)
  })

  it('renders movie year and official AgeRatingBadge cleanly inline in the player identity header', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    const headingLine = host.querySelector('.player-heading-line')
    expect(headingLine).not.toBeNull()
    expect(headingLine?.querySelector('.player-heading-year')?.textContent).toBe('2024')
    const badge = headingLine?.querySelector('img.age-rating-mark')
    expect(badge).not.toBeNull()
    expect(badge?.getAttribute('src')).toMatch(/^\/assets\/ratings\/(bbfc|mpa)\//)
  })
})
