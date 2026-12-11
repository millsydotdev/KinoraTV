// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const vault = vi.hoisted(() => ({ value: null as string | null, failWrites: false }))
vi.mock('../lib/native', async (load) => ({
  ...(await load<typeof import('../lib/native')>()),
  inNativeShell: () => true,
  loadPodcastProfileVault: async () => vault.value,
  savePodcastProfileVault: async (_profileId: string, value: string) => {
    if (vault.failWrites) return false
    vault.value = value
    return true
  },
  clearPodcastProfileVault: async () => { vault.value = null; return true },
}))

import {
  getPodcastEpisodes,
  getPodcastQueue,
  getPodcastQueueRevision,
  getPodcastSubscriptions,
  initializePodcastStorage,
  reloadPodcastProfile,
  savePodcastQueue,
  savePodcastSubscription,
} from './podcastSubscriptions'

describe('native podcast storage migration', () => {
  const feed = { id: 'show', feedUrl: 'https://feed.example/rss?token=private', title: 'Show', episodesCount: 1, subscribedAt: 'now', lastRefreshedAt: 'now' }
  const episode = { id: 'episode', podcastId: 'show', guid: 'one', title: 'Episode', description: '', publishedDate: '', duration: '', audioUrl: 'https://media.example/audio.mp3?token=private', mimeType: 'audio/mpeg' }
  const track = { id: 'episode', name: 'Episode', provider: 'Show', streamUrl: episode.audioUrl, mediaType: 'podcast' as const }

  beforeEach(() => {
    localStorage.clear()
    vault.value = null
    vault.failWrites = false
  })

  it('encrypts migrated feed, episode, and queue data before clearing plaintext', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: 'default' }]))
    localStorage.setItem('kinora.podcast.subscriptions.v1', JSON.stringify([feed]))
    localStorage.setItem('kinora.podcast.episodes.v1', JSON.stringify({ show: [episode] }))
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([track]))

    await initializePodcastStorage()

    expect(vault.value).toContain('feed.example/rss?token=private')
    expect(getPodcastSubscriptions()).toEqual([feed])
    expect(getPodcastEpisodes('show')).toEqual([episode])
    expect(getPodcastQueue()).toEqual([track])
    expect(localStorage.getItem('kinora.podcast.subscriptions.v1')).toBeNull()
    expect(localStorage.getItem('kinora.podcast.episodes.v1')).toBeNull()
    expect(JSON.parse(localStorage.getItem('kinora.audio_queue.v1') ?? '[]')).toEqual([])
  })

  it('leaves legacy plaintext intact when encrypted migration fails', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: 'failed-profile' }]))
    vault.failWrites = true
    localStorage.setItem('kinora.podcast.subscriptions.v1.failed-profile', JSON.stringify([feed]))
    await initializePodcastStorage()
    expect(localStorage.getItem('kinora.podcast.subscriptions.v1.failed-profile')).not.toBeNull()
  })

  it('unblocks profile writes after a failed migration is recovered from the vault', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: 'recovered-profile' }]))
    localStorage.setItem('kinora.podcast.subscriptions.v1.recovered-profile', JSON.stringify([feed]))
    vault.failWrites = true
    await initializePodcastStorage()

    vault.failWrites = false
    vault.value = JSON.stringify({ subscriptions: [feed], episodes: {}, queue: [] })
    expect(await reloadPodcastProfile('recovered-profile')).toBe(true)
    await savePodcastQueue([track], 'recovered-profile')

    expect(JSON.parse(vault.value ?? '{}').queue).toEqual([track])
  })

  it('round-trips an optional opaque queue revision without changing private feed values', async () => {
    const profile = 'revision-profile'
    const revision = 'c'.repeat(32)
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: profile }]))
    await initializePodcastStorage()
    await savePodcastSubscription({ id: 'show', feedUrl: feed.feedUrl, title: feed.title, description: '', categories: [], episodesCount: 1 }, [episode], profile)
    await savePodcastQueue([track], profile, revision)
    expect(JSON.parse(vault.value ?? '{}')).toMatchObject({ queueRevision: revision, queue: [track] })
    expect(vault.value).toContain(feed.feedUrl)
    expect(localStorage.getItem('kinora.audio_queue.v1.' + profile)).not.toContain('token')
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastQueueRevision(profile)).toBe(revision)

    // A failed newer vault write cannot be used to validate new queue order.
    vault.failWrites = true
    await savePodcastQueue([], profile, 'd'.repeat(32))
    expect(getPodcastQueueRevision(profile)).toBe(revision)
    expect(getPodcastQueue(profile)).toEqual([track])
  })

  it('persists queue updates through encrypted profile storage', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ id: 'queue-profile' }]))
    await initializePodcastStorage()
    await savePodcastSubscription({ id: 'show', feedUrl: feed.feedUrl, title: 'Show', description: '', categories: [], episodesCount: 1 }, [episode], 'queue-profile')
    await savePodcastQueue([track], 'queue-profile')
    expect(getPodcastQueue('queue-profile')).toEqual([track])
    expect(JSON.parse(vault.value ?? '{}').queue).toEqual([track])
  })
})
