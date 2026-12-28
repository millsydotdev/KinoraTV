/**
 * Media Server Integration exports.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

export * from './types'
export * from './jellyfin'
export * from './emby'
export * from './plex'
export * from './manager'
export {
  MEDIA_SERVER_AUDIO_REF_PREFIX,
  makeMediaServerMusicStreamRef,
  makeMediaServerMusicTrackId,
  mediaServerMusicAudioTrack,
  parseMediaServerMusicStreamRef,
  type MediaServerMusicCatalogue,
  type MediaServerMusicTrack,
} from './musicCatalogue'
