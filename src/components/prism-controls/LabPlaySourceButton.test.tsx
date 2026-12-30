// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { LabPlaySourceButton } from './LabPlaySourceButton'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('keeps stock glass on a disabled native Button while retaining reduced-policy and loading fallbacks', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const html = document.documentElement
  html.dataset.materialTier = 'full'
  html.dataset.materialStyle = 'optical'
  html.dataset.mode = 'desktop'
  html.style.setProperty('--material-playbackControls-tier-effective', 'full')
  html.style.setProperty('--material-playbackControls-filter-effective', 'saturate(1.1)')
  html.style.setProperty('--material-playbackControls-opacity-effective', '60')
  html.style.setProperty('--material-playbackControls-blur-effective', '8')
  let mediaChange: ((event: { matches: boolean }) => void) | undefined
  let mediaMatches = false
  let observedQuery = ''
  const onClick = vi.fn()
  const remove = vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    observedQuery = query
    return {
      media: query,
      get matches() { return mediaMatches },
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        mediaChange = listener as unknown as (event: { matches: boolean }) => void
      },
      removeEventListener: () => {},
      dispatchEvent: () => true,
    } as MediaQueryList
  })
  const render = (sourceOptics: boolean, disabled = false, loading = false) => act(() => root.render(
    createElement(LabPlaySourceButton, {
      sourceOptics,
      variant: 'accent',
      size: 'large',
      type: 'submit',
      name: 'play',
      disabled,
      loading,
      onClick,
      'aria-label': 'Play selected programme',
    }, 'Play'),
  ))
  try {
    render(true)
    const button = host.querySelector('button')
    expect(button).not.toBeNull()
    expect(button?.type).toBe('submit')
    expect(button?.name).toBe('play')
    expect(button?.getAttribute('aria-label')).toBe('Play selected programme')
    expect(button?.hasAttribute('data-glass-host')).toBe(true)
    expect(button?.hasAttribute('data-lab-source-play')).toBe(true)
    button?.focus()
    expect(document.activeElement).toBe(button)

    render(true, true)
    expect(host.querySelector('button')?.disabled).toBe(true)
    expect(host.querySelector('button')?.hasAttribute('data-glass-host')).toBe(true)
    act(() => host.querySelector('button')?.click())
    expect(onClick).not.toHaveBeenCalled()

    render(true, false, true)
    expect(host.querySelector('button')?.disabled).toBe(true)
    expect(host.querySelector('button')?.hasAttribute('data-glass-host')).toBe(false)

    render(false)
    expect(host.querySelector('button')?.disabled).toBe(false)
    expect(host.querySelector('button')?.hasAttribute('data-glass-host')).toBe(false)

    render(true)
    expect(host.querySelector('button')?.hasAttribute('data-glass-host')).toBe(true)
    expect(observedQuery).toContain('(forced-colors: active)')
    expect(observedQuery).toContain('(prefers-reduced-motion: reduce)')
    expect(observedQuery).toContain('(prefers-reduced-transparency: reduce)')
    mediaMatches = true
    act(() => mediaChange?.({ matches: true }))
    expect(host.querySelector('button')?.hasAttribute('data-glass-host')).toBe(false)
  } finally {
    act(() => root.unmount())
    host.remove()
    remove.mockRestore()
    delete html.dataset.materialTier
    delete html.dataset.materialStyle
    delete html.dataset.mode
    html.style.removeProperty('--material-playbackControls-tier-effective')
    html.style.removeProperty('--material-playbackControls-filter-effective')
    html.style.removeProperty('--material-playbackControls-opacity-effective')
    html.style.removeProperty('--material-playbackControls-blur-effective')
  }
})

it('uses the pinned clear Button fallback in light, dark, and forced-colors modes', () => {
  const css = readFileSync('src/components/prism-controls/lab.css', 'utf8')
  const glassLayer = readFileSync('src/vendor/liquid-glass-source/glass-layer.tsx', 'utf8')
  expect(css).toMatch(/\.kp-lab-optical-stage\[data-sample="play"\] > \.kp-button\[data-lab-source-play\]\s*\{[^}]*border-color:\s*rgb\(0 0 0 \/ \.1\);[^}]*background:\s*rgb\(255 255 255 \/ \.6\);[^}]*color:\s*#171717/s)
  expect(css).toMatch(/:root\[data-theme="dark"\] \.kp-lab-optical-stage\[data-sample="play"\] > \.kp-button\[data-lab-source-play\]\s*\{[^}]*border-color:\s*rgb\(255 255 255 \/ \.15\);[^}]*background:\s*rgb\(255 255 255 \/ \.1\);[^}]*color:\s*#fff/s)
  expect(css).toContain('backdrop-filter: blur(12px);')
  expect(css).toContain(':root[data-theme="dark"] .kp-lab-optical-stage[data-sample="play"] > .kp-button[data-lab-source-play][data-glass-tone="light"]')
  expect(css).toContain(':root[data-theme="light"] .kp-lab-optical-stage[data-sample="play"] > .kp-button[data-lab-source-play][data-glass-tone="dark"]')
  expect(glassLayer).toContain('[data-glass-host][data-glass-ready]{background:transparent!important;border-color:transparent!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}')
  expect(css).toContain('@media (forced-colors: active)')
  expect(css).toContain('background: ButtonFace !important;')
  expect(css).toContain('color: ButtonText !important;')
  expect(css).toContain('border-color: ButtonText !important;')
})

it('keeps the native source Play target fixed and the dark held label readable', () => {
  const css = readFileSync('src/components/prism-controls/labPlaySourceButton.css', 'utf8')
  expect(css).toMatch(/\.kp-lab-optical-stage\[data-sample="play"\]\[data-play-visual="aligned"\] > \.kp-button\[data-lab-source-play\]:active:not\(:disabled\)\s*\{[^}]*transform:\s*none;/s)
  expect(css).toContain(':root[data-theme="dim"] .kp-lab-optical-stage[data-sample="play"][data-play-visual="aligned"] > .kp-button[data-lab-source-play]:active:not(:disabled) .ds-btn-label')
  expect(css).toContain(':root[data-theme="slate"] .kp-lab-optical-stage[data-sample="play"][data-play-visual="aligned"] > .kp-button[data-lab-source-play]:active:not(:disabled) .ds-btn-label')
  expect(css).toContain('color: #17212f;')
})
