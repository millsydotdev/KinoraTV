import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  discoverDlnaRenderers,
  castDlnaMedia,
  controlDlnaPlayback,
  type DlnaDevice,
} from './native'
import { castingManager } from './casting/manager'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => false),
}))

describe('DLNA & UPnP Discovery and Casting', () => {
  const mockDevice: DlnaDevice = {
    id: 'sony-bravia-1234',
    admissionId: '1'.repeat(32),
    name: 'Sony Bravia OLED',
    model: 'XR-65A80J',
    manufacturer: 'Sony',
    location: 'http://192.168.1.55:8080/description.xml',
    ip: '192.168.1.55',
    port: 8080,
    avTransportUrl: 'http://192.168.1.55:8080/upnp/control/AVTransport',
    renderingControlUrl: 'http://192.168.1.55:8080/upnp/control/RenderingControl',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    castingManager.disconnect()
    castingManager.setDevices([])
  })

  it('handles discoverDlnaRenderers gracefully outside native shell', async () => {
    const devices = await discoverDlnaRenderers()
    expect(devices).toEqual([])
  })

  it('handles castDlnaMedia outside native shell', async () => {
    const result = await castDlnaMedia(
      mockDevice.id,
      'http://192.168.1.55:8080/upnp/control/AVTransport',
      mockDevice.admissionId,
      'https://example.com/video.mp4',
      'Demo Title'
    )
    expect(result).toBeNull()
  })

  it('handles controlDlnaPlayback outside native shell', async () => {
    const result = await controlDlnaPlayback(
      mockDevice.id,
      'a'.repeat(32),
      'play'
    )
    expect(result).toBe(false)
  })

  it('does not claim a receiver connection when no media is playing', async () => {
    castingManager.registerDevice({
      id: 'test-device-no-media',
      name: 'Sony Bravia OLED',
      protocol: 'dlna',
      status: 'available',
    })
    const device = castingManager.getDevices()[0]!

    await expect(castingManager.connect(device)).resolves.toBe(false)
    expect(castingManager.getSession()).toBeNull()
    expect(castingManager.getError()).toContain('Start playback in Kinora')
    expect(castingManager.getDevices()[0]?.status).toBe('available')
  })

  it('casting manager does not claim a DLNA connection outside the native shell', async () => {
    castingManager.registerDevice({
      id: 'test-device-1',
      name: 'Sony Bravia OLED',
      protocol: 'dlna',
      model: 'XR-65A80J',
      location: 'http://192.168.1.55:8080/upnp/control/AVTransport',
      ip: '192.168.1.55',
      port: 8080,
      status: 'available',
      signalStrength: 95,
    })

    const devices = castingManager.getDevices()
    expect(devices.length).toBeGreaterThan(0)

    const targetDevice = devices[0]
    expect(targetDevice).toBeDefined()
    if (!targetDevice) return

    const connected = await castingManager.connect(targetDevice, {
      title: 'BBC One News',
      streamUrl: 'https://cdn.example/live.m3u8',
      duration: 3600,
      position: 120,
    })

    expect(connected).toBe(false)
    expect(castingManager.getSession()).toBeNull()
    expect(castingManager.getError()).toContain('requires the Kinora desktop app')
    expect(castingManager.getDevices()[0]?.status).toBe('available')
  })

  it('retires only the current local tracking when native relay expires, without claiming a remote stop', async () => {
    const core=await import('@tauri-apps/api/core')
    vi.mocked(core.isTauri).mockReturnValue(true)
    vi.useFakeTimers()
    try {
      const source='http://kstream.localhost/'+'c'.repeat(32),receipt='d'.repeat(32)
      castingManager.registerDevice({id:mockDevice.id,name:mockDevice.name,protocol:'dlna',status:'available',admissionId:mockDevice.admissionId,avTransportUrl:mockDevice.avTransportUrl!})
      vi.mocked(core.invoke).mockResolvedValueOnce(receipt).mockResolvedValueOnce(false)
      expect(await castingManager.connect(castingManager.getDevices()[0]!,{title:'Owned HLS',streamUrl:'',receiverSource:source})).toBe(true)
      expect(castingManager.getSession()?.state).toBe('connected')
      await vi.advanceTimersByTimeAsync(2000)
      expect(castingManager.getSession()).toBeNull()
      expect(castingManager.getError()).toContain('Remote playback was not confirmed stopped')
      expect(core.invoke).toHaveBeenLastCalledWith('control_dlna_playback',{deviceId:mockDevice.id,sessionId:receipt,action:'status',volume:null})
      expect(vi.mocked(core.invoke).mock.calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
      vi.mocked(core.isTauri).mockReturnValue(false)
    }
  })

  it('invokes backend commands when running inside native shell', async () => {
    const core = await import('@tauri-apps/api/core')
    vi.mocked(core.isTauri).mockReturnValue(true)
    vi.mocked(core.invoke).mockResolvedValueOnce([mockDevice])

    const found = await discoverDlnaRenderers()
    expect(core.invoke).toHaveBeenCalledWith('discover_dlna_renderers')
    expect(found).toEqual([mockDevice])

    const source='http://kstream.localhost/'+'a'.repeat(32), receipt='b'.repeat(32)
    vi.mocked(core.invoke).mockResolvedValueOnce([{...mockDevice,admissionId:'invalid'}])
    await expect(discoverDlnaRenderers()).rejects.toThrow('exact admission receipt')
    vi.mocked(core.invoke).mockResolvedValueOnce(receipt)
    const castOk = await castDlnaMedia(mockDevice.id,mockDevice.avTransportUrl!,mockDevice.admissionId,source,'BBC News')
    expect(core.invoke).toHaveBeenCalledWith('cast_dlna_media', {
      deviceId:mockDevice.id,controlUrl:mockDevice.avTransportUrl,admissionId:mockDevice.admissionId,source,title:'BBC News',
    })
    expect(castOk).toBe(receipt)

    vi.mocked(core.invoke).mockResolvedValueOnce(true)
    const ctrlOk = await controlDlnaPlayback(mockDevice.id,receipt,'pause')
    expect(core.invoke).toHaveBeenCalledWith('control_dlna_playback', {
      deviceId:mockDevice.id,sessionId:receipt,action:'pause',volume:null,
    })
    expect(ctrlOk).toBe(true)
    vi.mocked(core.invoke).mockClear()
    for(const raw of ['https://user:secret@public.example/video.m3u8','https://public.example/live.m3u8?token=secret','https://public.example/private/token/video','https://public.example/public.m3u8','http://192.168.1.55/secret']) {
      expect(await castDlnaMedia(mockDevice.id,mockDevice.avTransportUrl!,mockDevice.admissionId,raw,'Private fixture')).toBeNull()
    }
    expect(await castDlnaMedia(mockDevice.id,mockDevice.avTransportUrl!,'invalid',source,'Unowned scan')).toBeNull()
    expect(await controlDlnaPlayback(mockDevice.id,'invalid','stop')).toBe(false)
    expect(await controlDlnaPlayback(mockDevice.id,receipt,'volume')).toBe(false)
    expect(await controlDlnaPlayback(mockDevice.id,receipt,'volume',101)).toBe(false)
    expect(core.invoke).not.toHaveBeenCalled()
    vi.mocked(core.invoke).mockResolvedValueOnce(true)
    expect(await castDlnaMedia(mockDevice.id,mockDevice.avTransportUrl!,mockDevice.admissionId,source,'Nonreceipt')).toBeNull()
    vi.mocked(core.invoke).mockResolvedValueOnce({ok:true})
    expect(await controlDlnaPlayback(mockDevice.id,receipt,'play')).toBe(false)
  })
})
