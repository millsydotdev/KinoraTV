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

  it('distinguishes partial receiver discovery from a verified empty scan and clears warnings on retry', async () => {
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const failure = new Error('private transport detail')
    vi.spyOn(native, 'discoverKinoraServers').mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockResolvedValue([])
    vi.spyOn(native, 'discoverDlnaRenderers').mockResolvedValueOnce([]).mockRejectedValueOnce(failure).mockResolvedValue([])
    vi.spyOn(native, 'discoverGoogleCast').mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'cast-192.0.2.15', ip: '192.0.2.15', name: 'Authored receiver', model: null },
    ]).mockResolvedValue([])
    await act(async () => root.render(<CastModal open onClose={() => {}} />))
    const retry = () => act(async () => host.querySelector<HTMLButtonElement>('.cast-scan-btn')!.click())
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Kinora server discovery')
    expect(host.textContent).not.toMatch(/private transport|No cast receivers found/)
    await retry()
    const alert = host.querySelector('[role=alert]')?.textContent
    expect(alert).toContain('Kinora server discovery')
    expect(alert).toContain('DLNA')
    expect(host.textContent).not.toContain('private transport')
    expect(host.querySelector('.cast-device-name')?.textContent).toBe('Authored receiver')
    await retry()
    expect(host.querySelector('[role=alert]')).toBeNull()
    expect(host.textContent).toContain('No cast receivers found')
    expect(host.querySelector('.cast-device-name')).toBeNull()
  })

  it('keeps an existing cast session reachable when discovery is disabled without offering new receiver actions', async () => {
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const device = {
      id: 'disabled-feature-receiver', admissionId: '9'.repeat(32), name: 'Fixture receiver', protocol: 'dlna' as const,
      ip: '192.0.2.14', port: 8080, status: 'available' as const,
      avTransportUrl: 'http://192.0.2.14:8080/AVTransport',
    }
    const receipt = '8'.repeat(32)
    const source = 'http://kstream.localhost/' + '7'.repeat(32)
    castingManager.registerDevice(device)
    vi.spyOn(native, 'castDlnaMedia').mockResolvedValue(receipt)
    const stop = vi.spyOn(native, 'controlDlnaPlayback').mockResolvedValue(true)
    const discovery = vi.spyOn(native, 'discoverDlnaRenderers').mockResolvedValue([])
    await act(async () => {
      expect(await castingManager.connect(device, { title: 'Fixture session', streamUrl: '', receiverSource: source })).toBe(true)
    })
    const scan = vi.spyOn(castingManager, 'startDiscovery')

    await act(async () => root.render(<CastModal open onClose={() => {}} discoveryEnabled={false} />))

    expect(host.textContent).toContain('Active Casting Session')
    expect(host.textContent).toContain('Fixture receiver')
    expect(host.textContent).toContain('Receiver discovery and new connections are disabled.')
    expect(host.querySelector('.cast-device-list')).toBeNull()
    expect(host.querySelector('.cast-scan-btn')).toBeNull()
    expect(host.querySelector('[aria-label="Request receiver play"]')).toBeNull()
    expect(scan).not.toHaveBeenCalled()
    expect(discovery).not.toHaveBeenCalled()

    const stopButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Request receiver stop'))!
    await act(async () => stopButton.click())
    expect(stop).toHaveBeenCalledWith(device.id, receipt, 'stop', undefined)
    expect(castingManager.getSession()).toBeNull()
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

    // A raw local or provider URI is never receiver authority, even in native mode.
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    const rawCast=vi.spyOn(native,'castDlnaMedia')
    await act(async () => {
      castingManager.clearError()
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
    expect(host.querySelector('.cast-error-banner')?.textContent).toContain('receiver-safe native HLS playback relay')
    expect(rawCast).not.toHaveBeenCalled()
  })
  it('shows actual DLNA refusal and retry, then acknowledgement without invented playback or telemetry', async () => {
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const sharedId='cast-192.168.1.51'
    const dlna={id:sharedId,admissionId:'1'.repeat(32),name:'Fixture receiver',manufacturer:'Authored fixture',model:'DLNA',location:'http://192.168.1.50:8080/desc.xml',
      avTransportUrl:'http://192.168.1.50:8080/AVTransport',renderingControlUrl:'http://192.168.1.50:8080/RenderingControl',ip:'192.168.1.50',port:8080}
    const discovery=vi.spyOn(native,'discoverDlnaRenderers').mockResolvedValue([dlna])
    vi.spyOn(native,'discoverKinoraServers').mockResolvedValue([])
    vi.spyOn(native,'discoverGoogleCast').mockResolvedValue([{id:sharedId,name:'Fixture Chromecast',ip:'192.168.1.51',model:'Authored Cast'}])
    const receipt='c'.repeat(32), source='http://kstream.localhost/'+'a'.repeat(32)
    const cast=vi.spyOn(native,'castDlnaMedia').mockResolvedValueOnce(null).mockResolvedValueOnce(receipt)
    let command=0
    const control=vi.spyOn(native,'controlDlnaPlayback').mockImplementation(async(_device,_receipt,action)=>action==='status'||++command%2===0)
    await act(async()=>root.render(<CastModal open onClose={()=>{}} media={{title:'Authored source',streamUrl:'https://example.invalid/private/secret',receiverSource:source,position:90,duration:123}}/>))
    const receiver=()=>host.querySelector<HTMLButtonElement>('.cast-device-item')!
    await act(async()=>receiver().click())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('did not acknowledge')
    expect(castingManager.getSession()).toBeNull()
    expect(receiver().disabled).toBe(false)
    await act(async()=>receiver().click())
    expect(cast).toHaveBeenCalledTimes(2)
    expect(cast).toHaveBeenLastCalledWith(sharedId,'http://192.168.1.50:8080/AVTransport','1'.repeat(32),source,'Authored source')
    const session=castingManager.getSession()!
    expect(session).toMatchObject({state:'connected',volume:null,isMuted:null,currentTime:null,duration:null})
    expect(session.media?.streamUrl).toBe('')
    expect(host.textContent).toContain('Request acknowledged; playback unverified')
    const stopControls = [...host.querySelectorAll<HTMLButtonElement>('.cast-connected-panel button')]
      .filter(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === 'Request receiver stop')
    expect(stopControls).toHaveLength(1)
    expect(host.textContent).not.toContain('Playing:')
    expect(host.textContent).toContain('Receiver volume and mute are unknown')
    expect(host.querySelector('input[type="range"]')).toBeNull()
    const rows=()=>Array.from(host.querySelectorAll<HTMLButtonElement>('.cast-device-item'))
    expect(rows()).toHaveLength(2)
    expect(rows().find(row=>row.textContent?.includes('Fixture receiver'))?.classList.contains('is-connected')).toBe(true)
    expect(rows().find(row=>row.textContent?.includes('Fixture Chromecast'))?.classList.contains('is-connected')).toBe(false)
    expect(castingManager.getDevices().map(device=>[device.protocol,device.status])).toEqual([['dlna','connected'],['chromecast','available']])
    discovery.mockResolvedValue([{...dlna,admissionId:'2'.repeat(32)}])
    await act(async()=>castingManager.startDiscovery())
    expect(castingManager.getSession()?.sessionId).toBe(session.sessionId)
    expect(castingManager.getDevices().map(device=>[device.protocol,device.status])).toEqual([['dlna','connected'],['chromecast','available']])
    expect(rows().find(row=>row.textContent?.includes('Fixture Chromecast'))?.classList.contains('is-connected')).toBe(false)
    const play=host.querySelector<HTMLButtonElement>('[aria-label="Request receiver play"]')!
    await act(async()=>play.click())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('did not acknowledge play')
    expect(castingManager.getSession()?.state).toBe('connected')
    await act(async()=>play.click())
    expect(castingManager.getSession()?.lastAcknowledgedCommand).toContain('play request acknowledged')
    expect(castingManager.getSession()?.state).toBe('connected')
    const stop=host.querySelector<HTMLButtonElement>('[aria-label="Request receiver stop"]')!
    await act(async()=>stop.click())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('did not acknowledge stop')
    expect(castingManager.getSession()?.state).toBe('connected')
    await act(async()=>stop.click())
    expect(castingManager.getSession()).toBeNull()
    expect(control.mock.calls.filter(call=>call[2]!=='status')).toEqual([
      [sharedId,receipt,'play',undefined],[sharedId,receipt,'play',undefined],
      [sharedId,receipt,'stop',undefined],[sharedId,receipt,'stop',undefined],
    ])
  })

  it('does not publish a late native acknowledgement after tracking was abandoned', async () => {
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    const device={id:'held-dlna',admissionId:'2'.repeat(32),name:'Held fixture',protocol:'dlna' as const,status:'available' as const,avTransportUrl:'http://192.168.1.50:8080/AVTransport'}
    castingManager.registerDevice(device)
    let resolve!: (value:string|null)=>void
    const source='http://kstream.localhost/'+'b'.repeat(32),receipt='d'.repeat(32)
    const cast=vi.spyOn(native,'castDlnaMedia').mockImplementation(()=>new Promise(done=>{resolve=done}))
    const cleanup=vi.spyOn(native,'controlDlnaPlayback').mockResolvedValue(true)
    const first=castingManager.connect(device,{title:'Fixture',streamUrl:'',receiverSource:source})
    expect(await castingManager.connect(device,{title:'Duplicate',streamUrl:'',receiverSource:source})).toBe(false)
    castingManager.disconnect()
    resolve(receipt)
    expect(await first).toBe(false)
    expect(cast).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledWith('held-dlna',receipt,'stop')
    expect(castingManager.getSession()).toBeNull()
    expect(castingManager.getError()).toContain('may already have been delivered')
  })

  it('does not cast to a discovered but unpaired Kinora receiver', async()=>{
    const device={id:'unpaired-kinora',name:'Unpaired fixture',protocol:'kinora' as const,status:'available' as const,location:'https://192.168.1.88:5198'}
    castingManager.registerDevice(device)
    const {clientSyncManager}=await import('../lib/clientSync')
    const cast=vi.spyOn(clientSyncManager,'castMedia')
    await act(async()=>root.render(<CastModal open onClose={()=>{}} media={{title:'Fixture',streamUrl:'https://example.invalid/media'}}/>))
    await act(async()=>host.querySelector<HTMLButtonElement>('.cast-device-item')!.click())
    expect(cast).not.toHaveBeenCalled()
    expect(castingManager.getSession()).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Pair and verify this exact HTTPS Kinora server')
  })

})
