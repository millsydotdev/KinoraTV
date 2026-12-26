// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { publishAppearancePresetPreview } from './appearancePresetPreview'
import { resolveAppearance } from './theme'
import { defaultSpatialMaterial, resolveMaterial } from './material'

describe('actual decorative preset CSSOM publication', () => {
  it('publishes the entire real preview palette in one owned declaration and makes a genuine material update', () => {
    const element = document.createElement('span')
    const env = { backdropFilterSupported: true, reducedTransparency: false, forcedColors: false, increasedContrast: false }
    const colors = resolveAppearance({ theme: 'dark', accent: 'red', customAccent: '#e50d24' }).tokens
    const initial = { ...colors, ...resolveMaterial(defaultSpatialMaterial, env).tokens }
    const next = { ...colors, ...resolveMaterial({ ...defaultSpatialMaterial, values: { ...defaultSpatialMaterial.values, tier: 'lightweight' } }, env).tokens }
    const write = vi.spyOn(element.style, 'setProperty')
    const index = vi.spyOn(element.style, 'item')
    try {
      const owned = publishAppearancePresetPreview(element, initial, new Set())
      expect(owned.size).toBe(Object.keys(initial).length)
      expect(write).not.toHaveBeenCalled()
      for (const [name, value] of Object.entries(initial)) expect(element.style.getPropertyValue(name)).toBe(value)
      expect(publishAppearancePresetPreview(element, next, owned).size).toBe(Object.keys(next).length)
      expect(write).not.toHaveBeenCalled()
      for (const [name, value] of Object.entries(next)) expect(element.style.getPropertyValue(name)).toBe(value)
      expect(element.style.getPropertyValue('--material-tier')).toBe('lightweight')
      const current = publishAppearancePresetPreview(element, next, owned)
      expect(current.size).toBe(owned.size)
      expect(index).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
    } finally { write.mockRestore(); index.mockRestore() }
  })

  it('rechecks one actual serialized declaration for unchanged full palettes and still repairs live drift', () => {
    const element = document.createElement('span')
    const env = { backdropFilterSupported: true, reducedTransparency: false, forcedColors: false, increasedContrast: false }
    const colors = resolveAppearance({ theme: 'dark', accent: 'red', customAccent: '#e50d24' }).tokens
    const tokens = { ...colors, ...resolveMaterial(defaultSpatialMaterial, env).tokens }
    const owned = publishAppearancePresetPreview(element, tokens, new Set())
    const read = vi.spyOn(element.style, 'getPropertyValue')
    const priority = vi.spyOn(element.style, 'getPropertyPriority')
    const write = vi.spyOn(element.style, 'setProperty')
    try {
      const prior = element.style.cssText
      const unchanged = publishAppearancePresetPreview(element, { ...tokens }, owned)
      expect(unchanged.size).toBe(owned.size)
      expect(element.style.cssText).toBe(prior)
      expect(read).not.toHaveBeenCalled()
      expect(priority).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      // The same requested palette no longer has the same physical CSSOM.
      element.style.setProperty('--accent', '#010203', 'important')
      element.style.setProperty('--foreign-appearance-owner', 'gold', 'important')
      read.mockClear(); priority.mockClear(); write.mockClear()
      const repaired = publishAppearancePresetPreview(element, tokens, unchanged)
      expect(repaired.size).toBe(owned.size)
      expect(read).toHaveBeenCalled()
      expect(write).toHaveBeenCalledWith('--accent', tokens['--accent'])
      expect(element.style.getPropertyValue('--accent')).toBe(tokens['--accent'])
      expect(element.style.getPropertyPriority('--accent')).toBe('')
      expect(element.style.getPropertyValue('--foreign-appearance-owner')).toBe('gold')
      expect(element.style.getPropertyPriority('--foreign-appearance-owner')).toBe('important')
    } finally { read.mockRestore(); priority.mockRestore(); write.mockRestore() }
  })

  it('repairs exact owned drift and removes only retired owned values without replacing an independent inline owner', () => {
    const element = document.createElement('span')
    const owned = publishAppearancePresetPreview(element, { '--one': 'red', '--two': 'blue', '--third': 'green' }, new Set())
    element.style.setProperty('--independent', 'gold', 'important')
    element.style.setProperty('--one', 'black')
    element.style.setProperty('--two', 'blue', 'important')
    // Same total length as the prior token inventory, but one expected
    // declaration was replaced with a foreign one. Counting length alone
    // must never grant whole-inline-style ownership.
    element.style.removeProperty('--third')
    const next = publishAppearancePresetPreview(element, { '--one': 'red', '--two': 'blue' }, owned)
    expect([...next]).toEqual(['--one', '--two'])
    expect(element.style.getPropertyValue('--one')).toBe('red')
    expect(element.style.getPropertyValue('--two')).toBe('blue')
    expect(element.style.getPropertyPriority('--two')).toBe('')
    expect(element.style.getPropertyValue('--third')).toBe('')
    expect(element.style.getPropertyValue('--independent')).toBe('gold')
    expect(element.style.getPropertyPriority('--independent')).toBe('important')
  })

  it('retires a genuinely present owned token without rewriting foreign inline declarations', () => {
    const element = document.createElement('span')
    const owned = publishAppearancePresetPreview(element, { '--one': 'red', '--two': 'blue' }, new Set())
    element.style.setProperty('color', 'green', 'important')
    expect([...publishAppearancePresetPreview(element, { '--one': 'red' }, owned)]).toEqual(['--one'])
    expect(element.style.getPropertyValue('--two')).toBe('')
    expect(element.style.getPropertyValue('color')).toBe('green')
    expect(element.style.getPropertyPriority('color')).toBe('important')
  })
})
