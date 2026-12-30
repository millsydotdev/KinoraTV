// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { cardMarqueeOffset, cardParityScenePattern, cardWallpaperVector, glassCardBatteryColour, glassCardBatteryLevels, glassCardMarqueeRows, LabParityBenchmark } from './LabParityBenchmark'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<{ root: Root; host: HTMLElement }> = []
afterEach(() => {
  for (const { root, host } of roots.splice(0)) { act(() => root.unmount()); host.remove() }
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function mount(url: string) {
  window.history.replaceState(null, '', url)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  act(() => root.render(<LabParityBenchmark />))
  return host
}

it('renders the source-backed glass-card-basic specimen with noninteractive source content', () => {
  const host = mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-basic')
  const main = host.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(main.dataset.paritySpecimen).toBe('glass-card-basic')
  expect(main.dataset.parityQualification).toBe('live-owned-scene-candidate')
  expect(host.querySelector('[data-card-role="weather"]')?.textContent).toContain('Istanbul')
  expect(host.querySelector('[data-card-role="weather"]')?.textContent).toContain('16°')
  expect(host.querySelector('[data-card-role="weather"]')?.textContent).toContain('Cloudy')
  expect(host.querySelector('[data-card-role="weather"]')?.textContent).toContain('H:19° L:15°')
  const navigation=host.querySelector<SVGSVGElement>('.kp-parity-navigation-icon')!
  expect(navigation.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(navigation.getAttribute('width')).toBe('10')
  expect(navigation.getAttribute('height')).toBe('10')
  expect(navigation.classList.contains('fill-current')).toBe(true)
  expect(navigation.querySelector('path')?.getAttribute('d')).toBe('M15.8353 4.29256L8.34527 7.32048C4.79302 8.75652 3.0169 9.47453 3.00021 10.459C2.99809 10.5846 3.01186 10.7098 3.04121 10.8319C3.2714 11.7893 5.16111 12.1042 8.94051 12.7341C9.85191 12.886 10.3076 12.962 10.6276 13.2454C10.6725 13.2852 10.715 13.3277 10.7548 13.3726C11.0382 13.6925 11.1141 14.1482 11.266 15.0597C11.8959 18.8389 12.2109 20.7286 13.1682 20.9588C13.2902 20.9881 13.4156 21.0019 13.5411 20.9998C14.5256 20.9831 15.2435 19.207 16.6795 15.6549L19.7074 8.16477C20.8293 5.38967 21.3902 4.00211 20.6941 3.30595C19.9979 2.60978 18.6104 3.17071 15.8353 4.29256Z')
  const cloud=host.querySelector<SVGSVGElement>('.kp-parity-cloud-icon')!
  expect(cloud.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(cloud.getAttribute('width')).toBe('16')
  expect(cloud.getAttribute('height')).toBe('16')
  expect(cloud.classList.contains('fill-current')).toBe(true)
  expect(cloud.querySelector('path')?.getAttribute('d')).toBe('M17.4776 10.0001C17.485 10 17.4925 10 17.5 10C19.9853 10 22 12.0147 22 14.5C22 16.9853 19.9853 19 17.5 19H7C4.23858 19 2 16.7614 2 14C2 11.4003 3.98398 9.26407 6.52042 9.0227M17.4776 10.0001C17.4924 9.83536 17.5 9.66856 17.5 9.5C17.5 6.46243 15.0376 4 12 4C9.12324 4 6.76233 6.20862 6.52042 9.0227M17.4776 10.0001C17.3753 11.1345 16.9286 12.1696 16.2428 13M6.52042 9.0227C6.67826 9.00768 6.83823 9 7 9C8.12582 9 9.16474 9.37209 10.0005 10')
  expect(host.querySelector('[data-card-role="events"]')?.textContent).toContain('Design review')
  expect(host.querySelector('[data-card-role="events"]')?.textContent).toContain('Team standup')
  expect(host.querySelector('[data-card-role="events"]')?.textContent).toContain(new Date().getDate().toString())
  expect(host.querySelector('.kp-parity-owned-backdrop')?.getAttribute('aria-hidden')).toBe('true')
  expect(host.querySelector('.kp-parity-specimen')?.querySelectorAll('button,a,input,[tabindex]').length).toBe(0)
  expect(host.querySelectorAll('[data-card-role]').length).toBe(2)
})

it('pins source geometry, marquee timing, responsive cutoff, and reduced-motion handling in the fixture stylesheet', () => {
  mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-basic')
  const css = readFileSync('src/card-parity-benchmark.css', 'utf8')
  expect(css).toMatch(/data-parity-specimen="glass-card-basic"/)
  expect(css).toContain('176px')
  expect(css).toContain('256px')
  expect(css).toContain('28px')
  expect(css).toMatch(/kp-parity-glass-card-weather\s*\{[^}]*inline-size:\s*176px;[^}]*block-size:\s*176px/s)
  expect(css).toMatch(/kp-parity-glass-card-events\s*\{[^}]*inline-size:\s*256px;[^}]*block-size:\s*176px/s)
  expect(css).toMatch(/gap:\s*20px/)
  expect(css).toMatch(/padding-block:\s*56px/)
  expect(css).toContain('452px')
  expect(css).toContain('container-type: inline-size')
  expect(css).toContain('@container (min-width: 452px)')
  expect(glassCardMarqueeRows).toEqual([{ shift: 0, seconds: 40, reverse: false }, { shift: 3, seconds: 48, reverse: true }])
  expect(cardMarqueeOffset(0, 40, false)).toBe(0)
  expect(cardMarqueeOffset(10_000, 40, false)).toBe(162)
  expect(cardMarqueeOffset(12_000, 48, true)).toBe(486)
  expect(css).toContain('prefers-reduced-motion: reduce')
})

it('schedules the owned card marquee normally and stops requesting frames under reduced motion', () => {
  let reduce = false
  const requestFrame = vi.fn(() => 1)
  vi.stubGlobal('requestAnimationFrame', requestFrame)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D)
  const host = mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-basic')
  expect(requestFrame).toHaveBeenCalled()
  const entry = roots.pop()!
  act(() => entry.root.unmount())
  host.remove()
  requestFrame.mockClear()
  reduce = true
  mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-basic')
  expect(requestFrame).not.toHaveBeenCalled()
})

it('renders the source-backed battery widget with three readable state values and noninteractive bars', () => {
  const host = mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-batteries')
  const main = host.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(main.dataset.paritySpecimen).toBe('glass-card-batteries')
  const card = host.querySelector<HTMLElement>('[data-card-role="batteries"]')!
  expect(card.textContent).toContain('Phone')
  expect(card.textContent).toContain('82%')
  expect(card.textContent).toContain('Earbuds')
  expect(card.textContent).toContain('64%')
  expect(card.textContent).toContain('Watch')
  expect(card.textContent).toContain('18%')
  expect(card.querySelectorAll('[data-battery-level]').length).toBe(3)
  expect(card.querySelectorAll('[data-battery-track][aria-hidden="true"]').length).toBe(3)
  expect([...card.querySelectorAll('[data-battery-level]')].map(node => node.textContent)).toEqual(['82%', '64%', '18%'])
  expect(card.querySelectorAll('button,a,input,[tabindex]').length).toBe(0)
  expect(host.querySelector('.kp-parity-owned-backdrop')?.getAttribute('aria-hidden')).toBe('true')
  expect(glassCardBatteryLevels.map(({ name, level }) => [name, level])).toEqual([['Phone', 82], ['Earbuds', 64], ['Watch', 18]])
  expect(glassCardBatteryColour(20)).toBe('#ff375f')
  expect(glassCardBatteryColour(21)).toBe('#30d158')
  const css = readFileSync('src/card-parity-benchmark.css', 'utf8')
  expect(css).toMatch(/data-parity-specimen="glass-card-batteries"[^}]*kp-parity-glass-card-batteries/)
  expect(css).toMatch(/kp-parity-card-battery-stage\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*12px;[^}]*inline-size:\s*min\(100%,\s*316px\)/s)
  expect(css).toMatch(/kp-parity-glass-card-batteries\s*\{[^}]*inline-size:\s*100%;[^}]*aspect-ratio:\s*1;[^}]*padding:\s*12px;[^}]*border-radius:\s*28px/s)
  expect(css).toMatch(/@media \(min-width:\s*640px\)[\s\S]*kp-parity-card-battery-stage\s*\{[^}]*max-inline-size:\s*372px;[^}]*gap:\s*20px/)
  expect(css).toMatch(/@media \(min-width:\s*640px\)[\s\S]*kp-parity-glass-card-batteries\s*\{[^}]*padding:\s*16px/)
  expect(css).toMatch(/kp-parity-battery-track\s*\{[^}]*block-size:\s*4px;[^}]*margin-block-start:\s*6px/s)
})

