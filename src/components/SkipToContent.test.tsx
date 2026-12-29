// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { OfflineBanner } from './OfflineBanner'
import { SkipToContent, type SkipFocusLane } from './SkipToContent'

function Fixture({ player = true }: { player?: boolean }) {
  const [lane, setLane] = useState<SkipFocusLane | null>(null)
  return <><SkipToContent protectPlayerNotice={player} onFocusLane={setLane} />
    <OfflineBanner skipFocusLane={player ? lane : null} />
    <main id="main" tabIndex={-1}>Content</main></>
}

it('keeps the actual focused Skip link and the same offline notice in separate player lanes, including resize and retirement', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<Fixture />))
    await act(async () => window.dispatchEvent(new Event('offline')))
    const notice = host.querySelector<HTMLElement>('[role="alert"]')!
    const link = host.querySelector<HTMLAnchorElement>('.skip-link')!
    const dismiss = notice.querySelector<HTMLButtonElement>('button')!
    let bottom = 64
    const bounds = vi.spyOn(link, 'getBoundingClientRect').mockImplementation(() => new DOMRect(12, 12, 150, bottom - 12))
    try {
      expect(link.getAttribute('href')).toBe('#main')
      expect(notice.textContent).toContain('You are currently offline')
      await act(async () => link.focus())
      expect(document.activeElement).toBe(link)
      expect(host.querySelector('[role="alert"]')).toBe(notice)
      expect(notice.classList.contains('is-skip-focus-offset')).toBe(true)
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('72px')
      expect(notice.querySelector('button')).toBe(dismiss)
      expect(dismiss.getAttribute('aria-label')).toBe('Dismiss offline notice')
      bottom = 96
      await act(async () => window.dispatchEvent(new Event('resize')))
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('104px')
      await act(async () => dismiss.focus())
      expect(document.activeElement).toBe(dismiss)
      expect(host.querySelector('[role="alert"]')).toBe(notice)
      expect(notice.classList.contains('is-skip-focus-offset')).toBe(false)
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('')
      bottom = 110
      await act(async () => window.dispatchEvent(new Event('resize')))
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('')
      // Route changes retain the exact native fragment anchor and the
      // independent banner/dismissal, without shifting ordinary shell rows.
      await act(async () => { root.render(<Fixture player={false} />); link.focus() })
      expect(host.querySelector('.skip-link')).toBe(link)
      expect(host.querySelector('[role="alert"]')).toBe(notice)
      expect(notice.classList.contains('is-skip-focus-offset')).toBe(false)
      await act(async () => dismiss.click())
      expect(host.querySelector('[role="alert"]')).toBeNull()
    } finally { bounds.mockRestore() }
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('binds a pinched visual viewport and preserves reachable notice overflow after a short focused lane retires', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  const visual = Object.assign(new EventTarget(), { offsetLeft: 80, offsetTop: 24, width: 180, height: 100 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual })
  try {
    await act(async () => root.render(<Fixture />))
    await act(async () => window.dispatchEvent(new Event('offline')))
    const notice = host.querySelector<HTMLElement>('[role="alert"]')!
    const link = host.querySelector<HTMLAnchorElement>('.skip-link')!
    const dismiss = notice.querySelector<HTMLButtonElement>('button')!
    const bounds = vi.spyOn(link, 'getBoundingClientRect').mockReturnValue(new DOMRect(92, 36, 150, 80))
    try {
      await act(async () => link.focus())
      expect(document.activeElement).toBe(link)
      expect(notice.style.getPropertyValue('--offline-visual-left')).toBe('80px')
      expect(notice.style.getPropertyValue('--offline-visual-width')).toBe('180px')
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('118px')
      expect(notice.style.getPropertyValue('--offline-skip-viewport-bottom')).toBe('124px')
      expect(notice.tabIndex).toBe(0)
      expect(notice.textContent).toContain('You are currently offline')
      expect(notice.querySelector('button')).toBe(dismiss)
      // Native focus moving to the overflow notice retires only the Skip
      // reservation; the actual zoomed notice is still in the visible lane.
      await act(async () => notice.focus())
      expect(document.activeElement).toBe(notice)
      expect(notice.classList.contains('is-skip-focus-offset')).toBe(false)
      expect(notice.classList.contains('is-player-visual-lane')).toBe(true)
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('24px')
      expect(notice.style.getPropertyValue('--offline-visual-left')).toBe('80px')
      visual.offsetLeft = 100; visual.offsetTop = 40; visual.width = 170; visual.height = 120
      await act(async () => visual.dispatchEvent(new Event('resize')))
      expect(notice.style.getPropertyValue('--offline-visual-left')).toBe('100px')
      expect(notice.style.getPropertyValue('--offline-visual-width')).toBe('170px')
      expect(notice.style.getPropertyValue('--offline-skip-focus-top')).toBe('40px')
      expect(notice.style.getPropertyValue('--offline-skip-viewport-bottom')).toBe('160px')
      // A taller lane can still overflow both axes when a long enlarged
      // status wraps. Height >=44 is not permission to remove its keyboard
      // scroll entry. The measured physical notice is the same object.
      bounds.mockReturnValue(new DOMRect(112, 52, 130, 18))
      Object.defineProperties(notice, {
        clientHeight: { configurable: true, get: () => 70 },
        scrollHeight: { configurable: true, get: () => 140 },
        clientWidth: { configurable: true, get: () => 170 },
        scrollWidth: { configurable: true, get: () => 240 },
      })
      await act(async () => link.focus())
      expect(document.activeElement).toBe(link)
      expect(host.querySelector('[role="alert"]')).toBe(notice)
      expect(Number.parseFloat(notice.style.getPropertyValue('--offline-skip-viewport-bottom')) -
        Number.parseFloat(notice.style.getPropertyValue('--offline-skip-focus-top'))).toBeGreaterThanOrEqual(44)
      expect(notice.scrollHeight).toBeGreaterThan(notice.clientHeight)
      expect(notice.scrollWidth).toBeGreaterThan(notice.clientWidth)
      expect(notice.tabIndex).toBe(0)
      await act(async () => notice.focus())
      expect(document.activeElement).toBe(notice)
      expect(notice.classList.contains('is-skip-focus-offset')).toBe(false)
      expect(notice.tabIndex).toBe(0)
      expect(notice.querySelector('button')).toBe(dismiss)
      visual.offsetLeft = 0; visual.offsetTop = 0; visual.width = window.innerWidth; visual.height = window.innerHeight
      await act(async () => visual.dispatchEvent(new Event('resize')))
      expect(document.activeElement).toBe(notice)
      expect(notice.classList.contains('is-player-visual-lane')).toBe(false)
      // Keep the current physical keyboard owner until focus actually
      // leaves; there must be no permanent new ordinary-route tab stop.
      expect(notice.tabIndex).toBe(0)
      await act(async () => dismiss.focus())
      expect(notice.hasAttribute('tabindex')).toBe(false)
      await act(async () => dismiss.focus())
      expect(document.activeElement).toBe(dismiss)
      await act(async () => dismiss.click())
      expect(host.querySelector('[role="alert"]')).toBeNull()
    } finally { bounds.mockRestore() }
  } finally {
    await act(async () => root.unmount())
    host.remove()
    if (original) Object.defineProperty(window, 'visualViewport', original)
    else Reflect.deleteProperty(window, 'visualViewport')
  }
})

