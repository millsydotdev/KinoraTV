import { addDays } from '../data/channels'
import type { Programme } from '../data/types'
import type { GuideWindowReadiness } from '../state/guideScope'

type OwnedEpgWindow = {
  at: number
  nextDay: number
  todayState: GuideWindowReadiness
  tomorrowState: GuideWindowReadiness
  currentCandidate?: Programme
  nextCandidate?: Programme
}

/**
 * Both presentation hosts own their existing scoped Guide reads. This seam uses
 * their confirmation receipts without starting requests or promoting retained data.
 */
export function presentOwnedEpgWindow({
  at, nextDay, todayState, tomorrowState, currentCandidate, nextCandidate,
}: OwnedEpgWindow) {
  const currentInWindow = currentCandidate && currentCandidate.start <= at && at < currentCandidate.stop
    ? currentCandidate : undefined
  const upcoming = nextCandidate && nextCandidate.start > at ? nextCandidate : undefined
  const sameDay = upcoming && upcoming.start < nextDay ? upcoming : undefined
  const tomorrow = upcoming && upcoming.start >= nextDay && upcoming.start < addDays(nextDay, 1) ? upcoming : undefined
  return {
    current: todayState === 'ready' ? currentInWindow : undefined,
    lastKnownCurrent: todayState === 'loading' || todayState === 'failed' ? currentInWindow : undefined,
    next: todayState === 'ready' ? sameDay ?? (tomorrowState === 'ready' ? tomorrow : undefined) : undefined,
    todayState,
    nextState: sameDay || todayState !== 'ready' ? todayState : tomorrowState,
  }
}

export function missingEpgSlot(status: GuideWindowReadiness, slot: 'now' | 'next') {
  return status === 'loading' ? 'Checking listings…'
    : status === 'failed' ? 'Could not check this listing'
      : status === 'unavailable' ? 'Guide listing unavailable'
        : slot === 'now' ? 'Nothing scheduled now' : 'No next programme listed'
}
