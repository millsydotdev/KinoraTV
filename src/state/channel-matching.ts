import type { Channel, StreamVariant } from '../data/types'
import { extractChannelLocation, formatServerLabel } from '../data/channelCategories'
import type { PlaylistSource } from './playlists'
import { cleanChannelTitle } from './playlists'
import type { GuideMatch } from './guides'

export interface ChannelSourceLike {
  id: string
  name: string
  origin?: string
}

type MatchMap = ReadonlyMap<string, GuideMatch>

const GENERIC_NAMES = new Set(['same', 'test', 'channel', 'tv', 'hd', 'live', 'stream', 'backup', 'null', 'undefined'])

export function regionalFeed(id: string | null | undefined): string {
  const raw = id?.trim() ?? ''
  if (!raw) return ''
  const [, feed = ''] = raw.split('@')
  let feedClean = feed.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
  if (!feedClean || /^(sd|hd|fhd|uhd|4k|ukhd|uksd|ushd|ussd)$/.test(feedClean)) return ''
  for (const q of ['fhd', 'uhd', 'hd', 'sd', '4k']) {
    if (feedClean.endsWith(q) && feedClean.length > q.length) {
      feedClean = feedClean.slice(0, -q.length)
      break
    }
  }
  return feedClean
}

/**
 * Canonicalises a `tvg-id` so equivalent channel identifiers across playlists
 * (such as `BBCOne.uk@HD`, `bbc.one.uk`, `BBCOne.uk`, or `QVCUK.uk` and `QVC.uk@SD`)
 * resolve to the same deterministic key immediately, without depending on whether
 * background XMLTV guides have finished loading. Regional feeds (`@Scotland`, `@Wales`,
 * `@London`) remain distinct so regional channels are never collapsed together.
 */
export function canonicalTvgId(id: string | null | undefined): string {
  const raw = id?.trim() ?? ''
  if (!raw) return ''
  const [channel = ''] = raw.split('@')
  const effectiveFeed = regionalFeed(raw)
  const dot = channel.lastIndexOf('.')
  if (dot > 0) {
    const stem = channel.slice(0, dot)
    const country = channel.slice(dot + 1).replace(/[0-9]+$/, '')
    if (country.length === 2 && /^[a-zA-Z]{2}$/.test(country)) {
      let plain = stem.replace(/\[[^\]]*\]/g, '').replace(/[^a-zA-Z0-9]/g, '')
      for (const q of ['FHD', 'UHD', 'HD', 'SD', '4K']) {
        if (plain.endsWith(q) && plain.length > q.length) {
          plain = plain.slice(0, -q.length)
          break
        }
      }
      const cc = country.toLowerCase()
      let low = plain.toLowerCase()
      if (low.endsWith(cc) && low.length > cc.length + 2) {
        low = low.slice(0, -cc.length)
      }
      if (low) {
        return `${low}.${cc}${effectiveFeed ? `@${effectiveFeed}` : ''}`
      }
    }
  }
  return `${channel.toLowerCase()}${effectiveFeed ? `@${effectiveFeed}` : ''}`
}

const QUALITY_4K_RE = /\b(uhd|4k|2160p)\b/i
const QUALITY_FHD_RE = /\b(fhd|1080p)\b/i
const QUALITY_720P_RE = /\b720p\b/i
const QUALITY_HD_RE = /\b(hd|fhd|1080p|uhd|4k)\b/i

