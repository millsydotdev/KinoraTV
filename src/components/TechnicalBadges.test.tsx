// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deriveLiveStreamBadges, deriveMediaBadges } from '../lib/qualityBadges'
import { ACCENTS, contrast, resolveAppearance, THEME_BG } from '../lib/theme'
import { TechnicalBadge, type TechnicalFormat } from './TechnicalBadges'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Technical HDR metadata', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  function render(formats: TechnicalFormat[], context: 'source' | 'stream') {
    act(() => root.render(formats.map(format =>
      <TechnicalBadge key={format} format={format} context={context} compact />,
    )))
    expect(host.querySelector('button, a, [tabindex], [aria-live], img, svg')).toBeNull()
    expect(Array.from(host.querySelectorAll('[role="img"]'), node => node.textContent)).toEqual(formats)
    return host.querySelector<HTMLElement>('.tech-badge-hdr')
  }

  it('names the visible HDR code without promoting PQ or inferring a format from a title', () => {
    const source = render(deriveMediaBadges({ videoRange: 'PQ', title: 'HDR10+' }), 'source')
    expect(source?.textContent).toBe('HDR')
    expect(source?.getAttribute('aria-label')).toBe('Source metadata: HDR (high dynamic range)')
    expect(source?.title).toBe(source?.getAttribute('aria-label'))
    expect(render(deriveMediaBadges({ title: 'HDR10+' }), 'source')).toBeNull()
  })

  it('follows the active rendition and drops stale HLG without inferring a broadcast or display', () => {
    const selected = (activeLevelId: number) => deriveLiveStreamBadges({
      hasRealStream: true,
      tracks: {
        audio: [], audioId: -1, subtitles: [], subtitleId: -1, levelId: 1, activeLevelId,
        levels: [
          { id: 0, width: 1920, height: 1080, videoRange: 'HLG' },
          { id: 1, width: 1920, height: 1080, videoRange: 'SDR' },
        ],
      },
    })
    const stream = render(selected(0), 'stream')
    expect(stream?.textContent).toBe('HLG')
    expect(stream?.getAttribute('aria-label')).toBe('Current stream: HLG (Hybrid Log-Gamma HDR)')
    expect(stream?.title).toBe(stream?.getAttribute('aria-label'))
    expect(render(selected(1), 'stream')).toBeNull()
    expect(host.textContent).toBe('1080p')
    expect(render(selected(-1), 'stream')).toBeNull()
  })

  it('uses the shared metadata surface in both the Lab and product, without an action animation', () => {
    const css = readFileSync('src/components/TechnicalBadges.css', 'utf8')
    const lab = readFileSync('src/components/prism-controls/labCustomFamilies.css', 'utf8')
    const rule = css.match(/\.tech-badge-hdr,\s*\.tech-badge-dolby-vision\s*\{([^}]+)\}/)?.[1]
    expect(rule).toContain('background: var(--surface-elevated)')
    expect(rule).toContain('color: var(--text-primary)')
    expect(lab).not.toContain('.tech-badge-hdr')
    expect(css).not.toContain('.tech-badge:hover')
    for (const theme of Object.keys(THEME_BG) as (keyof typeof THEME_BG)[]) {
      const base = { theme, accent: 'cyan', customAccent: '' } as const
      const regular = resolveAppearance(base).tokens
      const tinted = resolveAppearance({
        ...base,
        appearance: { accentDistribution: 'custom', environmentTint: ACCENTS.cyan,
          accentIntensity: 1, roleOverrides: { supportingSurfaces: 1 } },
      }).tokens
      expect(tinted['--surface-elevated']).not.toBe(regular['--surface-elevated'])
      for (const tokens of [regular, tinted]) {
        const ink = tokens['--text-primary']
        const surface = tokens['--surface-elevated']
        if (!ink || !surface) throw new Error(`Missing HDR roles for ${theme}`)
        expect(contrast(ink, surface), theme).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
