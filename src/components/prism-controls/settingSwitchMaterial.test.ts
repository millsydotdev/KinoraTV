import { describe, expect, it } from 'vitest'
import { drawSwitchMaterial, sampleSwitchRail, shadeSwitchLensPixel, switchLensRay, type SwitchLensGeometry } from './settingSwitchMaterial'

// Mathematical vectors for the independent material; real browser track
// pixels, readiness, touch, and screenshots remain separate acceptance.
const lens: SwitchLensGeometry = { x: 8, y: 5, width: 12, height: 8, hold: 1, tint: .6, blur: 0 }
const raster = { width: 16, height: 10, data: new Uint8ClampedArray(16 * 10 * 4) }
for (let y = 2; y < 8; y++) for (let x = 1; x < 15; x++) {
  raster.data.set([x * 14, y * 24, 72, 255], (y * raster.width + x) * 4)
}

describe('first-party Switch local material sampling', () => {
  it('interpolates real rail samples and preserves transparent margin rather than stretching edge pixels', () => {
    expect(sampleSwitchRail(raster, 4.5, 3)).toEqual([63, 72, 72, 255])
    expect(sampleSwitchRail(raster, -2, 3)).toEqual([0, 0, 0, 0])
    expect(sampleSwitchRail(raster, 0.5, 3)).toEqual([14, 72, 72, 127.5])
  })
  it('bends opposite capsule shoulders inward but not the center or outside', () => {
    expect(switchLensRay(8, 5, lens)).toMatchObject({ x: 8, y: 5, distance: -4 })
    expect(switchLensRay(2.5, 5, lens).x).toBeGreaterThan(2.5)
    expect(switchLensRay(13.5, 5, lens).x).toBeLessThan(13.5)
    expect(switchLensRay(8, 1.5, lens).y).toBeGreaterThan(1.5)
    expect(switchLensRay(8, 8.5, lens).y).toBeLessThan(8.5)
    expect(switchLensRay(15, 5, lens).x).toBe(15)
    expect(switchLensRay(2.5, 5, { ...lens, hold: 0 }).x).toBe(2.5)
  })
  it('actually responds to source pixels inside its held shoulder while preserving resting frost', () => {
    const changed = { ...raster, data: new Uint8ClampedArray(raster.data) }
    for (let i = 0; i < changed.data.length; i += 4) {
      if (changed.data[i + 3]) { changed.data[i] = 255; changed.data[i + 1] = 0 }
    }
    const rail = [40, 48, 62, 255] as const
    const held = shadeSwitchLensPixel(raster, 3, 4, 1, lens, rail)
    const changedHeld = shadeSwitchLensPixel(changed, 3, 4, 1, lens, rail)
    const rest = shadeSwitchLensPixel(raster, 3, 4, 1, { ...lens, hold: 0 }, rail)
    const changedRest = shadeSwitchLensPixel(changed, 3, 4, 1, { ...lens, hold: 0 }, rail)
    expect(Math.abs(held[0] - changedHeld[0])).toBeGreaterThan(30)
    expect(Math.abs(rest[0] - changedRest[0])).toBeLessThan(12)
    expect(rest[0]).toBeGreaterThan(220)
    expect(held[3]).toBe(255)
  })
  it('keeps the resting frosted cap flat, bright, and symmetric without a bottom shadow', () => {
    const flat = { width: 16, height: 10, data: new Uint8ClampedArray(16 * 10 * 4) }
    for (let i = 0; i < flat.data.length; i += 4) flat.data.set([255, 255, 255, 255], i)
    const rail = [250, 250, 250, 255] as const
    const top = shadeSwitchLensPixel(flat, 7, 1, 1, { ...lens, hold: 0 }, rail, [30, 34, 42, 255])
    const bottom = shadeSwitchLensPixel(flat, 7, 8, 1, { ...lens, hold: 0 }, rail, [30, 34, 42, 255])
    expect(top[3]).toBe(255)
    expect(bottom[3]).toBe(255)
    expect(Math.abs(top[0] - bottom[0])).toBeLessThanOrEqual(1)
    expect(top[0]).toBeGreaterThan(225)
    const unguarded = shadeSwitchLensPixel(flat, 7, 1, 1, { ...lens, hold: 0 }, rail, [255, 255, 255, 255])
    expect(unguarded[0] - top[0]).toBeGreaterThan(8)
  })
  it('does not invent opaque scene pixels in a held lens over a transparent margin', () => {
    const empty = { width: 16, height: 10, data: new Uint8ClampedArray(16 * 10 * 4) }
    const p = shadeSwitchLensPixel(empty, 8, 5, 1, lens, [40, 48, 62, 255])
    expect(p[3]).toBeGreaterThan(0) // actual neutral frost and contact shading
    expect(p[3]).toBeLessThan(160)
    expect(sampleSwitchRail(empty, 8, 5)).toEqual([0, 0, 0, 0])
  })
})

// A fault-injection context with an authored rail raster and deliberately
// dropped presentation. It is not a browser or a successful Canvas2D draw.
// The readiness predicate must fail even though the base rail is opaque.
it('rejects a dropped lens presentation and avoids adding a second track sheen', () => {
  const supplied = { width: raster.width, height: raster.height, data: new Uint8ClampedArray(raster.data) }
  let attempted = false
  let gradients = 0
  const context = {
    canvas: { width: raster.width, height: raster.height },
    setTransform() {}, clearRect() {}, beginPath() {}, roundRect() {}, fill() {}, save() {}, clip() {}, restore() {}, fillRect() {},
    createLinearGradient: () => { gradients++; return { addColorStop() {} } },
    getImageData(x: number, y: number, width: number, height: number) {
      if (width === raster.width && height === raster.height) return supplied
      return { width, height, data: supplied.data.slice((y * supplied.width + x) * 4, (y * supplied.width + x) * 4 + 4) }
    },
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData() { attempted = true }, // deliberately does not present the result
    isContextLost: () => false,
  } as unknown as CanvasRenderingContext2D
  expect(drawSwitchMaterial(context, 1, { x: 1, y: 2, width: 14, height: 6 }, {
    track: [40, 48, 62, 255], accent: [50, 145, 255, 255], text: [255, 255, 255, 255], surface: [24, 31, 42, 255],
  }, 1, lens)).toBe(false)
  expect(attempted).toBe(true)
  expect(gradients).toBe(0)
})
