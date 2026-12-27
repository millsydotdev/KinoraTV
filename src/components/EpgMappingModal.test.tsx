// @vitest-environment happy-dom
// EpgMappingModal.test.tsx - Tests for interactive EPG channel mapping modal.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { EpgMappingModal } from './EpgMappingModal'
import { StoreProvider, useStore } from '../state/store'
import { createGuide } from '../state/guides'
import { fetchGuide, guideChannels, type GuideChannel, type GuideSummary, type SavedMapping } from '../lib/native'
import type { Channel } from '../data/types'

// Mock guideChannels from native.ts
vi.mock('../lib/native', async () => {
  const actual = await vi.importActual<typeof import('../lib/native')>('../lib/native')
  return {
    ...actual,
    fetchGuide: vi.fn(),
    guideChannels: vi.fn(async () => [
      { id: 'bbcone.uk', name: 'BBC One' },
      { id: 'bbctwo.uk', name: 'BBC Two' },
      { id: 'itv1.uk', name: 'ITV 1' },
    ]),
  }
})

const mockChannel: Channel = {
  id: 'ch-bbc-1',
  name: 'UK: BBC One HD',
  number: 101,
  group: 'Entertainment',
  categories: ['Entertainment'],
  logoUrl: null,
  mark: { text: 'BBC1', tone: '#d00' },
  streamUrl: 'https://example.com/live/bbc1.m3u8',
  hd: true,
  sourceId: 'src-1',
  tvgId: 'bbcone.uk',
}

const summary: GuideSummary = {
  channels: 1, programmes: 1, first: 1, last: 2, fetchedAt: 1, skipped: 0, duplicates: 0, warnings: [],
}
const guide = (id: string) => createGuide(id, {
  name: id, origin: 'url', url: `https://example.com/${id}.xml`, label: id, playlists: ['src-1'],
}, { ...summary, publication: (id === 'gd-a' ? 'a' : 'b').repeat(32) }, 1)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