it('renders source-backed Activity and Now Playing widget states with accessible values', () => {
  expect(cardParityScenePattern(false, false, true)).toBe('card-batteries')
  expect(cardParityScenePattern(false, false, false, 'stripes')).toBe('stripes')
  expect(cardWallpaperVector(100, 100).endX).toBeGreaterThan(cardWallpaperVector(100, 100).startX)
  expect(cardWallpaperVector(100, 100).endY).toBeGreaterThan(cardWallpaperVector(100, 100).startY)
  const projected = cardWallpaperVector(240, 120, 155)
  expect((projected.startX + projected.endX) / 2).toBe(120)
  expect((projected.startY + projected.endY) / 2).toBe(60)
  expect((projected.endY - projected.startY) / (projected.endX - projected.startX)).toBeCloseTo(-Math.cos(155 * Math.PI / 180) / Math.sin(155 * Math.PI / 180))
  const host = mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-widgets')
  const main = host.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(main.dataset.paritySpecimen).toBe('glass-card-widgets')
  const activity = host.querySelector<HTMLElement>('[data-card-role="activity"]')!
  expect(activity.textContent).toContain('420')
  expect(activity.textContent).toContain('/600')
  expect(activity.textContent).toContain('Move · kcal')
  expect(activity.querySelector('[data-activity-ring]')?.getAttribute('aria-label')).toBe('Activity 420 of 600 kcal')
  const track = host.querySelector<HTMLElement>('[data-card-role="now-playing"]')!
  expect(track.textContent).toContain('Slow Liquid')
  expect(track.textContent).toContain('Glasswork')
  expect(track.textContent).toContain('1:12')
  expect(track.textContent).toContain('-2:04')
  expect(track.querySelector('[data-track-progress]')?.getAttribute('aria-label')).toBe('Track progress 38%')
  expect(track.querySelectorAll('button,a,input,[tabindex]').length).toBe(0)
  const css = readFileSync('src/card-parity-benchmark.css', 'utf8')
  expect(css).toMatch(/kp-parity-activity-ring\s*\{[^}]*inline-size:\s*48px;[^}]*block-size:\s*48px/s)
  expect(css).toMatch(/@media \(min-width:\s*640px\)[\s\S]*kp-parity-activity-ring\s*\{[^}]*inline-size:\s*72px;[^}]*block-size:\s*72px/s)
  expect(css).toMatch(/kp-parity-track-progress span\s*\{[^}]*inline-size:\s*38%;[^}]*block-size:\s*100%/s)
  expect(css).toMatch(/kp-parity-activity-label\s*\{[^}]*letter-spacing:\s*\.025em/s)
  expect(css).toMatch(/kp-parity-track-eyebrow\s*\{[^}]*letter-spacing:\s*\.025em/s)
  expect(css).toMatch(/kp-parity-card-widgets-stage\s*\{[^}]*inline-size:\s*min\(100%,\s*316px\)/s)
  expect(css).toMatch(/@media \(min-width:\s*640px\)[\s\S]*kp-parity-card-widgets-stage\s*\{[^}]*inline-size:\s*min\(100%,\s*372px\);[^}]*gap:\s*20px/s)
  expect(css).toMatch(/kp-parity-widget-now-playing\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*row;[^}]*grid-column:\s*1\s*\/\s*-1;/s)
  expect(css).toMatch(/kp-parity-widget-now-playing\s*>\s*\.ds-card-body\s*\{[^}]*display:\s*flex;[^}]*flex:\s*1;[^}]*flex-direction:\s*row;[^}]*align-items:\s*center;[^}]*gap:\s*inherit/s)
})

