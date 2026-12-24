import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('compact sample episode-art provenance styling', () => {
  it('overrides the existing two-line caption clamp only for the complete artwork status', () => {
    const css = readFileSync(new URL('../screens/Library.css', import.meta.url), 'utf8')
    const regular = css.match(/\.library-overview-shelf \.card-wide \.card-caption span\s*\{([^}]+)\}/)
    const status = css.match(/\.library-overview-shelf \.card-wide \.card-caption \.sample-episode-art-label\s*\{([^}]+)\}/)
    expect(regular?.[1]).toMatch(/-webkit-line-clamp:\s*2/)
    expect(status?.index).toBeGreaterThan(regular?.index ?? 0)
    expect(status?.[1]).toMatch(/display:\s*block/)
    expect(status?.[1]).toMatch(/-webkit-line-clamp:\s*unset/)
    expect(status?.[1]).toMatch(/overflow:\s*visible/)
    expect(status?.[1]).not.toMatch(/font-size|line-height|font-size-adjust/)
  })
})
