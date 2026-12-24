// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { Player } from './Player'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture, clearProfileRegistryFixture } from '../state/profileRegistry.fixture'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
  }
  root = null
  if (host) {
    host.remove()
    host = null
  }
  document.body.replaceChildren()
})

describe('Player Sleep Timer HUD and Options', () => {
  it('allows activating sleep timer from settings menu and displays live countdown badge', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/watch/channel:northlight-one']}>
          <StoreProvider initialDemo>
            <ToastProvider>
              <Routes>
                <Route path="/watch/:ref" element={<Player />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    // Initially sleep timer badge is not present
    let sleepBadge = host!.querySelector('[data-testid="player-sleep-timer-badge"]')
    expect(sleepBadge).toBeNull()

    // Open settings menu
    const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
    await settle()

    const settingsBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Playback options"]')
    expect(settingsBtn).toBeTruthy()

    await act(async () => {
      settingsBtn!.click()
    })

    // Find and select 60 minutes sleep timer option
    const options = Array.from(host!.querySelectorAll<HTMLButtonElement>('.menu-item'))
    const option60 = options.find((opt) => opt.textContent?.includes('60 minutes'))
    expect(option60).toBeTruthy()

    await act(async () => {
      option60!.click()
    })

    // Live countdown badge now appears in player-top
    sleepBadge = host!.querySelector('[data-testid="player-sleep-timer-badge"]')
    expect(sleepBadge).toBeTruthy()
    expect(sleepBadge!.textContent).toContain('60m')

    // Clicking the live HUD badge turns off the sleep timer
    await act(async () => {
      ;(sleepBadge as HTMLButtonElement).click()
    })

    // Badge should now be dismissed
    sleepBadge = host!.querySelector('[data-testid="player-sleep-timer-badge"]')
    expect(sleepBadge).toBeNull()
  })

  it('provides extended sleep timer options including 90 and 120 minutes', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/watch/channel:northlight-one']}>
          <StoreProvider initialDemo>
            <ToastProvider>
              <Routes>
                <Route path="/watch/:ref" element={<Player />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
    await settle()

    const settingsBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Playback options"]')
    expect(settingsBtn).toBeTruthy()

    await act(async () => {
      settingsBtn!.click()
    })

    const options = Array.from(host!.querySelectorAll<HTMLButtonElement>('.menu-item'))
    const option90 = options.find((opt) => opt.textContent?.includes('90 minutes'))
    const option120 = options.find((opt) => opt.textContent?.includes('120 minutes'))

    expect(option90).toBeTruthy()
    expect(option120).toBeTruthy()

    await act(async () => {
      option90!.click()
    })

    const sleepBadge = host!.querySelector('[data-testid="player-sleep-timer-badge"]')
    expect(sleepBadge).toBeTruthy()
    expect(sleepBadge!.textContent).toContain('90m')
  })

  it('switches context drawer tabs without closing and toggles Channels drawer with Z', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/watch/channel:northlight-one']}>
          <StoreProvider initialDemo>
            <ToastProvider>
              <Routes>
                <Route path="/watch/:ref" element={<Player />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
    await settle()

    // Open Guide drawer
    const guideBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Quick TV Guide"]')
    expect(guideBtn).toBeTruthy()
    await act(async () => { guideBtn!.click() })
    expect(host!.querySelector('.player-drawer')).toBeTruthy()
    expect(host!.querySelector('.player')?.classList.contains('has-drawer')).toBe(true)

    // Switch to Stream Info tab without closing drawer
    const infoTab = Array.from(host!.querySelectorAll<HTMLButtonElement>('.player-drawer-tab')).find((b) => b.textContent?.includes('Stream Info'))
    expect(infoTab).toBeTruthy()
    await act(async () => { infoTab!.click() })
    expect(host!.querySelector('.player-drawer')).toBeTruthy()
    expect(host!.querySelector('.player-drawer-header')?.textContent).toContain('Stream Information')

    // Switch to Channels tab without closing drawer
    const channelsTab = Array.from(host!.querySelectorAll<HTMLButtonElement>('.player-drawer-tab')).find((b) => b.textContent?.includes('Channels'))
    expect(channelsTab).toBeTruthy()
    await act(async () => { channelsTab!.click() })
    expect(host!.querySelector('.quick-channel-drawer')).toBeTruthy()

    // Pressing Z toggles Channels drawer closed cleanly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }))
    })
    expect(host!.querySelector('.quick-channel-drawer')).toBeNull()

    // Pressing Z again re-opens Channels drawer
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }))
    })
    expect(host!.querySelector('.quick-channel-drawer')).toBeTruthy()
  })

  it('uses only admitted owned subtitle appearance for persistent player cue styles, not old global values', async () => {
    seedProfileRegistryFixture()
    localStorage.removeItem('kinora.subtitle_appearance.v2.default')
    localStorage.setItem('kinora.sub_color.v1', '#fde047')
    localStorage.setItem('kinora.sub_bg_opacity.v1', '0.5')

    try {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/watch/channel:northlight-one']}>
            <ProfileProvider><StoreProvider initialDemo>
              <ToastProvider>
                <Routes>
                  <Route path="/watch/:ref" element={<Player />} />
                </Routes>
              </ToastProvider>
            </StoreProvider></ProfileProvider>
          </MemoryRouter>
        )
      })

      const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
      await settle()

      expect(document.documentElement.style.getPropertyValue('--cue-color')).toBe('#ffffff')
      expect(document.documentElement.style.getPropertyValue('--cue-bg')).toBe('rgba(0, 0, 0, 0.75)')
      await act(async()=>{
        localStorage.setItem('kinora.subtitle_appearance.v2.default',JSON.stringify({version:2,color:'#fde047',backgroundOpacity:0.5}))
        window.dispatchEvent(new CustomEvent('kinora:subtitle-appearance-receipt',{detail:{profileId:'default'}}))
      })
      expect(document.documentElement.style.getPropertyValue('--cue-color')).toBe('#fde047')
      expect(document.documentElement.style.getPropertyValue('--cue-bg')).toBe('rgba(0, 0, 0, 0.50)')
    } finally {
      localStorage.removeItem('kinora.sub_color.v1')
      localStorage.removeItem('kinora.sub_bg_opacity.v1')
      localStorage.removeItem('kinora.subtitle_appearance.v2.default')
      clearProfileRegistryFixture()
    }
  })
})
