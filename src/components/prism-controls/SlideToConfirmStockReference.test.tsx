// @vitest-environment happy-dom
import { act } from 'react'
import { readFileSync } from 'node:fs'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { LabParityFixtureRoutes } from './LabParityFixtureRoutes'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mounted: Array<{ host: HTMLElement; root: Root }> = []
function mount() {
  window.history.replaceState(null, '', '/prism-controls-lab.html?study=component-parity&family=slide-to-confirm')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ host, root })
  act(() => root.render(<LabParityFixtureRoutes />))
  return host
}
afterEach(() => {
  for (const { host, root } of mounted.splice(0)) { act(() => root.unmount()); host.remove() }
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('mounts the pinned compact demo route as a synthetic, accessible XL reference', () => {
  const host = mount()
  const route = host.querySelector<HTMLElement>('[data-parity-family="slide-to-confirm"]')!
  const track = host.querySelector<HTMLElement>('.kp-slide-reference-track')!
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!
  const css = readFileSync('src/components/prism-controls/slide-to-confirm-stock-reference.css', 'utf8')
  expect(route.dataset.paritySpecimen).toBe('glass-slide-to-confirm-compact')
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(route.dataset.parityArtSource).toBe('pinned-demo-specification')
  expect(route.dataset.opticalReadiness).toBe('flat-fallback')
  expect(range.getAttribute('aria-label')).toBe('Send')
  expect(range.getAttribute('aria-describedby')).toBeTruthy()
  expect(range.min).toBe('0')
  expect(range.max).toBe('100')
  expect(range.step).toBe('10')
  expect(track.dataset.state).toBe('idle')
  expect(css).toContain('block-size: 96px')
  expect(css).toContain('inline-size: 88px')
  expect(host.textContent).toContain('Pinned compact demo · synthetic action only')
})

it('supports range keys without confirming until End and announces the pinned timed result', () => {
  vi.useFakeTimers()
  const host = mount()
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  expect(range.value).toBe('30')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })))
  expect(range.value).toBe('0')
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Sending')
  expect(range.getAttribute('aria-disabled')).toBe('true')
  act(() => vi.advanceTimersByTime(1400))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Sent')
  act(() => vi.advanceTimersByTime(2600))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
  expect(range.hasAttribute('aria-disabled')).toBe(false)
  expect(range.value).toBe('0')
})

it('moves in tenths with arrows and glides only while Enter or Space is held', () => {
  vi.useFakeTimers()
  const host = mount()
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  expect(range.value).toBe('20')
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })))
  act(() => vi.advanceTimersByTime(450))
  expect(range.value).toBe('50')
  act(() => range.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })))
  expect(range.value).toBe('0')
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
  act(() => range.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
  act(() => vi.advanceTimersByTime(900))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Sending')
  act(() => range.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })))
  act(() => vi.advanceTimersByTime(1400))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Sent')
  act(() => vi.advanceTimersByTime(2600))
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
})

it('keeps the motion details inside the reference variant and disables them for reduced motion and forced colors', () => {
  mount()
  const css = readFileSync('src/components/prism-controls/slide-to-confirm-stock-reference.css', 'utf8')
  const component = readFileSync('src/components/prism-controls/SlideToConfirmStockReference.tsx', 'utf8')
  expect(css).toContain('kp-slide-shimmer')
  expect(css).toContain('--membrane-spread')
  expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  expect(css).toContain('@media (forced-colors: active)')
  expect(css).toContain('animation: none')
  expect(component).toContain('requestAnimationFrame(tick)')
  expect(component).toContain('markPath(checkMorph)')
  expect(component).toContain('const stretchX = reducedMotion ? 0')
})
