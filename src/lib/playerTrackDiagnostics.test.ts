import { describe, expect, it } from 'vitest'
import { describePlayerTrackDiagnostics } from './playerTrackDiagnostics'

describe('Player diagnostic track provenance', () => {
  const empty = { readyForItem: true, audioCount: 0, subtitleCount: 0, subtitleFileAttached: false }

  it('does not infer default audio or absent subtitles from an empty roster', () => {
    expect(describePlayerTrackDiagnostics(empty)).toEqual({
      audio: 'No audio track details reported', subtitles: 'No subtitle track details reported',
    })
  })
  it('admits an app-attached subtitle without implying active cues or rediscovery as a manifest track', () => {
    for (const subtitleCount of [0, 1]) {
      expect(describePlayerTrackDiagnostics({ ...empty, subtitleCount, subtitleFileAttached: true }).subtitles)
        .toBe('Subtitle file attached')
    }
  })
  it('describes positive rosters neutrally and withholds old details until the selected decoder belongs to the item', () => {
    const found = { ...empty, audioCount: 1, subtitleCount: 2 }
    expect(describePlayerTrackDiagnostics(found)).toEqual({
      audio: '1 track reported', subtitles: '2 tracks reported',
    })
    expect(describePlayerTrackDiagnostics({ ...found, readyForItem: false, subtitleFileAttached: true })).toEqual({
      audio: 'Not reported for this item yet', subtitles: 'Not reported for this item yet',
    })
  })
})
