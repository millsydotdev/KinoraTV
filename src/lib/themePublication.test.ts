// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { applyThemeTokensToElement, publishAppearanceTokens, publishAppearanceTokenTransaction, resolveAppearance } from './theme'
import { defaultSpatialMaterial, resolveMaterial } from './material'
import { defaultGeometry, resolveGeometry } from './geometry'
import { defaultTypography, resolveTypography } from './typography'
import { defaultMotion, resolveMotion } from './motion'

describe('actual inline Appearance token publication', () => {
  it('writes only genuine tier changes and restores every live owned token without relying on cached draft authority', () => {
    const element = document.createElement('div')
    const style = element.style
    const env = { backdropFilterSupported: true, reducedTransparency: false, forcedColors: false, increasedContrast: false }
    const theme = resolveAppearance({ theme: 'dark', accent: 'red', customAccent: '#e50d24' }).tokens
    const geometry = resolveGeometry(defaultGeometry).tokens
    const typography = resolveTypography(defaultTypography, 'standard').tokens
    const motion = resolveMotion(defaultMotion, {}).tokens
    const material = resolveMaterial(defaultSpatialMaterial, env).tokens
    const tier = resolveMaterial({ ...defaultSpatialMaterial, values: { ...defaultSpatialMaterial.values, tier: 'lightweight' } }, env).tokens
    const initial: Record<string, string> = { ...theme, ...geometry, ...typography, ...motion, ...material }
    const next: Record<string, string> = { ...initial, ...tier }
    // Reproduce the existing exact mounted declaration in one fixture setup;
    // the production publication below must compare against the live CSSOM.
    style.cssText = Object.entries(initial).map(([name, value]) => `${name}: ${value};`).join(' ')
    style.setProperty('--unrelated-inline-owner', 'independent', 'important')
    for (const [name, value] of Object.entries(initial)) expect(style.getPropertyValue(name)).toBe(value)
    const write = vi.spyOn(style, 'setProperty')
    try {
      publishAppearanceTokens(element, next)
      const expected = Object.entries(next).filter(([name, value]) => initial[name] !== value)
      expect(expected.length).toBeGreaterThan(0)
      expect(expected.length).toBeLessThan(Object.keys(next).length)
      expect(write.mock.calls).toEqual(expected)
      for (const [name, value] of Object.entries(next)) expect(style.getPropertyValue(name)).toBe(value)

      write.mockClear()
      publishAppearanceTokens(element, next)
      expect(write).not.toHaveBeenCalled()

      // A different live owner changed one value and marked another same
      // value important. The next exact publication repairs both, not just
      // a cached last-published snapshot.
      const [first, second] = Object.keys(next)
      if (!first || !second) throw new Error('Expected actual resolved tokens')
      style.setProperty(first, 'foreign-value')
      style.setProperty(second, next[second]!, 'important')
      write.mockClear()
      publishAppearanceTokens(element, next)
      expect(write.mock.calls).toEqual([[first, next[first]], [second, next[second]]])
      expect(style.getPropertyPriority(second)).toBe('')
      expect(style.getPropertyValue('--unrelated-inline-owner')).toBe('independent')
      expect(style.getPropertyPriority('--unrelated-inline-owner')).toBe('important')
      for (const [name, value] of Object.entries(next)) expect(style.getPropertyValue(name)).toBe(value)
    } finally { write.mockRestore() }
  })

  it('publishes one checked live complete declaration while preserving exact independent root owners', () => {
    const element = document.createElement('div')
    const style = element.style
    const env = { backdropFilterSupported: true, reducedTransparency: false, forcedColors: false, increasedContrast: false }
    const initial: Record<string, string> = { ...resolveAppearance({ theme: 'dark', accent: 'red', customAccent: '#e50d24' }).tokens,
      ...resolveGeometry(defaultGeometry).tokens, ...resolveTypography(defaultTypography, 'standard').tokens,
      ...resolveMotion(defaultMotion, {}).tokens, ...resolveMaterial(defaultSpatialMaterial, env).tokens }
    const next: Record<string, string> = { ...initial, ...resolveMaterial({ ...defaultSpatialMaterial, values: { ...defaultSpatialMaterial.values, tier: 'lightweight' } }, env).tokens }
    style.cssText = Object.entries(initial).map(([name,value]) => name+': '+value+';').join(' ')
    style.setProperty('--audio-bar-height', '47px')
    style.setProperty('--side-w', 'calc(20px + 4px)', 'important')
    style.setProperty('--accent', '#000000', 'important')
    const foreign = style.cssText.split('; ').filter(row=>row.startsWith('--audio-bar-height:')||row.startsWith('--side-w:'))
    const write = vi.spyOn(style, 'setProperty')
    const mutations = new MutationObserver(() => {})
    mutations.observe(element, { attributes: true, attributeFilter: ['style'] })
    try {
      publishAppearanceTokenTransaction(element, next)
      expect(write).not.toHaveBeenCalled()
      expect(mutations.takeRecords()).toHaveLength(1)
      for (const [name,value] of Object.entries(next)) {
        expect(style.getPropertyValue(name)).toBe(value)
        expect(style.getPropertyPriority(name)).toBe('')
      }
      expect(style.cssText.split('; ').filter(row=>row.startsWith('--audio-bar-height:')||row.startsWith('--side-w:'))).toEqual(foreign)
      expect(style.getPropertyPriority('--side-w')).toBe('important')
      publishAppearanceTokenTransaction(element, next)
      expect(mutations.takeRecords()).toHaveLength(0)
      // Foreign normal style is not within the transaction's admitted
      // declaration grammar. Ordinary publication updates only owned names.
      style.setProperty('color','green','important')
      style.setProperty('--accent','#010203','important')
      write.mockClear()
      mutations.takeRecords()
      publishAppearanceTokenTransaction(element, next)
      expect(write.mock.calls).toEqual([['--accent',next['--accent']]])
      expect(style.getPropertyValue('color')).toBe('green')
      expect(style.getPropertyPriority('color')).toBe('important')
    } finally { mutations.disconnect();write.mockRestore() }
  })

  it('keeps the actual theme resolver receipt and repairs external live color ownership', () => {
    const element = document.createElement('div')
    const initial = applyThemeTokensToElement(element, 'dark', 'red', '#e50d24')
    const write = vi.spyOn(element.style, 'setProperty')
    try {
      expect(applyThemeTokensToElement(element, 'dark', 'red', '#e50d24')).toEqual(initial)
      expect(write).not.toHaveBeenCalled()
      element.style.setProperty('--accent', '#000000', 'important')
      element.dataset.theme = 'light'
      write.mockClear()
      const current = applyThemeTokensToElement(element, 'dark', 'red', '#e50d24')
      expect(current).toEqual(initial)
      expect(element.dataset.theme).toBe('dark')
      expect(element.style.getPropertyValue('--accent')).toBe(initial.tokens['--accent'])
      expect(element.style.getPropertyPriority('--accent')).toBe('')
      expect(write.mock.calls).toEqual([['--accent', initial.tokens['--accent']]])
    } finally { write.mockRestore() }
  })
})
