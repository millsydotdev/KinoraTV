import { describe, expect, it } from 'vitest'
import { formatStorageBytes } from './storageBytes'

describe('storage byte display policy', () => {
  it.each([null, undefined, NaN, Infinity, -1, 0])('formats unavailable and zero values safely (%s)', (bytes) => {
    expect(formatStorageBytes(bytes)).toBe('0 B')
  })
  it.each([
    [0.5, '0.5 B'], [1, '1.0 B'], [1023, '1023.0 B'], [1024, '1.00 KB'],
    [10240, '10.0 KB'], [1024 ** 3, '1.00 GB'], [1024 ** 5, '1.00 PB'],
  ] as const)('formats %s bytes as %s', (bytes, display) => {
    expect(formatStorageBytes(bytes)).toBe(display)
  })
})
