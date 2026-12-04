import { describe, expect, it } from 'vitest'
import { defaultTypography, resolveTypography, sanitizeTypography } from './typography'

describe('typography preferences', () => {
  it('scales root, heading and supporting text while retaining the legacy large setting', () => {
    const resolved = resolveTypography({ ...defaultTypography, textScale: 120, headingScale: 110, supportingScale: 125 }, 'large')
    expect(resolved.bodyScale).toBeCloseTo(1.35)
    expect(resolved.headingScale).toBeCloseTo(1.155)
    expect(resolved.supportingScale).toBeCloseTo(1.40625)
    expect(resolved.tokens['--type-line-body']).toBe('1.45')
  })

  it('bounds scale and line-height settings and normalizes invalid weight', () => {
    expect(sanitizeTypography({ textScale: 500, headingScale: 20, supportingScale: -1, lineHeight: 8, weight: 'black' })).toEqual({
      version: 1,
      textScale: 150,
      headingScale: 85,
      supportingScale: 85,
      lineHeight: 1.8,
      weight: 'standard',
      density: 'standard',
    })
  })
})
