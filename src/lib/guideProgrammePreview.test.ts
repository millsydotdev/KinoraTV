import { describe, expect, it } from 'vitest'
import { placeGuideProgrammePreview } from './guideProgrammePreview'

describe('compact Guide programme placement', () => {
  const view = { left: 0, top: 0, right: 1440, bottom: 900 }
  const clip = { left: 250, top: 160, right: 1400, bottom: 820 }
  it('anchors below a visible cell without spanning the guide', () => {
    expect(placeGuideProgrammePreview(view, { left: 400, top: 200, right: 700, bottom: 260 }, clip, 250)).toEqual({ left: 400, top: 268, width: 384, maxHeight: 480 })
  })
  it('flips above the cell near the bottom and clamps the horizontal edge', () => {
    const actual = placeGuideProgrammePreview(view, { left: 1300, top: 750, right: 1500, bottom: 810 }, clip, 250)
    expect(actual.left).toBe(1044)
    expect(actual.top + 250).toBe(742)
    expect(actual.maxHeight).toBe(480)
  })
  it('fits a clipped cell on a narrow visual viewport and falls back when recycled', () => {
    const small = { left: 20, top: 100, right: 340, bottom: 600 }
    const grid = { left: 120, top: 180, right: 340, bottom: 550 }
    const actual = placeGuideProgrammePreview(small, { left: 80, top: 200, right: 240, bottom: 250 }, grid, 220)
    expect(actual.width).toBe(296)
    expect(actual.left).toBe(32)
    expect(actual.top).toBe(258)
    expect(actual.top + actual.maxHeight).toBeLessThanOrEqual(588)
    const fallback = placeGuideProgrammePreview(small, null, grid, 220)
    expect(fallback.left).toBe(32)
    expect(fallback.top).toBe(240)
  })
})
