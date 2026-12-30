// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ComponentsParityLab, readFamily } from './ComponentsParityLab'
import { LabSelectDeliveryFixture } from './LabSelectDeliveryFixture'
import { resolveSelectFaceFrost, resolveSelectFaceOptics } from './PrismReferenceSelect'
import { SELECT_OWNED_SCENE } from './PrismPopoverOwnedScene'
import { opticalRasterSize, opticalSamplePlan, resolveOpticalSettings } from './prismOpticalSurfaceMath'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mounted: Array<{ root: Root; host: HTMLElement }> = []
afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
  window.history.replaceState(null, '', '/')
})

it('keeps the pinned stock Select trigger unfrosted and preserves custom materials', () => {
  expect(resolveSelectFaceOptics(true, 'trigger')).toEqual({
    material: 'hybrid', edgeFamily: 'input', profile: 'select-trigger-dark', tint: [0, 0, 0], tintAmount: .6,
  })
  expect(resolveSelectFaceOptics(true, 'menu')).toEqual({
    material: 'frosted', edgeFamily: 'panel', profile: 'smoke-panel-dark', tint: [0, 0, 0], tintAmount: .6,
  })
  expect(resolveSelectFaceOptics(false, 'trigger')).toEqual({ material: 'hybrid' })
  expect(resolveSelectFaceFrost(true, 'trigger', 8)).toBe(0)
  expect(resolveSelectFaceFrost(true, 'menu', 12)).toBe(10.25)
  expect(resolveSelectFaceFrost(false, 'trigger', 8)).toBe(.2)
})

it('routes the dedicated Delivery Select family without changing the existing default family', () => {
  expect(readFamily('?study=component-parity&family=select')).toBe('select')
  expect(readFamily('?study=component-parity&family=slider')).toBe('slider')
  expect(readFamily('?study=component-parity')).toBe('accordion')
})

it('mounts the dedicated Select route while keeping the existing audio Select study separate', async () => {
  window.history.replaceState(null, '', '/prism-controls-lab.html?study=component-parity&family=select')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => root.render(<ComponentsParityLab />))
  expect(host.querySelector('main')?.getAttribute('data-family')).toBe('select')
  expect(host.querySelector('h1')?.textContent).toBe('Delivery Select')
  expect(host.querySelector('[aria-label="Delivery Select specimen"] [role="combobox"]')?.textContent).toContain('Choose a speed')
  expect(document.documentElement.dataset.prismAppearanceChoice).toBe('kinora-default')
  expect(document.documentElement.dataset.materialTier).toBe('full')
  expect(host.querySelector('[data-sample="select-custom"]')).toBeNull()
})

it('starts empty, opens the pinned Delivery choices, refuses Pickup, and commits an enabled choice', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  await act(async () => root.render(<LabSelectDeliveryFixture />))

  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
  expect(trigger.textContent).toContain('Choose a speed')
  expect(trigger.getAttribute('aria-labelledby')).toContain('label')
  expect(host.querySelectorAll('.kp-parity-select-backdrop')).toHaveLength(1)
  expect(host.querySelector('[data-select-parity-study] canvas')).toBeTruthy()

  await act(async () => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  const choices = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')]
  expect(choices.map(choice => choice.textContent?.trim())).toEqual([
    'Standard', 'Express', 'Same day', 'Pickup (closed today)',
  ])
  expect(choices[3]?.disabled).toBe(true)

  await act(async () => choices[3]?.click())
  expect(trigger.textContent).toContain('Choose a speed')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')

  await act(async () => choices[1]?.click())
  expect(trigger.textContent).toContain('Express')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('keeps the stock Select anchor/grid placement while giving its open panel full optical sample support', () => {
  const css = readFileSync('src/components/prism-controls/components-parity-lab.css', 'utf8')
  expect(css).toMatch(/\.kp-parity-select-stage\s*\{[^}]*block-size:28\.75rem/s)
  expect(css).toMatch(/\.kp-parity-select-stage\s*>\s*\.ds-reference-select\s*\{[^}]*translate:0 -38px/s)
  expect((460 - 7 * 40) / 2 + (SELECT_OWNED_SCENE.verticalOffset ?? 0)).toBe((384 - 7 * 40) / 2 + 14)

  const size = opticalRasterSize(256, 172, 1)
  if (!size) throw new Error('Expected a valid Select menu raster size')
  const rootCenter = 460 / 2 - 38
  const triggerCenter = rootCenter + 14
  const panelTop = triggerCenter + 24 + 12
  expect(rootCenter).toBe(192)
  expect(triggerCenter).toBe(206)
  expect(panelTop).toBe(242)
  const panel = { left: 160, top: panelTop, width: 256, height: 172 }
  const settings = resolveOpticalSettings({ material: 'frosted', profile: 'smoke-panel-dark', edgeFamily: 'panel', light: 'dark', frost: 10.25 })
  expect(opticalSamplePlan({ left: 0, top: 0, width: 576, height: 384 }, panel, size, settings)).toBeNull()
  expect(opticalSamplePlan({ left: 0, top: 0, width: 576, height: 456 }, panel, size, settings)).toBeNull()
  const plan = opticalSamplePlan({ left: 0, top: 0, width: 576, height: 460 }, panel, size, settings)
  expect(plan).not.toBeNull()
  expect(plan!.top + plan!.height).toBeGreaterThan(456)
  expect(plan!.top + plan!.height).toBeLessThanOrEqual(458)
})
