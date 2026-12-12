// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CatchupBrowserModal } from './CatchupBrowserModal'
import { StoreContext } from '../state/store'
import type { Channel, Programme } from '../data/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('CatchupBrowserModal UI Component', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-24T15:00:00Z'))
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  const testChannel: Channel = {
    id: 'ch-xt-bbc',
    number: 1,
    name: 'BBC One HD',
    group: 'Entertainment',
    categories: ['Entertainment'],
    logoUrl: null,
    mark: { text: 'BBC', tone: '#222' },
    streamUrl: 'xtream://src-1/live/1.ts',
    hd: true,
    sourceId: 'src-xtream-1',
    xtreamStreamId: '101',
    tvgId: 'bbc1.uk',
    tvArchive: 1,
    tvArchiveDuration: 7,
  }

  const getTestProgramme = (): Programme => ({
    id: 'p-evening-news',
    channelId: 'ch-xt-bbc',
    title: 'Evening News Hour',
    desc: 'Comprehensive daily news coverage.',
    category: 'News',
    episode: null,
    start: Date.now() - 3600000,
    stop: Date.now() - 1800000,
  })

  const mockStore = {
    channels: [testChannel],
    schedule: (_c: Channel, _day: number) => [getTestProgramme()],
    guideWindowReadiness: () => 'ready',
  } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

  it('renders catch-up browser with day tabs and broadcasts', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        <MemoryRouter>
          <StoreContext.Provider value={mockStore}>
            <CatchupBrowserModal open={true} onClose={() => undefined} />
          </StoreContext.Provider>
        </MemoryRouter>,
      )
    })

    expect(host.textContent).toContain('Catch-up TV Hub')
    expect(host.textContent).toContain('Today')
    expect(host.textContent).toContain('Yesterday')
    expect(host.textContent).toContain('BBC One HD')
    expect(host.textContent).toContain('Evening News Hour')

    act(() => root.unmount())
    host.remove()
  })

  it('filters programmes by search query', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        <MemoryRouter>
          <StoreContext.Provider value={mockStore}>
            <CatchupBrowserModal open={true} onClose={() => undefined} />
          </StoreContext.Provider>
        </MemoryRouter>,
      )
    })

    const searchInput = host.querySelector('input[type="search"]') as HTMLInputElement
    expect(searchInput).toBeDefined()

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(searchInput, 'Nomatchquery')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      searchInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(host.textContent).toContain('No matches')
    expect(host.textContent).not.toContain('Evening News Hour')
    const clear = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Clear search')
    expect(clear).toBeDefined()
    act(() => clear?.click())
    expect(host.textContent).toContain('Evening News Hour')
    expect(document.activeElement).toBe(searchInput)

    act(() => root.unmount())
    host.remove()
  })

  it('triggers onPlayCatchup callback when clicking Watch Replay', () => {
    const playSpy = vi.fn()
    const closeSpy = vi.fn()

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        <MemoryRouter>
          <StoreContext.Provider value={mockStore}>
            <CatchupBrowserModal
              open={true}
              onClose={closeSpy}
              onPlayCatchup={playSpy}
            />
          </StoreContext.Provider>
        </MemoryRouter>,
      )
    })

    const replayBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Watch Replay'),
    )
    expect(replayBtn).toBeDefined()

    act(() => {
      replayBtn?.click()
    })

    expect(closeSpy).toHaveBeenCalled()
    expect(playSpy).toHaveBeenCalled()
    expect(playSpy.mock.calls[0]?.[0]).toContain('catchup:xt:src-xtream-1:101:')

    act(() => root.unmount())
    host.remove()
  })

  it('labels a source without a reported archive duration as unknown and keeps the real replay action available', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const store = {
      ...mockStore,
      channels: [{ ...testChannel, tvArchiveDuration: 0 }],
    } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

    act(() => {
      root.render(
        <MemoryRouter>
          <StoreContext.Provider value={store}>
            <CatchupBrowserModal open onClose={() => undefined} />
          </StoreContext.Provider>
        </MemoryRouter>,
      )
    })

    expect(host.textContent).toContain('Catch-up window not reported')
    expect(host.textContent).toContain('Try Replay')
    expect(host.textContent).not.toContain('7 days available')

    act(() => root.unmount())
    host.remove()
  })

  it('does not offer day filters or request EPG for unsupported channels', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const requestGuideDay = vi.fn()
    const store = {
      ...mockStore,
      channels: [{ ...testChannel, tvArchive: 0, tvArchiveDuration: 0 }],
      requestGuideDay,
    } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

    act(() => root.render(
      <MemoryRouter>
        <StoreContext.Provider value={store}>
          <CatchupBrowserModal open onClose={() => undefined} />
        </StoreContext.Provider>
      </MemoryRouter>,
    ))

    expect(host.querySelector('[role="status"]')?.textContent).toContain('No connected channels offer catch-up')
    expect(host.querySelector('[role="tablist"]')).toBeNull()
    expect(requestGuideDay).not.toHaveBeenCalled()
    act(() => root.unmount())
  })

  it('provides an exact retry for failed listings instead of claiming an empty day', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const requestGuideDay = vi.fn()
    const store = {
      ...mockStore, schedule: () => [], guideWindowReadiness: () => 'failed', requestGuideDay, requestGuideWindow: requestGuideDay,
    } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

    act(() => root.render(
      <MemoryRouter>
        <StoreContext.Provider value={store}>
          <CatchupBrowserModal open onClose={() => undefined} />
        </StoreContext.Provider>
      </MemoryRouter>,
    ))

    expect(host.querySelector('[role="status"]')?.textContent).toContain('Guide data could not be loaded')
    const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Retry guide')
    expect(retry).toBeDefined()
    await act(async () => { retry?.click() })
    expect(requestGuideDay).toHaveBeenLastCalledWith(expect.any(Number), [testChannel.id], true)
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true')
    act(() => root.unmount())
  })

  it('waits for the exact visible channel alias and keeps profile-hidden replay unavailable', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const requestGuideDay = vi.fn()
    const hiddenChannel = { ...testChannel, id: 'hidden-channel', name: 'Hidden Archive' }
    const store = {
      ...mockStore,
      channels: [{ ...testChannel, memberIds: ['alias-a','alias-b'] }, hiddenChannel],
      userPreferences: { preferences: { hiddenItems: ['channel:hidden-channel'] } },
      guideDayLoaded: () => true,
      guideWindowReadiness: () => 'loading',
      schedule: () => [],
      requestGuideDay,
    } as unknown as Parameters<typeof StoreContext.Provider>[0]['value']

    act(() => root.render(
      <MemoryRouter>
        <StoreContext.Provider value={store}>
          <CatchupBrowserModal open onClose={() => undefined} />
        </StoreContext.Provider>
      </MemoryRouter>,
    ))
    expect(host.textContent).toContain('Checking replay listings')
    expect(host.textContent).not.toContain('No broadcasts to replay')
    expect(host.textContent).not.toContain('Hidden Archive')
    expect(requestGuideDay).toHaveBeenCalledWith(expect.any(Number), ['alias-a','alias-b'])
    act(() => root.unmount())
  })

})
