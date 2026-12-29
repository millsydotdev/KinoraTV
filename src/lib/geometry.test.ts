import { describe, expect, it } from 'vitest'
import { defaultGeometry, GEOMETRY_ROLE_MAX, resolveGeometry, sanitizeGeometry, selectGeometryPreset, resetGeometryRole } from './geometry'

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

describe('geometry role inheritance', () => {
  it('only offers intensity when a role inherits a preset different from Refined', () => {
    const rounded = { ...defaultGeometry, preset: 'rounded' as const }
    const pinned = { ...rounded, overrides: { ...resolveGeometry(rounded).values } }
    expect(resolveGeometry(defaultGeometry).canAdjustIntensity).toBe(false)
    expect(resolveGeometry(selectGeometryPreset(rounded, 'custom')).canAdjustIntensity).toBe(false)
    expect(resolveGeometry(pinned).canAdjustIntensity).toBe(false)
    expect(resolveGeometry(resetGeometryRole(pinned, 'structural')).canAdjustIntensity).toBe(true)
    expect(resolveGeometry({ ...rounded, intensity: 0 }).canAdjustIntensity).toBe(true)
  })

  it('only snapshots changed inherited values, preserving deliberately equal and fractional overrides', () => {
    expect(selectGeometryPreset(defaultGeometry, 'custom').overrides).toEqual({})
    const rounded = { ...defaultGeometry, preset: 'rounded' as const, intensity: 0, overrides: { control: 8, artwork: 8.25 } }
    const custom = selectGeometryPreset(rounded, 'custom')
    expect(custom.overrides).toEqual({ control: 8, artwork: 8.25 })
    expect(resolveGeometry(custom).values).toEqual(resolveGeometry(rounded).values)
    const soft = { ...defaultGeometry, preset: 'soft' as const, intensity: 15 }
    expect(selectGeometryPreset(soft, 'custom').overrides).toEqual({ structural: 21, floating: 17 })
  })

  it('keeps the displayed preset when entering Custom, including partial intensity', () => {
    const rounded = { ...defaultGeometry, preset: 'rounded' as const, intensity: 50 }
    const custom = selectGeometryPreset(rounded, 'custom')
    expect(resolveGeometry(custom).values).toEqual(resolveGeometry(rounded).values)
    expect(custom.preset).toBe('custom')
    expect(selectGeometryPreset(custom, 'custom')).toBe(custom)
  })

  it('resets only structural in a legacy Custom configuration', () => {
    const legacy = { ...defaultGeometry, preset: 'custom' as const, overrides: { structural: 31, artwork: 8 } }
    const reset = resetGeometryRole(legacy, 'structural')
    expect(reset.preset).toBe('custom')
    expect(reset.overrides).toEqual({ artwork: 8 })
    expect(resolveGeometry(reset).values).toMatchObject({ structural: 20, artwork: 8 })
    expect(legacy.overrides).toEqual({ structural: 31, artwork: 8 })
  })
})
