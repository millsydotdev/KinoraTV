import { describe, expect, it, vi } from 'vitest'
import { classifyChannelCategory } from '../data/channelCategories'
import type { Channel } from '../data/types'
import { createGuideCategoryCache } from './guideCategoryCache'

describe('Guide category classification', () => {
  it('reuses classification across passes and respects replacement channel objects', () => {
    const classify = vi.fn(classifyChannelCategory)
    const lookup = createGuideCategoryCache(classify)
    const channels = Array.from({ length: 10000 }, (_, i) => ({
      id: String(i), name: 'News ' + i, group: 'News', categories: ['News'],
    } as Channel))
    for (let pass = 0; pass < 3; pass++) {
      for (const channel of channels) expect(lookup(channel).category).toBeTruthy()
    }
    expect(classify).toHaveBeenCalledTimes(10000)
    const replacement = { ...channels[0]!, name: 'Sports', group: 'Sports', categories: ['Sports'] }
    expect(lookup(replacement)).toEqual(classifyChannelCategory(replacement))
    expect(classify).toHaveBeenCalledTimes(10001)
  })
})
