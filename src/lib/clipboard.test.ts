import { afterEach, describe, expect, it, vi } from 'vitest'
import { readClipboardText, writeClipboardText } from './clipboard'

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

  it('returns null for unavailable read access and the copied text when available', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    expect(await readClipboardText()).toBeNull()

    Object.defineProperty(navigator, 'clipboard', { value: { readText: vi.fn().mockResolvedValue('pasted text') }, configurable: true })
    expect(await readClipboardText()).toBe('pasted text')
  })
})
