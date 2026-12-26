// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as podcastClient from '../lib/podcast/client'
import type { PodcastParseResult } from '../lib/podcast/types'

const vault = vi.hoisted(() => ({
  value: null as string | null, failWrites: false,
  reads: [] as string[], writes: [] as string[],
  holdRead: null as null | (() => Promise<void>),
  holdWrite: null as null | (() => Promise<void>),
}))
vi.mock('../lib/native', async (load) => ({
  ...(await load<typeof import('../lib/native')>()),
  inNativeShell: () => true,
  loadPodcastProfileVault: async (profileId: string) => {
    vault.reads.push(profileId)
    if (vault.holdRead) await vault.holdRead()
    return vault.value
  },
  savePodcastProfileVault: async (profileId: string, value: string) => {
    vault.writes.push(profileId)
    if (vault.holdWrite) await vault.holdWrite()
    if (vault.failWrites) return false
    vault.value = value
    return true
  },
  clearPodcastProfileVault: async () => { vault.value = null; return true },
}))

import {
  getPodcastEpisodes,
  hasConfirmedRetiredPodcastLegacy,
  getPodcastQueue,
  getPodcastQueueRevision,
  getPodcastSubscriptions,
  initializePodcastStorage,
  reloadPodcastProfile,
  refreshPodcastSubscription,
  removePodcastSubscription,
  savePodcastQueue,
  savePodcastSubscription,
} from './podcastSubscriptions'

function seedRegistry(...ids: string[]) {
  localStorage.setItem('kinora.profiles.v1', JSON.stringify(ids.map(id => ({
    id, name: id, avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1,
  }))))
  localStorage.setItem('kinora.active_profile.v1', ids[0]!)
}

