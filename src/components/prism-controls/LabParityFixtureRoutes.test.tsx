// @vitest-environment happy-dom
import { act } from 'react'
import { readFileSync } from 'node:fs'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { LabParityFixtureRoutes } from './LabParityFixtureRoutes'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mounted: Array<{ host: HTMLElement; root: Root }> = []
const previousRootAttributes = new Map(Array.from(document.documentElement.attributes, item => [item.name, item.value]))
function mount(search: string) {
  window.history.replaceState(null, '', `/prism-controls-lab.html?study=component-parity&${search}`)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ host, root })
  act(() => root.render(<LabParityFixtureRoutes />))
  return host
}
afterEach(() => {
  for (const { host, root } of mounted.splice(0)) { act(() => root.unmount()); host.remove() }
  for (const attr of Array.from(document.documentElement.attributes)) if (!previousRootAttributes.has(attr.name)) document.documentElement.removeAttribute(attr.name)
  for (const [name, value] of previousRootAttributes) document.documentElement.setAttribute(name, value)
  window.history.replaceState(null, '', '/')
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('mounts the real Rename Board Dialog route with its stock title, editable value and actions', async () => {
  const host = mount('family=dialog')
  const trigger = host.querySelector<HTMLButtonElement>('.kp-reference-dialog-trigger')!
  expect(host.querySelector('[data-parity-route="rename-board"]')).toBeTruthy()
  await act(async () => trigger.click())
  const dialog = host.querySelector<HTMLDialogElement>('dialog')!
  expect(dialog.open).toBe(true)
  expect(dialog.querySelector('h2')?.textContent).toBe('Rename Board')
  expect(dialog.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('Spring launch')
  expect([...dialog.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['Cancel', 'Save'])
})

it('mounts the real neutral Popover route open with the pinned prompt and three choices', () => {
  const host = mount('family=popover&state=open')
  const popover = host.querySelector<HTMLElement>('[role="dialog"]')!
  expect(popover.querySelector('h2')?.textContent).toBe('Remind me')
  expect([...popover.querySelectorAll('.kp-popover-action')].map(item => item.textContent?.trim())).toEqual([
    'In an hour', 'Tonight at 8', 'Tomorrow morning',
  ])
  expect(host.querySelector('[data-popover-parity-study] canvas')).toBeTruthy()
})

it('mounts the Select route with its visible source canvas and pinned Delivery options', async () => {
  const host = mount('family=select')
  expect(host.querySelector('[data-parity-family="select"] [data-select-parity-study] canvas')).toBeTruthy()
  const css = readFileSync('src/components/prism-controls/components-parity-lab.css', 'utf8')
  expect(css).toContain("font-family:SelectParityGeist")
  expect(css).toContain("url('/parity-fonts/geist-latin-variable.woff2')")
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
  expect(document.documentElement.dataset.prismAppearanceChoice).toBe('kinora-default')
  await act(async () => trigger.click())
  expect([...host.querySelectorAll('[role="option"]')].map(option => option.textContent?.trim())).toEqual([
    'Standard', 'Express', 'Same day', 'Pickup (closed today)',
  ])
})

it('mounts the stock Button fixture in the requested theme without saved-preference writes', () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
  const host = mount('family=button&theme=light')
  const route = host.querySelector<HTMLElement>('[data-parity-family="button"][data-parity-specimen="glass-button-props"]')!
  const button = host.querySelector<HTMLButtonElement>('[data-parity-control="button"]')!
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(route.dataset.parityState).toBe('rest')
  expect(button.textContent?.trim()).toBe('Clear')
  expect(button.disabled).toBe(false)
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(storageWrite).not.toHaveBeenCalled()
})

it('mounts the actual first-party Slide control as a distinct pinned-demo comparison specimen', () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
  const host = mount('family=button&specimen=glass-slide-to-confirm-compact&theme=light')
  const route = host.querySelector<HTMLElement>('[data-parity-component-family="slide-to-confirm"]')!
  const control = host.querySelector<HTMLButtonElement>('.kitTrack > .kitHandle')!
  expect(route.dataset.parityFamily).toBe('button')
  expect(route.dataset.paritySpecimen).toBe('glass-slide-to-confirm-compact')
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(route.dataset.parityQualification).toBe('first-party-interactive-candidate')
  expect(control.getAttribute('aria-label')).toBe('Send')
  expect(control.disabled).toBe(false)
  expect(host.querySelector('.kp-slide-reference')).toBeNull()
  expect(host.querySelector('input[type="range"]')).toBeNull()
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(storageWrite).not.toHaveBeenCalled()
})

it('mounts the dedicated Search fixture in its route-selected theme without saved-preference writes', () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
  const host = mount('family=search&theme=light')
  expect(host.querySelector('[data-parity-family="search"][data-parity-specimen="glass-search-basic"]')).toBeTruthy()
  expect(host.querySelector('[role="search"][aria-label="Search"]')).toBeTruthy()
  expect(host.textContent).not.toContain('Night listening list')
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(storageWrite).not.toHaveBeenCalled()
})

it('mounts checked and unchecked native Checkbox states from the exact route', () => {
  const checked = mount('family=checkbox&state=checked')
  const checkedRoute = checked.querySelector<HTMLElement>('[data-parity-family="checkbox"]')!
  const remember = checked.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  expect(checkedRoute.dataset.paritySpecimen).toBe('checkbox')
  expect(checkedRoute.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(checkedRoute.dataset.parityState).toBe('checked')
  expect(remember.checked).toBe(true)
  expect(remember.disabled).toBe(false)
  expect(remember.labels?.[0]?.textContent).toContain('Remember this device')

  const unchecked = mount('family=checkbox&state=unchecked')
  expect(unchecked.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false)
  expect([...unchecked.querySelectorAll('label')].some(label => label.textContent?.trim() === 'Circle')).toBe(true)
})

it('mounts the source value and range geometry for the Slider route', () => {
  const host = mount('family=slider&state=40')
  const route = host.querySelector<HTMLElement>('[data-parity-family="slider"]')!
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!
  expect(route.dataset.paritySpecimen).toBe('range-slider-basic')
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(route.dataset.parityState).toBe('40')
  expect(slider.value).toBe('40')
  expect(slider.min).toBe('0')
  expect(slider.max).toBe('100')
  expect(slider.step).toBe('1')
  expect([...host.querySelectorAll('label')].some(label => label.textContent?.includes('Brightness'))).toBe(true)
})

it('keeps the requested Select value settled and visible before opening the menu', () => {
  const host = mount('family=select&state=express')
  const route = host.querySelector<HTMLElement>('[data-parity-family="select"]')!
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
  expect(route.dataset.parityState).toBe('express')
  expect(host.querySelector('[data-parity-selected-value="express"]')).toBeTruthy()
  expect(trigger.textContent).toContain('Express')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('sets the dedicated Select fixture theme from its exact stock-capture route without touching saved preferences', () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
  const host = mount('family=select&theme=light&state=express')
  const route = host.querySelector<HTMLElement>('[data-parity-family="select"]')!
  const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
  expect(route.dataset.parityState).toBe('express')
  expect(trigger.textContent).toContain('Express')
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(storageWrite).not.toHaveBeenCalled()
})

it('mounts a stable visible Toast Types capture state on the bottom/end stack', () => {
  const host = mount('family=toast&state=success')
  expect(host.querySelector('[data-parity-route="toast-types"]')).toBeTruthy()
  expect(host.querySelector('.ds-toast-stack')?.getAttribute('data-toast-placement')).toBe('bottom-end')
  expect(host.querySelector('.ds-toast')?.textContent).toContain('Changes saved')
})

it('mounts the pinned Toast Basic demo and cycles its exact notices at the top/end slot', async () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
  const nativeNotification = vi.fn()
  Object.defineProperty(nativeNotification, 'permission', { value: 'granted' })
  vi.stubGlobal('Notification', nativeNotification)
  const host = mount('family=toast&specimen=glass-toast-basic')
  const route = host.querySelector<HTMLElement>('[data-parity-specimen="glass-toast-basic"]')!
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(host.querySelectorAll('.kp-toast-basic-grid > .kp-toast-basic-cell')).toHaveLength(91)
  expect(host.querySelector('.ds-toast-stack')?.getAttribute('data-toast-placement')).toBe('top-end')
  const notify = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Notify')!
  const icon = notify.querySelector<SVGSVGElement>('svg[data-stock-icon="Notification01Icon"]')!
  expect(icon.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(icon.getAttribute('width')).toBe('18')
  expect(icon.getAttribute('height')).toBe('18')
  expect(icon.getAttribute('fill')).toBe('none')
  expect(icon.getAttribute('aria-hidden')).toBe('true')
  expect(icon.getAttribute('focusable')).toBe('false')
  expect([...icon.querySelectorAll('path')].map(path => path.getAttribute('d'))).toEqual([
    'M15.5 18C15.5 19.933 13.933 21.5 12 21.5C10.067 21.5 8.5 19.933 8.5 18',
    'M19.2311 18H4.76887C3.79195 18 3 17.208 3 16.2311C3 15.762 3.18636 15.3121 3.51809 14.9803L4.12132 14.3771C4.68393 13.8145 5 13.0514 5 12.2558V9.5C5 5.63401 8.13401 2.5 12 2.5C15.866 2.5 19 5.634 19 9.5V12.2558C19 13.0514 19.3161 13.8145 19.8787 14.3771L20.4819 14.9803C20.8136 15.3121 21 15.762 21 16.2311C21 17.208 20.208 18 19.2311 18Z',
  ])
  for (const path of icon.querySelectorAll('path')) {
    expect(path.getAttribute('stroke')).toBe('currentColor')
    expect(path.getAttribute('stroke-width')).toBe('1.5')
    expect(path.getAttribute('stroke-linecap')).toBe('round')
    expect(path.getAttribute('stroke-linejoin')).toBe('round')
  }
  expect(storageWrite).not.toHaveBeenCalledWith('kinora.notifications.v1', expect.anything())
  const expected = [
    ['Event created', 'Friday, June 12 at 10:00', 'Undo'],
    ['Message sent', 'To the whole design team', 'Undo'],
    ['Hollis joined the board', 'They can edit the launch plan', 'Open'],
    ['Invoice sent', 'Inès Moreau · $240.00', 'View'],
  ]
  for (const [index, [title, description, action]] of expected.entries()) {
    await act(async () => notify.click())
    const toast = [...host.querySelectorAll<HTMLElement>('.ds-toast')].at(-1)!
    expect(route.dataset.toastStockIndex).toBe(String(index))
    expect(toast.querySelector('.ds-toast-title')?.textContent).toBe(title)
    expect(toast.querySelector('.ds-toast-msg')?.textContent).toBe(description)
    const actionButton = toast.querySelector<HTMLButtonElement>('.ds-toast-action-btn')!
    expect(actionButton.textContent?.trim()).toBe(action)
    // The pinned demo has a label-only action. The first-party host dismisses
    // on action, but it must not run the product's real Undo behavior.
    if (index === 0) {
      await act(async () => actionButton.click())
      expect([...host.querySelectorAll('.ds-toast')].some(item => item.querySelector('.ds-toast-title')?.textContent === title)).toBe(false)
    }
  }
  expect(storageWrite).not.toHaveBeenCalledWith('kinora.notifications.v1', expect.anything())
  expect(nativeNotification).not.toHaveBeenCalled()
})

it('mounts both pinned Carousel demo routes with default page 2 and a real next page state', async () => {
  const horizontal = mount('family=carousel&orientation=horizontal&state=default')
  const horizontalRoute = horizontal.querySelector<HTMLElement>('[data-parity-family="carousel"]')!
  expect(horizontalRoute.dataset.paritySpecimen).toBe('glass-carousel-basic')
  expect(horizontalRoute.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(horizontal.querySelector('[data-reference-stage]')?.getAttribute('data-stock-fixture')).toBe('horizontal')
  expect(horizontal.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe('2 of 7')
  expect(horizontal.querySelector('[aria-label="Carousel controls"] .kp-carousel-arrow')).toBeNull()
  const third = horizontal.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Slide 3"]')!
  await act(async () => third.click())
  expect(horizontal.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe('3 of 7')
  expect(horizontal.querySelector('[role="tab"][aria-label="Slide 3"]')?.getAttribute('aria-selected')).toBe('true')

  const verticalDefault = mount('family=carousel&orientation=vertical&state=default')
  expect(verticalDefault.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe('2 of 7')
  const nextArrow = verticalDefault.querySelector<HTMLButtonElement>('[aria-label="Slide navigation"] [aria-label="Next slide"]')!
  await act(async () => nextArrow.click())
  expect(verticalDefault.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe('3 of 7')

  const vertical = mount('family=carousel&orientation=vertical&state=next')
  const verticalRoute = vertical.querySelector<HTMLElement>('[data-parity-family="carousel"]')!
  expect(verticalRoute.dataset.paritySpecimen).toBe('glass-carousel-vertical')
  expect(verticalRoute.dataset.parityState).toBe('next')
  expect(vertical.querySelector('[data-reference-stage]')?.getAttribute('data-orientation')).toBe('vertical')
  expect(vertical.querySelector('[role="tablist"]')?.getAttribute('aria-orientation')).toBe('vertical')
  expect(vertical.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')).toBe('3 of 7')
  expect(vertical.querySelector('[aria-label="Slide navigation"] [aria-label="Next slide"]')).toBeTruthy()
})

it('mounts the pinned Date Reel through a separately named comparison route with real controls', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 1, 13, 17, 0, 0))
  const host = mount('family=date-reel&specimen=glass-date-reel-basic&theme=dark&tier=full')
  const route = host.querySelector<HTMLElement>('[data-parity-family="date-reel"]')!
  const fixture = host.querySelector<HTMLElement>('[data-sample="date-reel-stock"]')!
  const minute = fixture.querySelector<HTMLElement>('[role="spinbutton"][data-field="minute"]')!
  expect(route.dataset.paritySpecimen).toBe('glass-date-reel-basic')
  expect(route.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(route.dataset.parityQualification).toBe('source-operator-candidate')
  expect(route.hasAttribute('data-optical-ready')).toBe(false)
  expect(fixture.querySelector<HTMLInputElement>('input[type="hidden"]')?.value).toBe('2026-06-02T09:00')
  const buttonText = [...fixture.querySelectorAll('button')].map(button => button.textContent?.trim() ?? '')
  expect(buttonText).toHaveLength(3)
  expect(buttonText[0]).toContain('In an hour')
  expect(buttonText[1]).toContain('Tomorrow, 9:00')
  expect(buttonText[2]).toContain('Monday, 9:00')
  const shortcutButtons = [...fixture.querySelectorAll<HTMLButtonElement>('.kp-date-reel-stock-actions button')]
  expect(shortcutButtons.map(button => [button.dataset.referenceMaterial, button.dataset.candidateMaterial])).toEqual([
    ['tinted', 'clear-tint-approximation'],
    ['liquid', 'clear-surface-candidate'],
    ['tinted', 'clear-tint-approximation'],
  ])

  await act(async () => minute.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  expect(route.dataset.parityState).toBe('2026-06-02T09:05')
  expect(route.dataset.parityActions).toBe('1')

  await act(async () => minute.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true })))
  expect(route.dataset.parityState).toBe('2026-06-02T09:10')
  expect(route.dataset.parityActions).toBe('2')

  const shortcut = fixture.querySelectorAll<HTMLButtonElement>('button')[0]!
  await act(async () => shortcut.click())
  expect(route.dataset.parityState).toBe('2026-06-01T14:00')
  expect(route.dataset.parityActions).toBe('3')
  vi.useRealTimers()
})

it('mounts the two pinned Card exports through the DEV route with source and license provenance', () => {
  const basic = mount('family=card')
  const basicMain = basic.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(basicMain.dataset.paritySpecimen).toBe('glass-card-basic')
  expect(basicMain.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(basicMain.dataset.parityArtSource).toBe('pinned-mit-demo-source')
  expect(basic.querySelectorAll('[data-card-role]')).toHaveLength(2)

  const widgets = mount('family=card&specimen=glass-card-widgets')
  const widgetMain = widgets.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(widgetMain.dataset.paritySpecimen).toBe('glass-card-widgets')
  expect(widgetMain.dataset.parityArtSource).toBe('pinned-mit-demo-source')
  expect([...widgets.querySelectorAll('[data-card-role]')].map(node => node.getAttribute('data-card-role')))
    .toEqual(['activity', 'batteries', 'now-playing'])
  expect([...widgets.querySelectorAll('[data-card-widget-icon]')].map(icon => icon.getAttribute('data-card-widget-icon')))
    .toEqual(['flame', 'smartphone', 'headphones', 'smartwatch'])
  expect(readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')).toContain('Card comparison specimen glyphs')
  expect(readFileSync('src/vendor/liquid-glass-source/LICENSE.upstream', 'utf8')).toContain('MIT License')
})

it('keeps the Select comparison stage and owned canvas responsive instead of shrink-wrapping the fixture', () => {
  const host = mount('family=select')
  expect(host.querySelector('.kp-parity-select-stage')).toBeTruthy()
  const css = readFileSync('src/components/prism-controls/components-parity-lab.css', 'utf8')
  expect(css).toMatch(/\.kp-select-parity-route\s*\{[^}]*justify-items:\s*stretch/s)
  expect(css).toMatch(/\.kp-parity-select-delivery\s*\{[^}]*inline-size:\s*100%/s)
  expect(css).toMatch(/\.kp-parity-select-stage\s*\{[^}]*inline-size:\s*100%;[^}]*max-inline-size:\s*36rem/s)
  expect(css).toMatch(/\.kp-parity-select-backdrop\s*\{[^}]*inline-size:\s*100%;[^}]*block-size:\s*100%/s)
  // Select collision placement is independently measured in the browser; this
  // route-size repair intentionally leaves the existing 12px trigger gap alone.
  expect(readFileSync('src/components/design-system/DropdownSelectReference.css', 'utf8')).toMatch(/top:\s*calc\(100% \+ 12px\)/)
})
