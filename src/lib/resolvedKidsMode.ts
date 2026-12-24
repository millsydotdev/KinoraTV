import type { Resolved } from '../data/refs'
import { isChannelKidSafe, isTitleKidSafe } from './kidsMode'

/** Identical deny decisions for routed video and the persistent player. A source can only deny. */
export function isResolvedPlaybackRestrictedForKids(resolved: Resolved): boolean {
  if (resolved.kind === 'channel') return !isChannelKidSafe(resolved.item)
  if (resolved.kind === 'movie') {
    if ('kidSafetySourceUnverified' in resolved.item && resolved.item.kidSafetySourceUnverified === true) return true
    return 'certificate' in resolved.item && !isTitleKidSafe(resolved.item)
  }
  if (resolved.kind === 'episode' && resolved.series) {
    if ('kidSafetySourceUnverified' in resolved.series && resolved.series.kidSafetySourceUnverified === true) return true
    return 'certificate' in resolved.series && !isTitleKidSafe(resolved.series)
  }
  return false
}
