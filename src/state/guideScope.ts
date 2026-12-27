import type { Channel } from '../data/types'
import type { GuideAnswer } from '../lib/native'
import type { GuideSource, Mapping } from './guides'

export type GuideWindowReadiness = 'loading' | 'ready' | 'failed' | 'unavailable'

type GuideBinding = { source: string; tvgId: string | null; identity: string; generation: string }
type GuideBindings = ReadonlyMap<string, GuideBinding>

export function guideDisplayBindings(guides: GuideSource[], mappings: Mapping[], channels: Iterable<Channel>, previous?: GuideBindings): GuideBindings {
  const byPlaylist = new Map<string, GuideSource[]>()
  const byId = new Map(guides.map(guide => [guide.id, guide]))
  for (const guide of guides) {
    for (const source of guide.playlists) {
      const list = byPlaylist.get(source) ?? []
      list.push(guide)
      byPlaylist.set(source, list)
    }
  }
  const stamp = (owners: GuideSource[], manualId?: string) => ({
    identity: JSON.stringify([manualId, owners.map(g => [g.id, g.origin, g.addedAt, g.url])]),
    generation: JSON.stringify(owners.map(g => g.summary ? [g.summary.publication, g.summary.fetchedAt] : null)),
  })
  const automatic = new Map<string, ReturnType<typeof stamp>>()
  for (const [source, owners] of byPlaylist) automatic.set(source, stamp(owners))
  const manual = new Map(mappings.map(m => [m.channel, m]))
  const next = new Map<string, GuideBinding>()
  let changed = false
  for (const { id, sourceId: source, tvgId } of channels) {
    if (!source) continue
    const pick = manual.get(id)
    const owner = pick && byId.get(pick.guide)
    const scope = pick ? (owner && stamp([owner], pick.xmltvId)) : tvgId && automatic.get(source)
    if (!scope) continue
    const old = previous?.get(id)
    if (old && old.source === source && old.tvgId === tvgId &&
        old.identity === scope.identity && old.generation === scope.generation) {
      next.set(id, old)
    } else {
      changed = true
      next.set(id, { source, tvgId, ...scope })
    }
  }
  return previous && !changed && previous.size === next.size ? previous : next
}

export function changedGuideMembers(before: GuideBindings, after: GuideBindings) {
  const changed = new Set<string>()
  for (const [id, owner] of before) if (after.get(id) !== owner) changed.add(id)
  for (const id of after.keys()) if (!before.has(id)) changed.add(id)
  return changed
}

export function withoutGuideMembers(index: Map<number, Set<string>>, changed: ReadonlySet<string>) {
  let result = index
  for (const [day, ids] of index) {
    let kept = ids
    for (const id of changed) {
      if (!ids.has(id)) continue
      if (kept === ids) kept = new Set(ids)
      kept.delete(id)
    }
    if (kept === ids) continue
    if (result === index) result = new Map(index)
    if (kept.size) result.set(day, kept)
    else result.delete(day)
  }
  return result
}

export function retainGuideFallback<M, P>(
  snapshot: { matches: Map<string, M>; days: Map<number, Map<string, P>> },
  before: GuideBindings,
  after: GuideBindings,
) {
  // Partial days can come from different owners. The latest match alone cannot vouch for older dates.
  const stillBound = (id: string) => {
    const old = before.get(id), next = after.get(id)
    return old && next && old.source === next.source && old.tvgId === next.tvgId && old.identity === next.identity
  }
  let matches = snapshot.matches
  for (const id of snapshot.matches.keys()) {
    if (stillBound(id)) continue
    if (matches === snapshot.matches) matches = new Map(snapshot.matches)
    matches.delete(id)
  }
  if (matches === snapshot.matches) return { matches, days: snapshot.days }
  const days = new Map(snapshot.days)
  for (const [day, rows] of snapshot.days) {
    let kept = rows
    for (const id of rows.keys()) {
      if (matches.has(id)) continue
      if (kept === rows) kept = new Map(rows)
      kept.delete(id)
    }
    if (kept.size) days.set(day, kept)
    else days.delete(day)
  }
  return { matches, days }
}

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
  const admittedOwners = new Set<string>()
  for (const channel of channels) {
    const { owners } = scope(channel)
    let complete = owners.length > 0
    for (const [guide, id] of owners) {
      if (confirmations.get(guide)?.has(id)) admittedOwners.add(guide)
      else complete = false
    }
    if (complete) checked.push(channel.id)
    else incomplete.push(channel.id)
  }
  const admitted = answers.filter((answer) => admittedOwners.has(answer.guide))
  return { checked, incomplete, admitted }
}
