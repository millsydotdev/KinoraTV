import type { Channel, StreamVariant } from '../data/types'

type Member = Pick<Channel, 'id' | 'sourceId'>
type Row = Pick<Channel, 'id' | 'sourceId' | 'memberIds' | 'streamOptions'>
type OptionIdentity = Pick<StreamVariant, 'id' | 'channelId' | 'sourceId'>
type RowProjection = { readonly primaryId: string; readonly memberIds: readonly string[]; readonly memberSources: ReadonlyMap<string, string | null>; readonly options: readonly OptionIdentity[] }
type Unresolved = { status: 'missing' | 'ambiguous' | 'conflict' }
export type ChannelPinRead = Unresolved | { status: 'default'; optionId: string } | { status: 'pinned'; rawKey: string; optionId: string }
export type ChannelPinSelection = Unresolved | { status: 'selected'; rawKey: string; optionId: string; replacesExisting: boolean }

/**
 * Read-only projection for one already-authorized local profile/current catalogue.
 * The caller supplies raw current members and filtered visible combined rows from
 * the same committed catalogue occurrence. No aliases, profile keys, or transport
 * references are persisted. Rebuild from the current inputs; do not retain this
 * across a profile/filter/source change or use it as a playback admission receipt.
 */
export function projectChannelPreferences(rawMembers: readonly Member[], visibleRows: readonly Row[]) {
  const raw = new Map<string, Member[]>()
  for (const member of rawMembers) {
    const rows = raw.get(member.id) ?? []
    rows.push(member)
    raw.set(member.id, rows)
  }
  const claims = new Map<string, number>()
  const members = visibleRows.map(row => row.memberIds === undefined ? [row.id] : [...row.memberIds])
  // Every visible row claims its primary even if malformed memberIds omit it.
  // Do not count a present primary twice, but retain repeated-member claims.
  members.forEach((ids, i) => {
    const primary = visibleRows[i]!.id
    for (const id of ids.includes(primary) ? ids : [...ids, primary]) {
      claims.set(id, (claims.get(id) ?? 0) + 1)
    }
  })
  const accepted = new Map<string, RowProjection>()
  const ambiguous = new Set<string>()
  const byMember = new Map<string, RowProjection>()
  visibleRows.forEach((row, i) => {
    const ids = members[i]!
    const rowMember = raw.get(row.id)
    if (!ids.length || !ids.includes(row.id) || rowMember?.length !== 1 ||
        rowMember[0]!.sourceId !== row.sourceId ||
        ids.some(id => !id || raw.get(id)?.length !== 1 || claims.get(id) !== 1)) {
      ambiguous.add(row.id)
      for (const id of ids) ambiguous.add(id)
      return
    }
    const projection: RowProjection = {
      primaryId: row.id, memberIds: Object.freeze(ids),
      options: (row.streamOptions ?? []).map(({ id, channelId, sourceId }) => ({ id, channelId, sourceId })),
      memberSources: new Map(ids.map(id => [id, raw.get(id)![0]!.sourceId])),
    }
    accepted.set(row.id, projection)
  })
  // A malformed sibling row must quarantine its whole overlapping projection,
  // not leave a valid-looking primary usable through the pin APIs.
  for (const [primary, projection] of accepted) {
    if (ambiguous.has(primary) || projection.memberIds.some(id => ambiguous.has(id))) {
      accepted.delete(primary)
      ambiguous.add(primary)
      for (const id of projection.memberIds) ambiguous.add(id)
    }
  }
  for (const projection of accepted.values()) {
    for (const id of projection.memberIds) byMember.set(id, projection)
  }
  // Return only current visible primary IDs for exact stored raw member keys.
  // Duplicate preferences for one combined row do not duplicate the visible row.
  function visibleIds(storedKeys: Iterable<string>): ReadonlySet<string> {
    const result = new Set<string>()
    for (const key of storedKeys) {
      const current = byMember.get(key)
      if (current && !ambiguous.has(key) && !ambiguous.has(current.primaryId)) result.add(current.primaryId)
    }
    return result
  }
  function resolveMember(rawKey: string): { status: 'visible'; primaryId: string } | Unresolved {
    if (ambiguous.has(rawKey) || (raw.get(rawKey)?.length ?? 0) > 1) return { status: 'ambiguous' }
    const current = byMember.get(rawKey)
    return current && !ambiguous.has(current.primaryId) ? { status: 'visible', primaryId: current.primaryId } : { status: 'missing' }
  }
  function rowFor(primaryId: string): RowProjection | Unresolved {
    if (ambiguous.has(primaryId)) return { status: 'ambiguous' }
    return accepted.get(primaryId) ?? { status: 'missing' }
  }
  function exactOption(current: RowProjection, optionId: string): OptionIdentity | undefined {
    if (!optionId) return undefined
    const options = current.options
    const matches = options.filter(option => option.id === optionId)
    const option = matches.length === 1 ? matches[0] : undefined
    // combineChannels emits precisely sourceId:channelId for qualified local
    // raw members. An invented option ID must not become an admitted pin.
    return option && option.sourceId && option.id === option.sourceId + ':' + option.channelId &&
      current.memberSources.has(option.channelId) &&
      current.memberSources.get(option.channelId) === option.sourceId ? option : undefined
  }
  function readPin(primaryId: string, pins: Readonly<Record<string, string>>): ChannelPinRead {
    const current = rowFor(primaryId)
    if ('status' in current) return current
    const keys = current.memberIds.filter(key => Object.hasOwn(pins, key))
    if (keys.length > 1) return { status: 'conflict' }
    if (keys.length === 1) {
      const rawKey = keys[0]!
      const optionId = pins[rawKey]
      return typeof optionId === 'string' && exactOption(current, optionId)
        ? { status: 'pinned', rawKey, optionId } : { status: 'missing' }
    }
    const optionId = current.options[0]?.id
    return optionId && exactOption(current, optionId) ? { status: 'default', optionId } : { status: 'missing' }
  }
  // Explicit selection is not a write or remap. Existing unique raw owner key
  // stays the same after primary changes; a new selection targets the visible
  // raw primary only. Conflicting stored keys are never silently coalesced.
  function selectPin(primaryId: string, optionId: string, pins: Readonly<Record<string, string>>): ChannelPinSelection {
    const current = rowFor(primaryId)
    if ('status' in current) return current
    const keys = current.memberIds.filter(key => Object.hasOwn(pins, key))
    if (keys.length > 1) return { status: 'conflict' }
    if (!exactOption(current, optionId)) return { status: 'missing' }
    return { status: 'selected', rawKey: keys[0] ?? current.primaryId, optionId, replacesExisting: keys.length === 1 }
  }
  function favouriteState(primaryId: string, refs: readonly string[]): { present: boolean; writable: boolean } {
    const current = rowFor(primaryId)
    if ('status' in current) return { present: false, writable: false }
    const allowed = new Set(current.memberIds.map(id => 'channel:' + id))
    const matching = refs.filter(ref => allowed.has(ref))
    // Until an exact alias mutation receipt exists, only a single primary ref
    // (or no membership yet) can safely use the existing per-reference writer.
    return { present: matching.length > 0,
      writable: matching.length === 0 || (matching.length === 1 && matching[0] === 'channel:' + primaryId) }
  }
  return { visibleIds, resolveMember, readPin, selectPin, favouriteState }
}

export type ChannelPreferenceProjection = ReturnType<typeof projectChannelPreferences>

/** Read-only Home membership; no raw reference mutation or transport selection. */
export function projectHomeChannelMembership(
  rows: readonly Channel[], projection: ChannelPreferenceProjection,
  hiddenRefs: readonly string[], favouriteRefs: readonly string[],
): { channels: Channel[]; favouriteIds: ReadonlySet<string> } {
  const rawChannelKeys = (refs: readonly string[]) => refs.filter(ref => ref.startsWith('channel:')).map(ref => ref.slice(8))
  const hidden = projection.visibleIds(rawChannelKeys(hiddenRefs))
  const seen = new Set<string>()
  const channels = rows.filter(row => {
    const current = projection.resolveMember(row.id)
    if (current.status !== 'visible' || current.primaryId !== row.id || hidden.has(row.id) || seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
  const favouriteIds = new Set([...projection.visibleIds(rawChannelKeys(favouriteRefs))].filter(id => seen.has(id)))
  return { channels, favouriteIds }
}