it('renders the licensed Card widget glyph identities, geometry, and accessible fixture content', () => {
  const host = mount('/prism-controls-lab.html?study=component-parity&family=card&specimen=glass-card-widgets')
  const icons = [...host.querySelectorAll<SVGSVGElement>('[data-card-widget-icon]')]
  expect(icons.map(icon => icon.dataset.cardWidgetIcon)).toEqual(['flame', 'smartphone', 'headphones', 'smartwatch'])
  expect(icons.map(icon => [icon.getAttribute('viewBox'), icon.getAttribute('width'), icon.getAttribute('height')])).toEqual([
    ['0 0 24 24', '16', '16'], ['0 0 24 24', '14', '14'], ['0 0 24 24', '14', '14'], ['0 0 24 24', '14', '14'],
  ])
  expect(icons.map(icon => icon.querySelectorAll('path,circle').length)).toEqual([2, 2, 3, 3])
  expect(icons[0]?.getAttribute('fill')).toBe('currentColor')
  expect(icons[0]?.getAttribute('stroke-width')).toBe('1.5')
  expect(icons[1]?.getAttribute('fill')).toBe('none')
  expect(icons[1]?.querySelector('path')?.getAttribute('d')).toContain('13.4929 2.00049')
  expect(icons[2]?.querySelector('path')?.getAttribute('d')).toContain('20.0849 17')
  expect(icons[3]?.querySelector('circle')?.getAttribute('r')).toBe('6')
  expect(icons[0]?.querySelector('path')?.getAttribute('d')).toContain('M12 21.25')
  expect(icons[3]?.querySelector('path')?.getAttribute('d')).toContain('M8 7.5')
  expect(host.querySelector('[data-card-role="activity"]')?.textContent).toContain('420')
  expect(host.querySelector('[data-card-role="now-playing"]')?.textContent).toContain('Slow Liquid')
  const css = readFileSync('src/card-parity-benchmark.css', 'utf8')
  expect(css).toMatch(/kp-parity-activity-flame\s*\{[^}]*inline-size:\s*16px;[^}]*block-size:\s*16px/s)
  expect(css).toMatch(/kp-parity-activity-flame\s*\{[^}]*color:\s*#ff375f/s)
  expect(css).toMatch(/@media \(min-width:\s*640px\)[\s\S]*kp-parity-activity-flame\s*\{[^}]*inline-size:\s*20px;[^}]*block-size:\s*20px/s)
})

