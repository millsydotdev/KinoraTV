import { describe, expect, it } from 'vitest'
import { MATERIAL_ACTIVE_SURFACES, MATERIAL_PRESETS, MATERIAL_SURFACES, defaultMaterial, defaultSpatialMaterial, resolveMaterial, sanitizeMaterial, type MaterialSurface } from './material'

describe('material configuration', () => {
  it('provides distinct presets with bounded optical behaviour', () => {
    expect(Object.keys(MATERIAL_PRESETS)).toHaveLength(11)
    expect(new Set(Object.values(MATERIAL_PRESETS).map((preset) => `${preset.opacity}/${preset.blur}/${preset.saturation}/${preset.reflection}`)).size).toBeGreaterThan(8)
    expect(MATERIAL_PRESETS.highContrast.opacity).toBe(1)
    expect(MATERIAL_PRESETS.performance.blur).toBe(0)
  })

  it('applies preset tier constraints without losing the selected theme material values', () => {
    for (const preset of ['matte', 'highContrast'] as const) {
      const resolved = resolveMaterial({ ...defaultMaterial, preset })
      expect(resolved.effective.tier).toBe('solid')
      expect(resolved.surfaces.sidebar.effective.opacity).toBe(1)
      expect(resolved.surfaces.sidebar.effective.blur).toBe(0)
    }
    for (const preset of ['performance', 'oled'] as const) {
      const resolved = resolveMaterial({ ...defaultMaterial, preset })
      expect(resolved.effective.tier).toBe('lightweight')
      expect(resolved.surfaces.sidebar.renderingCapabilities.backdropSampling).toBe(false)
    }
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
    const custom = resolveMaterial({ ...defaultMaterial, surfaces: { sidebar: { opacity: 0.72, blur: 5, elevation: 0.3, shadow: 0.2 } } })
    expect(custom.tokens['--material-sidebar-opacity']).toBe('72%')
    expect(custom.tokens['--material-sidebar-blur']).toBe('5px')
    expect(custom.surfaces.sidebar.requested.elevation).toBe(0.3)
    expect(custom.surfaces.sidebar.requested.shadow).toBe(0.2)
    expect(custom.tokens['--material-header-opacity']).toBe(base.tokens['--material-header-opacity'])
    expect(custom.tokens['--material-header-blur']).toBe(base.tokens['--material-header-blur'])
    expect(custom.requested.opacity).toBe(defaultMaterial.values.opacity)
  })

  it('exposes the independently mounted submenu and keeps its override separate from the parent', () => {
    expect(MATERIAL_ACTIVE_SURFACES).toContain('submenu')
    expect(MATERIAL_ACTIVE_SURFACES).not.toContain('bottomSheet')
    const original = resolveMaterial(defaultMaterial)
    const customised = resolveMaterial({ ...defaultMaterial, surfaces: { submenu: { opacity: 1 } } })
    expect(customised.surfaces.submenu.effective.opacity).toBe(1)
    expect(customised.surfaces.contextMenu).toEqual(original.surfaces.contextMenu)
  })

  it('keeps context menus and submenus readable without flattening structural material', () => {
    const result = resolveMaterial({
      ...defaultMaterial,
      surfaces: { contextMenu: { opacity: 0.35 }, submenu: { opacity: 0.42 }, sidebar: { opacity: 0.55 } },
    })
    expect(result.surfaces.contextMenu.requested.opacity).toBe(0.35)
    expect(result.surfaces.contextMenu.effective.opacity).toBe(0.88)
    expect(result.surfaces.submenu.effective.opacity).toBe(0.88)
    expect(result.surfaces.sidebar.effective.opacity).toBe(0.55)
  })

  it('keeps dense task receipts opaque without discarding requested Look values or changing other surfaces', () => {
    const before = resolveMaterial(defaultSpatialMaterial)
    const config = {
      ...defaultSpatialMaterial,
      surfaces: { task: { opacity: 0.35, blur: 24, tint: 0.3, edge: 0.6, tier: 'full' as const } },
    }
    const result = resolveMaterial(config)
    expect(result.surfaces.task.requested).toMatchObject({ opacity: 0.35, blur: 24, tint: 0.3, edge: 0.6, tier: 'full' })
    expect(result.surfaces.task.effective).toMatchObject({ opacity: 1, blur: 0, tint: 0.3, edge: 0.6, tier: 'solid' })
    expect(result.tokens['--material-task-opacity-effective']).toBe('100%')
    expect(result.tokens['--material-task-filter-effective']).toBe('none')
    expect(result.surfaces.task.renderingCapabilities.backdropSampling).toBe(false)
    expect(result.surfaces.task.constraints.some(c => c.includes('receipt legibility'))).toBe(true)
    expect(result.surfaces.sidebar).toEqual(before.surfaces.sidebar)
    expect(result.surfaces.notification).toEqual(before.surfaces.notification)
    expect(result.surfaces.contextMenu).toEqual(before.surfaces.contextMenu)
    expect(config.surfaces.task.opacity).toBe(0.35)
    for (const tier of ['balanced', 'lightweight', 'solid'] as const) {
      const resolved = resolveMaterial({ ...defaultSpatialMaterial, values: { ...defaultSpatialMaterial.values, tier } })
      expect(resolved.surfaces.task.effective.opacity).toBe(1)
      expect(resolved.tokens['--material-task-filter-effective']).toBe('none')
    }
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
    expect(result.tokens['--material-header-tint']).toBe('12%')
  })

  it('uses distinct role defaults and respects performance tiers', () => {
    const balanced = resolveMaterial(defaultMaterial)
    const lightweight = resolveMaterial({ ...defaultMaterial, values: { ...defaultMaterial.values, tier: 'lightweight' } })
    expect(balanced.tokens['--material-sidebar-blur']).not.toBe(balanced.tokens['--material-content-blur'])
    expect(Object.keys(MATERIAL_SURFACES).length).toBeGreaterThan(20)
    expect(lightweight.effective.blur).toBe(0)
  })

  it('gives floating surfaces more lift, dense surfaces less shine, and interactive surfaces clearer edges', () => {
    const { surfaces } = resolveMaterial(defaultMaterial)
    expect(surfaces.menu.requested.elevation).toBeGreaterThan(surfaces.sidebar.requested.elevation)
    expect(surfaces.menu.requested.shadow).toBeGreaterThan(surfaces.sidebar.requested.shadow)
    expect(surfaces.settings.requested.highlight).toBeLessThan(surfaces.menu.requested.highlight)
    expect(surfaces.settings.requested.reflection).toBeLessThan(surfaces.menu.requested.reflection)
    expect(surfaces.search.requested.edge).toBeGreaterThan(surfaces.content.requested.edge)
  })

  it('keeps Spatial Glass transparent on structural and floating surfaces while dense settings stay legible', () => {
    const resolved = resolveMaterial(defaultSpatialMaterial)
    expect(defaultSpatialMaterial.surfaces).toEqual({})
    expect(resolved.surfaces.sidebar.effective.opacity).toBeCloseTo(0.47, 3)
    expect(resolved.surfaces.header.effective.opacity).toBeCloseTo(0.47, 3)
    expect(resolved.surfaces.menu.effective.opacity).toBeCloseTo(0.68, 3)
    expect(resolved.surfaces.tourGuidance.effective.opacity).toBeCloseTo(0.76, 3)
    expect(resolved.tokens['--material-tourGuidance-blur']).toBe('22px')
    expect(resolved.surfaces.settings.effective.opacity).toBeCloseTo(0.87, 3)
    expect(resolved.surfaces.sidebar.inheritance.opacity).toBe('role')
  })

  it('cascades global opacity and blur controls to Spatial Glass surfaces without default-override shadowing', () => {
    const base = resolveMaterial(defaultSpatialMaterial)
    const raised = resolveMaterial({
      ...defaultSpatialMaterial,
      values: { ...defaultSpatialMaterial.values, opacity: 0.85, blur: 10 },
    })
    expect(raised.surfaces.sidebar.effective.opacity).toBeGreaterThan(base.surfaces.sidebar.effective.opacity)
    expect(raised.surfaces.menu.effective.opacity).toBeGreaterThan(base.surfaces.menu.effective.opacity)
    expect(raised.surfaces.dialog.effective.opacity).toBeGreaterThan(base.surfaces.dialog.effective.opacity)
    expect(raised.surfaces.sidebar.effective.blur).toBeLessThan(base.surfaces.sidebar.effective.blur)
    expect(raised.surfaces.tourGuidance.effective.blur).toBeCloseTo(11, 2)
    expect(raised.surfaces.settings.effective.blur).toBeCloseTo(6, 2)
  })

  it('reports the inheritance rule even when bounded values happen to equal the global parent', () => {
    const config = {
      ...defaultSpatialMaterial,
      values: { ...defaultSpatialMaterial.values, opacity: 1, blur: 0, saturation: 1.3, edge: 1 },
    }
    const bounded = resolveMaterial(config)
    expect(bounded.surfaces.mediaCard.requested.opacity).toBe(1)
    expect(bounded.surfaces.mediaCard.inheritance.opacity).toBe('role')
    expect(bounded.surfaces.mediaCard.requested.blur).toBe(0)
    expect(bounded.surfaces.mediaCard.inheritance.blur).toBe('role')
    expect(bounded.surfaces.sidebarSelection.requested.edge).toBe(1)
    expect(bounded.surfaces.sidebarSelection.inheritance.edge).toBe('role')
    expect(bounded.surfaces.header.requested.saturation).toBe(1.3)
    expect(bounded.surfaces.header.inheritance.saturation).toBe('global')
    const explicit = resolveMaterial({
      ...config, surfaces: { sidebar: { opacity: 0.47, tint: 0.12 }, mediaCard: { blur: 0 } },
    })
    expect(explicit.surfaces.mediaCard.inheritance.blur).toBe('surface')
    // Equal-to-baseline saved values are still explicit: do not infer legacy
    // defaults without historical provenance or discard a real user override.
    expect(explicit.surfaces.sidebar.inheritance.opacity).toBe('surface')
    expect(explicit.surfaces.sidebar.inheritance.tint).toBe('surface')
    expect(explicit.surfaceValues.sidebar).toEqual({ opacity: 0.47, tint: 0.12 })
    const reduced = resolveMaterial({ ...config, surfaces: { mediaCard: { blur: 0 } } }, {
      reducedTransparency: true, forcedColors: false, increasedContrast: false, backdropFilterSupported: true,
    })
    expect(reduced.surfaces.mediaCard.inheritance.blur).toBe('surface')
    expect(reduced.surfaces.mediaCard.inheritance.opacity).toBe('role')
    expect(reduced.surfaces.mediaCard.effective).toMatchObject({ opacity: 1, blur: 0, tier: 'solid' })
    const lowered = resolveMaterial({ ...config, values: { ...config.values, opacity: 0.8, blur: 10, edge: 0.5 } })
    expect(lowered.surfaces.mediaCard.requested.opacity).toBeCloseTo(0.92)
    expect(lowered.surfaces.mediaCard.inheritance.opacity).toBe('role')
    expect(lowered.surfaces.mediaCard.requested.blur).toBe(0)
    expect(lowered.surfaces.mediaCard.inheritance.blur).toBe('role')
  })

  it('keeps requested global values separate from safe effective values', () => {
    const requested = { ...defaultMaterial.values, opacity: 0.35, blur: 12 }
    const result = resolveMaterial({ ...defaultMaterial, values: requested })
    expect(result.requested.opacity).toBe(0.35)
    expect(result.effective.opacity).toBe(0.35)
    expect(result.surfaces.sidebar.effective.opacity).toBe(0.42)
    expect(result.tokens['--material-opacity-effective-global']).toBe('35%')
    expect(result.tokens['--material-blur-effective-global']).toBe('12px')
  })

  it('gives scrim-backed dialogs a lower Balanced budget without rewriting requested values', () => {
    const balanced = resolveMaterial({...defaultSpatialMaterial,values:{...defaultSpatialMaterial.values,tier:'balanced'}})
    expect(balanced.surfaces.menu.effective.blur).toBe(12)
    expect(balanced.surfaces.dialog.effective.blur).toBe(8)
    expect(balanced.surfaces.dialog.requested.blur).toBeGreaterThan(8)
    expect(balanced.surfaces.mediaCard.effective.blur).toBe(0)
    const full = resolveMaterial({
      ...defaultSpatialMaterial,
      values: { ...defaultSpatialMaterial.values, tier: 'full' },
      surfaces: { dialog: { blur: 24 } },
    })
    expect(full.surfaces.dialog.effective.blur).toBe(24)
    const reduced = resolveMaterial(defaultSpatialMaterial, {
      reducedTransparency: true, forcedColors: false, increasedContrast: false, backdropFilterSupported: true,
    })
    expect(reduced.tokens['--material-dialog-filter-effective']).toBe('none')
    expect(reduced.tokens['--material-menu-filter-effective']).toBe('none')
  })

  it('forces opaque surfaces and disables sampling for Solid and accessibility fallbacks', () => {
    const solid = resolveMaterial({ ...defaultMaterial, values: { ...defaultMaterial.values, tier: 'solid' }, surfaces: { sidebar: { opacity: 0.35, blur: 24 } } })
    const reduced = resolveMaterial(defaultMaterial, { reducedTransparency: true, forcedColors: false, increasedContrast: false, backdropFilterSupported: true })
    expect(solid.surfaces.sidebar.effective.opacity).toBe(1)
    expect(solid.surfaces.sidebar.effective.blur).toBe(0)
    expect(solid.tokens['--material-sidebar-opacity-effective']).toBe('100%')
    expect(reduced.surfaces.header.effective.opacity).toBe(1)
    expect(reduced.surfaces.header.effective.blur).toBe(0)
    expect(reduced.constraints.length).toBeGreaterThan(0)
  })

  it('lets a stricter surface tier win and bounds effective blur', () => {
    const result = resolveMaterial({ ...defaultMaterial, values: { ...defaultMaterial.values, tier: 'full', blur: 32 }, surfaces: { sidebar: { tier: 'balanced' }, broadcastHub: { blur: 32 } } })
    expect(result.surfaces.sidebar.effective.tier).toBe('balanced')
    expect(result.surfaces.sidebar.effective.blur).toBeLessThanOrEqual(12)
    expect(result.surfaces.broadcastHub.effective.blur).toBeLessThanOrEqual(32)
    expect(result.surfaces.content.effective.blur).toBe(0)
  })

  it('writes effective tokens for every registered surface and advertised property', () => {
    const result = resolveMaterial(defaultMaterial)
    for (const id of Object.keys(MATERIAL_SURFACES) as MaterialSurface[]) {
      expect(result.tokens[`--material-${id}-opacity-effective`]).toBeDefined()
      expect(result.tokens[`--material-${id}-filter-effective`]).toBeDefined()
      expect(result.tokens[`--material-${id}-reflection-effective`]).toMatch(/%$/)
    }
  })

  it('exposes all registered surfaces to the preference editor', () => {
    const required = ['sidebar', 'header', 'search', 'videoDock', 'broadcastHub', 'audioBar', 'contextMenu', 'tourGuidance', 'dialog', 'settings']
    for (const surface of required) expect(MATERIAL_SURFACES[surface as MaterialSurface]).toBeDefined()
  })
})
