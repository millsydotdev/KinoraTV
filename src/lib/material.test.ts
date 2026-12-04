import { describe, expect, it } from 'vitest'
import { MATERIAL_PRESETS, MATERIAL_SURFACES, defaultMaterial, resolveMaterial, sanitizeMaterial, type MaterialSurface } from './material'

describe('material configuration', () => {
  it('provides distinct presets with bounded optical behaviour', () => {
    expect(Object.keys(MATERIAL_PRESETS)).toHaveLength(11)
    expect(new Set(Object.values(MATERIAL_PRESETS).map((preset) => `${preset.opacity}/${preset.blur}/${preset.saturation}/${preset.reflection}`)).size).toBeGreaterThan(8)
    expect(MATERIAL_PRESETS.highContrast.opacity).toBe(1)
    expect(MATERIAL_PRESETS.performance.blur).toBe(0)
  })

  it('recovers invalid global and unknown surface values without losing recognized properties', () => {
    const clean = sanitizeMaterial({ preset: 'fake', values: { opacity: Number.NaN, blur: 900, tint: -1, tier: 'turbo' }, surfaces: { sidebar: { opacity: 2, blur: 12 }, madeUp: { opacity: 0.1 }, header: { edge: Infinity } } })
    expect(clean.preset).toBe('spatial')
    expect(clean.values.opacity).toBe(defaultMaterial.values.opacity)
    expect(clean.values.blur).toBe(32)
    expect(clean.values.tint).toBe(0)
    expect(clean.values.tier).toBe('balanced')
    expect(clean.surfaces).toEqual({ sidebar: { opacity: 1, blur: 12 } })
  })

  it('applies surface overrides to that surface and leaves others inherited', () => {
    const base = resolveMaterial(defaultMaterial)
    const custom = resolveMaterial({ ...defaultMaterial, surfaces: { sidebar: { opacity: 0.72, blur: 5 } } })
    expect(custom.tokens['--material-sidebar-opacity']).toBe('72%')
    expect(custom.tokens['--material-sidebar-blur']).toBe('5px')
    expect(custom.tokens['--material-header-opacity']).toBe(base.tokens['--material-header-opacity'])
    expect(custom.tokens['--material-header-blur']).toBe(base.tokens['--material-header-blur'])
    expect(custom.requested.opacity).toBe(defaultMaterial.values.opacity)
  })

  it('resolves non-opacity surface controls independently', () => {
    const result = resolveMaterial({ ...defaultMaterial, surfaces: { sidebar: { tint: 0.4, edge: 0.8, highlight: 0.7, reflection: 0.6, shadow: 0.9, elevation: 0.8, depth: 0.7, ambient: 0.5, saturation: 1.2 } } })
    expect(result.tokens['--material-sidebar-tint']).toBe('40%')
    expect(result.tokens['--material-sidebar-edge-value']).toBe('0.8')
    expect(result.tokens['--material-sidebar-highlight-value']).toBe('0.7')
    expect(result.tokens['--material-sidebar-reflection-value']).toBe('0.6')
    expect(result.tokens['--material-sidebar-shadow']).toBe('90%')
    expect(result.tokens['--material-sidebar-elevation-value']).toBe('0.8')
    expect(result.tokens['--material-sidebar-depth-value']).toBe('0.7')
    expect(result.tokens['--material-sidebar-ambient-value']).toBe('0.5')
    expect(result.tokens['--material-sidebar-saturation-value']).toBe('1.2')
    expect(result.tokens['--material-header-tint']).toBe('18%')
  })

  it('uses distinct role defaults and respects performance tiers', () => {
    const balanced = resolveMaterial(defaultMaterial)
    const lightweight = resolveMaterial({ ...defaultMaterial, values: { ...defaultMaterial.values, tier: 'lightweight' } })
    expect(balanced.tokens['--material-sidebar-blur']).not.toBe(balanced.tokens['--material-content-blur'])
    expect(Object.keys(MATERIAL_SURFACES).length).toBeGreaterThan(20)
    expect(lightweight.effective.blur).toBe(0)
  })

  it('keeps requested global values separate from safe effective values', () => {
    const requested = { ...defaultMaterial.values, opacity: 0.35, blur: 12 }
    const result = resolveMaterial({ ...defaultMaterial, values: requested })
    expect(result.requested.opacity).toBe(0.35)
    expect(result.effective.opacity).toBe(0.68)
    expect(result.tokens['--material-opacity-effective-global']).toBe('68%')
    expect(result.tokens['--material-blur-effective-global']).toBe('12px')
  })

  it('exposes all registered surfaces to the preference editor', () => {
    const required = ['sidebar', 'header', 'search', 'videoDock', 'broadcastHub', 'audioBar', 'contextMenu', 'dialog', 'settings']
    for (const surface of required) expect(MATERIAL_SURFACES[surface as MaterialSurface]).toBeDefined()
  })
})