it('mounts the pinned Button material row over a plain site-surface scene', async () => {
  const host = mount('/prism-controls-lab.html?study=component-parity&family=button&specimen=glass-button-props')
  const main = host.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  expect(main.dataset.paritySpecimen).toBe('glass-button-props')
  expect(main.dataset.parityReference).toBe('38ed8b9b2792e80cc6878230f395318a9c1d4d61')
  expect(main.dataset.parityArtSource).toBe('pinned-demo-specification')
  expect(main.dataset.parityQualification).toBe('live-owned-scene-candidate')
  expect(host.querySelector('.kp-parity-owned-backdrop')).toBeTruthy()
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('.kp-parity-button-props [data-parity-button]')]
  expect(buttons.map(button => [button.dataset.parityButton, button.textContent?.trim()])).toEqual([
    ['clear', 'Clear'], ['save', 'Save'], ['delete', 'Delete'], ['share', 'Share'],
  ])
  expect(buttons.map(button => button.disabled)).toEqual([false, false, false, false])
  expect(buttons[0]?.tabIndex).toBe(0)
  expect(document.activeElement?.closest('.kp-parity-button-props')).toBeNull()
  expect(buttons.map(button => button.getAttribute('type'))).toEqual(['button', 'button', 'button', 'button'])
  expect(buttons[1]?.style.backgroundColor).toBe('#155dfc')
  expect(buttons[2]?.style.backgroundColor).toBe('#e11d48')
  expect(buttons[3]?.style.backgroundColor).toBe('#fff')
  const css = readFileSync('src/components/prism-controls/components-parity-lab.css', 'utf8')
  expect(css).toMatch(/\.kp-parity-button-props \.kp-button\.ds-btn-large\s*\{[^}]*block-size:48px;[^}]*min-block-size:48px;[^}]*padding-inline:24px;[^}]*gap:8px;[^}]*font-size:15px;[^}]*font-weight:600/s)
  expect(css).toContain('outline:2px solid #3291ff;outline-offset:2px')
  expect(css).toContain("font-family:'Geist Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace")
  expect(css).toContain(".kp-parity-button-props .kp-button:disabled,.kp-parity-button-props .kp-button[aria-disabled='true'] {opacity:.4}")
  expect(css).toContain('@media (forced-colors:active)')
  expect(css).toContain('outline-color:Highlight')
  expect(css).toContain("background:rgb(255 255 255 / .1)")
  expect(css).toContain("background:rgb(255 255 255 / .6)")
  await act(async () => buttons[1]?.click())
  expect(main.dataset.parityActions).toBe('1')
})

it('keeps the stable disabled Button row native and prevents actions', () => {
  const host = mount('/prism-controls-lab.html?study=component-parity&family=button&specimen=glass-button-props&state=disabled')
  const main = host.querySelector<HTMLElement>('[data-card-parity-benchmark]')!
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('.kp-parity-button-props [data-parity-button]')]
  expect(main.dataset.parityState).toBe('disabled')
  expect(buttons).toHaveLength(4)
  expect(buttons.every(button => button.disabled)).toBe(true)
  buttons[0]?.click()
  expect(main.dataset.parityActions).toBe('0')
})
