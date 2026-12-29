// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { PrismFlowBadge, type FlowBadgeTone } from './PrismFlowBadge'
import type { BadgeSceneLease } from './flowBadgeScene'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const cleanups: (() => void)[] = []
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  cleanups.push(() => { act(() => root.unmount()); container.remove() })
  return { container, root }
}
test('one semantic label, real repeated visual text, square nodes and static readable layoutless fallback', () => {
  const { container, root } = mount()
  act(() => root.render(<PrismFlowBadge label="New" />))
  const badge = container.querySelector<HTMLElement>('.kp-flow-badge')!
  expect(badge.style.getPropertyValue('--kp-flow-width')).toBe('64px')
  expect(badge.style.getPropertyValue('--kp-flow-tint')).toBe('82%')
  expect(badge.querySelectorAll('.kp-flow-badge-name')).toHaveLength(1)
  expect(badge.querySelector('.kp-flow-badge-name')?.textContent).toBe('New')
  expect(badge.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true')
  expect(badge.querySelector('.kp-flow-badge-fallback')?.getAttribute('aria-hidden')).toBe('true')
  expect(badge.querySelector('.kp-flow-badge-still')?.textContent).toBe('New')
  expect(badge.querySelectorAll('.kp-flow-badge-square')).toHaveLength(24)
  expect(badge.querySelectorAll('.kp-flow-badge-word')).toHaveLength(24)
  expect(badge.querySelector('button,input,a')).toBeNull()
  // Actual HappyDOM has no positive canvas/host geometry. This is structural
  // fallback evidence, not fabricated positive browser optics.
  expect(badge.getBoundingClientRect().width).toBe(0)
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  expect(badge.hasAttribute('data-flow-phase')).toBe(false)
  expect(badge.hasAttribute('data-flow-frame-time')).toBe(false)
})
test('six explicit palette variants, role default, low tint and custom pigment remain separate instances', () => {
  const { container, root } = mount()
  const tones: FlowBadgeTone[] = ['emerald', 'rose', 'amber', 'sky', 'violet', 'neutral']
  act(() => root.render(<div>{tones.map(tone => <div key={tone}><PrismFlowBadge label={tone} tone={tone} /></div>)}
    <PrismFlowBadge label="Sold out" width={96} tint={.35} speed={.25} paint="#171717" ink="#fff" separator="#ffd60a" />
  </div>))
  const badges = Array.from(container.querySelectorAll<HTMLElement>('.kp-flow-badge'))
  expect(badges.map(badge => badge.dataset.tone)).toEqual([...tones, 'default'])
  const low = badges.at(-1)!
  expect(low.style.getPropertyValue('--kp-flow-width')).toBe('96px')
  expect(low.style.getPropertyValue('--kp-flow-tint')).toBe('35%')
  expect(low.style.getPropertyValue('--kp-flow-paint')).toBe('#171717')
  expect(low.style.getPropertyValue('--kp-flow-dot')).toBe('#ffd60a')
  expect(low.querySelector('.kp-flow-badge-name')?.textContent).toBe('Sold out')
  expect(container.querySelector('[data-flow-ready]')).toBeNull()
})
test('zero motion and reduced transparency keep fallback semantics; removing component retires canvas', () => {
  const { container, root } = mount()
  const html = document.documentElement, previous = html.getAttribute('data-transparency')
  html.dataset.transparency = 'reduced'
  try {
    act(() => root.render(<PrismFlowBadge label="Popular" speed={0} />))
    const badge = container.querySelector<HTMLElement>('.kp-flow-badge')!
    expect(badge.hasAttribute('data-flow-active')).toBe(false)
    expect(badge.hasAttribute('data-flow-ready')).toBe(false)
    expect(badge.querySelector('.kp-flow-badge-still')?.textContent).toBe('Popular')
    const canvas = badge.querySelector('canvas')!
    act(() => root.render(null))
    expect(canvas.isConnected).toBe(false)
    expect(container.querySelector('.kp-flow-badge')).toBeNull()
  } finally {
    if (previous === null) html.removeAttribute('data-transparency'); else html.setAttribute('data-transparency', previous)
  }
})

// Explicit visibility/geometry fault fixture, only to reach context admission
// in HappyDOM. getContext returns null; no successful image or browser layout
// is fabricated. Actual visible optical and retirement remain browser gates.
test('full optical admission is attempted only for exact role authority, retires across low tiers and can retry after restoration', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
    disconnect() {}
  })
  const realRect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    if (this.classList.contains('kp-flow-badge')) return new DOMRect(100, 100, 64, 22)
    if (this.classList.contains('kp-flow-badge-canvas')) return new DOMRect(94, 92, 76, 56)
    if (this.classList.contains('kp-flow-badge-repeat')) return new DOMRect(0, 0, 36, 22)
    return realRect.call(this)
  })
  if (document.fonts) vi.spyOn(document.fonts, 'check').mockReturnValue(true)
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const html = document.documentElement
  const authority = {
    'data-material-tier': 'full', 'data-material-style': 'optical', 'data-material-capability': 'backdrop',
    'data-material-accessibility-fallback': 'inactive', 'data-transparency': 'full', 'data-prism-content-tier': 'full',
  }
  const previous = Object.entries(authority).map(([name]) => [name, html.getAttribute(name)] as const)
  cleanups.push(() => { for (const [name, value] of previous) if (value === null) html.removeAttribute(name); else html.setAttribute(name, value) })
  for (const [name, value] of Object.entries(authority)) html.setAttribute(name, value)
  html.dataset.materialTier = 'solid'
  const { container, root } = mount()
  act(() => root.render(<PrismFlowBadge label="New" paint="#3291ff" ink="#fff" separator="#fff" />))
  const badge = container.querySelector<HTMLElement>('.kp-flow-badge')!
  // Force an authored CSS font/color for this context-denial test only.
  await act(async () => { badge.style.font = '600 12px sans-serif'; badge.style.color = '#fff'; await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(get).not.toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  const change = async (name: string, value: string) => act(async () => {
    html.setAttribute(name, value); await new Promise(resolve => setTimeout(resolve, 0))
  })
  await change('data-material-tier', 'full')
  expect(get).toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false) // actual denied-context fallback
  get.mockClear()
  await change('data-prism-content-tier', 'lightweight')
  expect(get).not.toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  await change('data-material-capability', 'none')
  await change('data-prism-content-tier', 'full')
  expect(get).not.toHaveBeenCalled()
  await change('data-material-capability', 'backdrop')
  expect(get).toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  expect(badge.querySelector('.kp-flow-badge-name')?.textContent).toBe('New')
})

