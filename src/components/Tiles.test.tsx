// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from './Toast'
import { StoreProvider } from '../state/store'
import { PlaybackProvider } from '../state/playbackContext'
import { PosterCard, WideCard } from './Tiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('media-card touch context menu', () => {
  let host: HTMLDivElement
  let root: Root
  let currentPath = ''

  function PathProbe() {
    currentPath = useLocation().pathname
    return null
  }

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  })

  it('suppresses the release click after a long hold and opens the menu without document listeners per card', async () => {
    const documentClickSpy = vi.spyOn(document, 'addEventListener')
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <StoreProvider initialDemo>
            <PlaybackProvider>
              <ToastProvider>
                <PathProbe />
                <PosterCard to="/movies/low-orbit" title="Low Orbit" art="/art/posters/low-orbit.webp" />
              </ToastProvider>
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })
    expect(documentClickSpy.mock.calls.some(([type]) => type === 'click')).toBe(false)

    const card = host.querySelector<HTMLAnchorElement>('.card-poster')!
    const touchStart = new Event('touchstart', { bubbles: true })
    Object.defineProperty(touchStart, 'touches', {
      value: { length: 1, item: () => ({ clientX: 120, clientY: 90 }) },
    })
    await act(async () => {
      card.dispatchEvent(touchStart)
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    expect(document.body.querySelector('[role="menu"]')?.textContent).not.toContain('Watch Now')

    await act(async () => { card.dispatchEvent(new Event('touchend', { bubbles: true })) })
    const releaseClick = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    await act(async () => { card.dispatchEvent(releaseClick) })
    expect(releaseClick.defaultPrevented).toBe(true)
    expect(currentPath).toBe('/')
  })
})

describe('wide-card interaction semantics', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('keeps dismissal and options controls outside the destination link', async () => {
    const onDismiss = vi.fn()
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <StoreProvider initialDemo>
            <PlaybackProvider>
              <ToastProvider>
                <WideCard to="/movies/low-orbit" title="Low Orbit" onDismiss={onDismiss} />
              </ToastProvider>
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    const link = host.querySelector<HTMLAnchorElement>('a.card-wide-primary')!
    expect(link.querySelector('button')).toBeNull()
    expect(link.hasAttribute('data-rail-primary')).toBe(true)

    const dismiss = host.querySelector<HTMLButtonElement>('.card-dismiss-btn')!
    expect(dismiss.closest('a')).toBeNull()
    await act(async () => { dismiss.click() })
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})
