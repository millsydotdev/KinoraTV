// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { getMusicHistoryStorage, readMusicHistory } from './musicHistory'

describe('music history browser storage availability', () => {
  it('keeps denied browser storage distinct from an empty server projection', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => { throw new Error('fixture storage denied') },
    })
    try {
      expect(getMusicHistoryStorage()).toBeNull()
      expect(readMusicHistory(null, 'browser-profile-fixture')).toEqual({
        raw: null,
        entries: [],
        unavailable: true,
      })
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
      else Reflect.deleteProperty(window, 'localStorage')
    }
  })
})
