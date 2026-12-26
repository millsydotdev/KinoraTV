import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDevNativePlatformReceiptProbe } from './devNativePlatformReceipt'

const quiet = (mode: 'standalone' | 'client') => ({mode, serverUrl:null, isServerActive:false, trustedDevicesCount:0, activeConnections:0})

describe('exact opt-in native operating-mode read receipt probe', () => {
  afterEach(() => { vi.useRealTimers() })

  it('has no control when disabled and preserves native receipt identity through one exact release', async () => {
    expect(createDevNativePlatformReceiptProbe(false)).toBeNull()
    const probe = createDevNativePlatformReceiptProbe(true)!
    const id = probe.control.arm('standalone')!
    expect(probe.control.arm('client')).toBeNull()
    const original = quiet('standalone')
    let published = false
    const held = probe.hold(original).then(value => { published = true; return value })
    await Promise.resolve()
    expect(published).toBe(false)
    expect(probe.control.status(id)?.state).toBe('held')
    expect(probe.control.release(id + 1)).toBe(false)
    // Only the first exact read is held, not unrelated subsequent reads.
    const next = quiet('client')
    expect(await probe.hold(next)).toBe(next)
    expect(probe.control.release(id)).toBe(true)
    expect(await held).toBe(original)
    expect(probe.control.release(id)).toBe(false)
    const replacement = probe.control.arm('client')!
    expect(probe.control.cancel(id)).toBe(false)
    expect(probe.control.cancel(replacement)).toBe(true)
  })

  it('does not hold or modify mismatched or non-idle actual native receipts', async () => {
    const probe = createDevNativePlatformReceiptProbe(true)!
    const id = probe.control.arm('client')!
    const actual = {...quiet('client'), activeConnections:1}
    expect(await probe.hold(actual)).toBe(actual)
    expect(probe.control.status(id)?.state).toBe('mismatch')
    expect(probe.control.release(id)).toBe(false)
  })

  it('auto-releases a held or unconsumed ticket without publishing fake data and cancels exact pending reads', async () => {
    vi.useFakeTimers()
    const probe = createDevNativePlatformReceiptProbe(true)!
    const id = probe.control.arm('standalone')!
    const actual = quiet('standalone')
    const held = probe.hold(actual)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await held).toBe(actual)
    expect(probe.control.status(id)?.state).toBe('expired')
    const unused = probe.control.arm('standalone')!
    await vi.advanceTimersByTimeAsync(20_000)
    expect(probe.control.status(unused)?.state).toBe('expired')
    const cancel = probe.control.arm('client')!
    const next = quiet('client')
    const cancelled = probe.hold(next)
    expect(probe.control.cancel(cancel)).toBe(true)
    expect(await cancelled).toBe(next)
  })
})