describe('native podcast storage migration', () => {
  const feed = { id: 'show', feedUrl: 'https://feed.example/rss?token=private', title: 'Show', episodesCount: 1, subscribedAt: 'now', lastRefreshedAt: 'now' }
  const episode = { id: 'episode', podcastId: 'show', guid: 'one', title: 'Episode', description: '', publishedDate: '', duration: '', audioUrl: 'https://media.example/audio.mp3?token=private', mimeType: 'audio/mpeg' }
  const track = { id: 'episode', name: 'Episode', provider: 'Show', streamUrl: episode.audioUrl, mediaType: 'podcast' as const }

  beforeEach(() => {
    localStorage.clear()
    vault.value = null
    vault.failWrites = false
    vault.reads.length = 0
    vault.writes.length = 0
    vault.holdRead = null
    vault.holdWrite = null
  })

  it.each(['{broken', '', '[]', '[{"id":"default"}]'])('does not invoke the native vault for an unreadable household registry %j', async raw => {
    localStorage.setItem('kinora.profiles.v1', raw)
    localStorage.setItem('kinora.active_profile.v1', 'default')
    const data = JSON.stringify([feed])
    localStorage.setItem('kinora.podcast.subscriptions.v1', data)
    expect(await initializePodcastStorage()).toBe(false)
    expect(vault.reads).toEqual([])
    expect(vault.writes).toEqual([])
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(raw)
    expect(localStorage.getItem('kinora.podcast.subscriptions.v1')).toBe(data)
  })

  it('does not admit a previously checked owner after the registry changes during a held native read', async () => {
    seedRegistry('held-read-owner','held-read-peer')
    const key='kinora.podcast.subscriptions.v1.held-read-owner'
    const data=JSON.stringify([feed])
    localStorage.setItem(key,data)
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    vault.holdRead=()=>held
    const work=initializePodcastStorage()
    expect(vault.reads).toEqual(['held-read-owner'])
    localStorage.setItem('kinora.active_profile.v1','held-read-peer')
    release()
    expect(await work).toBe(false)
    expect(vault.writes).toEqual([])
    expect(localStorage.getItem(key)).toBe(data)
    expect(vault.reads).toEqual(['held-read-owner'])
  })

  it('retains authored plaintext if a registry change retires a native migration already in flight', async () => {
    seedRegistry('held-write-owner','held-write-peer')
    const key='kinora.podcast.subscriptions.v1.held-write-owner'
    const data=JSON.stringify([feed])
    localStorage.setItem(key,data)
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    vault.holdWrite=()=>held
    const work=initializePodcastStorage()
    await vi.waitFor(()=>expect(vault.writes).toEqual(['held-write-owner']))
    localStorage.setItem('kinora.profiles.v1','{retired')
    release()
    expect(await work).toBe(false)
    expect(localStorage.getItem(key)).toBe(data)
    expect(vault.reads).toEqual(['held-write-owner'])
    // The started IPC may have committed; do not infer it was rolled back.
    expect(vault.value).toContain('feed.example')
  })

  it('never clears changed legacy bytes after a held native read', async () => {
    seedRegistry('legacy-changed-owner')
    const key='kinora.podcast.subscriptions.v1.legacy-changed-owner'
    localStorage.setItem(key,JSON.stringify([feed]))
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    vault.holdRead=()=>held
    const work=initializePodcastStorage()
    const newer=JSON.stringify([{...feed,title:'New receipt'}])
    localStorage.setItem(key,newer)
    release()
    expect(await work).toBe(true)
    expect(vault.writes).toEqual([])
    expect(localStorage.getItem(key)).toBe(newer)
  })

  it('does not dispatch an ordinary queued native write after its mounted registry owner is retired',async()=>{
    seedRegistry('queue-guard-owner')
    await initializePodcastStorage()
    vault.writes.length=0
    let current=true
    const pending=savePodcastQueue([track],'queue-guard-owner',undefined,()=>current)
    current=false
    await pending
    expect(vault.writes).toEqual([])
  })

  it('does not publish the prior owner queue or clear plaintext after an already-started native write retires',async()=>{
    seedRegistry('queue-held-owner')
    await initializePodcastStorage()
    vault.writes.length=0
    const legacyKey='kinora.podcast.subscriptions.v1.queue-held-owner'
    const newer=JSON.stringify([feed])
    localStorage.setItem(legacyKey,newer)
    let current=true
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    vault.holdWrite=()=>held
    const pending=savePodcastQueue([track],'queue-held-owner',undefined,()=>current)
    await vi.waitFor(()=>expect(vault.writes).toEqual(['queue-held-owner']))
    current=false
    release()
    await pending
    expect(localStorage.getItem(legacyKey)).toBe(newer)
    expect(getPodcastQueue('queue-held-owner')).toEqual([])
    // The in-flight IPC may have committed, not falsely asserted rolled back.
    expect(JSON.parse(vault.value ?? '{}').queue).toEqual([track])
  })

  it('does not expose a foreign episode under another show cache slot in the native profile', async () => {
    seedRegistry('owner-cache-profile')
    const foreign = { ...episode, id: 'foreign-episode', podcastId: 'other-show', title: 'Unrelated episode', description: 'Unrelated description' }
    vault.value = JSON.stringify({ subscriptions: [feed], episodes: { show: [episode, foreign] }, queue: [] })
    expect(await initializePodcastStorage()).toBe(true)
    expect(getPodcastEpisodes('show', 'owner-cache-profile')).toEqual([])
    expect(getPodcastEpisodes('other-show', 'owner-cache-profile')).toEqual([])
    expect(getPodcastEpisodes('show', 'other-profile')).toEqual([])
    expect(vault.value).toContain('foreign-episode') // No destructive repair of historical bytes.
  })

  it('refuses colliding feed IDs and canonical URL aliases without mutating durable native bytes',async()=>{
    const profile='owner-cache-profile'
    vault.value=JSON.stringify({subscriptions:[feed],episodes:{show:[episode]},queue:[]})
    expect(await reloadPodcastProfile(profile)).toBe(true)
    const raw=vault.value
    const conflicting={...feed,feedUrl:'https://other.example/rss',description:'',categories:[]}
    expect(await savePodcastSubscription(conflicting,[episode],profile)).toBe(false)
    expect(vault.value).toBe(raw)
    vault.value=JSON.stringify({subscriptions:[feed,{...feed,id:'other',feedUrl:feed.feedUrl+'#alias'}],episodes:{show:[episode]},queue:[]})
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastEpisodes('show',profile)).toEqual([])
  })

  it('encrypts migrated feed, episode, and queue data before clearing plaintext', async () => {
    seedRegistry('default')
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

  it('preserves exact mixed legacy queue bytes while migrating only legitimate podcast records', async () => {
    seedRegistry('legacy-radio-owner')
    const key = 'kinora.audio_queue.v1.legacy-radio-owner'
    const feedKey = 'kinora.podcast.subscriptions.v1.legacy-radio-owner'
    const station = { ...track, id: 'playlist-radio:a~radio', streamUrl: 'https://media.example/station?token=PRIVATE', mediaType: 'radio' as const }
    const mislabeled = { ...station, id: 'playlist-radio:a~wrong-kind', mediaType: 'podcast' as const }
    const raw = JSON.stringify([station, track, mislabeled])
    localStorage.setItem(key,raw)
    localStorage.setItem(feedKey,JSON.stringify([feed]))
    expect(await initializePodcastStorage()).toBe(true)
    expect(getPodcastSubscriptions('legacy-radio-owner')).toEqual([feed])
    expect(getPodcastQueue('legacy-radio-owner')).toEqual([track])
    expect(localStorage.getItem(key)).toBe(raw)
    expect(vault.value).not.toContain('PRIVATE')
    expect(await savePodcastQueue([track,mislabeled], 'legacy-radio-owner')).toBe(false)
    expect(localStorage.getItem(key)).toBe(raw)
    expect(await reloadPodcastProfile('legacy-radio-owner')).toBe(true)
    expect(getPodcastQueue('legacy-radio-owner')).toEqual([track])
  })

  it('rejects an already corrupt native podcast queue containing an imported radio identity on initial read and Retry', async () => {
    seedRegistry('native-radio-owner')
    const mislabeled = { ...track, id:'playlist-radio:a~wrong-kind', streamUrl:'https://media.example/station?token=PRIVATE' }
    const raw=JSON.stringify({subscriptions:[feed],episodes:{},queue:[track,mislabeled]})
    vault.value=raw
    expect(await initializePodcastStorage()).toBe(true)
    expect(getPodcastQueue('native-radio-owner')).toEqual([])
    expect(await reloadPodcastProfile('native-radio-owner')).toBe(false)
    expect(vault.value).toBe(raw)
    expect(vault.writes).toEqual([])
  })

  it('refuses a held RSS refresh after exact source removal and re-add, preserving the new owner', async () => {
    const profile='held-rss-owner'
    seedRegistry(profile)
    vault.value=JSON.stringify({subscriptions:[feed],episodes:{show:[episode]},queue:[]})
    expect(await initializePodcastStorage()).toBe(true)
    const replacement={id:feed.id,feedUrl:feed.feedUrl,title:'Fresh user subscription',description:'',categories:[],episodesCount:1}
    let release!:(value:PodcastParseResult)=>void
    const held=new Promise<PodcastParseResult>(resolve=>{release=resolve})
    const fetcher=vi.spyOn(podcastClient,'fetchPodcastFeed').mockImplementationOnce(()=>held)
    try {
      const pending=refreshPodcastSubscription(feed.feedUrl,profile)
      expect(fetcher).toHaveBeenCalledWith(feed.feedUrl)
      expect(await removePodcastSubscription(feed.id,profile)).toBe(true)
      expect(await savePodcastSubscription(replacement,[episode],profile)).toBe(true)
      const preserved=vault.value
      release({podcast:{...replacement,title:'Stale fetched title'},episodes:[{...episode,title:'Stale fetched episode'}]})
      await expect(pending).rejects.toThrow('saved feed changed')
      expect(vault.value).toBe(preserved)
      expect(getPodcastSubscriptions(profile)[0]?.title).toBe('Fresh user subscription')
      expect(getPodcastEpisodes(feed.id,profile)[0]?.title).toBe(episode.title)
    }finally{fetcher.mockRestore()}
  })

  it('refuses a held RSS refresh when its source view retires, without publishing or saving stale metadata', async () => {
    const profile='retired-rss-view'
    seedRegistry(profile)
    vault.value=JSON.stringify({subscriptions:[feed],episodes:{show:[episode]},queue:[]})
    expect(await initializePodcastStorage()).toBe(true)
    const preserved=vault.value
    let release!:(value:PodcastParseResult)=>void
    let current=true
    const held=new Promise<PodcastParseResult>(resolve=>{release=resolve})
    const fetcher=vi.spyOn(podcastClient,'fetchPodcastFeed').mockImplementationOnce(()=>held)
    try{
      const pending=refreshPodcastSubscription(feed.feedUrl,profile,()=>current)
      current=false
      release({podcast:{id:feed.id,feedUrl:feed.feedUrl,title:'Stale result',description:'',categories:[],episodesCount:1},episodes:[episode]})
      await expect(pending).rejects.toThrow('saved feed changed')
      expect(vault.value).toBe(preserved)
      expect(getPodcastSubscriptions(profile)[0]?.title).toBe(feed.title)
    }finally{fetcher.mockRestore()}
  })

  it('leaves legacy plaintext intact when encrypted migration fails', async () => {
    seedRegistry('failed-profile')
    vault.failWrites = true
    localStorage.setItem('kinora.podcast.subscriptions.v1.failed-profile', JSON.stringify([feed]))
    await initializePodcastStorage()
    expect(localStorage.getItem('kinora.podcast.subscriptions.v1.failed-profile')).not.toBeNull()
  })

  it('unblocks profile writes after a failed migration is recovered from the vault', async () => {
    seedRegistry('recovered-profile')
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
    seedRegistry(profile)
    await initializePodcastStorage()
    await savePodcastSubscription({ id: 'show', feedUrl: feed.feedUrl, title: feed.title, description: '', categories: [], episodesCount: 1 }, [episode], profile)
    await savePodcastQueue([track], profile, revision)
    expect(JSON.parse(vault.value ?? '{}')).toMatchObject({ queueRevision: revision, queue: [track] })
    expect(vault.value).toContain(feed.feedUrl)
    expect(localStorage.getItem('kinora.audio_queue.v1.' + profile)??'').not.toContain('token')
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastQueueRevision(profile)).toBe(revision)

    // A failed newer vault write cannot be used to validate new queue order.
    vault.failWrites = true
    await savePodcastQueue([], profile, 'd'.repeat(32))
    expect(getPodcastQueueRevision(profile)).toBeNull()
    expect(getPodcastQueue(profile)).toEqual([])
    // The durable prior queue/revision is preserved, but not exposed as the
    // current owner until a fresh exact vault read re-admits it.
    expect(JSON.parse(vault.value ?? '{}')).toMatchObject({queueRevision:revision,queue:[track]})
    vault.failWrites=false
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastQueueRevision(profile)).toBe(revision)
    expect(getPodcastQueue(profile)).toEqual([track])
  })

  it('reconciles an explicitly confirmed absent vault without resurrecting cached or legacy data', async () => {
    const profile = 'restore-empty-profile'
    const previous = JSON.stringify({ subscriptions: [feed], episodes: { show: [episode] }, queue: [track] })
    vault.value = previous
    expect(await reloadPodcastProfile(profile, previous)).toBe(true)
    localStorage.setItem('kinora.podcast.subscriptions.v1.' + profile, JSON.stringify([feed]))
    localStorage.setItem('kinora.podcast.episodes.v1.' + profile, JSON.stringify({ show: [episode] }))
    const queueKey = 'kinora.audio_queue.v1.' + profile
    const legacyQueue = JSON.stringify([track, { ...track, mediaType: 'music' }])
    localStorage.setItem(queueKey, legacyQueue)
    expect(await reloadPodcastProfile(profile, null)).toBe(false)
    expect(getPodcastSubscriptions(profile)).toEqual([feed])
    vault.value = null
    expect(await reloadPodcastProfile(profile, null)).toBe(true)
    expect(getPodcastSubscriptions(profile)).toEqual([])
    expect(getPodcastEpisodes('show', profile)).toEqual([])
    expect(getPodcastQueue(profile)).toEqual([])
    expect(vault.value).toBeNull()
    expect(localStorage.getItem('kinora.podcast.confirmed_empty.v1.' + profile)).toBe('1')
    expect(hasConfirmedRetiredPodcastLegacy(profile)).toBe(true)
    expect(localStorage.getItem(queueKey)).toBe(legacyQueue)
    // Fresh module instance, no in-memory receipt. The owner's durable marker
    // must suppress migration, while other owners retain normal behavior.
    seedRegistry(profile)
    const legacySubscriptions = localStorage.getItem('kinora.podcast.subscriptions.v1.' + profile)
    const legacyEpisodes = localStorage.getItem('kinora.podcast.episodes.v1.' + profile)
    // The admitted registry has only this owner. Never invent a default owner.
    vi.resetModules()
    const cold = await import('./podcastSubscriptions')
    await cold.initializePodcastStorage()
    expect(vault.value).toBeNull()
    expect(vault.reads).not.toContain('default')
    expect(cold.getPodcastSubscriptions(profile)).toEqual([])
    expect(cold.getPodcastEpisodes('show', profile)).toEqual([])
    expect(cold.getPodcastQueue(profile)).toEqual([])
    expect(cold.hasConfirmedRetiredPodcastLegacy(profile)).toBe(true)
    expect(localStorage.getItem('kinora.podcast.subscriptions.v1.' + profile)).toBe(legacySubscriptions)
    expect(localStorage.getItem('kinora.podcast.episodes.v1.' + profile)).toBe(legacyEpisodes)
    expect(localStorage.getItem(queueKey)).toBe(legacyQueue)
  })

  it('refuses an empty recovery receipt if the durable marker cannot be stored', async () => {
    const profile = 'restore-empty-refusal'
    vault.value = JSON.stringify({ subscriptions: [feed], episodes: {}, queue: [] })
    expect(await reloadPodcastProfile(profile)).toBe(true)
    vault.value = null
    const markerKey = 'kinora.podcast.confirmed_empty.v1.' + profile
    const setter = localStorage.setItem.bind(localStorage)
    const refuse = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === markerKey) throw Error('Storage refused')
      return setter(key, value)
    })
    try {
      expect(await reloadPodcastProfile(profile, null)).toBe(false)
      expect(getPodcastSubscriptions(profile)).toEqual([])
      expect(vault.value).toBeNull()
      expect(localStorage.getItem(markerKey)).toBeNull()
    } finally { refuse.mockRestore() }
  })

  it('quarantines unknown native save, rejects further writes until fresh admission, and preserves externally changed legacy keys',async()=>{
    const profile='queue-unknown-fixture'
    seedRegistry(profile)
    await initializePodcastStorage()
    const key='kinora.podcast.subscriptions.v1.'+profile
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    vault.holdWrite=()=>held
    vault.failWrites=true
    const before=vault.writes.length
    const pending=savePodcastQueue([track],profile)
    await vi.waitFor(()=>expect(vault.writes.length).toBe(before+1))
    const newer=JSON.stringify([{...feed,title:'Externally authored'}])
    localStorage.setItem(key,newer)
    release()
    expect(await pending).toBe(false)
    expect(getPodcastQueue(profile)).toEqual([])
    expect(getPodcastSubscriptions(profile)).toEqual([])
    expect(localStorage.getItem(key)).toBe(newer)
    vault.failWrites=false;vault.holdWrite=null
    expect(await savePodcastQueue([track],profile)).toBe(false)
    expect(vault.writes.length).toBe(before+1)
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(await savePodcastQueue([track],profile)).toBe(true)
    expect(localStorage.getItem(key)).toBe(newer)
  })

  it('ordinary reload admits only a proven empty native marker',async()=>{
    const profile='queue-confirmed-empty-fixture'
    seedRegistry(profile)
    expect(await reloadPodcastProfile(profile)).toBe(false)
    localStorage.setItem('kinora.podcast.confirmed_empty.v1.'+profile,'1')
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastQueue(profile)).toEqual([])
    expect(await savePodcastQueue([track],profile)).toBe(true)
    expect(JSON.parse(vault.value??'{}').queue).toEqual([track])
    const retired='queue-empty-marker-lost'
    vault.value=null
    seedRegistry(retired)
    const marker='kinora.podcast.confirmed_empty.v1.'+retired
    localStorage.setItem(marker,'1')
    expect(await reloadPodcastProfile(retired)).toBe(true)
    localStorage.removeItem(marker)
    const before=vault.writes.length
    expect(await savePodcastQueue([track],retired)).toBe(false)
    expect(vault.writes.length).toBe(before)
    expect(vault.value).toBeNull()
  })

  it('refuses an independently changed native full profile without overwriting it',async()=>{
    const profile='queue-new-native-fixture'
    seedRegistry(profile);await initializePodcastStorage()
    const independent=JSON.stringify({subscriptions:[{...feed,title:'Newer durable'}],episodes:{},queue:[]})
    vault.value=independent
    const before=vault.writes.length
    expect(await savePodcastQueue([track],profile)).toBe(false)
    expect(vault.writes.length).toBe(before)
    expect(vault.value).toBe(independent)
    expect(getPodcastSubscriptions(profile)).toEqual([])
    expect(await reloadPodcastProfile(profile)).toBe(true)
    expect(getPodcastSubscriptions(profile)[0]?.title).toBe('Newer durable')
  })

  it('persists queue updates through encrypted profile storage', async () => {
    seedRegistry('queue-profile')
    await initializePodcastStorage()
    await savePodcastSubscription({ id: 'show', feedUrl: feed.feedUrl, title: 'Show', description: '', categories: [], episodesCount: 1 }, [episode], 'queue-profile')
    await savePodcastQueue([track], 'queue-profile')
    expect(getPodcastQueue('queue-profile')).toEqual([track])
    expect(JSON.parse(vault.value ?? '{}').queue).toEqual([track])
  })
})
