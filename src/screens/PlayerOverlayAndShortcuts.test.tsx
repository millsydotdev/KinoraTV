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

  it('renders movie year without inventing a rating authority in the player identity header', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    const headingLine = host.querySelector('.player-heading-line')
    expect(headingLine).not.toBeNull()
    expect(headingLine?.querySelector('.player-heading-year')?.textContent).toBe('2024')
    expect(headingLine?.querySelector('img.age-rating-mark')).toBeNull()
    expect(host.querySelector('[data-testid="vod-dual-timeline"]')).toBeNull()
  })

  it('opens film controls without live or recording actions and unwinds Audio EQ on Escape', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    const hubBtn = host.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')
    expect(hubBtn).not.toBeNull()

    await act(async () => {
      hubBtn!.click()
    })

    // On-demand playback does not offer broadcast or recording controls.
    expect(host.querySelector('[data-testid="player-control-hub"]')).not.toBeNull()
    expect(host.querySelectorAll('.pch-category-tile').length).toBe(9)
    expect(host.querySelector('[data-testid="pch-cat-livetv"]')).toBeNull()
    expect(host.querySelector('[data-testid="pch-cat-recording"]')).toBeNull()

    // Drill into Audio, 5-Band EQ & Lip-Sync submenu
    const audioCat = host.querySelector<HTMLButtonElement>('[data-testid="pch-cat-audio"]')
    expect(audioCat).not.toBeNull()
    await act(async () => {
      audioCat!.click()
    })
    expect(host.querySelector('[data-testid="pch-eq-curve"]')).not.toBeNull()

    // First Escape unwinds from the submenu back to the film controls.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="player-control-hub"]')).not.toBeNull()
    expect(host.querySelectorAll('.pch-category-tile').length).toBe(9)

    // Second Escape closes the drawer completely
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="player-control-hub"]')).toBeNull()
  })

  it('shows only programme schedule progress on a sample channel, not a decoded live position', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')
    const schedule = host.querySelector('[data-testid="live-dual-timeline"]')
    expect(schedule?.querySelector('[role="meter"]')?.getAttribute('aria-label')).toBe('Programme schedule progress')
    expect(schedule?.querySelector('.live-dual-pill.is-status')?.textContent).toBe('SAMPLE')
    expect(schedule?.querySelector('.live-dual-pill.is-live, .live-dual-viewer-fill, .live-dual-edge-pin, button')).toBeNull()
    expect(host.querySelector('[data-testid="live-edge-badge"], .live-retained-control')).toBeNull()
    expect(host.querySelector('.player-heading-sub .player-live-badge')?.textContent).toBe('Sample channel')
  })

  it('shows Guide access on a sample channel without implying it is live or recordable', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')
    await act(async () => trigger?.click())
    const live = host.querySelector<HTMLButtonElement>('[data-testid="pch-cat-livetv"]')
    expect(live?.getAttribute('aria-label')).toContain('Sample channel')
    expect(host.querySelector('[data-testid="pch-cat-recording"]')).toBeNull()
    await act(async () => live?.click())
    const panel = host.querySelector('[data-testid="pch-sub-livetv"]')
    expect(panel?.textContent).toContain('Sample channel')
    expect(panel?.textContent).not.toContain('Live Edge')
    expect(Array.from(panel?.querySelectorAll('button') ?? []).find((button) => button.textContent?.startsWith('Jump to Live'))?.disabled).toBe(true)
    const guide = Array.from(panel?.querySelectorAll('button') ?? []).find((button) => button.textContent?.startsWith('Full Mini Guide'))
    expect(guide?.disabled).toBe(false)
  })

  it('keeps keyboard focus inside the Control Hub drawer and returns it to the Controls trigger on close', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')

    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger!.focus()
      trigger!.click()
    })

    const drawer = host.querySelector<HTMLElement>('.player-drawer')
    expect(drawer).not.toBeNull()
    // The drawer owns focus on open, and the Control Hub close control takes it first
    expect(drawer!.contains(document.activeElement)).toBe(true)
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Close Playback Control Hub')

    // Tab from the last control wraps back to the first control inside the drawer
    const focusables = [...drawer!.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    expect(focusables.length).toBeGreaterThan(1)
    await act(async () => {
      focusables[focusables.length - 1]!.focus()
    })
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    await act(async () => {
      document.dispatchEvent(tab)
    })
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(focusables[0])

    // Escape closes the drawer and returns focus to the Controls trigger
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="player-control-hub"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps channel shortcuts at the focused Control Hub and resumes ordinary stepping after it closes', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')
    const title = () => host.querySelector('.player-heading-line')?.textContent
    const original = title()
    expect(original).toBeTruthy()
    const hub = () => host.querySelector('[data-testid="player-control-hub"]')
    const opener = host.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')!
    await act(async () => { opener.focus(); opener.click() })
    const category = host.querySelector<HTMLButtonElement>('[data-testid="pch-cat-video"]')!
    await act(async () => category.click())
    const local = host.querySelector<HTMLButtonElement>('[data-testid="pch-back-btn"]')!
    expect(document.activeElement).toBe(local)
    for (const key of ['PageUp', 'PageDown', '[', ']', 'q']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      await act(async () => { local.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(true)
      expect(title()).toBe(original)
      expect(document.activeElement).toBe(local)
    }
    for (const action of ['channelUp', 'channelDown', 'recall']) {
      const event = new CustomEvent('kinora:input-action', {
        detail: { action, source: 'remote' }, cancelable: true,
      })
      await act(async () => { window.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(true)
      expect(title()).toBe(original)
      expect(document.activeElement).toBe(local)
    }
    const escape = () => act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await escape()
    expect(document.activeElement).toBe(host.querySelector('[data-testid="pch-cat-video"]'))
    await escape()
    expect(document.activeElement).toBe(opener)
    expect(hub()).toBeNull()
    await act(async () => { opener.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })) })
    expect(title()).not.toBe(original)
  })

  it('opens the progressive BroadcastHub on Live TV, previews without tuning, renders live dual-track timeline, and unwinds via Escape', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')

    // Live TV renders dual-track broadcast progress timeline
    expect(host.querySelector('[data-testid="live-dual-timeline"]')).not.toBeNull()

    // Press I -> opens BroadcastHub at L2 Now & Next
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="broadcast-hub"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="bh-status-sample"]')?.textContent).toBe('Sample')
    expect(host.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    expect(host.querySelector('[data-testid="bh-watching-badge"]')).toBeNull()

    // Preview next channel without interrupting current stream
    const nextBtn = host.querySelector<HTMLButtonElement>('[aria-label="Preview next channel"]')
    expect(nextBtn).not.toBeNull()
    await act(async () => {
      nextBtn!.click()
    })
    expect(host.querySelector('[data-testid="bh-preview-badge"]')).not.toBeNull()

    // Switch to Mini Grid level
    const gridBtn = host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-mini-grid"]')
    expect(gridBtn).not.toBeNull()
    await act(async () => {
      gridBtn!.click()
    })
    expect(host.querySelector('.bh-mini-grid')).not.toBeNull()

    // Escape steps back from mini-grid -> now-next, then second Escape closes BroadcastHub
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="broadcast-hub"]')).not.toBeNull()
    expect(host.querySelector('.bh-mini-grid')).toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="broadcast-hub"]')).toBeNull()
  })

  it('retires legacy ZappingOverlay and transforms the BroadcastHub cleanly across all 6 levels via mouse controls', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')

    // Legacy ZappingOverlay is retired; L1 compact channel banner renders automatically on live channel tune
    expect(host.querySelector('.zapping-overlay')).toBeNull()
    expect(host.querySelector('[data-testid="bh-compact-banner"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="player-control-dock"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="player-header-capsule"]')).not.toBeNull()

    const channelSteps = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Previous channel"], [aria-label="Next channel"]')]
    expect(channelSteps.map((button) => button.getAttribute('aria-label'))).toEqual(['Previous channel', 'Next channel'])
    for (const button of channelSteps) {
      await act(async () => button.focus())
      expect(document.activeElement).toBe(button)
    }

    // Click Expand pill -> transforms L1 compact -> L2 now-next
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-expand-btn"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-level-now-next"]')).not.toBeNull()

    // Transform to L3 Info -> L4 Browse -> L5 Mini Guide (Grid & List) -> L6 Channel Context
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-synopsis"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-level-synopsis"]')).not.toBeNull()

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-browse"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-level-browse"]')).not.toBeNull()

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-mini-grid"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-level-mini-grid"]')).not.toBeNull()

    // Switch Mini Guide to Channel List view
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-guide-mode-list"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-guide-list-view"]')).not.toBeNull()

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-mode-context"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-level-context"]')).not.toBeNull()

    // Collapse back to L1 compact banner cleanly
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="bh-collapse-btn"]')?.click()
    })
    expect(host.querySelector('[data-testid="bh-compact-banner"]')).not.toBeNull()
  })
})
