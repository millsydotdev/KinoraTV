export const OPEN_AUDIO_NOW_PLAYING = 'kinora:open-audio-now-playing'

export interface AudioNowPlayingRequest {
  trackId: string
  opener: HTMLButtonElement
}

export function requestAudioNowPlaying(trackId: string, opener: HTMLButtonElement) {
  window.dispatchEvent(new CustomEvent<AudioNowPlayingRequest>(OPEN_AUDIO_NOW_PLAYING, { detail: { trackId, opener } }))
}
