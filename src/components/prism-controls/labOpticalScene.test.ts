import { expect, test } from 'vitest'
import { calmLabOptics, warpLabOptics } from './labOpticalScene'

test('owned-scene curvature does not affect the untouched exterior or stage center', () => {
  expect(warpLabOptics([0, 0])).toEqual([0, 0])
  expect(warpLabOptics([145, 65])).toEqual([145, 65])
  expect(warpLabOptics([145, 33])).toEqual([145, 33])
})

test('the continuous local geometry bends symmetrically and bounds displacement', () => {
  const upper = warpLabOptics([145, 49])
  const lower = warpLabOptics([145, 81])
  expect(upper[1]).toBeGreaterThan(49)
  expect(lower[1]).toBeLessThan(81)
  expect(upper[1] + lower[1]).toBeCloseTo(130)
  for (let x = 76; x <= 214; x += 2) {
    for (let y = 32; y <= 98; y += 2) {
      const point = warpLabOptics([x, y])
      expect(Math.hypot(point[0] - x, point[1] - y)).toBeLessThanOrEqual(4)
    }
  }
})

test('calm mode protects the central label and still bends the shoulder', () => {
  expect(calmLabOptics([155, 57])).toEqual([155, 57])
  expect(calmLabOptics([145, 43])[1]).toBeGreaterThan(43)
  expect(calmLabOptics([145, 33])).toEqual([145, 33])
})
