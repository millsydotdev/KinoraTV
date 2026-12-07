import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProgressBar, normalizeProgressPercent } from './Feedback'
import { ProgressBar as ContentProgressBar } from '../ui'

describe('progress semantics', () => {
  it('normalizes finite and invalid values into the accessible percentage range', () => {
    expect(normalizeProgressPercent(-4)).toBe(0)
    expect(normalizeProgressPercent(42.6)).toBe(42.6)
    expect(normalizeProgressPercent(104)).toBe(100)
    expect(normalizeProgressPercent(Number.NaN)).toBe(0)
  })

  it('uses the same clamped value for rendered and announced progress', () => {
    const designSystem = renderToStaticMarkup(<ProgressBar progress={140} />)
    const content = renderToStaticMarkup(<ContentProgressBar value={1.4} />)
    expect(designSystem).toContain('aria-valuenow="100"')
    expect(designSystem).toContain('width:100%')
    expect(content).toContain('aria-valuenow="100"')
    expect(content).toContain('width:100%')
  })
})