// A static mounted fault fixture with explicit lease and no successful
// context. Actual DOM ABA/abort records must refuse the same revision across
// rerenders even without a motion RAF. Geometry/CSS here are authored inputs,
// not proof of real visual layout or native Canvas2D rendering.
test('static scene lease abort and same-node ABA retire exact revision until a new publication', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
    disconnect() {}
  })
  const owner = document.createElement('div'), source = document.createElement('canvas'), container = document.createElement('div')
  source.width = 400; source.height = 200
  owner.setAttribute('data-kp-flow-badge-scene', '')
  owner.append(source, container); document.body.append(owner)
  const root = createRoot(container)
  cleanups.push(() => { act(() => root.unmount()); owner.remove() })
  const actualRect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    if (this === source) return new DOMRect(0, 0, 400, 200)
    if (this.classList.contains('kp-flow-badge')) return new DOMRect(100, 100, 64, 22)
    if (this.classList.contains('kp-flow-badge-canvas')) return new DOMRect(94, 92, 76, 56)
    return actualRect.call(this)
  })
  const actualStyle = globalThis.getComputedStyle.bind(globalThis)
  vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(element => {
    const real = actualStyle(element)
    const neutral: Record<string, string> = {
      visibility: 'visible', display: 'block', opacity: '1', transform: 'none', translate: 'none', rotate: 'none', scale: 'none',
      filter: 'none', backdropFilter: 'none', clipPath: 'none', maskImage: 'none', mixBlendMode: 'normal', perspective: 'none',
      clip: 'auto', zoom: '1', contentVisibility: 'visible', objectFit: 'fill', overflowX: 'visible', overflowY: 'visible',
      paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px',
      borderLeftWidth: '0px', borderRightWidth: '0px', borderTopWidth: '0px', borderBottomWidth: '0px',
      borderTopLeftRadius: '0px', borderTopRightRadius: '0px', borderBottomLeftRadius: '0px', borderBottomRightRadius: '0px',
      fontWeight: '600', fontSize: '12px', fontFamily: 'sans-serif', color: '#fff', letterSpacing: '-.12px', direction: 'ltr',
    }
    return new Proxy(real, { get(target, prop) {
      if (prop === 'getPropertyValue') return (name: string) => name === '--kp-flow-paint' ? '#3291ff'
        : name === '--kp-flow-dot' ? '#fff' : name.startsWith('-webkit-') ? 'none' : target.getPropertyValue(name)
      if (typeof prop === 'string' && prop in neutral) return neutral[prop]
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
  })
  if (document.fonts) vi.spyOn(document.fonts, 'check').mockReturnValue(true)
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const html = document.documentElement
  const authority = { 'data-material-tier': 'full', 'data-material-style': 'optical', 'data-material-capability': 'backdrop',
    'data-material-accessibility-fallback': 'inactive', 'data-transparency': 'full', 'data-prism-content-tier': 'full' }
  const previous = Object.entries(authority).map(([name]) => [name, html.getAttribute(name)] as const)
  cleanups.push(() => { for (const [name, value] of previous) if (value === null) html.removeAttribute(name); else html.setAttribute(name, value) })
  for (const [name, value] of Object.entries(authority)) html.setAttribute(name, value)
  let revision = 1
  const isCurrent = (o: HTMLElement, s: HTMLCanvasElement, r: string | number) => o === owner && s === source && r === revision
  const controller = new AbortController()
  const lease: BadgeSceneLease = { owner, source, revision, signal: controller.signal, bounds: { left: 0, top: 0, width: 400, height: 200 }, isCurrent }
  const render = (label: string, current: BadgeSceneLease) => act(() => root.render(<PrismFlowBadge label={label} tint={.35} speed={0} sceneLease={current} />))
  render('New', lease)
  const badge = container.querySelector<HTMLElement>('.kp-flow-badge')!
  expect(get).toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-active')).toBe(false)
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  get.mockClear()
  act(() => controller.abort())
  render('Updated', lease)
  expect(get).not.toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  revision = 2
  const second: BadgeSceneLease = { ...lease, revision, signal: new AbortController().signal }
  render('Updated', second)
  expect(get).toHaveBeenCalled()
  get.mockClear()
  await act(async () => { source.remove(); owner.prepend(source); await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(source.parentElement).toBe(owner)
  render('Still', second)
  expect(get).not.toHaveBeenCalled()
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
  revision = 3
  const third: BadgeSceneLease = { ...lease, revision, signal: new AbortController().signal }
  render('Still', third)
  expect(get).toHaveBeenCalled()
  expect(badge.querySelector('.kp-flow-badge-name')?.textContent).toBe('Still')
})
