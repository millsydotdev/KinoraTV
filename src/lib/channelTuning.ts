import type { Channel } from '../data/types'

export type ChannelTuningResult =
  | { status: 'matched'; channel: Channel }
  | { status: 'missing' }
  | { status: 'ambiguous' }

/**
 * Build from one current, authorized channel projection. Rebuild when the
 * profile, source catalogue, or visible ordering changes. This index never
 * admits playback or merges independently owned channels by name or number.
 */
export function createChannelTuningIndex(rows: readonly Channel[]) {
  const channels = rows.filter(row => !row.isDivider)
  const rowIds = channels.map(row => [...new Set([row.id, ...(row.memberIds ?? [])])])
  const claims = new Map<string, number[]>()
  rowIds.forEach((ids, position) => {
    for (const id of ids) {
      if (!id) continue
      const owners = claims.get(id)
      if (owners) owners.push(position)
      else claims.set(id, [position])
    }
  })

  // A shared alias retires every overlapping row, including transitive claims.
  const blocked = new Set<number>()
  const pending: number[] = []
  const block = (position: number) => {
    if (!blocked.has(position)) {
      blocked.add(position)
      pending.push(position)
    }
  }
  for (const owners of claims.values()) if (owners.length > 1) owners.forEach(block)
  const visitedIds = new Set<string>()
  while (pending.length) {
    const position = pending.pop()!
    for (const id of rowIds[position]!) {
      if (visitedIds.has(id)) continue
      visitedIds.add(id)
      claims.get(id)?.forEach(block)
    }
  }

  const numbers = new Map<number, number | null>()
  channels.forEach((row, position) => {
    if (!Number.isSafeInteger(row.number) || row.number <= 0) return
    numbers.set(row.number, numbers.has(row.number) || blocked.has(position) ? null : position)
  })

  const at = (position: number): ChannelTuningResult => {
    const channel = channels[position]
    if (!channel) return { status: 'missing' }
    if (!channel.id || blocked.has(position)) return { status: 'ambiguous' }
    return { status: 'matched', channel }
  }
  const resolveId = (id: string): ChannelTuningResult => {
    const owners = claims.get(id)
    if (!owners?.length) return { status: 'missing' }
    if (owners.length !== 1) return { status: 'ambiguous' }
    return at(owners[0]!)
  }
  return {
    get(id: string): Channel | undefined {
      const result = resolveId(id)
      return result.status === 'matched' ? result.channel : undefined
    },
    resolveId,
    resolveNumber(digits: string): ChannelTuningResult {
      if (!/^[1-9][0-9]*$/.test(digits)) return { status: 'missing' }
      const number = Number(digits)
      if (!Number.isSafeInteger(number)) return { status: 'missing' }
      const position = numbers.get(number)
      if (position === null) return { status: 'ambiguous' }
      return position === undefined ? { status: 'missing' } : at(position)
    },
    step(id: string, delta: -1 | 1): ChannelTuningResult {
      const owners = claims.get(id)
      if (!owners?.length || !channels.length) return { status: 'missing' }
      const current = resolveId(id)
      if (current.status !== 'matched') return current
      const position = owners[0]!
      return at((position + delta + channels.length) % channels.length)
    },
    search(query: string): Channel[] {
      const q = query.trim().toLowerCase()
      return channels.filter((row, position) => !blocked.has(position) && Boolean(row.id) &&
        (!q || row.name.toLowerCase().includes(q) || row.cleanName?.toLowerCase().includes(q) || String(row.number) === q))
    },
  }
}
