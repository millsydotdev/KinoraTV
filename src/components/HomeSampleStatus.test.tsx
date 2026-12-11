// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeSampleStatus } from './HomeSampleStatus'

vi.mock('../vendor/liquid-glass/glass-badge', () => ({
  GlassBadge: ({ className }: { className: string }) => <span aria-hidden="true" className={className} />,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const html = document.documentElement
const keys = ['materialTier', 'materialStyle', 'mode', 'motion', 'transparency']

afterEach(() => {
  for (const key of keys) delete html.dataset[key]
  vi.unstubAllGlobals()
})

describe('Home sample status', () => {
  it('keeps one real status label while mounting and removing its decorative optic', async () => {
    Object.assign(html.dataset, { materialTier: 'full', materialStyle: 'optical', mode: 'desktop' })
    let matches = false
    let listener: (() => void) | undefined
    vi.stubGlobal('matchMedia', () => ({
      get matches() { return matches },
      addEventListener: (_name: string, callback: () => void) => { listener = callback },
      removeEventListener: (_name: string, callback: () => void) => { if (listener === callback) listener = undefined },
    }))
    vi.stubGlobal('IntersectionObserver', class {})
    vi.stubGlobal('ResizeObserver', class {})
    const host = document.createElement('div')
    const root = createRoot(host)
    const label = () => host.querySelector('.home-sample-label')
    const optic = () => host.querySelector('.home-sample-optic')
    try {
      await act(async () => root.render(<HomeSampleStatus />))
      await vi.waitFor(() => expect(optic()?.getAttribute('aria-hidden')).toBe('true'))
      expect(label()?.textContent).toBe('Sample titles and schedules')
      expect(host.querySelector('small')?.textContent).toBe('Sample titles and schedules')

      await act(async () => { matches = true; listener?.() })
      expect(optic()).toBeNull()
      expect(label()?.textContent).toBe('Sample titles and schedules')

      await act(async () => { html.dataset.mode = 'tv'; matches = false; listener?.() })
      expect(optic()).toBeNull()
      expect(label()?.textContent).toBe('Sample titles and schedules')

      await act(async () => { html.dataset.mode = 'desktop'; html.dataset.materialTier = 'balanced' })
      expect(optic()).toBeNull()
      expect(label()?.textContent).toBe('Sample titles and schedules')
    } finally {
      await act(async () => root.unmount())
    }
    expect(listener).toBeUndefined()
  })
})