/** Collapse channels with a shared canonical tvg-id, unambiguous XMLTV identity, or strong multi-evidence metadata. */
export function combineChannels(channels: Channel[], sources: (PlaylistSource | ChannelSourceLike)[], matches: MatchMap): Channel[] {
  // Union-find over identity keys. A channel's canonical tvg-id is its base identity and does
  // not depend on guides. A resolved guide channel joins identities together, keyed by the
  // canonical guide channel id (not the guide that supplied it, so the same channel resolved
  // through two guides stays one channel). The only split is a genuine conflict: a channel
  // whose tvg-id group already resolved to a different guide channel is kept apart.
  const parent = new Map<string, string>()
  // Every component has zero or one resolved Guide identity: two different
  // non-empty identities cannot be unioned. Don't allocate a Set per channel.
  const identities = new Map<string, string>()
  const find = (key: string): string => {
    let root = key
    while (parent.get(root) !== root) root = parent.get(root)!
    let node = key
    while (node !== root) {
      const next = parent.get(node)!
      parent.set(node, root)
      node = next
    }
    return root
  }
  const add = (key: string, identity?: string) => {
    if (parent.has(key)) return
    parent.set(key, key)
    if (identity) identities.set(key, identity)
  }
  const union = (a: string, b: string): boolean => {
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) return true
    const ia = identities.get(ra)
    const ib = identities.get(rb)
    if (ia !== undefined && ib !== undefined && ia !== ib) return false
    parent.set(rb, ra)
    if (ia === undefined && ib !== undefined) identities.set(ra, ib)
    identities.delete(rb)
    return true
  }

  const keys: string[] = []
  const locations = new Map<Channel, ReturnType<typeof extractChannelLocation>>()
  const fastSingleSourceLarge = channels.length > 1000 && sources.length <= 1
  channels.forEach((channel, index) => {
    const tvg = canonicalTvgId(channel.tvgId)
    let nameKey: string | null = null
    if (!fastSingleSourceLarge || !tvg) {
      const loc = extractChannelLocation(channel)
      locations.set(channel, loc)
      const cleanName = cleanChannelTitle(channel.name).toLowerCase().replace(/[^a-z0-9]/g, '')
      const countryCode = loc.countryCode?.toLowerCase()
      const hasStrongEvidence = cleanName.length >= 3 && !GENERIC_NAMES.has(cleanName) && Boolean(countryCode)
      nameKey = hasStrongEvidence && countryCode
        ? `name:${cleanName}.${countryCode}${loc.region ? `@${loc.region.toLowerCase().replace(/[^a-z0-9]/g, '')}` : ''}`
        : null
    }

    const base = tvg ? `tvg:${tvg}` : (nameKey ?? `single:${index}`)
    add(base)
    keys.push(base)

    if (tvg && nameKey) {
      add(nameKey)
      union(base, nameKey)
    }

    const match = matches.get(channel.id)
    if (match?.state !== 'matched') return
    const rf = regionalFeed(channel.tvgId)
    const mc = canonicalTvgId(match.channel).split('@')[0] + (rf ? `@${rf}` : '')
    const guideKey = `guide:${mc}`
    add(guideKey, mc)
    if (!union(base, guideKey)) keys[index] = guideKey
  })

  const buckets = new Map<string, Channel[]>()
  channels.forEach((channel, index) => {
    const root = find(keys[index]!)
    const group = buckets.get(root)
    if (group) group.push(channel)
    else buckets.set(root, [channel])
  })

  const sourceOrder = new Map(sources.map((source, index) => [source.id, index]))
  const sourceById = new Map(sources.map((source) => [source.id, source]))
  const groups = [...buckets.values()]
  const combined = groups.map((group): Channel => {
    if (group.length === 1) {
      const primary = group[0]!
      if (primary.xtreamStreamId && primary.sourceId && primary.catchupSourceId !== primary.sourceId) {
        return { ...primary, catchupSourceId: primary.sourceId }
      }
      return primary
    }
    group.sort((a, b) => (sourceOrder.get(a.sourceId ?? '') ?? Number.MAX_SAFE_INTEGER) - (sourceOrder.get(b.sourceId ?? '') ?? Number.MAX_SAFE_INTEGER))
    const primary = group[0]!
    const matchedMember = group.find((channel) => matches.get(channel.id)?.state === 'matched') ?? primary
    // The visible combined row retains primary.id/sourceId. Matching
    // programme/channel identifiers does not establish artwork ownership:
    // the primary's absent or unusable logo must fall back to its own mark,
    // never to bytes declared by another source. Variants keep their own art.
    const streamOptions: StreamVariant[] = group.map((channel, vIdx) => {
      const loc = locations.get(channel) ?? extractChannelLocation(channel)
      const is4k = QUALITY_4K_RE.test(channel.name)
      const isFhd = QUALITY_FHD_RE.test(channel.name)
      const is720p = QUALITY_720P_RE.test(channel.name)
      const isHd = channel.hd || is720p || QUALITY_HD_RE.test(channel.name)
      const isSd = /\b(sd|480p|576p)\b/i.test(channel.name)
      const quality = is4k ? '4K' : isFhd ? 'FHD' : is720p ? '720p' : isHd ? 'HD' : isSd ? 'SD' : null
      // Source label is not a measured pixel dimension. No inferred resolution for unknown streams.
      const resolution = null
      const src = channel.sourceId ? sourceById.get(channel.sourceId) : undefined
      const sourceName = src?.name ?? 'Unknown source'
      const variant: StreamVariant = {
        id: `${channel.sourceId ?? 'src'}:${channel.id}`,
        channelId: channel.id,
        sourceId: channel.sourceId ?? '',
        sourceName,
        providerChannelId: channel.id.split('~')[1] ?? channel.id,
        groupName: channel.group,
        country: loc.country ?? null,
        region: loc.region ?? null,
        language: null,
        protocol: /\.m3u8(?:[?#]|$)/i.test(channel.streamUrl ?? '') ? 'HLS' : undefined,
        format: /\.m3u8(?:[?#]|$)/i.test(channel.streamUrl ?? '') ? 'HLS source' : 'Source stream',
        resolution,
        quality,
        tvgId: channel.tvgId,
        logoUrl: channel.logoUrl,
        availability: channel.streamUrl ? 'untested' : 'unavailable',
        lastChecked: null,
        lastCheckMessage: channel.streamUrl ? null : 'No stream address available',
        lastError: null,
        streamUrl: channel.streamUrl,
      }
      variant.name = formatServerLabel(variant, vIdx + 1)
      return variant
    })

    const categories = [...new Map(group.flatMap((channel) => channel.categories).map((label) => [label.toLocaleLowerCase(), label])).values()]
    const sourceIds = [...new Set(group.flatMap((channel) => channel.sourceId ? [channel.sourceId] : []))]
    const displayName = group.length > 1 && primary.name.includes('[') ? cleanChannelTitle(primary.name) : primary.name
    const archiveMember = group.find((channel) => channel.tvArchive === 1) ?? primary

    return {
      ...primary,
      name: displayName,
      tvgId: matchedMember.tvgId ?? primary.tvgId,
      logoUrl: primary.logoUrl,
      categories,
      group: categories.join('; '),
      memberIds: group.map((channel) => channel.id),
      sourceIds,
      streamOptions,
      tvArchive: archiveMember.tvArchive,
      tvArchiveDuration: archiveMember.tvArchiveDuration,
      xtreamStreamId: archiveMember.xtreamStreamId,
      catchupSourceId: archiveMember.xtreamStreamId ? archiveMember.sourceId ?? undefined : undefined,
      catchupPublication:archiveMember.xtreamPlaybackPublication,
    }
  })

  // In large multi-playlist catalogues (> 20 channels) when EPG matches exist, surface channels
  // with active EPG listings first so the default Live TV view leads with scheduled broadcasts.
  if (combined.length > 20 && matches.size > 0) {
    const isMatched = (c: Channel) => (c.memberIds ?? [c.id]).some((id) => matches.get(id)?.state === 'matched')
    if (combined.some(isMatched)) {
      const matched: Channel[] = []
      const unmatched: Channel[] = []
      for (const c of combined) {
        if (isMatched(c)) matched.push(c)
        else unmatched.push(c)
      }
      return [...matched, ...unmatched]
    }
  }

  return combined
}

type GuideProjection = {
  channels: Channel[]
  sources: ChannelSourceLike[]
  rows: Channel[]
  matches: MatchMap
}

function hasChangedResolvedGuideIdentity(previous: MatchMap, next: MatchMap): boolean {
  for (const [id, before] of previous) {
    if (before.state !== 'matched') continue
    const after = next.get(id)
    if (after?.state !== 'matched' || after.guide !== before.guide ||
        after.channel !== before.channel || after.manual !== before.manual) return true
  }
  return false
}

/** Only reuse an unchanged, ordered lineup produced from the very same immutable
 * inputs. Guide matches can change grouping, the matched TVG ID and sort order.
 * Source replacement, ambiguous raw IDs and changed member order fail closed. */
export function projectGuideChannels(
  channels: Channel[], sources: ChannelSourceLike[], matches: MatchMap, previous?: GuideProjection,
): GuideProjection {
  const rows = combineChannels(channels, sources, matches)
  if (previous && !hasChangedResolvedGuideIdentity(previous.matches, matches) &&
      previous.channels === channels && previous.sources === sources &&
      rows.length === previous.rows.length && new Set(channels.map(c => c.id)).size === channels.length &&
      rows.every((row, i) => {
        const prior = previous.rows[i]!
        if (row === prior) return true
        const members = row.memberIds
        return Boolean(members?.length && row.id === prior.id && row.sourceId === prior.sourceId &&
          row.tvgId === prior.tvgId && members.length === prior.memberIds?.length &&
          members.every((id, j) => id === prior.memberIds?.[j]))
      })) return previous
  return { channels, sources, rows, matches }
}
