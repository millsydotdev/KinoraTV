import { useEffect, useMemo, useReducer } from 'react'
import { getCustomArtwork, type CustomArtworkType } from '../state/customArtwork'
import type { AudioTrackState } from '../state/mediaLibrary'

const audioArtworkTypes: Partial<Record<NonNullable<AudioTrackState['mediaType']>, CustomArtworkType>> = {
  music: 'album-artwork',
  podcast: 'podcast-artwork',
  audiobook: 'audiobook-cover',
}

/** Uses the exact stored audio identity even when the source did not supply an image. */
export function useAudioTrackArtwork(track: AudioTrackState | null) {
  const contentId = track ? `audio:${track.id}` : undefined
  const artworkType = track?.mediaType ? audioArtworkTypes[track.mediaType] : undefined
  const [revision, refresh] = useReducer((previous: number) => previous + 1, 0)

  useEffect(() => {
    if (!contentId || !artworkType) return
    window.addEventListener('kinora:custom-artwork-changed', refresh)
    // Also read any saved artwork hydrated between the initial render and this subscription.
    refresh()
    return () => window.removeEventListener('kinora:custom-artwork-changed', refresh)
  }, [contentId, artworkType])

  const assignment = useMemo(() => {
    if (!contentId || !artworkType) return undefined
    return getCustomArtwork(contentId, artworkType)
  }, [contentId, artworkType, revision])
  const custom = assignment?.dataUrl || ''
  const source = track?.artworkUrl || ''

  return {
    contentId,
    src: custom || source,
    candidateSrcs: custom && source ? [source] : [],
    imageKey: `${contentId ?? ''}:${artworkType ?? ''}:${assignment?.updatedAt ?? 'auto'}`,
  }
}
