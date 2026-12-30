// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveRouteFocus, scheduleRouteFocusRestore } from './remoteNav'
import { reportInputActivity } from './inputManager'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('routed focus restoration ownership', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('does not let the delayed route restore steal focus from a destination control', async () => {
    const restore = vi.fn()
    function FocusRestore() {
      const { pathname } = useLocation()
      useEffect(() => scheduleRouteFocusRestore(pathname, { delay: 80 }, restore), [pathname])
      return null
    }
    act(() => root.render(
      <MemoryRouter initialEntries={['/source']}>
        <FocusRestore />
        <Routes>
          <Route path="/source" element={<Link to="/podcasts">Podcasts</Link>} />
          <Route path="/podcasts" element={<main><h2 tabIndex={-1}>Podcasts</h2><button>Manage feeds</button></main>} />
        </Routes>
      </MemoryRouter>,
    ))

    await act(async () => {
      host.querySelector('a')!.click()
      await Promise.resolve()
    })
    const destinationControl = host.querySelector('button')!
    act(() => destinationControl.focus())
    await act(async () => { vi.advanceTimersByTime(80) })

    expect(document.activeElement).toBe(destinationControl)
    expect(restore).not.toHaveBeenCalled()
  })

  it('restores route focus when no newer control takes ownership', async () => {
    const restore = vi.fn()
    function FocusRestore() {
      const { pathname } = useLocation()
      useEffect(() => scheduleRouteFocusRestore(pathname, { delay: 80 }, restore), [pathname])
      return null
    }
    act(() => root.render(
      <MemoryRouter initialEntries={['/podcasts']}>
        <FocusRestore />
        <Routes><Route path="/podcasts" element={<h2 tabIndex={-1}>Podcasts</h2>} /></Routes>
      </MemoryRouter>,
    ))

    await act(async () => { vi.advanceTimersByTime(80) })
    expect(restore).toHaveBeenCalledWith('/podcasts', { revealFallback: undefined })
  })

  it('keeps a destination control focused before the passive route effect schedules', async () => {
    const restore = vi.fn()
    function FocusRestore() {
      const { pathname } = useLocation()
      useEffect(() => scheduleRouteFocusRestore(pathname, { delay: 80 }, restore), [pathname])
      return null
    }
    act(() => root.render(
      <MemoryRouter initialEntries={['/podcasts']}>
        <FocusRestore />
        <Routes><Route path="/podcasts" element={<main id="main"><button autoFocus>Manage feeds</button></main>} /></Routes>
      </MemoryRouter>,
    ))

    const destinationControl = host.querySelector('button')!
    expect(document.activeElement).toBe(destinationControl)
    await act(async () => { vi.advanceTimersByTime(80) })
    expect(document.activeElement).toBe(destinationControl)
    expect(restore).not.toHaveBeenCalled()
  })

  it('restores route content when the persistent sidebar link stays focused', async () => {
    const restore = vi.fn()
    function FocusRestore() {
      const { pathname } = useLocation()
      useEffect(() => scheduleRouteFocusRestore(pathname, { delay: 80 }, restore), [pathname])
      return null
    }
    act(() => root.render(
      <MemoryRouter initialEntries={['/source']}>
        <FocusRestore />
        <nav><Link to="/podcasts">Podcasts</Link></nav>
        <Routes>
          <Route path="/source" element={<main><h1>Source</h1></main>} />
          <Route path="/podcasts" element={<main><h1>Podcasts</h1></main>} />
        </Routes>
      </MemoryRouter>,
    ))

    const sidebarLink = host.querySelector('a')!
    act(() => sidebarLink.focus())
    await act(async () => {
      sidebarLink.click()
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(sidebarLink)
    await act(async () => { vi.advanceTimersByTime(80) })
    expect(restore).toHaveBeenCalledWith('/podcasts', { revealFallback: undefined })
  })

  it('keeps new keyboard focus over an actually remembered route target', async () => {
    function FocusRestore() {
      const { pathname } = useLocation()
      useEffect(() => scheduleRouteFocusRestore(pathname), [pathname])
      return null
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 100, top: 0, bottom: 40, width: 100, height: 40,
      x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect)
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'routed-focus-test', rawInput: 'initial' })
    act(() => root.render(
      <MemoryRouter initialEntries={['/podcasts']}>
        <FocusRestore />
        <Routes>
          <Route path="/podcasts" element={<main id="main"><button id="remembered">Remembered focus</button><button id="keyboard-destination">Destination action</button><Link to="/radio">Go to radio</Link></main>} />
          <Route path="/radio" element={<main id="main"><Link to="/podcasts">Back to podcasts</Link></main>} />
        </Routes>
      </MemoryRouter>,
    ))
    const remembered = host.querySelector<HTMLButtonElement>('#remembered')!
    act(() => remembered.focus())
    saveRouteFocus('/podcasts')
    await act(async () => {
      host.querySelector<HTMLAnchorElement>('a[href="/radio"]')!.click()
      await Promise.resolve()
    })
    await act(async () => {
      host.querySelector<HTMLAnchorElement>('a[href="/podcasts"]')!.click()
      await Promise.resolve()
    })
    const destination = host.querySelector<HTMLButtonElement>('#keyboard-destination')!
    act(() => destination.focus())
    await act(async () => { vi.advanceTimersByTime(80) })

    expect(document.activeElement).toBe(destination)
    expect(document.activeElement).not.toBe(host.querySelector('#remembered'))
  })
})
