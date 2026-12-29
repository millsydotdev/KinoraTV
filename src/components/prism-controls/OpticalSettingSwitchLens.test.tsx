// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { OpticalSettingSwitchLens } from './OpticalSettingSwitchLens'
import { PrismSettingSwitch } from './PrismSettingSwitch'
import * as material from './settingSwitchMaterial'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fixtures: (() => void)[] = []
afterEach(() => {
  for (const dispose of fixtures.splice(0).reverse()) dispose()
  vi.restoreAllMocks()
})
function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  fixtures.push(() => { act(() => root.unmount()); host.remove() })
  const render = (checked = true, disabled = false) => act(() => root.render(
    <PrismSettingSwitch label="Subtitles" description="Captions" checked={checked} disabled={disabled}
      onCheckedChange={() => {}} renderLens={state => <OpticalSettingSwitchLens {...state} tint={.5} blur={6} />} />
  ))
  return { host, render }
}
const noReady = (host: HTMLElement) => {
  expect(host.querySelector('[data-glass-ready]')).toBeNull()
  expect(host.querySelector('.kp-setting-switch-thumb')).not.toBeNull()
}
const frame = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

test('actual layoutless mounted host retains semantic control and its fallback instead of claiming a rendered lens', () => {
  const { host, render } = mount()
  render()
  const button = host.querySelector<HTMLButtonElement>('button[role=switch]')!
  const track = host.querySelector<HTMLElement>('.kp-setting-switch-track')!
  expect(button.getAttribute('aria-checked')).toBe('true')
  expect(button.getAttribute('aria-labelledby')).not.toBeNull()
  expect(track.getBoundingClientRect().width).toBe(0) // HappyDOM has no real layout; no positive witness is fabricated.
  noReady(host)
  render(false, true)
  expect(button.disabled).toBe(true)
  expect(host.querySelector('.kp-setting-switch-optical-canvas')).toBeNull()
  noReady(host)
})

// The following mounted fault-injection cases supply known *test-only*
// geometry so the actual lifecycle can reach each failure path in HappyDOM.
// They never supply a successful draw, ready marker or presented pixels.
// Actual positive geometry/pixels and retirement are separate browser gates.
function failureGeometry() {
  const real = HTMLElement.prototype.getBoundingClientRect
  const railWidth = 137 * 28 / 60, railHeight = 28
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    if (this.classList.contains('kp-setting-switch-track')) return new DOMRect(100, 100, railWidth, railHeight)
    if (this.classList.contains('kp-setting-switch-optical-plane') || this.classList.contains('kp-setting-switch-optical-canvas'))
      return new DOMRect(100 - railHeight, 100 - railHeight * 5 / 6, railWidth + 2 * railHeight, 4 * railHeight)
    return real.call(this)
  })
}

function failedDraw() {
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    return { canvas: this, isContextLost: () => false } as unknown as CanvasRenderingContext2D
  })
  vi.spyOn(material, 'readSwitchMaterialPalette').mockReturnValue({
    track: [40, 48, 62, 255], accent: [50, 145, 255, 255], text: [255, 255, 255, 255], surface: [24, 31, 42, 255],
  })
  const draw = vi.spyOn(material, 'drawSwitchMaterial').mockReturnValue(false)
  return { get, draw }
}

test('unavailable context retains fallback, and an actually detached canvas cannot be readmitted by its old owner', async () => {
  failureGeometry()
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const { host, render } = mount()
  render()
  expect(get).toHaveBeenCalled()
  noReady(host)
  const canvas = host.querySelector('canvas')!, plane = canvas.parentElement!, track = plane.parentElement!
  get.mockClear()
  track.append(canvas)
  await frame()
  expect(get).not.toHaveBeenCalled()
  noReady(host)
  plane.append(canvas)
  await frame()
  expect(get).toHaveBeenCalled()
  noReady(host)
})

test('a renderer-declared failed draw or thrown draw never retires fallback on the mounted owner', () => {
  failureGeometry()
  const { draw } = failedDraw()
  const { host, render } = mount()
  render()
  expect(draw).toHaveBeenCalled()
  noReady(host)
  draw.mockClear()
  draw.mockImplementation(() => { throw new Error('authored rendering failure') })
  render(false)
  expect(draw).toHaveBeenCalled()
  noReady(host)
})

test('context-loss notification remains retired across prop refresh until explicit restoration, with no false ready state', () => {
  failureGeometry()
  const { get, draw } = failedDraw()
  const { host, render } = mount()
  render()
  const canvas = host.querySelector('canvas')!
  expect(draw).toHaveBeenCalled()
  get.mockClear()
  draw.mockClear()
  // Fault-injection of the platform notification, not a claim of actual GPU/OS loss.
  const lost = new Event('contextlost', { cancelable: true })
  act(() => { canvas.dispatchEvent(lost) })
  expect(lost.defaultPrevented).toBe(false)
  render(false)
  expect(host.querySelector('canvas')).toBe(canvas)
  expect(get).not.toHaveBeenCalled()
  expect(draw).not.toHaveBeenCalled()
  noReady(host)
  act(() => { canvas.dispatchEvent(new Event('contextrestored')) })
  expect(get).toHaveBeenCalled()
  expect(draw).toHaveBeenCalled()
  noReady(host)
})

test.each(['forced', 'media-transparency', 'appearance-transparency', 'appearance-fallback'] as const)(
  '%s policy prevents even context admission and retains the real native fallback',
  policy => {
    failureGeometry()
    const { get, draw } = failedDraw()
    const root = document.documentElement
    const previous = { transparency: root.getAttribute('data-transparency'), fallback: root.getAttribute('data-material-accessibility-fallback') }
    fixtures.push(() => {
      for (const [attribute, value] of [['data-transparency', previous.transparency], ['data-material-accessibility-fallback', previous.fallback]] as const)
        if (value === null) root.removeAttribute(attribute); else root.setAttribute(attribute, value)
    })
    if (policy === 'appearance-transparency') root.dataset.transparency = 'reduced'
    if (policy === 'appearance-fallback') root.dataset.materialAccessibilityFallback = 'active'
    if (policy === 'forced' || policy === 'media-transparency') {
      const actual = window.matchMedia.bind(window)
      const selected = policy === 'forced' ? '(forced-colors: active)' : '(prefers-reduced-transparency: reduce)'
      vi.spyOn(window, 'matchMedia').mockImplementation(query => {
        const result = actual(query)
        if (query === selected) Object.defineProperty(result, 'matches', { value: true })
        return result
      })
    }
    const { host, render } = mount()
    render()
    expect(get).not.toHaveBeenCalled()
    expect(draw).not.toHaveBeenCalled()
    noReady(host)
  },
)
