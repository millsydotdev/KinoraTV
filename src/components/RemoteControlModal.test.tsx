// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteControlModal } from './RemoteControlModal'
import * as nativeModule from '../lib/native'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof nativeModule>()
  return {
    ...actual,
    getRemoteServerStatus: vi.fn(),
    inNativeShell: vi.fn(),
    startRemoteServer: vi.fn(),
    stopRemoteServer: vi.fn(),
    getClientSyncProfileAuthority: vi.fn(),
    getClientSyncDeviceProfileBindings: vi.fn(),
    bootstrapClientSyncProfileAuthority: vi.fn(),
    refreshClientSyncOwnerProfiles: vi.fn(),
    bindClientSyncDeviceProfile: vi.fn(),
    migrateClientSyncLegacyLibrary: vi.fn(),
  }
})

describe('RemoteControlModal', () => {
  let root: Root
  let host: HTMLDivElement

  const mockStatus: nativeModule.RemoteServerStatus = {
    running: true,
    port: 5198,
    localIp: '192.168.1.120',
    pairingPin: '7492',
    serverUrl: 'https://192.168.1.120:5198',
    tlsFingerprint: 'AA'.repeat(32),
    connectedClients: 1,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    vi.mocked(nativeModule.getRemoteServerStatus).mockResolvedValue(mockStatus)
    vi.mocked(nativeModule.startRemoteServer).mockResolvedValue(mockStatus)
    vi.mocked(nativeModule.stopRemoteServer).mockResolvedValue(true)
    vi.mocked(nativeModule.getClientSyncProfileAuthority).mockResolvedValue({available:true,configured:false,generation:null,profiles:[],legacyLibraryAvailable:false})
    vi.mocked(nativeModule.getClientSyncDeviceProfileBindings).mockResolvedValue([])
    vi.mocked(nativeModule.bootstrapClientSyncProfileAuthority).mockResolvedValue({available:true,configured:true,generation:1,profiles:[],legacyLibraryAvailable:false})
    vi.mocked(nativeModule.refreshClientSyncOwnerProfiles).mockResolvedValue({available:true,configured:true,generation:2,profiles:[],legacyLibraryAvailable:false})
    vi.mocked(nativeModule.bindClientSyncDeviceProfile).mockResolvedValue({profileId:'default',profileCreatedAt:1,epoch:1,bindingGeneration:'a'.repeat(32)})
    vi.mocked(nativeModule.migrateClientSyncLegacyLibrary).mockResolvedValue({available:true,configured:true,generation:2,profiles:[],legacyLibraryAvailable:false})

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('renders nothing when closed', async () => {
    await act(async () => {
      root.render(<RemoteControlModal open={false} onClose={() => {}} />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('distinguishes pending, refused and confirmed-empty device and audit reads without suppressing the other stream', async () => {
    const device = { id: 'owner', name: 'Fixture owner', deviceType: 'phone', capabilities: ['remoteControl'], pairedAt: 1, lastSeenAt: 2, revoked: false } as nativeModule.TrustedDevice
    let releaseDevices!: (value: nativeModule.TrustedDevice[]) => void
    let rejectAudit!: (reason: Error) => void
    const devices = vi.spyOn(nativeModule, 'getTrustedDevices').mockImplementationOnce(() => new Promise((resolve) => { releaseDevices = resolve }))
    const audits = vi.spyOn(nativeModule, 'getAuditLog').mockImplementationOnce(() => new Promise((_, reject) => { rejectAudit = reject }))
    const button = (label: RegExp) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => label.test(b.textContent?.trim() ?? ''))!
    try {
      await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
      expect(devices).toHaveBeenCalledWith(true)
      expect(audits).toHaveBeenCalledWith(true)
      await act(async () => button(/^Trusted Devices/).click())
      expect(button(/^Trusted Devices/).textContent).toBe('Trusted Devices')
      expect(host.textContent).toContain('Checking trusted devices')
      expect(host.textContent).not.toContain('No trusted devices are paired')
      await act(async () => button(/^Audit Log$/).click())
      expect(host.textContent).toContain('Checking audit log')
      await act(async () => rejectAudit(new Error('private storage failure')))
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not read audit log')
      expect(host.textContent).not.toContain('private storage failure')
      expect(host.textContent).not.toContain('No audit actions recorded')
      await act(async () => releaseDevices([device]))
      await act(async () => button(/^Trusted Devices/).click())
      expect(button(/^Trusted Devices/).textContent).toBe('Trusted Devices (1)')
      expect(host.textContent).toContain('Fixture owner')
      devices.mockRejectedValueOnce(new Error('private read error'))
      audits.mockResolvedValueOnce([])
      await act(async () => button(/^Refresh$/).click())
      expect(button(/^Trusted Devices/).textContent).toBe('Trusted Devices')
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not read trusted devices')
      expect(host.textContent).not.toContain('Fixture owner')
      expect(host.textContent).not.toContain('No trusted devices are paired')
      await act(async () => button(/^Audit Log$/).click())
      expect(host.textContent).toContain('No audit actions recorded')
      devices.mockResolvedValueOnce([])
      audits.mockResolvedValueOnce([])
      await act(async () => button(/^Refresh$/).click())
      await act(async () => button(/^Trusted Devices/).click())
      expect(button(/^Trusted Devices/).textContent).toBe('Trusted Devices (0)')
      expect(host.textContent).toContain('No trusted devices are paired')
    } finally { devices.mockRestore(); audits.mockRestore() }
  })

  it('names the hub, moves focus inside, wraps Tab and restores the opener', async () => {
    vi.mocked(nativeModule.getRemoteServerStatus).mockResolvedValue(null)
    function Fixture() {
      const [open, setOpen] = useState(false)
      return <>
        <button type="button" id="open-hub" onClick={() => setOpen(true)}>Open hub</button>
        <RemoteControlModal open={open} onClose={() => setOpen(false)} />
        <button type="button">Background</button>
      </>
    }
    await act(async () => root.render(<Fixture />))
    const opener = host.querySelector<HTMLButtonElement>('#open-hub')!
    opener.focus()
    await act(async () => opener.click())
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!
    const label = dialog.getAttribute('aria-labelledby')
    expect(document.getElementById(label ?? '')?.textContent).toBe('Wireless Remote Control & Connected Devices')
    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!
    const last = [...dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].at(-1)
    expect(document.activeElement).toBe(close)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(last)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(close)
    await act(async () => close.click())
    expect(document.activeElement).toBe(opener)
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()
  })

  it('requires a current server status before presenting pairing credentials or inferring a stopped server', async () => {
    const remoteStatus = vi.mocked(nativeModule.getRemoteServerStatus)
    let release!: (value: nativeModule.RemoteServerStatus | null) => void
    remoteStatus.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
    const refresh = () => [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Refresh')!
    const banner = () => host.querySelector('[role="status"]')?.textContent
    expect(banner()).toContain('Checking remote server status')
    expect(host.textContent).not.toContain('Server Stopped')
    expect(host.textContent).not.toContain('clients connected')
    expect(host.querySelector('.remote-pin-display')).toBeNull()
    expect(refresh().disabled).toBe(true)
    await act(async () => release(mockStatus))
    expect(banner()).toContain('Server Online')
    expect(host.querySelector('.remote-pin-display')?.textContent).toBe(mockStatus.pairingPin)

    remoteStatus.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    await act(async () => refresh().click())
    expect(banner()).toContain('Checking remote server status')
    expect(host.querySelector('.remote-pin-display')).toBeNull()
    expect(host.querySelector('.remote-url-input')).toBeNull()
    await act(async () => release(null))
    expect(banner()).toContain('Server status unavailable')
    expect(host.querySelector('.remote-pin-display')).toBeNull()
    expect(host.textContent).not.toMatch(/Server Online|Server Stopped|Start Server/)
    expect(refresh().disabled).toBe(false)

    remoteStatus.mockResolvedValueOnce({ ...mockStatus, running: false, connectedClients: 0 })
    await act(async () => refresh().click())
    expect(banner()).toContain('Server Stopped')
    expect(host.textContent).toContain('Start Server')
    expect(host.querySelector('.remote-pin-display')).toBeNull()
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()
    expect(nativeModule.stopRemoteServer).not.toHaveBeenCalled()
  })

  it('explains the browser limit without reading or offering remote server state', async () => {
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(false)
    await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Desktop app required')
    expect(host.textContent).toContain('Open the Kinora desktop app')
    expect(host.textContent).not.toMatch(/Start Server|Server Stopped|Server Online/)
    expect(host.querySelector('.remote-qr-container')).toBeNull()
    expect(nativeModule.getRemoteServerStatus).not.toHaveBeenCalled()
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()
    expect(nativeModule.stopRemoteServer).not.toHaveBeenCalled()
  })

  it('renders pairing PIN, server URL and QR code when open and running', async () => {
    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    expect(host.textContent).toContain('Wireless Remote Control')
    expect(host.textContent).toContain('7492')
    expect(host.textContent).toContain('Server Online')
    expect(host.textContent).toContain('1 client connected')
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()

    const input = host.querySelector<HTMLInputElement>('.remote-url-input')
    expect(input?.value).toBe('https://192.168.1.120:5198')

    const svg = host.querySelector('svg')
    expect(svg).not.toBeNull()
  })

  it('does not start the server when opened while it is stopped', async () => {
    vi.mocked(nativeModule.getRemoteServerStatus).mockResolvedValue({ ...mockStatus, running: false })

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    expect(host.textContent).toContain('Server Stopped')
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()
  })

  it('starts only after the explicit action and reports a failed start', async () => {
    vi.mocked(nativeModule.getRemoteServerStatus).mockResolvedValue({ ...mockStatus, running: false })
    vi.mocked(nativeModule.startRemoteServer).mockResolvedValue(null)

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })
    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()

    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Start Server'))?.click()
    })

    expect(nativeModule.startRemoteServer).toHaveBeenCalledWith(5198, '7492')
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not start the remote server.')
    expect(host.textContent).toContain('Server Stopped')
  })

  it('does not restart the server with a new PIN when stopping fails', async () => {
    vi.mocked(nativeModule.stopRemoteServer).mockResolvedValue(false)

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('New PIN'))?.click()
    })

    expect(nativeModule.startRemoteServer).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not stop the remote server to change its PIN.')
    expect(host.textContent).toContain('Server Online')
  })

  it('allows copying the server URL to clipboard', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: writeTextMock,
      },
      configurable: true,
    })

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    const copyBtn = host.querySelector<HTMLButtonElement>('button[title="Copy URL"]')
    expect(copyBtn).not.toBeNull()

    await act(async () => {
      copyBtn?.click()
    })

    expect(writeTextMock).toHaveBeenCalledWith('https://192.168.1.120:5198')
    expect(host.textContent).toContain('Copied')
  })

  it('reports when clipboard access is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[title="Copy URL"]')?.click()
    })
    expect(host.textContent).toContain('Clipboard access unavailable')
    expect(host.textContent).not.toContain('Copied')
  })

  it('retires a held clipboard write on status refresh and copies only the fresh server address', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let settleOld: (() => void) | undefined
    let settleClosed: (() => void) | undefined
    const write = vi.fn()
      .mockImplementationOnce(() => new Promise<void>(resolve => { settleOld = resolve }))
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>(resolve => { settleClosed = resolve }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    const next = { ...mockStatus, localIp: '192.168.1.121', serverUrl: 'https://192.168.1.121:5198' }
    const copy = () => host.querySelector<HTMLButtonElement>('button[title="Copy URL"]')!
    const refresh = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Refresh')!
    try {
      await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
      await act(async () => { copy().click(); copy().click() })
      expect(copy().disabled).toBe(true)
      expect(copy().textContent).toContain('Copying')
      expect(write).toHaveBeenCalledTimes(1)
      vi.mocked(nativeModule.getRemoteServerStatus).mockResolvedValueOnce(next)
      await act(async () => refresh().click())
      await act(async () => settleOld?.())
      expect(copy().textContent).not.toContain('Copied')
      expect(host.querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe(next.serverUrl)
      await act(async () => copy().click())
      expect(host.textContent).toContain('Clipboard access unavailable')
      await act(async () => copy().click())
      expect(copy().textContent).toContain('Copied')
      expect(host.textContent).not.toContain('Clipboard access unavailable')
      expect(write.mock.calls.slice(0, 3)).toEqual([[mockStatus.serverUrl], [next.serverUrl], [next.serverUrl]])
      await act(async () => copy().click())
      await act(async () => root.render(<RemoteControlModal open={false} onClose={() => {}} />))
      await act(async () => settleClosed?.())
      await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
      expect(copy().textContent).not.toContain('Copied')
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('allows stopping the server', async () => {
    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    const buttons = Array.from(host.querySelectorAll('button'))
    const stopBtn = buttons.find((b) => b.textContent?.includes('Stop Server'))
    expect(stopBtn).toBeDefined()

    await act(async () => {
      stopBtn?.click()
    })

    expect(nativeModule.stopRemoteServer).toHaveBeenCalled()
    expect(host.textContent).toContain('Start Server')
    expect(host.textContent).toContain('Server Stopped')
  })

  it('allows switching to trusted devices tab and revoking a device', async () => {
    const mockDevice: nativeModule.TrustedDevice = {
      id: 'dev-123',
      name: 'Test iPhone',
      deviceType: 'phone',
      capabilities: ['remoteControl', 'playbackControl'],
      pairedAt: 1700000000,
      lastSeenAt: 1700000100,
      ipAddress: '192.168.1.50',
      revoked: false,
    }

    vi.spyOn(nativeModule, 'getTrustedDevices').mockResolvedValue([mockDevice])
    const revokeSpy = vi.spyOn(nativeModule, 'revokeTrustedDevice').mockResolvedValue(true)

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    const devTabBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.remote-tab-btn')).find((b) =>
      b.textContent?.includes('Trusted Devices')
    )
    expect(devTabBtn).toBeDefined()

    await act(async () => {
      devTabBtn?.click()
    })

    expect(host.textContent).toContain('Test iPhone')
    expect(host.textContent).toContain('192.168.1.50')

    const revokeBtn = host.querySelector<HTMLButtonElement>('button[title="Revoke device access"]')
    expect(revokeBtn).not.toBeNull()

    await act(async () => {
      revokeBtn?.click()
    })

    expect(revokeSpy).toHaveBeenCalledWith('dev-123')
  })

  it('allows switching to audit log tab', async () => {
    const mockAudit: nativeModule.AuditedAction = {
      id: 'aud-1',
      timestamp: 1700000000,
      deviceId: 'dev-123',
      deviceName: 'Test Phone',
      capability: 'RemoteControl',
      action: 'dpad_select',
      details: '{}',
      status: 'success',
    }

    vi.spyOn(nativeModule, 'getAuditLog').mockResolvedValue([mockAudit])

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    const auditTabBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.remote-tab-btn')).find((b) =>
      b.textContent?.includes('Audit Log')
    )
    expect(auditTabBtn).toBeDefined()

    await act(async () => {
      auditTabBtn?.click()
    })

    expect(host.textContent).toContain('dpad_select')
    expect(host.textContent).toContain('Test Phone')
  })

  it('does not show a dispatched audit action as completed success', async () => {
    vi.spyOn(nativeModule, 'getAuditLog').mockResolvedValue([
      {
        id: 'aud-success', timestamp: 1700000000, deviceId: 'dev-123', deviceName: 'Test Phone',
        capability: 'RemoteControl', action: 'confirmed_action', details: '{}', status: 'success',
      },
      {
        id: 'aud-dispatched', timestamp: 1700000001, deviceId: 'dev-123', deviceName: 'Test Phone',
        capability: 'RemoteControl', action: 'queued_action', details: '{}', status: 'dispatched',
      },
    ])

    await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
    const auditTabBtn = [...host.querySelectorAll<HTMLButtonElement>('.remote-tab-btn')]
      .find((button) => button.textContent?.includes('Audit Log'))!
    await act(async () => auditTabBtn.click())

    const statusFor = (action: string) => {
      const row = [...host.querySelectorAll<HTMLTableRowElement>('.audit-table tbody tr')]
        .find((candidate) => candidate.textContent?.includes(action))!
      return row.querySelector<HTMLTableCellElement>('td:last-child')!
    }
    const confirmedColor = statusFor('confirmed_action').style.color
    const dispatchedColor = statusFor('queued_action').style.color
    expect(statusFor('confirmed_action').textContent).toContain('success')
    expect(statusFor('queued_action').textContent).toContain('dispatched')
    expect(confirmedColor).toBe('#10b981')
    expect(dispatchedColor).not.toBe(confirmedColor)
  })

  it('allows renaming a trusted device inline and regenerating a 6-digit PIN', async () => {
    const mockDevice: nativeModule.TrustedDevice = {
      id: 'dev-456',
      name: 'Old Tablet',
      deviceType: 'tablet',
      capabilities: ['remoteControl'],
      pairedAt: 1700000000,
      lastSeenAt: 1700000100,
      ipAddress: '192.168.1.77',
      revoked: false,
    }

    vi.spyOn(nativeModule, 'getTrustedDevices').mockResolvedValue([mockDevice])
    const renameSpy = vi.spyOn(nativeModule, 'renameTrustedDevice').mockResolvedValue(true)

    await act(async () => {
      root.render(<RemoteControlModal open={true} onClose={() => {}} />)
    })

    // Regenerate PIN should produce a 6-digit numeric PIN
    const newPinBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New PIN')
    )
    expect(newPinBtn).toBeDefined()
    await act(async () => {
      newPinBtn?.click()
    })
    expect(nativeModule.startRemoteServer).toHaveBeenCalledWith(5198, expect.stringMatching(/^\d{6}$/))

    // Switch to Trusted Devices and rename
    const devTabBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.remote-tab-btn')).find((b) =>
      b.textContent?.includes('Trusted Devices')
    )
    await act(async () => {
      devTabBtn?.click()
    })

    const renameBtn = host.querySelector<HTMLButtonElement>('button[title="Rename device"]')
    expect(renameBtn).not.toBeNull()
    await act(async () => {
      renameBtn?.click()
    })

    const nameInput = host.querySelector<HTMLInputElement>('input[aria-label="New device name"]')
    expect(nameInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(nameInput, 'Kitchen iPad')
      nameInput?.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const saveBtn = host.querySelector<HTMLButtonElement>('button[title="Save device name"]')
    await act(async () => {
      saveBtn?.click()
    })

    expect(renameSpy).toHaveBeenCalledWith('dev-456', 'Kitchen iPad')
    expect(host.textContent).toContain('Kitchen iPad')
  })

  it('requires first-owner consent before bootstrapping and binds a ClientSync device through native owner approval', async () => {
    const device = { id: 'sync-fixture', name: 'Synthetic client', deviceType: 'desktopClient',
      capabilities: ['clientSync'], pairedAt: 1, lastSeenAt: 2, revoked: false } as nativeModule.TrustedDevice
    vi.spyOn(nativeModule, 'getTrustedDevices').mockResolvedValue([device])
    vi.spyOn(nativeModule, 'getAuditLog').mockResolvedValue([])
    vi.mocked(nativeModule.getClientSyncProfileAuthority).mockResolvedValue({available:true,configured:false,generation:null,profiles:[],legacyLibraryAvailable:false})
    vi.mocked(nativeModule.getClientSyncDeviceProfileBindings).mockResolvedValue([])
    const bootstrap = vi.mocked(nativeModule.bootstrapClientSyncProfileAuthority).mockImplementation(async (profiles) => ({
      available:true,configured:true,generation:1,profiles,legacyLibraryAvailable:false,
    }))

    await act(async () => root.render(<RemoteControlModal open onClose={() => {}} />))
    const button = (label: RegExp) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => label.test(b.textContent?.trim() ?? ''))!
    await act(async () => button(/^Trusted Devices/).click())
    const setup = button(/^Set up native profile protection$/)
    expect(setup.disabled).toBe(true)
    expect(host.textContent).toContain('Existing server data remains unchanged')

    const input = (label: string, value: string) => {
      const element = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
      expect(element).not.toBeNull()
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(element, value)
      element?.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await act(async () => {
      input('New native owner PIN', '5729')
      input('Confirm native owner PIN', '5729')
      const consent = host.querySelector<HTMLInputElement>('.remote-profile-security input[type="checkbox"]')
      if (!consent) throw new Error('Expected first-owner security consent checkbox')
      consent.click()
    })
    expect(setup.disabled).toBe(false)
    await act(async () => setup.click())
    expect(bootstrap).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: expect.any(String), createdAt: expect.any(Number) }),
    ]), '5729', '5729')
    expect(host.textContent).toContain('No personal data profile is bound')

    const ownerPin = host.querySelector<HTMLInputElement>('input[aria-label="Native owner PIN"]')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(ownerPin, '5729')
      ownerPin?.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => button(/^Bind personal data$/).click())
    expect(nativeModule.bindClientSyncDeviceProfile).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: expect.any(String), createdAt: expect.any(Number) })]),
      'sync-fixture', expect.any(String), 1, null, '5729',
    )
  })
})
