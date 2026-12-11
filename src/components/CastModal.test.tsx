// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CastModal } from './CastModal'
import { castingManager } from '../lib/casting/manager'
import * as native from '../lib/native'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('CastModal component', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    castingManager.setDevices([])
    castingManager.disconnect()
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    castingManager.disconnect()
    vi.restoreAllMocks()
    host.remove()
  })

  it('renders nothing when open is false', async () => {
    await act(async () => {
      root.render(
        <CastModal
          open={false}
          onClose={() => {}}
        />
      )
    })

    expect(host.innerHTML).toBe('')
  })

  it('explains browser-unavailable discovery without offering an inert scan', async () => {
    await act(async () => {
      root.render(
        <CastModal
          open={true}
          onClose={() => {}}
        />
      )
    })

    const title = host.querySelector('.cast-modal-title')
    expect(title?.textContent).toContain('Cast to Device')

    const emptyText = host.textContent
    expect(emptyText).toContain('Casting is unavailable in this browser')
    expect(emptyText).not.toContain('No cast receivers found')
    expect(host.querySelector('.cast-scan-btn')).toBeNull()
  })

  it('keeps a native scan pending until it actually completes with no receivers', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    let finish!: () => void
    vi.spyOn(castingManager, 'startDiscovery').mockImplementation(
      () => new Promise<void>((resolve) => { finish = resolve }),
    )
    await act(async () => root.render(<CastModal open onClose={() => {}} />))
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Looking for receivers')
    expect(host.textContent).not.toContain('No cast receivers found')
    expect(host.querySelector<HTMLButtonElement>('.cast-scan-btn')?.disabled).toBe(true)
    await act(async () => finish())
    expect(host.querySelector('[role="status"]')?.textContent).toContain('No cast receivers found')
    expect(host.querySelector<HTMLButtonElement>('.cast-scan-btn')?.disabled).toBe(false)
  })

  it('renders device items when genuine devices are registered', async () => {
    castingManager.registerDevice({
      id: 'living-room-bravia',
      name: 'Living Room Bravia OLED',
      protocol: 'dlna',
      model: 'Sony XR-65A80J',
      location: 'Living Room',
      ip: '192.168.1.55',
      port: 8080,
      status: 'available',
      signalStrength: 95,
    })

    await act(async () => {
      root.render(
        <CastModal
          open={true}
          onClose={() => {}}
        />
      )
    })

    const deviceName = host.querySelector('.cast-device-name')
    expect(deviceName?.textContent).toBe('Living Room Bravia OLED')
    const protoBadge = host.querySelector('.cast-proto-badge')
    expect(protoBadge?.textContent).toBe('dlna')
    expect(host.textContent).not.toContain('Chromecast')
  })

  it('does not claim browser DLNA playback and shows transport/error states honestly', async () => {
    castingManager.registerDevice({
      id: 'kodi-dlna',
      name: 'Living Room DLNA',
      protocol: 'dlna',
      model: 'UPnP AV Renderer',
      avTransportUrl: 'http://192.168.1.50:8080/AVTransport',
      renderingControlUrl: 'http://192.168.1.50:8080/RenderingControl',
      ip: '192.168.1.50',
      port: 8080,
      status: 'available',
    })

    await act(async () => {
      root.render(
        <CastModal
          open={true}
          onClose={() => {}}
          media={{
            title: 'Public Domain Documentary',
            streamUrl: 'https://cdn.example.org/doc.mp4',
            live: false,
          }}
        />
      )
    })

    expect(host.textContent).toContain('Public Domain Documentary')
    const btn = host.querySelector<HTMLButtonElement>('.cast-device-item')
    expect(btn).not.toBeNull()

    await act(async () => {
      btn!.click()
    })

    expect(castingManager.getSession()).toBeNull()
    expect(castingManager.getError()).toContain('requires the Kinora desktop app')
    expect(host.querySelector('.cast-error-banner')?.textContent).toContain('requires the Kinora desktop app')

    // Non-HTTP kstream/local streams are rejected honestly when targeting external DLNA renderers
    castingManager.clearError()
    await act(async () => {
      await castingManager.connect(
        {
          id: 'kodi-dlna',
          name: 'Living Room DLNA',
          protocol: 'dlna',
          ip: '192.168.1.50',
          port: 8080,
          status: 'available',
        },
        {
          title: 'Local Proxy Stream',
          streamUrl: 'kstream://localhost/local/m1/stream',
        },
      )
    })
    expect(castingManager.getSession()).toBeNull()
    expect(host.querySelector('.cast-error-banner')?.textContent).toContain('direct HTTP(S)')
  })
})
