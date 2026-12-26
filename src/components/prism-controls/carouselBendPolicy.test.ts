import { describe, expect, it } from 'vitest'
import { carouselBendMayDraw, carouselBendNeedsSnapshot, carouselBendBacking, carouselBendHasInk } from './carouselBendPolicy'

describe('dedicated carousel bend snapshot and motion policy', () => {
  it('retakes artwork for content, layout, and appearance changes, not track-only motion', () => {
    expect(carouselBendNeedsSnapshot('content')).toBe(true)
    expect(carouselBendNeedsSnapshot('layout')).toBe(true)
    expect(carouselBendNeedsSnapshot('appearance')).toBe(true)
    expect(carouselBendNeedsSnapshot('pointer')).toBe(false)
    expect(carouselBendNeedsSnapshot('spring')).toBe(false)
  })

  it('does not advance a spring under reduced motion but keeps direct pointer tracking', () => {
    expect(carouselBendMayDraw('spring', true)).toBe(false)
    expect(carouselBendMayDraw('spring', false)).toBe(true)
    expect(carouselBendMayDraw('pointer', true)).toBe(true)
  })
})

describe('actual backing geometry and optical admission', () => {
  it('keeps separate rounded backing extents, refuses oversized or invalid buffers', () => {
    expect(carouselBendBacking(23.25, 100.5, 1.5)).toEqual({width:35,height:151})
    expect(carouselBendBacking(23.25, 100.5, 2)).toEqual({width:47,height:201})
    expect(carouselBendBacking(1000, 1000, 2)).toBeNull()
    expect(carouselBendBacking(80, 100, 0)).toBeNull()
    expect(carouselBendBacking(NaN, 100, 2)).toBeNull()
  })
  it('refuses transparent RGB, empty and truncated receipts; requires actual alpha bytes', () => {
    expect(carouselBendHasInk(new Uint8Array([255,50,20,0,1,2,3,0]),2,1)).toBe(false)
    expect(carouselBendHasInk(new Uint8Array([0,0,0,0,1,2,3,10]),2,1)).toBe(true)
    expect(carouselBendHasInk(new Uint8Array([0,0,0,255]),2,1)).toBe(false)
    expect(carouselBendHasInk(new Uint8Array(),0,0)).toBe(false)
  })
})
