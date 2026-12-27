import { classifyChannelCategory } from '../data/channelCategories'
import type { Channel } from '../data/types'

export function createGuideCategoryCache(classify = classifyChannelCategory) {
  const cache = new WeakMap<Channel, ReturnType<typeof classifyChannelCategory>>()
  return (channel: Channel) => {
    let result = cache.get(channel)
    if (!result) {
      result = classify(channel)
      cache.set(channel, result)
    }
    return result
  }
}
