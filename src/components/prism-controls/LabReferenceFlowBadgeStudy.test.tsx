// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { LabReferenceFlowBadgeStudy, referenceBadgeGridLines } from './LabReferenceFlowBadgeStudy'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const cleanups: (() => void)[] = []
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose(); vi.restoreAllMocks() })
function mount() {
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  cleanups.push(() => { act(() => root.unmount()); node.remove() })
  return { node, root }
}
const names = (node: Element) => Array.from(node.querySelectorAll('.kp-flow-badge-name')).map(n => n.textContent)

test('exact normalized 390 by 340 grid positions and empty invalid geometry', () => {
  const lines = referenceBadgeGridLines(390, 340)
  expect(lines.x).toEqual([15, 51, 87, 123, 159, 195, 231, 267, 303, 339, 375])
  expect(lines.y).toEqual([0, 36, 72, 108, 144, 180, 216, 252, 288, 324])
  expect(referenceBadgeGridLines(0, 340)).toEqual({ x: [], y: [] })
})

test('default standalone New is the real promotional badge, not a blank/static unrelated status fixture', () => {
  const { node, root } = mount()
  act(() => root.render(<LabReferenceFlowBadgeStudy />))
  const stage = node.querySelector<HTMLElement>('[data-reference-family="new"]')!
  expect(stage.dataset.referenceFlowTheme).toBe('dark')
  expect(stage.style.getPropertyValue('--ref-flow-background')).toBe('#25282e')
  expect(stage.style.getPropertyValue('--ref-flow-grid')).toBe('#343941')
  expect(names(stage)).toEqual(['New'])
  const badge = stage.querySelector<HTMLElement>('.kp-flow-badge')!
  expect(badge.style.getPropertyValue('--kp-flow-width')).toBe('64px')
  expect(badge.style.getPropertyValue('--kp-flow-paint')).toBe('oklch(.646 .222 41.116)')
  expect(badge.querySelector('.kp-flow-badge-square')).not.toBeNull()
  expect(stage.querySelector('.ref-flow-scene')?.getAttribute('aria-hidden')).toBe('true')
  expect(stage.hasAttribute('data-kp-flow-badge-scene')).toBe(true)
  // Actual HappyDOM zero layout is not a successful scene or optical render.
  expect(stage.getBoundingClientRect().width).toBe(0)
  expect(stage.hasAttribute('data-reference-scene-ready')).toBe(false)
  expect(badge.hasAttribute('data-flow-ready')).toBe(false)
})

test('all actual reference specimen families retain independent hover parents, exact labels and low tint width', () => {
  const { node, root } = mount()
  act(() => root.render(<LabReferenceFlowBadgeStudy family="all" theme="light" still />))
  expect(Array.from(node.querySelectorAll<HTMLElement>('[data-reference-family]')).map(n => n.dataset.referenceFamily))
    .toEqual(['new','card','colors','palette','product','dock','inline','tint'])
  const family = (value: string) => node.querySelector('[data-reference-family="' + value + '"]')!
  expect(names(family('card'))).toEqual(['New'])
  expect(names(family('colors'))).toEqual(['Beta', 'Live', 'Pro'])
  expect(family('colors').querySelectorAll('[data-reference-hover]')).toHaveLength(3)
  expect(names(family('palette'))).toEqual(['Open','Sale','Soon','Beta','Pro','New'])
  expect(family('palette').querySelectorAll('[data-reference-hover]')).toHaveLength(6)
  expect(names(family('product'))).toEqual(['Sale'])
  expect(names(family('dock'))).toEqual(['New'])
  expect(names(family('inline'))).toEqual(['Popular'])
  expect(names(family('tint'))).toEqual(['Sold out'])
  expect(family('tint').querySelector<HTMLElement>('.kp-flow-badge')?.style.getPropertyValue('--kp-flow-width')).toBe('96px')
  expect(family('tint').querySelector<HTMLElement>('.kp-flow-badge')?.style.getPropertyValue('--kp-flow-tint')).toBe('35%')
  expect(family('inline').querySelector<HTMLElement>('.kp-flow-badge')?.style.getPropertyValue('--kp-flow-width')).toBe('72px')
  const store = family('dock').querySelector<HTMLButtonElement>('button[aria-label="Store"]')!
  act(() => store.click())
  expect(store.getAttribute('aria-pressed')).toBe('true')
  expect(family('dock').querySelector('button[aria-label="Home"]')?.getAttribute('aria-pressed')).toBe('false')
  expect(node.querySelector('[data-flow-ready]')).toBeNull()
})

test('context denial with authored geometry does not publish a fake scene lease', () => {
  const real = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    if (this.classList.contains('ref-flow-stage') || this.classList.contains('ref-flow-scene')) return new DOMRect(0, 0, 390, 340)
    return real.call(this)
  })
  const get = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const { node, root } = mount()
  act(() => root.render(<LabReferenceFlowBadgeStudy family="new" />))
  const stage = node.querySelector<HTMLElement>('[data-reference-family="new"]')!
  expect(get).toHaveBeenCalled()
  expect(stage.hasAttribute('data-reference-scene-ready')).toBe(false)
  expect(names(stage)).toEqual(['New'])
  expect(stage.querySelector('[data-flow-source="owned-scene"]')).toBeNull()
  const scene = stage.querySelector('canvas')!
  const lost = new Event('contextlost', { cancelable: true })
  act(() => { scene.dispatchEvent(lost) })
  expect(lost.defaultPrevented).toBe(false)
})
