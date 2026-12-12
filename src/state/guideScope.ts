import type { Channel } from '../data/types'
import type { GuideAnswer } from '../lib/native'
import type { GuideSource, Mapping } from './guides'

export type GuideWindowReadiness = 'loading' | 'ready' | 'failed' | 'unavailable'

export function createGuideScope(guides: GuideSource[], mappings: Mapping[]) {
  const guideById = new Map(guides.map((guide) => [guide.id, guide]))
  const guidesByPlaylist = new Map<string, GuideSource[]>()
  const manual = new Map(mappings.map((mapping) => [mapping.channel, mapping]))
  for (const guide of guides) {
    for (const source of guide.playlists) {
      const list = guidesByPlaylist.get(source) ?? []
      list.push(guide)
      guidesByPlaylist.set(source, list)
    }
  }
  return (channel: Channel) => {
    const chosen = manual.get(channel.id)
    const chosenGuide = chosen && guideById.get(chosen.guide)
    const id = chosen ? chosen.xmltvId : channel.tvgId
    const candidates = chosen
      ? (chosenGuide ? [chosenGuide] : [])
      : (channel.sourceId ? guidesByPlaylist.get(channel.sourceId) ?? [] : [])
    return {
      importing: Boolean(id && candidates.some((guide) => guide.status === 'importing')),
      pendingCacheIds: id ? candidates.filter((guide) => !guide.summary).map((guide) => guide.id) : [],
      owners: id ? candidates.filter((guide) => guide.summary).map((guide) => [guide.id, id] as const) : [],
    }
  }
}

/**
 * A completed day query needs each requested channel ID acknowledged by its actual guide.
 * Rust emits an explicit match with channel:null for an unknown ID; that is not the same
 * as an absent receipt or a guide whose cache was not loaded. Unrelated feeds cannot settle a scope.
 */
export function readGuideScopeReceipts(
  channels: Channel[],
  scope: ReturnType<typeof createGuideScope>,
  answers: GuideAnswer[],
) {
  const confirmations = new Map<string, Set<string> | null>()
  for (const answer of answers) {
    if (confirmations.has(answer.guide) || !answer.loaded) confirmations.set(answer.guide, null)
    else {
      const ids = new Set(answer.matches.map((match) => match.id))
      confirmations.set(answer.guide, ids.size === answer.matches.length ? ids : null)
    }
  }
  const checked: string[] = []
  const incomplete: string[] = []
  for (const channel of channels) {
    const { owners } = scope(channel)
    if (owners.length > 0 && owners.every(([guide, id]) => confirmations.get(guide)?.has(id))) {
      checked.push(channel.id)
    } else incomplete.push(channel.id)
  }
  return { checked, incomplete }
}
