import type { Channel, Programme } from '../data/types'
import type { GuideWindowReadiness } from './guideScope'
import type { ProgrammeCandidate, Recording, ScheduledSourceBinding, SeriesRule } from '../lib/native'

/** A grouped channel alias must never silently record a different provider. */
export function scheduledSourceBindings(
  recordings: readonly Pick<Recording, 'id' | 'channelId' | 'status'>[],
  activeChannels: ReadonlyMap<string, Pick<Channel, 'streamUrl'>>,
): ScheduledSourceBinding[] {
  return recordings.flatMap(({ id, channelId, status }) => {
    if (status !== 'scheduled') return []
    const streamUrl = activeChannels.get(channelId)?.streamUrl
    if (!streamUrl || !/^(?:https?|xtream):\/\//i.test(streamUrl)) return []
    return [{ recordingId: id, channelId, streamUrl }]
  })
}

/** Only the raw listing's recording channel owns a series candidate. */
export function seriesGuideCandidates(
  channels: readonly Channel[],
  rules: readonly SeriesRule[],
  guide: {
    guideWindowReadiness: (day: number, channel: Channel) => GuideWindowReadiness
    schedule: (channel: Channel, day: number, include: (p: Programme) => boolean) => Programme[]
  },
  windows: ReadonlyMap<number, ReadonlyMap<string, readonly Programme[]>>,
  dates: readonly number[],
  now: number,
  evaluated: WeakSet<Programme>,
  includeRow: (row: Programme) => boolean = () => true,
) {
  const active = rules.filter(rule => rule.isActive)
  const all = active.some(rule => rule.channelId === null)
  const targets = new Set(active.map(rule => rule.channelId))
  const candidates: ProgrammeCandidate[] = []
  const claimed: Programme[] = []
  const slots = new Set<string>()
  if (!active.length || !dates.some(day => windows.get(day)?.size)) return { candidates, claimed }
  for (const channel of channels) {
    if (!channel.sourceId || channel.sourceId === 'kinora-server' || (!all && !targets.has(channel.id))) continue
    for (const day of dates) {
      if (!windows.get(day)?.get(channel.id)?.length || guide.guideWindowReadiness(day, channel) !== 'ready') continue
      const rows = guide.schedule(channel, day, row => {
        if (row.channelId !== channel.id || row.stop <= now || claimed.length >= 2000 || !includeRow(row) || slots.has(row.id)) return false
        slots.add(row.id)
        if (evaluated.has(row)) return false
        claimed.push(row)
        return true
      })
      for (const row of rows) {
        candidates.push({
          channelId: channel.id,
          channelName: channel.name,
          channelLogo: channel.logoUrl ?? undefined,
          programmeId: row.id,
          title: row.title,
          description: row.desc || undefined,
          startTime: Math.floor(row.start / 1000),
          endTime: Math.floor(row.stop / 1000),
          isNew: row.isNew,
          isRepeat: row.isRepeat,
        })
      }
      if (claimed.length >= 2000) return { candidates, claimed }
    }
  }
  return { candidates, claimed }
}