describe('EpgMappingModal', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.mocked(guideChannels).mockReset()
    vi.mocked(fetchGuide).mockReset()
  })

  async function openPicker(mapping?: SavedMapping, initialGuides = [guide('gd-a'), guide('gd-b')]) {
    let store!: ReturnType<typeof useStore>
    const save = vi.fn()
    const clear = vi.fn()
    const close = vi.fn()
    const afterChange = vi.fn()
    function Picker() {
      store = useStore()
      return <div onChange={afterChange}>
        <EpgMappingModal open channel={mockChannel} currentMapping={mapping}
          onClose={close} onSaveMapping={save} onClearMapping={clear} />
      </div>
    }
    await act(async () => {
      root.render(<StoreProvider initialGuides={initialGuides}><Picker /></StoreProvider>)
    })
    return {
      save, clear, close, afterChange,
      saveButton: container.querySelector<HTMLButtonElement>('.epg-mapping-footer .btn-primary')!,
      chooseGuide: async (id: string) => {
        const select = container.querySelector<HTMLSelectElement>('#epg-guide-select')!
        await act(async () => {
          select.value = id
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })
        expect(select.value).toBe(id)
      },
      refresh: () => store.refreshGuide(store.guides[0]!),
    }
  }

  const retryButton = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry')

  it.each([undefined, 'invalid'])('refuses an unverified guide (%s) until a published refresh, preserving the query', async (publication) => {
    vi.mocked(guideChannels).mockResolvedValue([{ id: 'saved', name: 'Fixture Choice' }])
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' },
      [{ ...guide('gd-a'), summary: { ...summary, publication } }])
    expect(container.textContent).toContain('Refresh this guide in Sources')
    expect(retryButton()).toBeUndefined()
    expect(guideChannels).not.toHaveBeenCalled()
    expect(picker.saveButton.disabled).toBe(true)
    const input = container.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Fixture Choice')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    vi.mocked(fetchGuide).mockResolvedValueOnce({ ...summary, publication: 'c'.repeat(32) })
    await act(async () => { await picker.refresh() })
    expect(guideChannels).toHaveBeenCalledExactlyOnceWith('gd-a', 'c'.repeat(32))
    expect(input.value).toBe('Fixture Choice')
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-a', 'saved')
  })

  it('rejects the still-rendered Save during the same guide-change event', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'saved', name: 'BBC One' }])
      .mockResolvedValueOnce([{ id: 'other', name: 'BBC One' }])
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' })
    let witnessed = false
    picker.afterChange.mockImplementationOnce(() => {
      witnessed = picker.saveButton.isConnected && !picker.saveButton.disabled
      picker.saveButton.click()
    })
    await picker.chooseGuide('gd-b')
    expect(witnessed).toBe(true)
    expect(picker.save).not.toHaveBeenCalled()
    expect(picker.close).not.toHaveBeenCalled()
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-result-item')!.click())
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-b', 'other')
  })

  it('retires the earlier selection before a nested Save in the result click', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'saved', name: 'BBC One' }, { id: 'new', name: 'BBC One Plus' }])
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' },
      [{ ...guide('gd-a'), summary: { ...summary, channels: 2, publication: 'a'.repeat(32) } }])
    let oldSelectionVisible = false
    const nestedSave = () => {
      container.removeEventListener('click', nestedSave)
      oldSelectionVisible = container.querySelector('.epg-mapping-footer code')?.textContent === 'saved'
      picker.saveButton.click()
    }
    container.addEventListener('click', nestedSave)
    const choice = [...container.querySelectorAll<HTMLButtonElement>('.epg-mapping-result-item')]
      .find((b) => b.querySelector('.epg-mapping-result-id')?.textContent === 'new')!
    act(() => choice.click())
    expect(oldSelectionVisible).toBe(true)
    expect(picker.save).not.toHaveBeenCalled()
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-a', 'new')
  })

  it('retires actions before calling the close callback', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'saved', name: 'BBC One' }])
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' })
    expect(picker.saveButton.disabled).toBe(false)
    picker.close.mockImplementationOnce(() => picker.saveButton.click())
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')!.click())
    expect(picker.save).not.toHaveBeenCalled()
    expect(picker.close).toHaveBeenCalledTimes(1)
  })

  it('offers reimport for an unverified file while keeping Clear available', async () => {
    const unavailable = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' },
      [{ ...guide('gd-a'), origin: 'file', url: null, label: 'fixture.xml', summary }])
    expect(container.textContent).toContain('Reimport this guide in Sources')
    expect(guideChannels).not.toHaveBeenCalled()
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-current-banner button')!.click())
    expect(unavailable.clear).toHaveBeenCalledExactlyOnceWith(mockChannel.id)
  })

  it('rejects a reentrant Clear from the retired error view during Retry', async () => {
    const next = deferred<GuideChannel[]>()
    vi.mocked(guideChannels).mockRejectedValueOnce(new Error('Unavailable')).mockReturnValueOnce(next.promise)
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' })
    const clear = container.querySelector<HTMLButtonElement>('.epg-mapping-current-banner button')!
    const nested = vi.fn(() => { container.removeEventListener('click', nested); clear.click() })
    container.addEventListener('click', nested)
    await act(async () => { retryButton()!.click() })
    expect(nested).toHaveBeenCalledOnce()
    expect(picker.clear).not.toHaveBeenCalled()
    expect(picker.close).not.toHaveBeenCalled()
    await act(async () => { next.resolve([{ id: 'saved', name: 'BBC One' }]) })
    act(() => clear.click())
    expect(picker.clear).toHaveBeenCalledExactlyOnceWith(mockChannel.id)
  })

  it('keeps the query and restores a verified saved selection only after Retry succeeds', async () => {
    const retry = deferred<GuideChannel[]>()
    vi.mocked(guideChannels).mockRejectedValueOnce(new Error('private fixture detail')).mockReturnValueOnce(retry.promise)
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' })
    expect(container.textContent).toContain('Could not load this guide’s channels.')
    expect(container.textContent).not.toContain('private fixture detail')
    expect(container.textContent).not.toContain('No matching guide channels')
    const input = container.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Fixture Choice')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(guideChannels).toHaveBeenCalledTimes(1)
    await act(async () => { retryButton()!.click() })
    expect(retryButton()).toBeUndefined()
    expect(picker.saveButton.disabled).toBe(true)
    expect(container.textContent).toContain('Reading guide channel index')
    expect(vi.mocked(guideChannels).mock.calls).toEqual([['gd-a', 'a'.repeat(32)], ['gd-a', 'a'.repeat(32)]])
    await act(async () => { retry.resolve([{ id: 'saved', name: 'Fixture Choice' }]) })
    expect(input.value).toBe('Fixture Choice')
    expect(container.querySelector('.epg-mapping-result-id')?.textContent).toBe('saved')
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-a', 'saved')
  })

  it('distinguishes a confirmed empty guide from an unavailable index', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([])
    const picker = await openPicker(undefined, [{ ...guide('gd-a'), summary: { ...summary, channels: 0, programmes: 0, publication: 'a'.repeat(32) } }])
    expect(container.textContent).toContain('This guide has no channels.')
    expect(retryButton()).toBeUndefined()
    expect(picker.saveButton.disabled).toBe(true)
  })

  it('keeps Clear available on an incomplete index and distinguishes a successful search miss', async () => {
    vi.mocked(guideChannels).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'xyz', name: 'Zzz' }])
    const picker = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'saved' })
    expect(retryButton()).toBeDefined()
    expect(picker.saveButton.disabled).toBe(true)
    await act(async () => { retryButton()!.click() })
    expect(container.textContent).toContain('No matching guide channels')
    expect(retryButton()).toBeUndefined()
    expect(picker.saveButton.disabled).toBe(true)
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-current-banner button')!.click())
    expect(picker.clear).toHaveBeenCalledExactlyOnceWith(mockChannel.id)
    expect(picker.save).not.toHaveBeenCalled()
  })

  it.each(['failure', 'success'])('ignores a late retry %s after switching away and back', async (outcome) => {
    const retired = deferred<GuideChannel[]>()
    vi.mocked(guideChannels).mockRejectedValueOnce(new Error('Unavailable')).mockReturnValueOnce(retired.promise)
      .mockResolvedValueOnce([{ id: 'other', name: 'BBC One' }]).mockResolvedValueOnce([{ id: 'current', name: 'BBC One' }])
    const picker = await openPicker()
    await act(async () => { retryButton()!.click() })
    await picker.chooseGuide('gd-b')
    await picker.chooseGuide('gd-a')
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-result-item')!.click())
    await act(async () => {
      if (outcome === 'failure') retired.reject(new Error('Old failure'))
      else retired.resolve([{ id: 'obsolete', name: 'BBC One' }])
    })
    expect(retryButton()).toBeUndefined()
    expect(container.querySelector('.epg-mapping-result-id')?.textContent).toBe('current')
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-a', 'current')
  })

  it('keeps the typed search and saves only a choice from the selected guide index', async () => {
    const next = deferred<GuideChannel[]>()
    vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'old', name: 'BBC One' }]).mockReturnValueOnce(next.promise)
    const { save, saveButton, chooseGuide } = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'old' })
    expect(saveButton.disabled).toBe(false)
    const input = container.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Fixture Two')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input.value).toBe('Fixture Two')
    await chooseGuide('gd-b')
    expect(input.value).toBe('Fixture Two')
    expect(container.querySelector('.epg-mapping-current-val')?.textContent).toBe('old (gd-a)')
    expect(saveButton.disabled).toBe(true)
    await act(async () => { next.resolve([{ id: 'new', name: 'Fixture Two' }]) })
    expect(saveButton.disabled).toBe(true)
    expect(guideChannels).toHaveBeenCalledTimes(2)
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-result-item')!.click())
    act(() => saveButton.click())
    expect(save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-b', 'new')
  })

  it('retires a selection during same-ID refresh and ignores an older pending index', async () => {
    const stale = deferred<GuideChannel[]>()
    const refresh = deferred<GuideSummary>()
    vi.mocked(guideChannels)
      .mockResolvedValueOnce([{ id: 'old', name: 'BBC One' }])
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce([{ id: 'current', name: 'BBC One' }])
    vi.mocked(fetchGuide).mockReturnValueOnce(refresh.promise).mockResolvedValueOnce({ ...summary, fetchedAt: 3, publication: 'c'.repeat(32) })
    const picker = await openPicker()
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-result-item')!.click())
    expect(picker.saveButton.disabled).toBe(false)
    let first!: ReturnType<typeof picker.refresh>
    await act(async () => { first = picker.refresh() })
    expect(guideChannels).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.epg-mapping-result-item')).toBeNull()
    expect(picker.saveButton.disabled).toBe(true)
    await act(async () => { refresh.resolve({ ...summary, fetchedAt: 2, publication: 'b'.repeat(32) }); await first })
    expect(guideChannels).toHaveBeenCalledTimes(2)
    await act(async () => { await picker.refresh() })
    expect(guideChannels).toHaveBeenCalledTimes(3)
    await act(async () => { stale.resolve([{ id: 'retired', name: 'BBC One' }]) })
    expect(container.querySelector('.epg-mapping-result-id')?.textContent).toBe('current')
    expect(picker.saveButton.disabled).toBe(true)
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-result-item')!.click())
    act(() => picker.saveButton.click())
    expect(picker.save).toHaveBeenCalledExactlyOnceWith(mockChannel.id, 'gd-a', 'current')
  })

  it.each(['read failure', 'missing ID'])('keeps a saved mapping clearable but blocks Save on %s', async (reason) => {
    if (reason === 'read failure') vi.mocked(guideChannels).mockRejectedValueOnce(new Error('Index unavailable'))
    else vi.mocked(guideChannels).mockResolvedValueOnce([{ id: 'unrelated', name: 'BBC One' }])
    const { saveButton, save, clear } = await openPicker({ channel: mockChannel.id, guide: 'gd-a', xmltvId: 'lost' })
    expect(container.querySelector('.epg-mapping-current-banner button')).not.toBeNull()
    expect(saveButton.disabled).toBe(true)
    act(() => saveButton.click())
    expect(save).not.toHaveBeenCalled()
    act(() => container.querySelector<HTMLButtonElement>('.epg-mapping-current-banner button')!.click())
    expect(clear).toHaveBeenCalledExactlyOnceWith(mockChannel.id)
  })

  it('renders modal with channel details when open', () => {
    act(() => {
      root.render(
        <StoreProvider>
          <EpgMappingModal
            open={true}
            channel={mockChannel}
            onClose={vi.fn()}
            onSaveMapping={vi.fn()}
            onClearMapping={vi.fn()}
          />
        </StoreProvider>
      )
    })

    const title = container.querySelector('#epg-mapping-title')
    expect(title).not.toBeNull()
    expect(title?.textContent).toBe('Map EPG Channel')
    expect(container.textContent).toContain('UK: BBC One HD')
  })

  it('does not render when open is false', () => {
    act(() => {
      root.render(
        <StoreProvider>
          <EpgMappingModal
            open={false}
            channel={mockChannel}
            onClose={vi.fn()}
            onSaveMapping={vi.fn()}
            onClearMapping={vi.fn()}
          />
        </StoreProvider>
      )
    })

    expect(container.innerHTML).toBe('')
  })

  it('triggers onClearMapping when Clear button is clicked on existing mapping', () => {
    const clearSpy = vi.fn()
    act(() => {
      root.render(
        <StoreProvider>
          <EpgMappingModal
            open={true}
            channel={mockChannel}
            currentMapping={{ channel: 'ch-bbc-1', guide: 'gd-1', xmltvId: 'bbcone.uk' }}
            onClose={vi.fn()}
            onSaveMapping={vi.fn()}
            onClearMapping={clearSpy}
          />
        </StoreProvider>
      )
    })

    const clearBtn = container.querySelector('.epg-mapping-current-banner button') as HTMLButtonElement | null
    expect(clearBtn).not.toBeNull()
    act(() => {
      clearBtn?.click()
    })
    expect(clearSpy).toHaveBeenCalledWith('ch-bbc-1')
  })
})
