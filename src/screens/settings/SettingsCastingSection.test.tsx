// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CastSession } from '../../lib/casting/types'

const fixture = vi.hoisted(() => ({
  enabled: false,
  native: true,
  scan: vi.fn(),
  disconnect: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  setVolume: vi.fn(),
  toggleMute: vi.fn(),
  session: null as CastSession | null,
  devices: [] as Array<{ id: string; name: string; protocol: 'dlna'; status: 'available'; ip: string }>,
}))

vi.mock('../../lib/casting/manager', () => ({
  useCasting: () => ({
    isScanning: false,
    devices: fixture.devices,
    session: fixture.session,
    error: null,
    startDiscovery: fixture.scan,
    disconnect: fixture.disconnect,
    setVolume: fixture.setVolume,
    play: fixture.play,
    pause: fixture.pause,
    toggleMute: fixture.toggleMute,
  }),
}))
vi.mock('../../lib/featureFlags', () => ({
  setFeatureFlag: vi.fn(),
  useFeatureFlag: () => fixture.enabled,
}))
vi.mock('../../lib/native', () => ({ isTauri: () => fixture.native }))
vi.mock('./SettingsPrimitives', () => ({
  Group: ({ title, children }: { title: string; children: ReactNode }) => <section><h2>{title}</h2>{children}</section>,
  Row: ({ title, children }: { title: string; children: ReactNode }) => <div><span>{title}</span>{children}</div>,
}))

import { CastingSettings } from './SettingsCastingSection'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('CastingSettings feature availability', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    fixture.enabled = false
    fixture.native = true
    fixture.scan.mockReset()
    fixture.disconnect.mockReset()
    fixture.play.mockReset()
    fixture.pause.mockReset()
    fixture.setVolume.mockReset()
    fixture.toggleMute.mockReset()
    fixture.devices = [{ id: 'cached-fixture', name: 'Cached fixture receiver', protocol: 'dlna', status: 'available', ip: '192.0.2.40' }]
    fixture.session = {
      sessionId: 'fixture-session',
      device: { id: 'active-fixture', name: 'Active fixture receiver', protocol: 'dlna', status: 'connected' },
      state: 'connected',
      media: { title: 'Synthetic fixture', streamUrl: '' },
      volume: null,
      isMuted: null,
      currentTime: null,
      duration: null,
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  it('offers one exact stop control at the searchable target and blocks it during a pending command', async () => {
    fixture.enabled = true
    fixture.session = { ...fixture.session!, commandPending: true }
    await act(async () => root.render(<CastingSettings />))
    const stopControls = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
      .filter(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === 'Request receiver stop')
    expect(stopControls()).toHaveLength(1)
    const stop = host.querySelector<HTMLButtonElement>('#setting-cast-disconnect button')!
    expect(stopControls()[0]).toBe(stop)
    expect(stop.disabled).toBe(true)
    await act(async () => stop.click())
    expect(fixture.disconnect).not.toHaveBeenCalled()
    fixture.session = { ...fixture.session, commandPending: false }
    await act(async () => root.render(<CastingSettings />))
    expect(stop.disabled).toBe(false)
    await act(async () => stop.click())
    expect(fixture.disconnect).toHaveBeenCalledOnce()
  })

  it('does not advertise Google Cast playback as available in a browser', async () => {
    fixture.enabled = true
    fixture.native = false
    fixture.session = null
    await act(async () => root.render(<CastingSettings />))
    const google = [...host.querySelectorAll('span')].find(el => el.textContent === 'Google Cast (Chromecast)')!.parentElement!
    expect(google.textContent).toContain('Unavailable in this browser')
    expect(google.textContent).not.toContain('HLS video')
    expect(host.querySelector<HTMLButtonElement>('#setting-cast-scan button')?.disabled).toBe(true)
  })

  it('keeps an active session stoppable but blocks discovery and other receiver controls when casting is off', async () => {
    await act(async () => root.render(<CastingSettings />))

    expect(host.textContent).toContain('Active fixture receiver')
    expect(host.textContent).toContain('Casting is off. Receiver discovery and playback controls are disabled')
    expect(host.textContent).toContain('Disabled by feature flag')
    expect(host.textContent).not.toContain('Unavailable in this browser')
    expect(host.textContent).not.toContain('Cached fixture receiver')
    expect(host.querySelector('#setting-cast-volume')).toBeNull()
    expect(host.querySelector('[aria-label="Request receiver play"]')).toBeNull()

    const scan = host.querySelector<HTMLButtonElement>('#setting-cast-scan button')!
    expect(scan.disabled).toBe(true)
    await act(async () => scan.click())
    expect(fixture.scan).not.toHaveBeenCalled()

    const stop = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Request receiver stop'))!
    await act(async () => stop.click())
    expect(fixture.disconnect).toHaveBeenCalledOnce()
    expect(fixture.play).not.toHaveBeenCalled()
    expect(fixture.pause).not.toHaveBeenCalled()
    expect(fixture.setVolume).not.toHaveBeenCalled()
    expect(fixture.toggleMute).not.toHaveBeenCalled()
  })
})