it('does not expire the restored status while its actual scroll entry or dismissal owns focus', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  const visual = Object.assign(new EventTarget(), { offsetLeft: 20, offsetTop: 12, width: 190, height: 100 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: visual })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await act(async () => root.render(<Fixture />))
    await act(async () => window.dispatchEvent(new Event('offline')))
    await act(async () => window.dispatchEvent(new Event('online')))
    const restored = host.querySelector<HTMLElement>('[role="status"]')!
    const dismiss = restored.querySelector<HTMLButtonElement>('button')!
    expect(restored.tabIndex).toBe(0)
    await act(async () => restored.focus())
    expect(document.activeElement).toBe(restored)
    await act(async () => vi.advanceTimersByTime(3500))
    expect(host.querySelector('[role="status"]')).toBe(restored)
    expect(restored.textContent).toContain('Back online')
    await act(async () => dismiss.focus())
    expect(document.activeElement).toBe(dismiss)
    expect(host.querySelector('[role="status"]')).toBe(restored)
    await act(async () => host.querySelector<HTMLElement>('main')!.focus())
    expect(host.querySelector('[role="status"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
    host.remove()
    if (original) Object.defineProperty(window, 'visualViewport', original)
    else Reflect.deleteProperty(window, 'visualViewport')
  }
})

it('moves keyboard focus to main when the Skip link is activated', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const previousHash = window.location.hash
  try {
    await act(async () => root.render(<Fixture player={false} />))
    const link = host.querySelector<HTMLAnchorElement>('.skip-link')!
    const main = host.querySelector<HTMLElement>('#main')!
    await act(async () => {
      link.focus()
      link.click()
    })
    expect(window.location.hash).toBe('#main')
    expect(document.activeElement).toBe(main)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    window.history.replaceState(null, '', previousHash || '/')
  }
})
