export const PODCAST_SUBSCRIPTIONS_STORAGE_KEY = 'kinora.podcast.subscriptions.v1'
export const PODCAST_EPISODES_STORAGE_KEY = 'kinora.podcast.episodes.v1'
export const PODCAST_PROGRESS_STORAGE_KEY = 'kinora.podcast.progress.v1'

export function podcastStorageKey(key: string, profileId = 'default'): string {
  return profileId === 'default' ? key : `${key}.${profileId}`
}
