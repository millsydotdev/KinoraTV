import { describe, expect, it } from 'vitest'
import { describeSavedVideo, findSavedVideo, offlineAudioTrack } from './downloadPlayback'
import type { DownloadItem } from './native'

const video = {
  id: 'dl-abcd12345678', url: 'https://fixture.example/provider.mp4', title: 'Saved Moon',
  kind: 'movie', extension: 'mp4', artworkUrl: null, status: 'completed',
  downloadedBytes: 40, totalBytes: 40, speedBps: 0, etaSeconds: null,
  errorMessage: null, filePath: null, createdAt: 1, completedAt: 2,
} satisfies DownloadItem
const ref = 'download:dl-abcd12345678/video.mp4'

describe('saved download playback identity', () => {
  it('requires the native saved id and extension, and rejects path suffixes and nonvideo items', () => {
    expect(findSavedVideo(ref, [{ ...video, id: 'different' }, video])).toBe(video)
    expect(findSavedVideo(ref, [{ ...video, extension: 'mkv' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, status: 'paused' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, kind: 'audio' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, kind: 'book' }])).toBeNull()
    expect(findSavedVideo(`${ref}/../other`, [video])).toBeNull()
  })

  it('only enables the platform-aware local URL with a trusted match, with no fabricated metadata', () => {
    expect(describeSavedVideo(ref)?.streamUrl).toBeNull()
    const played = describeSavedVideo(ref, video)
    expect(played).toMatchObject({
      title: 'Saved Moon', meta: 'Offline playback',
      streamUrl: 'kstream://localhost/downloads/dl-abcd12345678/video.mp4',
      item: { name: 'Saved Moon', year: null, extension: 'mp4' },
    })
    expect(played?.item).not.toHaveProperty('runtime')
    expect(played?.item).not.toHaveProperty('audio')
    expect(describeSavedVideo(ref, { ...video, id: 'different' })).toBeUndefined()
  })

  it('builds only a completed saved audio track, never from its provider URL', () => {
    expect(offlineAudioTrack(video)).toBeNull()
    expect(offlineAudioTrack({ ...video, kind: 'audio', status: 'queued' })).toBeNull()
    const track = offlineAudioTrack({ ...video, kind: 'audio', title: 'Saved Podcast', extension: 'mp3' })
    expect(track).toEqual({
      id: 'download:dl-abcd12345678', name: 'Saved Podcast',
      provider: 'Saved download', mediaType: 'stream',
      streamUrl: 'kstream://localhost/downloads/dl-abcd12345678/video.mp3',
    })
  })
})
