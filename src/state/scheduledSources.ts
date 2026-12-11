import type { Channel } from '../data/types'
import type { Recording, ScheduledSourceBinding } from '../lib/native'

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
