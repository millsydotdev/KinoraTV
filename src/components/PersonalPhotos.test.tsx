// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PersonalPhotos } from './PersonalPhotos'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('opens only chosen raster images, changes slides only when instructed, and revokes local objects', async () => {
  vi.useFakeTimers()
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5lUAAAAASUVORK5CYII='), (char) => char.charCodeAt(0))
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:photo-a').mockReturnValueOnce('blob:photo-b')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const photo = () => element.querySelector('dialog img')?.getAttribute('alt')
  const button = (text: string) => [...element.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!
  try {
    await act(async () => root.render(<PersonalPhotos />))
    const input = element.querySelector('input')!
    Object.defineProperty(input, 'files', { value: [
      new File(['not a PNG'], 'third-party.png'),
      new File([bytes], 'A.png'),
      new File([bytes], 'B.png'),
    ] })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    expect(create).toHaveBeenCalledTimes(2)
    expect(photo()).toBe('A.png')
    expect(element.textContent).toContain('1 unsupported or unreadable file skipped.')
    await act(async () => vi.advanceTimersByTimeAsync(10000))
    expect(photo()).toBe('A.png')
    await act(async () => { button('Play slideshow').click() })
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(photo()).toBe('B.png')
    await act(async () => { button('Pause slideshow').click() })
    await act(async () => vi.advanceTimersByTimeAsync(10000))
    expect(photo()).toBe('B.png')
    await act(async () => { button('Previous photo').click() })
    expect(photo()).toBe('A.png')
    await act(async () => element.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
    expect(revoke.mock.calls).toEqual([['blob:photo-a'], ['blob:photo-b']])
    expect(photo()).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    element.remove()
    create.mockRestore()
    revoke.mockRestore()
    vi.useRealTimers()
  }
})
