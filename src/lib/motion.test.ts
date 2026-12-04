import { describe, expect, it } from 'vitest'
import { defaultMotion, resolveMotion, sanitizeMotion } from './motion'

describe('motion preferences', () => {
  it('resolves distinct transition roles by intensity', () => {
    const full = resolveMotion({ version: 1, intensity: 'full' })
    const refined = resolveMotion(defaultMotion)
    const minimal = resolveMotion({ version: 1, intensity: 'minimal' })
    expect(full.tokens['--motion-panel']).toBe('312ms')
    expect(refined.tokens['--motion-panel']).toBe('260ms')
    expect(minimal.tokens['--motion-panel']).toBe('169ms')
    expect(minimal.tokens['--motion-distance-panel']).toBe('0px')
  })

  it('lets OS and existing application motion preferences override the selected style', () => {
    expect(resolveMotion({ version: 1, intensity: 'full' }, { systemReducedMotion: true }).intensity).toBe('reduced')
    expect(resolveMotion(defaultMotion, { reduceMotion: true }).tokens['--motion-panel']).toBe('0ms')
    expect(resolveMotion(defaultMotion, { animatedTransitions: false }).reduced).toBe(true)
  })

  it('sanitizes unsupported stored values', () => {
    expect(sanitizeMotion({ version: 1, intensity: 'bounce' })).toEqual(defaultMotion)
  })
})
