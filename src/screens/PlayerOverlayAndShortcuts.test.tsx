import * as native from '../lib/native'
// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { ToastProvider } from '../components/Toast'
import { PlaybackProvider, useUniversalPlayback, type UniversalPlaybackContextValue } from '../state/playbackContext'
import { Player, resolveOwnedPlayerSpeedTarget, restorePlayerSubtitleMenuFocus } from './Player'
import { executeInputAction } from '../lib/remoteNav'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Player overlay architecture and conflict-free keyboard shortcuts', () => {
  let host: HTMLDivElement
  let root: Root
  let currentPlayback: UniversalPlaybackContextValue | undefined
  function PlaybackProbe() { currentPlayback=useUniversalPlayback();return null }

  beforeEach(() => {
    currentPlayback=undefined
    localStorage.clear()
    seedProfileRegistryFixture()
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
                  <PlaybackProbe />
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
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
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

  it('normalizes only a uniquely admitted exact source/variant for an older dock speed caller', () => {
    const primary={id:'source-a:channel-a',sourceId:'source-a',channelId:'channel-a',sourceName:'A',providerChannelId:'same',streamUrl:'https://fixture.invalid/a'}
    const alternate={id:'source-b:channel-b',sourceId:'source-b',channelId:'channel-b',sourceName:'B',providerChannelId:'same',streamUrl:'https://fixture.invalid/b'}
    const requested={ref:'channel:channel-a',sourceId:'source-a',channel:{id:'channel-a',sourceId:'source-a'},
      isLive:true,streamUrl:primary.streamUrl,streamOptions:[primary,alternate],selectedServerId:primary.id}
    const olderDock={...requested,selectedServerId:undefined}
    expect(resolveOwnedPlayerSpeedTarget(requested,olderDock)).toEqual({
      ref:requested.ref,streamUrl:primary.streamUrl,sourceId:'source-a',selectedServerId:undefined})
    expect(resolveOwnedPlayerSpeedTarget(requested,{...olderDock,ref:'channel:other'})).toBeNull()
    expect(resolveOwnedPlayerSpeedTarget(requested,{...olderDock,sourceId:'source-b'})).toBeNull()
    expect(resolveOwnedPlayerSpeedTarget(requested,{...olderDock,selectedServerId:alternate.id})).toBeNull()
    expect(resolveOwnedPlayerSpeedTarget(requested,{...olderDock,streamOptions:[primary,{...alternate,streamUrl:primary.streamUrl}]})).toBeNull()
    expect(resolveOwnedPlayerSpeedTarget(requested,{...requested,streamOptions:[primary,{...alternate,id:primary.id}]})).toBeNull()
    expect(resolveOwnedPlayerSpeedTarget(requested,{...olderDock,streamOptions:[{...primary,providerChannelId:'other'},alternate]})).toBeNull()
  })

  it('sample speed controls cannot change another retained real decoder', async () => {
    await mountPlayer('/watch/movie%3Aharbour-lights')
    const target={ref:'movie:other-owner',streamUrl:'http://kstream.localhost/stream-other.mp4'}
    await act(async()=>{currentPlayback?.playStream({...target,title:'Other real media'})})
    const video=currentPlayback!.videoRef.current!
    Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>target.streamUrl})
    Object.defineProperty(video,'readyState',{configurable:true,get:()=>2})
    // An authored playing event represents an unpaused decoder.
    Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
    await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
    expect(currentPlayback?.telemetryReady).toBe(true)
    await act(async()=>{expect(currentPlayback?.setPlaybackSpeed(1.5,target)).toBe('applied')})
    expect(video.playbackRate).toBe(1.5)
    await act(async()=>{host.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')!.click()})
    await act(async()=>{host.querySelector<HTMLButtonElement>('[data-testid="pch-cat-playback"]')!.click()})
    const panel=host.querySelector('[data-testid="pch-sub-playback"]')!
    expect(panel.textContent).toContain('Playback speed has not been confirmed for this video.')
    const button=[...panel.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='2x')!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    await act(async()=>{button.click()})
    expect(currentPlayback?.activeStream?.ref).toBe(target.ref)
    expect(video.playbackRate).toBe(1.5)
    expect(document.body.textContent).toContain('Playback speed is unavailable until this video is ready.')
    expect(document.body.textContent).not.toContain('Playback speed set to 2x')
    const activePanel=host.querySelector('[data-testid="pch-sub-playback"]')!
    expect(activePanel.isConnected).toBe(true)
    const activeHub=activePanel.closest('[data-testid="player-control-hub"]')!
    const feedback=activeHub.querySelector(':scope > [data-testid="player-speed-feedback"]')
    // Feedback is an in-flow sibling above the category scroll body, so
    // a refused speed action remains visible without scrolling the controls.
    expect(feedback?.isConnected).toBe(true)
    expect(feedback?.parentElement).toBe(activeHub)
    expect(feedback?.nextElementSibling).toBe(activePanel.closest('.pch-body'))
    expect(feedback?.closest('[hidden], [aria-hidden="true"]')).toBeNull()
    expect(feedback?.getAttribute('role')).toBe('alert')
    expect(feedback?.textContent).toContain('Playback speed is unavailable until this video is ready.')
    expect(host.querySelectorAll('[data-testid="player-speed-feedback"]')).toHaveLength(1)
    expect(host.querySelector('.ds-toast-stack')?.textContent??'').not.toContain('Playback speed is unavailable')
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

  it('keeps the dock Controls and timeline in a dedicated body without duplicating the feedback slot', async () => {
    await mountPlayer('/watch/channel%3Anorthlight-one')
    const dock = host.querySelector('[data-testid="player-control-dock"]')!
    const body = dock.querySelector(':scope > [data-testid="player-dock-body"]')!
    expect(body).toBeTruthy()
    expect(body.querySelector('[data-testid="player-control-hub-btn"]')).toBeTruthy()
    expect(body.querySelector('.player-controls')).toBeTruthy()
    expect(body.querySelector('.player-action-feedback')).toBeNull()
    expect(dock.querySelectorAll(':scope > .player-action-feedback').length).toBeLessThanOrEqual(1)
  })

  it('restores the surviving subtitle trigger or the dock Controls fallback without stealing focus', () => {
    const player = document.createElement('div')
    player.className = 'player'
    player.innerHTML = '<div class="player-bottom"><div class="menu"><button aria-label="Subtitles">Subtitles</button></div><button data-testid="player-control-hub-btn">Controls</button></div>'
    host.append(player)
    const trigger = player.querySelector<HTMLButtonElement>('button[aria-label="Subtitles"]')!
    const hub = player.querySelector<HTMLButtonElement>('[data-testid="player-control-hub-btn"]')!
    const triggerScroll = vi.spyOn(trigger, 'scrollIntoView')
    expect(restorePlayerSubtitleMenuFocus(player)).toBe(true)
    expect(document.activeElement).toBe(trigger)
    expect(triggerScroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })

    trigger.blur()
    trigger.remove()
    const hubScroll = vi.spyOn(hub, 'scrollIntoView')
    expect(restorePlayerSubtitleMenuFocus(player)).toBe(true)
    expect(document.activeElement).toBe(hub)
    expect(hubScroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })

    const newerFocus = document.createElement('button')
    host.append(newerFocus)
    newerFocus.focus()
    expect(restorePlayerSubtitleMenuFocus(player)).toBe(false)
    expect(document.activeElement).toBe(newerFocus)
    newerFocus.blur()
    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    host.append(modal)
    expect(restorePlayerSubtitleMenuFocus(player)).toBe(false)
    modal.remove()
    player.remove()
    expect(restorePlayerSubtitleMenuFocus(player)).toBe(false)
  })

  it('gives the short Player menu a native top-layer dialog and restores trigger focus on Escape and remote Back', async () => {
    const originalMatch = window.matchMedia.bind(window)
    const mockMedia = vi.spyOn(window, 'matchMedia').mockImplementation(query => {
      const original = originalMatch(query)
      return query === '(max-height: 500px) and (max-width: 960px)'
        ? ({ ...original, matches: true } as MediaQueryList) : original
    })
    try {
      await mountPlayer('/watch/movie%3Aharbour-lights')
      const trigger = host.querySelector<HTMLButtonElement>('.player-bottom button[aria-label="Subtitles"]')!
      expect(trigger).toBeTruthy()
      await act(async () => { trigger.focus(); trigger.click() })
      let compact = host.querySelector<HTMLDialogElement>('.player > dialog[open]')!
      expect(compact).toBeTruthy()
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(compact.querySelector('[role="group"][aria-label="Subtitles"]')).toBeTruthy()
      expect(host.querySelector('.player-bottom .menu-pop')).toBeNull()
      const off = Array.from(compact.querySelectorAll<HTMLButtonElement>('.menu-item')).find(b => b.textContent === 'Off')!
      expect(off).toBeTruthy()
      const remoteTransport = new CustomEvent('kinora:input-action', {
        detail: { action: 'channelUp', source: 'remote' }, cancelable: true,
      })
      await act(async () => { window.dispatchEvent(remoteTransport) })
      expect(remoteTransport.defaultPrevented).toBe(true)

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => { off.focus(); off.dispatchEvent(escape) })
      expect(escape.defaultPrevented).toBe(true)
      expect(host.querySelector('.player > dialog[open]')).toBeNull()
      expect(document.activeElement).toBe(trigger)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')

      await act(async () => trigger.click())
      compact = host.querySelector<HTMLDialogElement>('.player > dialog[open]')!
      expect(compact).toBeTruthy()
      await act(async () => { expect(executeInputAction('back', { source: 'remote', trusted: false })).toBe(true) })
      expect(host.querySelector('.player > dialog[open]')).toBeNull()
      expect(document.activeElement).toBe(trigger)

      await act(async () => trigger.click())
      compact = host.querySelector<HTMLDialogElement>('.player > dialog[open]')!
      const offAgain = Array.from(compact.querySelectorAll<HTMLButtonElement>('.menu-item')).find(b => b.textContent === 'Off')!
      await act(async () => offAgain.click())
      expect(host.querySelector('.player > dialog[open]')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      mockMedia.mockRestore()
    }
  })

  it('keeps the ordinary Player menu anchored outside the short viewport breakpoint', async () => {
    const originalMatch = window.matchMedia.bind(window)
    const mockMedia = vi.spyOn(window, 'matchMedia').mockImplementation(query => {
      const original = originalMatch(query)
      return query === '(max-height: 500px) and (max-width: 960px)'
        ? ({ ...original, matches: false } as MediaQueryList) : original
    })
    try {
      await mountPlayer('/watch/movie%3Aharbour-lights')
      const trigger = host.querySelector<HTMLButtonElement>('.player-bottom button[aria-label="Subtitles"]')!
      await act(async () => trigger.click())
      expect(host.querySelector('.player-bottom .menu-pop[aria-label="Subtitles"]')).toBeTruthy()
      expect(host.querySelector('.player > dialog[open]')).toBeNull()
    } finally { mockMedia.mockRestore() }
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
