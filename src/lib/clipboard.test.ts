import { afterEach, describe, expect, it, vi } from 'vitest'
import { readClipboardText, writeClipboardText, tryAcquireClipboardHost, releaseClipboardHost, getClipboardHostFlight } from './clipboard'

describe('clipboard helpers', () => {
  afterEach(() => vi.restoreAllMocks())

  it('returns false when write access is missing or rejected', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    expect(await writeClipboardText('share link')).toBe(false)

    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
    expect(await writeClipboardText('share link')).toBe(false)
  })

  it('returns true only after a successful write', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    expect(await writeClipboardText('share link')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('share link')
  })

  it('uses an exact host lease, rejects concurrent/repeated writes and refuses early release', async()=>{
    let settle!:()=>void
    const writeText=vi.fn(()=>new Promise<void>(resolve=>{settle=resolve}))
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}})
    const owner=tryAcquireClipboardHost('copy')!
    try{
      const result=writeClipboardText('first',owner)
      expect(writeText).toHaveBeenCalledExactlyOnceWith('first')
      releaseClipboardHost(owner)
      expect(getClipboardHostFlight()).toBe(owner)
      expect(tryAcquireClipboardHost('share')).toBeNull()
      await expect(writeClipboardText('second')).resolves.toBe(false)
      await expect(writeClipboardText('repeat',owner)).resolves.toBe(false)
      expect(writeText).toHaveBeenCalledTimes(1)
      settle();await expect(result).resolves.toBe(true)
      await expect(writeClipboardText('repeat after settle',owner)).resolves.toBe(false)
    }finally{settle?.();releaseClipboardHost(owner)}
    expect(getClipboardHostFlight()).toBeNull()
    const share=tryAcquireClipboardHost('share')!
    expect(share).not.toBeNull()
    try{await expect(writeClipboardText('third')).resolves.toBe(false)}finally{releaseClipboardHost(share)}
  })

  it('returns null for unavailable read access and the copied text when available', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    expect(await readClipboardText()).toBeNull()

    Object.defineProperty(navigator, 'clipboard', { value: { readText: vi.fn().mockResolvedValue('pasted text') }, configurable: true })
    expect(await readClipboardText()).toBe('pasted text')
  })
})
