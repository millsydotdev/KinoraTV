export interface PlayerTrackReadout {
  readyForItem: boolean
  audioCount: number
  subtitleCount: number
  subtitleFileAttached: boolean
}

/** Roster entries do not establish codec audibility, caption cues or output hardware. */
export function describePlayerTrackDiagnostics(facts: PlayerTrackReadout) {
  if (!facts.readyForItem) {
    return { audio: 'Not reported for this item yet', subtitles: 'Not reported for this item yet' }
  }
  const reported = (count: number) => count + (count === 1 ? ' track reported' : ' tracks reported')
  return {
    audio: facts.audioCount > 0 ? reported(facts.audioCount) : 'No audio track details reported',
    // Native media can list the same attached track. Do not double-count a file,
    // and do not imply that attaching it means its cues are currently rendered.
    subtitles: facts.subtitleFileAttached
      ? 'Subtitle file attached'
      : facts.subtitleCount > 0 ? reported(facts.subtitleCount) : 'No subtitle track details reported',
  }
}
