/** Keep a catalogue generation once, not as a prefix on every requested channel ID. */
export function createGuideRequestTracker() {
  let generation: string | undefined
  let byDay = new Map<number, Set<string>>()

  return {
    forDay(key: string, day: number): Set<string> {
      if (key !== generation) {
        generation = key
        // Late completions hold only their old day set; they cannot clear a retry in this generation.
        byDay = new Map()
      }

      let channels = byDay.get(day)
      if (!channels) {
        channels = new Set()
        byDay.set(day, channels)
      }
      return channels
    },
    isCurrent(key: string, day: number, channels: Set<string>): boolean {
      return generation === key && byDay.get(day) === channels
    },
  }
}
