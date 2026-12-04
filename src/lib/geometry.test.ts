import { describe, expect, it } from 'vitest'
import { defaultGeometry, GEOMETRY_ROLE_MAX, resolveGeometry, sanitizeGeometry } from './geometry'

describe('geometry preferences', () => {
  it('resolves geometry presets into semantic, nested radius tokens', () => {
    const refined = resolveGeometry(defaultGeometry)
    const rounded = resolveGeometry({ ...defaultGeometry, preset: 'rounded' })
    expect(refined.derived.shell).toBe('20px')
    expect(refined.derived.navigationItem).toBe('10px')
    expect(refined.derived.nestedNavigation).toBe('7px')
    expect(refined.tokens['--geometry-radius-control']).toBe('8px')
    expect(rounded.derived.shell).toBe('28px')
    expect(rounded.derived.menuItem).toBe('14px')
    expect(rounded.tokens['--r-m']).toBe(rounded.derived.floatingPanel)
  })

  it('blends preset intensity and bounds custom overrides without changing colour or material', () => {
    const soft = resolveGeometry({ ...defaultGeometry, preset: 'soft', intensity: 50 })
    expect(soft.values.structural).toBe(22)
    const sanitized = sanitizeGeometry({ version: 99, preset: 'custom', intensity: 900, overrides: { structural: 90, control: -2, unknown: 99 } })
    expect(sanitized).toEqual({ version: 1, preset: 'custom', intensity: 100, overrides: { structural: 32, control: 0 } })
  })

  it('falls back safely for malformed persisted data', () => {
    expect(sanitizeGeometry(null)).toEqual(defaultGeometry)
    expect(sanitizeGeometry({ preset: 'neon', intensity: Number.NaN })).toEqual(defaultGeometry)
  })

  it('exposes the same per-role limits used to sanitize settings overrides', () => {
    expect(GEOMETRY_ROLE_MAX).toMatchObject({ structural: 32, control: 24, player: 32 })
    expect(sanitizeGeometry({ ...defaultGeometry, overrides: { control: 32 } }).overrides.control).toBe(24)
  })
})
