// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ArtworkLibraryScreen } from './ArtworkLibraryScreen'

const mocks = vi.hoisted(() => ({
  records: [] as Record<string, unknown>[],
  save: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  toast: vi.fn(),
  store: { channels: [] as Array<{ id: string; name: string; tvgId?: string }> },
}))

vi.mock('../state/customArtwork', () => ({
  listCustomArtworks: () => mocks.records,
  saveCustomArtwork: mocks.save,
  deleteCustomArtwork: mocks.remove,
  validateAndProcessImageFile: mocks.validate,
}))
vi.mock('../state/store', () => ({ useStore: () => mocks.store }))
vi.mock('../components/Toast', () => ({ useToast: () => mocks.toast }))
vi.mock('../components/Icon', () => ({ Icon: () => null }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Artwork Library persistence feedback', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mocks.records = [{ id: 'art-1', contentId: 'movie:fixture', title: 'Fixture Poster', artworkType: 'movie-poster', aspectRatio: '2:3', dataUrl: 'data:image/png;base64,AA==', fileName: 'poster.png', fileSize: 1024, width: 2, height: 3, mimeType: 'image/png', assignedAt: 1, updatedAt: 1 }]
    mocks.save.mockReset()
    mocks.remove.mockReset()
    mocks.validate.mockReset().mockResolvedValue({ width: 2, height: 3, mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==', aspectRatio: '2:3' })
    mocks.toast.mockReset()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('keeps the artwork and reports failure when restoring automatic artwork returns false', async () => {
    mocks.remove.mockReturnValue(false)
    await act(async () => root.render(<ArtworkLibraryScreen embedded />))
    await act(async () => Array.from(host.querySelectorAll('button')).find((button) => button.title === 'Restore automatic artwork')?.click())

    expect(host.textContent).toContain('Fixture Poster')
    expect(mocks.toast).toHaveBeenCalledWith('Could not restore automatic artwork for Fixture Poster.')
    expect(mocks.toast).not.toHaveBeenCalledWith('Restored automatic artwork for Fixture Poster')
  })

  it('keeps upload open and shows an error when the artwork save throws', async () => {
    mocks.save.mockImplementationOnce(() => { throw new Error('Artwork storage is unavailable.') })
    await act(async () => root.render(<ArtworkLibraryScreen embedded />))
    await act(async () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Upload & Assign Artwork'))?.click())

    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [new File(['image'], 'poster.png', { type: 'image/png' })] })
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Custom ID')?.click())

    const target = host.querySelector<HTMLInputElement>('input[placeholder^="Target Content ID"]')!
    const title = host.querySelector<HTMLInputElement>('input[placeholder^="Display Title"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, 'movie:fixture')
      target.dispatchEvent(new Event('input', { bubbles: true }))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, 'Fixture Poster')
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Save & Assign Artwork'))?.click())

    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Artwork storage is unavailable.')
    expect(mocks.toast).not.toHaveBeenCalledWith('Custom artwork assigned to Fixture Poster')
  })
})
