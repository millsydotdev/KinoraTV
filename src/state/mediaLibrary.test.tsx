// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonalMediaLibrary, type AudioTrackState, type PersonalMediaLibrary } from './mediaLibrary'
import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from '../data/discoveredResources'
import type { MediaResource } from '../data/personalLibrary'
import * as native from '../lib/native'
import { reloadPodcastProfile } from './podcastSubscriptions'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('usePersonalMediaLibrary', () => {
  let root: Root
  let host: HTMLDivElement
  let currentLib!: PersonalMediaLibrary
let currentProfileId = 'default'
let currentOwner:object|undefined
let currentRadioOwner: ((track: AudioTrackState) => boolean) | undefined

  function TestHookComponent() {
  currentLib = usePersonalMediaLibrary(currentProfileId,undefined,currentOwner,currentRadioOwner)
    return null
  }

  beforeEach(async () => {
    localStorage.clear()
    currentProfileId = 'default'
    currentOwner=undefined
    currentRadioOwner=undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root.render(<TestHookComponent />)
    })
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    vi.restoreAllMocks()
  })

  it('reports ordinary queue refusal and saves the same occurrence exactly once on retry', async () => {
    const song: AudioTrackState = { id:'proof-queue',name:'Queue proof',provider:'Authored',streamUrl:'https://fixture.invalid/queue.wav',mediaType:'music' }
    const key='kinora.audio_queue.v1'
    const before=localStorage.getItem(key)
    const oldSet=localStorage.setItem.bind(localStorage)
    const refusal=vi.spyOn(localStorage,'setItem').mockImplementation((k,v) => {
      if(k===key) throw new Error('authored refusal')
      return oldSet(k,v)
    })
    await act(async()=>{currentLib.addToQueue(song)})
    expect(currentLib.audioQueue).toEqual([song])
    expect(currentLib.audioQueueStatus).toBe('unconfirmed')
    expect(localStorage.getItem(key)).toBe(before)
    expect(refusal).toHaveBeenCalledWith(key,JSON.stringify([song]))
    refusal.mockRestore()
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('saved')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([song])
    expect(currentLib.audioQueue).toEqual([song])
  })

  it('does not create plaintext browser podcast queue or replace the existing saved ordinary queue', async () => {
    const song: AudioTrackState = { id:'queue-music',name:'Music',provider:'Authored',streamUrl:'https://fixture.invalid/music.wav',mediaType:'music' }
    const pod: AudioTrackState = { id:'queue-podcast',name:'Podcast',provider:'Authored',streamUrl:'https://fixture.invalid/pod.wav?private=fixture',mediaType:'podcast' }
    await act(async()=>{currentLib.addToQueue(song)})
    const key='kinora.audio_queue.v1',before=localStorage.getItem(key)
    await act(async()=>{currentLib.addToQueue(pod)})
    expect(currentLib.audioQueue).toEqual([song,pod])
    expect(currentLib.audioQueueStatus).toBe('session-only')
    expect(localStorage.getItem(key)).toBe(before)
    expect(localStorage.getItem(key)).not.toContain('private')
  })

  it('preserves unknown queue bytes on profile admission and refuses mutation until retry reads them', async () => {
    currentProfileId='queue-unavailable-fixture'
    const key='kinora.audio_queue.v1.'+currentProfileId
    localStorage.setItem(key,'{broken')
    await act(async()=>root.render(<TestHookComponent/>))
    expect(currentLib.audioQueueStatus).toBe('unavailable')
    expect(currentLib.addToQueue({id:'blocked',name:'Blocked',provider:'Authored',streamUrl:'https://fixture.invalid/a.wav'})).toBe(false)
    expect(localStorage.getItem(key)).toBe('{broken')
    const song={id:'recovered',name:'Recovered',provider:'Authored',streamUrl:'https://fixture.invalid/a.wav'}
    localStorage.setItem(key,JSON.stringify([song]))
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('idle')
    expect(currentLib.audioQueue).toEqual([song])
  })

  it('does not claim a mixed queue saved until the native-shaped podcast receipt and exact layout both confirm', async () => {
    const owner='queue-native-fixture',key='kinora.audio_queue.v1.'+owner,layout='kinora.audio_queue_order.v1.'+owner
    const song: AudioTrackState={id:'queue-native-song',name:'Music',provider:'Authored',streamUrl:'https://fixture.invalid/music.wav',mediaType:'music'}
    const pod: AudioTrackState={id:'queue-native-pod',name:'Podcast',provider:'Authored',streamUrl:'https://fixture.invalid/pod.wav?private=fixture',mediaType:'podcast'}
    localStorage.setItem(key,JSON.stringify([song]))
    localStorage.setItem('kinora.audio_queue.v1.peer-fixture',JSON.stringify([song]))
    const peer=localStorage.getItem('kinora.audio_queue.v1.peer-fixture')
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    let durable=JSON.stringify({subscriptions:[],episodes:{},queue:[]})
    vi.spyOn(native,'loadPodcastProfileVault').mockImplementation(async profile=>profile===owner?durable:null)
    expect(await reloadPodcastProfile(owner)).toBe(true)
    let release!: (accepted:boolean)=>void
    const held=new Promise<boolean>(resolve=>{release=resolve})
    const save=vi.spyOn(native,'savePodcastProfileVault').mockImplementationOnce(async (profile,data)=>{
      expect(profile).toBe(owner);expect(JSON.parse(data).queue).toEqual([pod]);return held
    }).mockImplementation(async(profile,data)=>{expect(profile).toBe(owner);durable=data;return true})
    currentProfileId=owner
    await act(async()=>root.render(<TestHookComponent/>))
    await act(async()=>{currentLib.addToQueue(pod)})
    expect(currentLib.audioQueueStatus).toBe('saving')
    expect(localStorage.getItem(key)).not.toContain('private')
    expect(localStorage.getItem(layout)).toBeNull()
    await act(async()=>release(false))
    expect(currentLib.audioQueueStatus).toBe('unconfirmed')
    expect(currentLib.audioQueue).toEqual([song,pod])
    expect(localStorage.getItem(layout)).toBeNull()
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('saved')
    const order=JSON.parse(localStorage.getItem(layout)!)
    expect(order.slots).toBe('ap')
    expect(JSON.parse(localStorage.getItem(key)!)[0]._kinoraQueueRevision).toBe(order.revision)
    expect(save).toHaveBeenCalledTimes(2)
    await act(async()=>currentLib.moveInQueue(currentLib.audioQueue,1,-1))
    expect(currentLib.audioQueueStatus).toBe('saved')
    expect(JSON.parse(localStorage.getItem(layout)!).slots).toBe('pa')
    expect(currentLib.audioQueue).toEqual([pod,song])
    expect(localStorage.getItem('kinora.audio_queue.v1.peer-fixture')).toBe(peer)
    const wrong=JSON.stringify({revision:'a'.repeat(32),slots:'ap'})
    localStorage.setItem(layout,wrong)
    currentProfileId='queue-other-fixture'
    await act(async()=>root.render(<TestHookComponent/>))
    currentProfileId=owner
    await act(async()=>root.render(<TestHookComponent/>))
    expect(currentLib.audioQueueStatus).toBe('order-unavailable')
    expect(localStorage.getItem(layout)).toBe(wrong)
    expect(currentLib.audioQueue).toEqual([song,pod])
  })

  it('preserves a newer valid ordinary receipt and requires explicit reload instead of replaying stale session edits',async()=>{
    const key='kinora.audio_queue.v1'
    const newer={id:'newer',name:'Newer',provider:'Authored',streamUrl:'https://fixture.invalid/newer.wav'}
    const pending={id:'pending',name:'Pending',provider:'Authored',streamUrl:'https://fixture.invalid/pending.wav'}
    const raw='  '+JSON.stringify([newer])+'\n'
    localStorage.setItem(key,raw)
    await act(async()=>{currentLib.addToQueue(pending)})
    expect(currentLib.audioQueueStatus).toBe('conflict')
    expect(localStorage.getItem(key)).toBe(raw)
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('idle')
    expect(currentLib.audioQueue).toEqual([newer])
    expect(localStorage.getItem(key)).toBe(raw)
  })

  it('re-admits same visible profile on new owner epoch and refuses retired queue closures',async()=>{
    const key='kinora.audio_queue.v1'
    const item={id:'epoch-old',name:'Old',provider:'Authored',streamUrl:'https://fixture.invalid/old.wav'}
    const newer={id:'epoch-new',name:'New',provider:'Authored',streamUrl:'https://fixture.invalid/new.wav'}
    await act(async()=>{currentLib.addToQueue(item)})
    const oldAdd=currentLib.addToQueue
    currentOwner={}
    currentProfileId='epoch-peer'
    await act(async()=>root.render(<TestHookComponent/>))
    currentOwner={}
    currentProfileId='default'
    localStorage.setItem(key,JSON.stringify([newer]))
    await act(async()=>root.render(<TestHookComponent/>))
    expect(currentLib.audioQueue).toEqual([newer])
    await act(async()=>{expect(oldAdd(item)).toBe(false)})
    expect(currentLib.audioQueue).toEqual([newer])
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([newer])
  })

  it('projects ordinary rows from a confirmed retired legacy queue without reviving old podcast URLs; explicit review and later mutation are separate',async()=>{
    const owner='queue-retired-legacy-fixture',key='kinora.audio_queue.v1.'+owner
    const marker='kinora.podcast.confirmed_empty.v1.'+owner
    const song:AudioTrackState={id:'legacy-music',name:'Music',provider:'Authored',streamUrl:'https://fixture.invalid/music.wav',mediaType:'music'}
    const retired:AudioTrackState={id:'legacy-pod',name:'Retired',provider:'Authored',streamUrl:'https://fixture.invalid/retired.wav?secret=fixture',mediaType:'podcast'}
    const next:AudioTrackState={id:'reviewed-track',name:'New',provider:'Authored',streamUrl:'https://fixture.invalid/new.wav',mediaType:'music'}
    const raw='  '+JSON.stringify([retired,song])+'\n'
    localStorage.setItem(key,raw)
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    let durable:string|null=null
    vi.spyOn(native,'loadPodcastProfileVault').mockImplementation(async profile=>{expect(profile).toBe(owner);return durable})
    const save=vi.spyOn(native,'savePodcastProfileVault').mockImplementation(async(profile,data)=>{expect(profile).toBe(owner);durable=data;return true})
    expect(await reloadPodcastProfile(owner,null)).toBe(true)
    expect(localStorage.getItem(marker)).toBe('1')
    currentProfileId=owner
    await act(async()=>root.render(<TestHookComponent/>))
    expect(currentLib.audioQueueStatus).toBe('retired-legacy')
    expect(currentLib.audioQueue).toEqual([song])
    expect(localStorage.getItem(key)).toBe(raw)
    expect(currentLib.addToQueue(next)).toBe(false)
    expect(save).not.toHaveBeenCalled()
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('retired-legacy-reviewed')
    expect(localStorage.getItem(key)).toBe(raw)
    expect(save).not.toHaveBeenCalled()
    await act(async()=>currentLib.playNextInQueue())
    expect(currentLib.audioQueue).toEqual([song])
    expect(localStorage.getItem(key)).toBe(raw)
    expect(save).not.toHaveBeenCalled()
    // Losing the durable retirement proof cannot authorize the later rewrite.
    localStorage.removeItem(marker)
    await act(async()=>{currentLib.addToQueue(next)})
    expect(currentLib.audioQueueStatus).toBe('conflict')
    expect(localStorage.getItem(key)).toBe(raw)
    expect(save).not.toHaveBeenCalled()
    localStorage.setItem(marker,'1')
    await act(async()=>currentLib.retryAudioQueue())
    expect(currentLib.audioQueueStatus).toBe('retired-legacy')
    expect(currentLib.audioQueue).toEqual([song])
    await act(async()=>currentLib.retryAudioQueue())
    expect(localStorage.getItem(key)).toBe(raw)
    await act(async()=>{currentLib.addToQueue(next)})
    expect(currentLib.audioQueueStatus).toBe('saved')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([song,next])
    expect(JSON.parse(durable??'{}').queue).toEqual([])
    expect(durable).not.toContain('secret=fixture')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('does not infer retirement of unresolved native legacy podcast rows without the confirmed-empty marker',async()=>{
    const owner='queue-unresolved-legacy-fixture',key='kinora.audio_queue.v1.'+owner
    const raw=JSON.stringify([{id:'old-private',name:'Old private',provider:'Authored',streamUrl:'https://fixture.invalid/private.wav',mediaType:'podcast'}])
    localStorage.setItem(key,raw)
    vi.spyOn(native,'isTauri').mockReturnValue(true)
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'loadPodcastProfileVault').mockResolvedValue(JSON.stringify({subscriptions:[],episodes:{},queue:[]}))
    const save=vi.spyOn(native,'savePodcastProfileVault').mockResolvedValue(true)
    expect(await reloadPodcastProfile(owner)).toBe(true)
    currentProfileId=owner
    await act(async()=>root.render(<TestHookComponent/>))
    expect(currentLib.audioQueueStatus).toBe('unavailable')
    expect(currentLib.audioQueue).toEqual([])
    expect(localStorage.getItem(key)).toBe(raw)
    expect(save).not.toHaveBeenCalled()
  })

  it('loads discovered resources on initial state', () => {
    expect(currentLib.allResources.length).toBeGreaterThanOrEqual(DISCOVERED_RESOURCES.length)
    expect(currentLib.mySources.length).toBe(0)
    expect(currentLib.isAudioPlaying).toBe(false)
    expect(currentLib.currentAudio).toBeNull()
  })

  it('projects stale external sample artwork out of every resource view without rewriting source bytes', async () => {
    const template = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-mov-prelinger-archives')!
    const stale = { ...template, id: 'authored-external-legacy-directory', name: 'Authored legacy directory', url: 'https://directory.example.invalid/catalogue', discoveryUrl: 'https://directory.example.invalid/about', artworkUrl: '/art/copper-saints.jpg' }
    const orphan = { ...stale, id: 'authored-external-orphan-directory', artworkUrl: '/%61rt/northbound.jpg' }
    const positive = { ...stale, id: 'authored-external-positive-directory', artworkUrl: 'https://directory.example.invalid/owned-cover.png' }
    const source = (resource: MediaResource) => ({ resourceId: resource.id, addedAt: 1, isFavourite: false, customResource: resource })
    const state = { version: 1, items: { [stale.id]: source(stale), [orphan.id]: source(orphan), [positive.id]: source(positive) }, customResources: { [stale.id]: stale, [positive.id]: positive }, lastUpdated: 1 }
    const raw = '  '+JSON.stringify(state, null, 2)+'\n'
    const key = 'kinora.personalMediaLibrary.v1.profile-art-fixture'
    localStorage.setItem(key, raw)
    currentProfileId = 'profile-art-fixture'
    await act(async () => root.render(<TestHookComponent />))
    const view = currentLib.allResources.find(resource => resource.id === stale.id)!
    expect(view.artworkUrl).toBeUndefined()
    const { artworkUrl, ...unchanged } = stale
    expect(view).toEqual(unchanged)
    expect(currentLib.mySources.find(item => item.resourceId === stale.id)?.resource).toEqual(unchanged)
    expect(currentLib.mySources.find(item => item.resourceId === orphan.id)?.resource.artworkUrl).toBeUndefined()
    expect(currentLib.allResources.find(resource => resource.id === positive.id)).toEqual(positive)
    expect(currentLib.mySources.find(item => item.resourceId === positive.id)?.resource).toEqual(positive)
    expect(localStorage.getItem(key)).toBe(raw)
    currentProfileId = 'default'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.allResources.some(resource => resource.id === stale.id)).toBe(false)
    currentProfileId = 'profile-art-fixture'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.allResources.find(resource => resource.id === stale.id)?.artworkUrl).toBeUndefined()
    expect(localStorage.getItem(key)).toBe(raw)
  })

  it('starts a sequence, queues its remaining songs before other media, and avoids repeats from the existing queue', async () => {
    const song = (id: string): AudioTrackState => ({
      id, name: id, provider: 'Local', streamUrl: `kstream://localhost/local/${id}/stream`, mediaType: 'music',
    })
    const first = song('la_1')
    const second = song('la_2')
    const old = song('la_3')
    await act(async () => { currentLib.addToQueue(old); currentLib.addToQueue(second) })
    await act(async () => currentLib.playAudioSequence([first, second]))
    expect(currentLib.currentAudio).toEqual(first)
    expect(currentLib.audioQueue).toEqual([second, old])
    await act(async () => currentLib.playNextInQueue())
    expect(currentLib.currentAudio).toEqual(second)
    expect(currentLib.audioQueue).toEqual([old])
    await act(async () => currentLib.playAudioSequence([]))
    expect(currentLib.currentAudio).toEqual(second)
    expect(currentLib.audioQueue).toEqual([old])
  })

  const sameRawIdTrack = (name: string, id = 'shared-provider-raw-id'): AudioTrackState => ({
    id, name, provider: 'Authored source', streamUrl: 'https://fixture.invalid/' + name + '.wav', mediaType: 'music',
  })

  it('Previous restores acknowledged Music from a different source sharing the raw ID and preserves unrelated Up Next rows', async () => {
    const a = sameRawIdTrack('A'), b = sameRawIdTrack('B'), c = sameRawIdTrack('C')
    const unrelated = sameRawIdTrack('unrelated', 'unrelated-id')
    const duplicateB = { ...b, name: 'Same source queued occurrence' }
    await act(async () => currentLib.playAudio(a))
    const occurrenceA = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.reportMusicHistoryPlayback(occurrenceA))
    await act(async () => currentLib.playAudio({ ...a }))
    expect(currentLib.musicHistoryOccurrence).toBe(occurrenceA)
    await act(async () => currentLib.playAudio(b))
    const occurrenceB = currentLib.musicHistoryOccurrence!
    expect(occurrenceB).not.toBe(occurrenceA)
    await act(async () => {
      currentLib.reportMusicHistoryPlayback(occurrenceB)
      currentLib.addToQueue(c); currentLib.addToQueue(unrelated); currentLib.addToQueue(duplicateB)
    })
    expect(currentLib.audioHistory).toEqual([a])
    await act(async () => currentLib.playPreviousTrack())
    expect(currentLib.currentAudio).toEqual(a)
    expect(currentLib.musicHistoryOccurrence).not.toBe(occurrenceA)
    expect(currentLib.audioHistory).toEqual([])
    expect(currentLib.audioQueue).toEqual([b, c, unrelated])
    expect(currentLib.audioQueue[0]).toBe(b)
    expect(currentLib.audioQueue[1]).toBe(c)
    expect(currentLib.audioQueue[2]).toBe(unrelated)
  })

  it('History deduplicates only an acknowledged exact Music source, not colliding IDs', async () => {
    const a = sameRawIdTrack('A'), b = sameRawIdTrack('B'), c = sameRawIdTrack('C')
    const refused = sameRawIdTrack('refused')
    const playAndAcknowledge = async (track: AudioTrackState) => {
      await act(async () => currentLib.playAudio(track))
      await act(async () => currentLib.reportMusicHistoryPlayback(currentLib.musicHistoryOccurrence!))
    }
    await playAndAcknowledge(a)
    await playAndAcknowledge(b)
    await playAndAcknowledge(c)
    await playAndAcknowledge(a)
    await act(async () => currentLib.playAudio(refused))
    const retired = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.playAudio(b))
    await act(async () => currentLib.reportMusicHistoryPlayback(retired))
    expect(currentLib.audioHistory).toEqual([a, c, b])
    expect(currentLib.audioHistory).not.toContain(refused)
    expect(currentLib.audioQueue).toEqual([])
  })

  it('Music sequence deduplication preserves same raw ID sibling sources and other media', async () => {
    const a = sameRawIdTrack('A'), b = sameRawIdTrack('B'), c = sameRawIdTrack('C')
    const unrelated = sameRawIdTrack('unrelated', 'unrelated-id')
    const duplicateA = { ...a, name: 'Same source A' }, duplicateB = { ...b, name: 'Same source B' }
    const otherMedia: AudioTrackState = { ...a, mediaType: 'audiobook', name: 'Other media' }
    await act(async () => {
      currentLib.addToQueue(c); currentLib.addToQueue(duplicateA)
      currentLib.addToQueue(unrelated); currentLib.addToQueue(duplicateB); currentLib.addToQueue(otherMedia)
    })
    await act(async () => currentLib.playAudioSequence([a, b]))
    expect(currentLib.currentAudio).toBe(a)
    expect(currentLib.audioQueue).toEqual([b, c, unrelated, otherMedia])
    expect(currentLib.audioQueue[1]).toBe(c)
    expect(currentLib.audioQueue[2]).toBe(unrelated)
    expect(currentLib.audioQueue[3]).toBe(otherMedia)
  })

  it('signals only an actual same-source Music queue selection and leaves repeat policy intact', async () => {
    const first: AudioTrackState = {
      id: 'track-one', name: 'First', provider: 'Local', streamUrl: 'https://music.example/one.ogg', mediaType: 'music',
    }
    const duplicate = { ...first, name: 'Same source, separate queued occurrence' }
    const other = { ...first, streamUrl: 'https://music.example/two.ogg' }
    await act(async () => {
      currentLib.playAudio(first)
      currentLib.addToQueue(duplicate)
      currentLib.addToQueue(other)
      currentLib.cycleAudioRepeatMode()
    })
    expect(currentLib.audioRepeatMode).toBe('all')
    await act(async () => { currentLib.playNextInQueue() })
    expect(currentLib.currentAudio).toBe(duplicate)
    expect(currentLib.queuedMusicReplay).toEqual({ profileId: 'default', trackId: first.id, streamUrl: first.streamUrl })
    expect(currentLib.audioQueue).toEqual([other, first])
    await act(async () => { currentLib.playNextInQueue() })
    expect(currentLib.currentAudio).toBe(other)
    expect(currentLib.queuedMusicReplay).toBeNull()
    expect(currentLib.audioQueue).toEqual([first, duplicate])
  })

  it('moves an exact queue occurrence without restarting playback or changing repeat/shuffle', async () => {
    const playing: AudioTrackState = {
      id: 'playing', name: 'Playing track', provider: 'Local', streamUrl: 'https://music.example/now.mp3', mediaType: 'music',
    }
    const one = { ...playing, id: 'twice', name: 'Duplicate', streamUrl: 'https://music.example/twice.mp3' }
    const other = { ...playing, id: 'other', name: 'Other' }
    const repeated = { ...one }
    await act(async () => {
      currentLib.playAudio(playing)
      currentLib.addToQueue(one)
      currentLib.addToQueue(other)
      currentLib.addToQueue(repeated)
      currentLib.toggleAudioShuffle()
      currentLib.cycleAudioRepeatMode()
    })
    const rendered = currentLib.audioQueue
    await act(async () => currentLib.moveInQueue(rendered, 2, -1))
    expect(currentLib.audioQueue).toEqual([one, repeated, other])
    expect(currentLib.audioQueue[1]).toBe(repeated)
    expect(currentLib.currentAudio).toBe(playing)
    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.audioShuffle).toBe(true)
    expect(currentLib.audioRepeatMode).toBe('all')
    expect(currentLib.queuedMusicReplay).toBeNull()
    await act(async () => currentLib.moveInQueue(rendered, 0, 1))
    expect(currentLib.audioQueue[0]).toBe(one)

    currentProfileId = 'different-queue-profile'
    localStorage.setItem('kinora.audio_queue.v1.different-queue-profile', JSON.stringify([other, playing]))
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.moveInQueue(rendered, 0, 1))
    expect(currentLib.audioQueue).toEqual([other, playing])
    expect(currentLib.currentAudio).toBeNull()
  })

  it('removes only the exact admitted queue occurrence and refuses stale index, invalid index and retired owner', async () => {
    const playing:AudioTrackState={id:'playing-remove',name:'Playing',provider:'Authored',streamUrl:'https://fixture.invalid/playing.wav',mediaType:'music'}
    const one={...playing,id:'remove-repeat',name:'Same title'}
    const repeated={...one}
    const other={...playing,id:'remove-other',name:'Other title'}
    await act(async()=>{
      currentLib.playAudio(playing)
      currentLib.addToQueue(one);currentLib.addToQueue(other);currentLib.addToQueue(repeated)
      currentLib.toggleAudioShuffle();currentLib.cycleAudioRepeatMode()
    })
    const original=currentLib.audioQueue
    const oldRemove=currentLib.removeFromQueue
    // Reordering retires the old selection; its old index 2 is now Other.
    await act(async()=>currentLib.moveInQueue(original,2,-1))
    const changed=currentLib.audioQueue,raw=localStorage.getItem('kinora.audio_queue.v1')
    expect(changed).toEqual([one,repeated,other]);expect(changed[1]).toBe(repeated)
    const set=vi.spyOn(localStorage,'setItem')
    await act(async()=>{
      oldRemove(original,2)
      currentLib.removeFromQueue(changed,-1)
      currentLib.removeFromQueue(changed,changed.length)
      currentLib.removeFromQueue(changed,1.5)
      currentLib.removeFromQueue([...changed],1)
    })
    expect(currentLib.audioQueue).toBe(changed)
    expect(localStorage.getItem('kinora.audio_queue.v1')).toBe(raw)
    expect(set.mock.calls.filter(([key])=>key==='kinora.audio_queue.v1')).toHaveLength(0)
    await act(async()=>currentLib.removeFromQueue(changed,1))
    expect(currentLib.audioQueue).toEqual([one,other]);expect(currentLib.audioQueue[0]).toBe(one)
    expect(JSON.parse(localStorage.getItem('kinora.audio_queue.v1')!)).toEqual([one,other])
    expect(currentLib.currentAudio).toBe(playing)
    expect(currentLib.audioShuffle).toBe(true);expect(currentLib.audioRepeatMode).toBe('all')
    expect(currentLib.queuedMusicReplay).toBeNull()
    const retired=currentLib.audioQueue,retiredRemove=currentLib.removeFromQueue
    currentProfileId='remove-peer-fixture'
    const peerKey='kinora.audio_queue.v1.'+currentProfileId
    const peerRaw=JSON.stringify([other,playing])
    localStorage.setItem(peerKey,peerRaw)
    await act(async()=>root.render(<TestHookComponent/>))
    await act(async()=>{retiredRemove(retired,0);currentLib.removeFromQueue(retired,0)})
    expect(currentLib.audioQueue).toEqual([other,playing])
    expect(localStorage.getItem(peerKey)).toBe(peerRaw)
    expect(JSON.parse(localStorage.getItem('kinora.audio_queue.v1')!)).toEqual([one,other])
  })

  it('adds and removes a resource to/from personal library', async () => {
    const initialCount = currentLib.mySources.length
    const target = currentLib.allResources.find((r) => !currentLib.isInPersonalLibrary(r.id))!
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)

    await act(async () => {
      currentLib.addToPersonalLibrary(target.id, 'My private note')
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.getResourceNotes(target.id)).toBe('My private note')
    expect(currentLib.mySources.length).toBe(initialCount + 1)
    expect(currentLib.mySources.some((s) => s.resourceId === target.id)).toBe(true)

    await act(async () => {
      currentLib.removeFromPersonalLibrary(target.id)
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)
    expect(currentLib.mySources.length).toBe(initialCount)
  })

  it('edits the latest profile when saving, disabling or removing a station', async () => {
    const station = DISCOVERED_RESOURCES.find((entry) => entry.category === 'radio' && entry.playbackUrl)!
    await act(async () => currentLib.addToPersonalLibrary(station.id))
    const owner = localStorage.getItem('kinora.personalMediaLibrary.v1')
    currentProfileId = 'new-radio-profile'
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.addToPersonalLibrary(station.id))
    expect(currentLib.isInPersonalLibrary(station.id)).toBe(true)
    await act(async () => currentLib.toggleSourceEnabled(station.id))
    expect(currentLib.isSourceEnabled(station.id)).toBe(false)
    await act(async () => currentLib.toggleResourcePlayback(station))
    expect(currentLib.currentAudio).toBeNull()
    await act(async () => currentLib.removeFromPersonalLibrary(station.id))
    expect(currentLib.isInPersonalLibrary(station.id)).toBe(false)
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toBe(owner)
  })

  it('uses the exact saved direct podcast source credit for the shared Home and Library play action', async () => {
    const template=DISCOVERED_RESOURCES.find(entry=>entry.category==='podcasts')!
    const {id:_catalogueId,...base}=template
    let knownId:string|null=null,unknownId:string|null=null
    await act(async()=>{
      knownId=currentLib.addCustomResource({...base,name:'Authored direct podcast',provider:'Owner supplied source',
        description:'Episode description, not publisher',provides:'Direct audio',url:'https://fixture.invalid/feed',
        playbackUrl:'https://fixture.invalid/owned.m4a'})
      unknownId=currentLib.addCustomResource({...base,name:'Uncredited direct podcast',provider:UNKNOWN_CATALOGUE_PUBLISHER,
        description:'Not publisher',provides:'Direct audio',url:'https://fixture.invalid/other-feed',
        playbackUrl:'https://fixture.invalid/other.m4a'})
    })
    expect(knownId).not.toBeNull();expect(unknownId).not.toBeNull()
    const direct=currentLib.allResources.find(entry=>entry.id===knownId)!
    const unknown=currentLib.allResources.find(entry=>entry.id===unknownId)!
    expect(currentLib.mySources.some(item=>item.resourceId===knownId)).toBe(true)
    await act(async()=>currentLib.toggleResourcePlayback({...direct,provider:'Foreign caller prose'}))
    expect(currentLib.currentAudio).toMatchObject({id:knownId,name:direct.name,streamUrl:direct.playbackUrl,
      mediaType:'podcast',provider:'Owner supplied source',podcastCreditSource:'catalogue'})
    const before=currentLib.currentAudio
    await act(async()=>currentLib.toggleResourcePlayback({...direct,playbackUrl:'https://fixture.invalid/replaced.m4a'}))
    expect(currentLib.currentAudio).toBe(before)
    await act(async()=>currentLib.toggleResourcePlayback({...unknown,provider:'False claimed credit'}))
    expect(currentLib.currentAudio).toMatchObject({id:unknownId,mediaType:'podcast',provider:'RSS Feed'})
    expect(currentLib.currentAudio?.podcastCreditSource).toBeUndefined()
  })

  it('does not start a disabled saved non-radio source', async () => {
    const resource=DISCOVERED_RESOURCES.find(entry=>entry.category!=='radio'&&entry.playbackUrl)!
    expect(resource).toBeDefined()
    await act(async()=>currentLib.addToPersonalLibrary(resource.id))
    await act(async()=>currentLib.toggleSourceEnabled(resource.id))
    expect(currentLib.isSourceEnabled(resource.id)).toBe(false)
    await act(async()=>currentLib.toggleResourcePlayback(resource))
    expect(currentLib.currentAudio).toBeNull()
  })

  it('toggles favourite status', async () => {
    const target = currentLib.allResources[1]!
    expect(currentLib.isResourceFavourite(target.id)).toBe(false)

    await act(async () => {
      currentLib.toggleResourceFavourite(target.id)
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.isResourceFavourite(target.id)).toBe(true)

    await act(async () => {
      currentLib.toggleResourceFavourite(target.id)
    })

    expect(currentLib.isResourceFavourite(target.id)).toBe(false)
  })

  it('updates personal notes for a resource', async () => {
    const target = currentLib.allResources[2]!

    await act(async () => {
      currentLib.updateResourceNotes(target.id, 'Initial review')
    })
    expect(currentLib.getResourceNotes(target.id)).toBe('Initial review')

    await act(async () => {
      currentLib.updateResourceNotes(target.id, 'Updated review comments')
    })
    expect(currentLib.getResourceNotes(target.id)).toBe('Updated review comments')
  })

  it('refuses an owned notes write without publishing the draft and rejects an old profile callback', async () => {
    const target = currentLib.allResources[2]!
    await act(async () => { expect(currentLib.updateResourceNotes(target.id, 'Stored A')).toBe(true) })
    const key = 'kinora.personalMediaLibrary.v1'
    const saved = localStorage.getItem(key)
    const oldOwnerWrite = currentLib.updateResourceNotes
    const set = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === key) throw new Error('Authored notes refusal')
      set(k, v)
    })
    try {
      await act(async () => { expect(currentLib.updateResourceNotes(target.id, 'Unsaved A')).toBe(false) })
      expect(currentLib.getResourceNotes(target.id)).toBe('Stored A')
      expect(localStorage.getItem(key)).toBe(saved)
    } finally { spy.mockRestore() }
    currentProfileId = 'notes-peer'
    await act(async () => { root.render(<TestHookComponent />) })
    await act(async () => { expect(oldOwnerWrite(target.id, 'Stale note')).toBe(false) })
    expect(localStorage.getItem(key)).toBe(saved)
    await act(async () => { expect(currentLib.updateResourceNotes(target.id, 'Stored B')).toBe(true) })
    expect(currentLib.getResourceNotes(target.id)).toBe('Stored B')
    expect(localStorage.getItem(key)).toBe(saved)
    currentProfileId = 'default'
    await act(async () => { root.render(<TestHookComponent />) })
    expect(currentLib.getResourceNotes(target.id)).toBe('Stored A')
  })

  it('does not publish an uncommitted custom addition or save through a stale profile owner', async () => {
    const source: Omit<MediaResource, 'id'> = {
      name: 'Authored reference', description: '', resourceType: 'directory', category: 'radio',
      subcategory: 'community-radio', url: 'https://owned.invalid/reference', discoveryUrl: 'https://owned.invalid/reference',
      provider: 'Authored', dateDiscovered: '2026-12-01', lastVerified: '',
      verificationStatus: 'discovered', provides: 'Reference only', supportedByKinora: false, tags: [],
    }
    const key = 'kinora.personalMediaLibrary.v1'
    const before = localStorage.getItem(key)
    const staleAdd = currentLib.addCustomResource
    const set = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === key) throw new Error('Authored refusal')
      set(k, v)
    })
    try {
      await act(async () => { expect(currentLib.addCustomResource(source, 'Retained draft')).toBeNull() })
      expect(currentLib.mySources).toHaveLength(0)
      expect(localStorage.getItem(key)).toBe(before)
    } finally { spy.mockRestore() }
    let id = ''
    await act(async () => { id = currentLib.addCustomResource(source, 'Retained draft') ?? '' })
    expect(id).toMatch(/^custom-res-/)
    const committed = localStorage.getItem(key)!
    const saved = JSON.parse(committed)
    expect(saved.customResources[id].lastVerified).toBe('')
    expect(saved.items[id].customResource).toEqual(saved.customResources[id])
    expect(saved.items[id].notes).toBe('Retained draft')
    currentProfileId = 'add-peer'
    await act(async () => { root.render(<TestHookComponent />) })
    await act(async () => { expect(staleAdd(source, 'Stale owner')).toBeNull() })
    expect(currentLib.mySources).toHaveLength(0)
    expect(localStorage.getItem(key)).toBe(committed)
  })

  it('keeps rejected custom source edits private and invalidates old verification on committed endpoint changes', async () => {
    const source: Omit<MediaResource, 'id'> = {
      name: 'Authored config', description: 'Owned fixture', resourceType: 'directory', category: 'radio',
      subcategory: 'community-radio', url: 'https://owned.invalid/old', discoveryUrl: 'https://owned.invalid/old',
      provider: 'Authored provider', dateDiscovered: '2026-12-01', lastVerified: '2026-12-01',
      verificationStatus: 'verified', provides: 'Reference only', supportedByKinora: false, tags: [],
    }
    let id = ''
    await act(async () => { id = currentLib.addCustomResource(source, 'Prior note') ?? '' })
    const key = 'kinora.personalMediaLibrary.v1'
    const before = localStorage.getItem(key)
    const set = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === key) throw new Error('Authored config refusal')
      set(k, v)
    })
    try {
      await act(async () => { expect(currentLib.updateSourceConfig(id, { name: 'Unsaved', url: 'https://owned.invalid/new' })).toBe(false) })
      expect(localStorage.getItem(key)).toBe(before)
      expect(currentLib.mySources.find(item => item.resourceId === id)?.resource.name).toBe(source.name)
    } finally { spy.mockRestore() }
    await act(async () => { expect(currentLib.updateSourceConfig(id, { name: 'Committed', url: 'https://owned.invalid/new' })).toBe(true) })
    const item = currentLib.mySources.find(item => item.resourceId === id)!
    expect(item.resource.id).toBe(id)
    expect(item.resource.url).toBe('https://owned.invalid/new')
    expect(item.resource.verificationStatus).toBe('discovered')
    expect(item.notes).toBe('Prior note')
    const stored = JSON.parse(localStorage.getItem(key)!)
    expect(stored.items[id].customResource).toEqual(stored.customResources[id])
  })

  it('does not claim an availability check succeeded in browser preview', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const resource = currentLib.allResources.find(item => item.resourceType === 'rss')!

    await act(async () => {
      await currentLib.verifyResourceNow(resource.id)
    })

    const updated = currentLib.allResources.find((item) => item.id === resource.id)!
    expect(fetch).not.toHaveBeenCalled()
    expect(updated).toEqual(resource)
    expect(currentLib.getEndpointCheck(resource.id)).toEqual({ status: 'desktop-required' })
  })

  it('does not promote an endpoint response into working playback or a licensed provider', async () => {
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    const probe = vi.spyOn(native, 'testSourceConnection').mockResolvedValue({ ok: true, status: 200, host: 'example.invalid', roundTripMs: 1, message: 'Response', category: 'success', detectedFormat: 'hls' })
    const reference = DISCOVERED_RESOURCES.find(item => item.id === 'res-meta-fanart-tv')!
    const feed = DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!
    await act(async () => currentLib.verifyResourceNow(reference.id))
    expect(probe).not.toHaveBeenCalled()
    await act(async () => currentLib.verifyResourceNow(feed.id))
    expect(probe).toHaveBeenCalledWith(feed.url)
    expect(currentLib.getEndpointCheck(feed.id)).toEqual({ status: 'responded', checkedAt: expect.any(Number) })
    expect(currentLib.allResources.find(item => item.id === feed.id)).toEqual(feed)
    expect(currentLib.getEndpointCheck(reference.id)).toBeUndefined()
  })

  it('drops a late response after endpoint changes back and profile switches, even for the same ID', async () => {
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    let resolve!: (result: native.ConnectionTestResult) => void
    const probe = vi.spyOn(native, 'testSourceConnection').mockImplementation(() => new Promise(done => { resolve = done }))
    const template = DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!
    let id = ''
    await act(async () => { id = currentLib.addCustomResource({ ...template, url: 'https://owners.example.invalid/a.rss', playbackUrl: undefined })! })
    const check = () => currentLib.verifyResourceNow(id)
    let pending!: Promise<void>
    await act(async () => { pending = check() })
    expect(currentLib.getEndpointCheck(id)?.status).toBe('checking')
    await act(async () => { expect(currentLib.updateSourceConfig(id, { url: 'https://owners.example.invalid/b.rss' })).toBe(true) })
    await act(async () => { expect(currentLib.updateSourceConfig(id, { url: 'https://owners.example.invalid/a.rss' })).toBe(true) })
    await act(async () => { resolve({ ok: true, status: 200, host: 'owners.example.invalid', roundTripMs: 1, message: 'Response', category: 'success' }); await pending })
    expect(currentLib.getEndpointCheck(id)).toBeUndefined()
    expect(probe).toHaveBeenCalledTimes(1)
    await act(async () => { pending = check() })
    await act(async () => { currentProfileId = 'guest'; root.render(<TestHookComponent />) })
    await act(async () => { currentProfileId = 'default'; root.render(<TestHookComponent />) })
    await act(async () => { resolve({ ok: true, status: 200, host: 'owners.example.invalid', roundTripMs: 1, message: 'Response', category: 'success' }); await pending })
    expect(currentLib.getEndpointCheck(id)).toBeUndefined()
    expect(currentLib.mySources.find(item => item.resourceId === id)?.checkStatus).toBeUndefined()
  })

  it('refuses stale probe actions before any native request and preserves the latest same-owner import state', async () => {
    vi.spyOn(native, 'isTauri').mockReturnValue(true)
    const probe = vi.spyOn(native, 'testSourceConnection').mockResolvedValue({ ok: true, status: 200, host: 'owner.invalid', roundTripMs: 1, message: 'Response', category: 'success' })
    const feed = DISCOVERED_RESOURCES.find(item => item.resourceType === 'rss')!
    let id = ''
    await act(async () => { id = currentLib.addCustomResource({ ...feed, url: 'https://owner.invalid/a.rss', playbackUrl: undefined })! })
    const staleCheck = currentLib.verifyResourceNow
    const pendingImport = currentLib.importPersonalLibrary
    const backup = JSON.stringify({ app: 'Kinora', version: 1, items: {}, customResources: {} })
    await act(async () => { expect(currentLib.updateSourceConfig(id, { url: 'https://owner.invalid/b.rss' })).toBe(true) })
    await act(async () => staleCheck(id))
    expect(probe).not.toHaveBeenCalled()
    await act(async () => { expect(pendingImport(backup).success).toBe(true) })
    expect(currentLib.mySources.find(item => item.resourceId === id)?.resource.url).toBe('https://owner.invalid/b.rss')
    await act(async () => currentLib.verifyResourceNow(feed.id))
    expect(probe).toHaveBeenCalledWith(feed.url)
    const oldOwnerImport = currentLib.importPersonalLibrary
    const oldOwnerProbe = currentLib.verifyResourceNow
    const prior = localStorage.getItem('kinora.personalMediaLibrary.v1')
    await act(async () => { currentProfileId = 'guest'; root.render(<TestHookComponent />) })
    await act(async () => currentLib.verifyResourceNow(feed.id))
    const guestReceipt = currentLib.getEndpointCheck(feed.id)
    await act(async () => { expect(oldOwnerImport(backup).success).toBe(false); await oldOwnerProbe(feed.id) })
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toBe(prior)
    expect(currentLib.getEndpointCheck(feed.id)).toEqual(guestReceipt)
    expect(probe).toHaveBeenCalledTimes(2)
    await act(async () => { currentProfileId = 'default'; root.render(<TestHookComponent />) })
    await act(async () => { await oldOwnerProbe(feed.id); expect(oldOwnerImport(backup).success).toBe(false) })
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('adds a custom resource and integrates it into allResources and mySources', async () => {
    const customData: Omit<MediaResource, 'id'> = {
      name: 'Custom Community FM',
      description: 'Independent local community radio station',
      resourceType: 'stream',
      category: 'radio',
      subcategory: 'Community radio',
      url: 'https://stream.community.example/live.mp3',
      provider: 'Community Radio Org',
      discoveryUrl: 'https://community.example',
      dateDiscovered: '2026-11-11',
      lastVerified: '2026-11-11',
      verificationStatus: 'verified',
      provides: 'Live FM audio broadcast',
      supportedByKinora: true,
      playbackUrl: 'https://stream.community.example/live.mp3',
      playbackType: 'audio',
      tags: ['community', 'radio', 'local'],
    }

    let generatedId = ''
    await act(async () => {
      generatedId = currentLib.addCustomResource(customData, 'Personal community favourite') ?? ''
    })

    expect(generatedId).toMatch(/^custom-res-/)
    expect(currentLib.isInPersonalLibrary(generatedId)).toBe(true)
    expect(currentLib.getResourceNotes(generatedId)).toBe('Personal community favourite')

    const found = currentLib.allResources.find((r) => r.id === generatedId)
    expect(found).toBeDefined()
    expect(found?.name).toBe('Custom Community FM')
    expect(found?.category).toBe('radio')
  })

  it('exports and imports personal library correctly with JSON', async () => {
    const target = currentLib.allResources.find((r) => !currentLib.isInPersonalLibrary(r.id))!

    await act(async () => {
      currentLib.addToPersonalLibrary(target.id, 'Backup test note')
      currentLib.toggleResourceFavourite(target.id)
    })

    const exportedJson = currentLib.exportPersonalLibrary()
    expect(exportedJson).toContain('"app": "Kinora"')
    expect(exportedJson).toContain('"version": 1')
    expect(exportedJson).toContain(target.id)
    expect(exportedJson).toContain('Backup test note')

    let res!: { success: boolean; count: number }
    await act(async () => {
      res = currentLib.importPersonalLibrary(exportedJson)
    })
    expect(res.success).toBe(true)
    expect(res.count).toBeGreaterThanOrEqual(1)
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.getResourceNotes(target.id)).toBe('Backup test note')
    expect(currentLib.isResourceFavourite(target.id)).toBe(true)
  })

  it('rejects malformed personal-library backup sections without changing saved items', async () => {
    const before = currentLib.mySources.map((item) => item.resourceId)
    let result!: { success: boolean; count: number; error?: string }
    await act(async () => {
      result = currentLib.importPersonalLibrary(JSON.stringify({ app: 'Kinora', version: 1, items: [], customResources: {} }))
    })
    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid personal library backup format')
    expect(currentLib.mySources.map((item) => item.resourceId)).toEqual(before)
  })

  it('manages audio playback controls and volume', async () => {
    await act(async () => {
      currentLib.playAudio({
        id: 'test-track',
        name: 'BBC Radio 6 Music',
        provider: 'BBC',
        streamUrl: 'https://stream.live.vc.bbcmedia.co.uk/bbc_6music',
      })
    })

    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.currentAudio?.name).toBe('BBC Radio 6 Music')

    await act(async () => {
      currentLib.setAudioVolume(0.65)
    })
    expect(currentLib.audioVolume).toBe(0.65)

    await act(async () => {
      currentLib.toggleAudioPlay()
    })
    expect(currentLib.isAudioPlaying).toBe(false)

    await act(async () => {
      currentLib.stopAudio()
    })
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.isAudioPlaying).toBe(false)
  })

  it('keeps the sleep timer through Pause and audio continuation but not a subsequent session after Stop', async () => {
    const chapter = (id: string): AudioTrackState => ({
      id, name: id, provider: 'Owned fixture', streamUrl: `https://fixture.invalid/${id}.wav`, mediaType: 'audiobook',
    })
    const first = chapter('first'), second = chapter('second'), nextSession = chapter('new-session')
    vi.useFakeTimers()
    try {
      await act(async () => { currentLib.playAudio(first); currentLib.setSleepTimer(1) })
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.toggleAudioPlay())
      expect(currentLib.isAudioPlaying).toBe(false)
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.playAudio(second))
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.stopAudio())
      expect(currentLib.currentAudio).toBeNull()
      expect(currentLib.sleepTimerRemaining).toBeNull()
      await act(async () => currentLib.playAudio(nextSession))
      await act(async () => { vi.advanceTimersByTime(61_000) })
      expect(currentLib.currentAudio?.id).toBe(nextSession.id)
      expect(currentLib.isAudioPlaying).toBe(true)
      expect(currentLib.sleepTimerRemaining).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('binds the audio sleep timer to the exact admitted owner and reconciles elapsed time on page return', async () => {
    const track = (id:string):AudioTrackState => ({id,name:id,provider:'Authored fixture',streamUrl:'https://fixture.invalid/'+id+'.wav',mediaType:'audiobook'})
    vi.useFakeTimers({toFake:['setInterval','clearInterval','Date']})
    let elapsed=0
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>elapsed)
    const visible=vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
    const focus=()=>act(async()=>window.dispatchEvent(new Event('focus')))
    const show=()=>act(async()=>window.dispatchEvent(new Event('pageshow')))
    const visibility=(state:DocumentVisibilityState)=>act(async()=>{visible.mockReturnValue(state);document.dispatchEvent(new Event('visibilitychange'))})
    try {
      currentProfileId='profile-a'
      currentOwner={}
      await act(async()=>root.render(<TestHookComponent/>))
      await act(async()=>{currentLib.playAudio(track('first'));currentLib.setSleepTimer(1)})
      const oldTimer=currentLib.setSleepTimer
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await visibility('hidden')
      elapsed=15_000
      vi.setSystemTime(new Date(Date.now()+86_400_000))
      await visibility('visible')
      expect(currentLib.currentAudio?.id).toBe('first')
      expect(currentLib.sleepTimerRemaining).toBe(45)

      // A same-ID re-admission is a new owner, even without changing profileId.
      currentOwner={}
      await act(async()=>root.render(<TestHookComponent/>))
      expect(currentLib.sleepTimerRemaining).toBeNull()
      await act(async()=>{currentLib.playAudio(track('replacement'));currentLib.setSleepTimer(2)})
      await act(async()=>{oldTimer(1);oldTimer(null)})
      expect(currentLib.sleepTimerRemaining).toBe(120)
      elapsed=61_000
      await show()
      expect(currentLib.currentAudio?.id).toBe('replacement')
      expect(currentLib.sleepTimerRemaining).toBe(74)

      // Leaving and reacquiring the profile cannot resurrect either timer.
      currentProfileId='profile-b';currentOwner={}
      await act(async()=>root.render(<TestHookComponent/>))
      currentProfileId='profile-a';currentOwner={}
      await act(async()=>root.render(<TestHookComponent/>))
      await act(async()=>{currentLib.playAudio(track('returned'));currentLib.setSleepTimer(1)})
      elapsed=120_999
      await focus()
      expect(currentLib.currentAudio?.id).toBe('returned')
      expect(currentLib.sleepTimerRemaining).toBe(1)
      elapsed=121_000
      // No interval ticks: page return must expire this exact active timer.
      await show()
      expect(currentLib.currentAudio).toBeNull()
      expect(currentLib.isAudioPlaying).toBe(false)
      expect(currentLib.sleepTimerRemaining).toBeNull()
      await act(async()=>currentLib.playAudio(track('after-expiry')))
      await show();await focus()
      expect(currentLib.currentAudio?.id).toBe('after-expiry')
      expect(currentLib.isAudioPlaying).toBe(true)
    } finally {
      visible.mockRestore();clock.mockRestore();vi.useRealTimers()
    }
  })

  it('keeps custom radio URLs in memory but out of persisted station history', async () => {
    const customStation = {
      id: 'custom-radio-test',
      name: 'Private test station',
      provider: 'Custom Radio Stream',
      streamUrl: 'https://radio.example/live?token=private-value',
      mediaType: 'radio' as const,
    }

    await act(async () => {
      currentLib.playAudio(customStation)
    })

    expect(currentLib.currentAudio?.streamUrl).toBe(customStation.streamUrl)
    expect(currentLib.recentlyPlayedStations).toEqual([])
    await act(async () => currentLib.reportRadioPlayback(customStation, true))
    expect(currentLib.recentlyPlayedStations[0]?.streamUrl).toBe(customStation.streamUrl)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('private-value')
  })

  it('removes legacy custom radio URLs when restoring persisted station history', async () => {
    await act(async () => root.unmount())
    localStorage.setItem('kinora.recently_played_stations.v1', JSON.stringify([
      { id: 'custom-radio-old', name: 'Old custom station', provider: 'Custom Radio Stream', streamUrl: 'https://radio.example/live?token=legacy-secret' },
      { id: 'public-station', name: 'Public station', provider: 'Example Radio', streamUrl: 'https://radio.example/public.mp3' },
      { id: 'old-music-item', name: 'Old Music Item', provider: 'Music Provider', streamUrl: 'https://audio.example/music.mp3', mediaType: 'music' },
    ]))

    root = createRoot(host)
    await act(async () => root.render(<TestHookComponent />))

    expect(currentLib.recentlyPlayedStations.map((station) => station.id)).toEqual(['public-station'])
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('legacy-secret')
  })

  it('admits only current imported radio and keeps its credential-bearing address out of every persistent queue/history path', async () => {
    const station: AudioTrackState = { id: 'playlist-radio:pl-a~radio', name: 'Imported radio', provider: 'Owned list', streamUrl: 'https://private.example/live?token=PLAYLIST_SECRET', mediaType: 'radio' }
    const song: AudioTrackState = { id: 'song', name: 'Song', provider: 'Media', streamUrl: 'https://fixture.invalid/song', mediaType: 'music' }
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.currentAudio).toBeNull()
    currentRadioOwner = track => track === station
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.playAudio({...station}))
    expect(currentLib.currentAudio).toBeNull()
    await act(async () => currentLib.playAudio(station))
    await act(async () => currentLib.reportRadioPlayback(station, true))
    expect(currentLib.recentlyPlayedStations.some(track => track.id === station.id)).toBe(true)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('PLAYLIST_SECRET')
    await act(async () => { expect(currentLib.addToQueue(station)).toBe(false); currentLib.playAudioSequence([song,station]) })
    expect(currentLib.audioQueue).toEqual([])
    await act(async () => currentLib.addToQueue(song))
    await act(async () => { currentLib.cycleAudioRepeatMode(); currentLib.cycleAudioRepeatMode() })
    await act(async () => currentLib.playNextInQueue())
    expect(currentLib.currentAudio?.id).toBe(song.id)
    expect(currentLib.audioHistory.some(track => track.id === station.id)).toBe(false)
    expect(currentLib.audioQueue.some(track => track.id === station.id)).toBe(false)
    expect(localStorage.getItem('kinora.audio_queue.v1') ?? '').not.toContain('PLAYLIST_SECRET')
    const nextGrant = {...station}
    currentRadioOwner = track => track === station || track === nextGrant
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.playAudio(nextGrant))
    expect(currentLib.currentAudio).toBe(nextGrant)
    currentRadioOwner = () => false
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.recentlyPlayedStations.some(track => track.id === station.id)).toBe(false)
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.currentAudio).toBeNull()
  })

  it('rejects late decoder receipts for the same imported station after a new exact grant is selected', async () => {
    const first: AudioTrackState = { id:'playlist-radio:pl-a~radio',name:'Imported',provider:'Owned',streamUrl:'https://fixture.invalid/private?token=secret',mediaType:'radio' }
    const second = {...first}
    currentRadioOwner = track => track === first || track === second
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.playAudio(first))
    const staleReceipt = currentLib.reportRadioPlayback
    await act(async () => staleReceipt(first,true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    await act(async () => {
      currentLib.playAudio(second)
      staleReceipt(first,true)
    })
    expect(currentLib.currentAudio).toBe(second)
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    await act(async () => currentLib.reportRadioPlayback(first,true))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    await act(async () => currentLib.reportRadioPlayback(second,true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.recentlyPlayedStations[0]).toBe(second)
    await act(async () => { staleReceipt(first,false); currentLib.reportRadioPlayback(first,false); currentLib.updateAudioLyrics('not applicable') })
    expect(currentLib.currentAudio).toBe(second)
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    await act(async () => currentLib.playAudio(first))
    expect(currentLib.currentAudio).toBe(second)
    await act(async () => { currentLib.stopAudio(); staleReceipt(first,true) })
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
  })

  it('quarantines legacy imported radio queue/recents without rewriting the private raw snapshot or losing unrelated rows', async () => {
    await act(async () => root.unmount())
    const station: AudioTrackState = { id:'playlist-radio:pl-a~radio', name:'Private', provider:'Owned', streamUrl:'https://fixture.invalid/secret?token=PRIVATE',mediaType:'radio' }
    const song: AudioTrackState = { id:'song', name:'Song', provider:'Media', streamUrl:'https://fixture.invalid/song',mediaType:'music' }
    const publicRadio: AudioTrackState = { ...song, id:'radio',mediaType:'radio' }
    const queue = JSON.stringify([station,song]), recents = JSON.stringify([station,publicRadio])
    localStorage.setItem('kinora.audio_queue.v1',queue)
    localStorage.setItem('kinora.recently_played_stations.v1',recents)
    root = createRoot(host)
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.audioQueue.map(track=>track.id)).toEqual([song.id])
    expect(currentLib.audioQueueStatus).toBe('unavailable')
    expect(currentLib.recentlyPlayedStations.map(track=>track.id)).toEqual([publicRadio.id])
    await act(async () => { currentLib.clearQueue(); currentLib.playAudio(station) })
    expect(currentLib.currentAudio).toBeNull()
    expect(localStorage.getItem('kinora.audio_queue.v1')).toBe(queue)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).toBe(recents)
  })

  it('keeps only radio tracks in recently played stations', async () => {
    await act(async () => currentLib.playAudio({
      id: 'music-track', name: 'Music Track', provider: 'Music Source',
      streamUrl: 'https://audio.example/music.mp3', mediaType: 'music',
    }))
    expect(currentLib.recentlyPlayedStations).toEqual([])

    const station: AudioTrackState = {
      id: 'radio-track', name: 'Radio Track', provider: 'Radio Source',
      streamUrl: 'https://radio.example/live.mp3', mediaType: 'radio',
    }
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.recentlyPlayedStations).toEqual([])
    await act(async () => currentLib.reportRadioPlayback(station, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.recentlyPlayedStations.map((track) => track.id)).toEqual(['radio-track'])
    await act(async () => currentLib.reportRadioPlayback(station, false))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    const replacement = { ...station, id: 'other-station', streamUrl: 'https://other.example/live.mp3' }
    await act(async () => currentLib.playAudio(replacement))
    await act(async () => currentLib.reportRadioPlayback(station, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.recentlyPlayedStations.map((track) => track.id)).toEqual(['radio-track'])
  })

  it('only exposes a running analyzer reported for the exact current confirmed station', async () => {
    const station: AudioTrackState = {
      id: 'station-id', name: 'Exact station', provider: 'Local radio',
      streamUrl: 'https://radio.example/first.ogg', mediaType: 'radio',
    }
    const replacement = { ...station, streamUrl: 'https://radio.example/replacement.ogg' }
    const firstAnalyser = { id: 'first-analyser-must-not-persist' } as unknown as AnalyserNode
    const secondAnalyser = { id: 'second-analyser' } as unknown as AnalyserNode
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(station, true, firstAnalyser))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.radioAnalyser).toBe(firstAnalyser)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('first-analyser-must-not-persist')

    await act(async () => currentLib.playAudio(replacement))
    await act(async () => currentLib.reportRadioPlayback(station, true, firstAnalyser))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true, secondAnalyser))
    expect(currentLib.radioAnalyser).toBe(secondAnalyser)
    await act(async () => currentLib.reportRadioPlayback(replacement, false))
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true, secondAnalyser))
    currentProfileId = 'different-listener'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.radioAnalyser).toBeNull()
  })

  it('isolates personal library data across different profiles', async () => {
    let lib1!: PersonalMediaLibrary
    let lib2!: PersonalMediaLibrary

    function DualProfileHarness() {
      lib1 = usePersonalMediaLibrary('profile-alpha')
      lib2 = usePersonalMediaLibrary('profile-beta')
      return null
    }

    await act(async () => {
      root.render(<DualProfileHarness />)
    })

    const target = lib1.allResources.find((r) => !lib1.isInPersonalLibrary(r.id))!

    await act(async () => {
      lib1.addToPersonalLibrary(target.id, 'Alpha specific note')
      lib1.toggleResourceFavourite(target.id)
    })

    // Profile Alpha has the item
    expect(lib1.isInPersonalLibrary(target.id)).toBe(true)
    expect(lib1.getResourceNotes(target.id)).toBe('Alpha specific note')
    expect(lib1.isResourceFavourite(target.id)).toBe(true)

    // Profile Beta does not leak Alpha data
    expect(lib2.isInPersonalLibrary(target.id)).toBe(false)
    expect(lib2.getResourceNotes(target.id)).toBe('')
    expect(lib2.isResourceFavourite(target.id)).toBe(false)

    // Scoped storage keys exist independently
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-alpha')).not.toBeNull()
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-beta')).not.toBeNull()
  })

  it('does not copy the previous profile library when switching profiles', async () => {
    const target = currentLib.allResources[0]!
    await act(async () => currentLib.addToPersonalLibrary(target.id, 'primary only'))
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toContain(target.id)
    const writesForChild: string[] = []
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.personalMediaLibrary.v1.profile-child') writesForChild.push(value)
      nativeSetItem(key, value)
    })

    currentProfileId = 'profile-child'
    await act(async () => root.render(<TestHookComponent />))

    expect(writesForChild.every((value) => !value.includes(target.id))).toBe(true)
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-child')).not.toContain(target.id)
  })

  it('keeps Previous Music history limited to acknowledged selections without changing Up Next', async () => {
    const makeMusic = (suffix: string): AudioTrackState => ({
      id: 'la_history' + suffix, name: suffix, provider: 'Local Music',
      streamUrl: 'http://kstream.localhost/local/la_history' + suffix + '/stream', mediaType: 'music',
    })
    const [heard, refused, next, queued] = [
      makeMusic('Heard'), makeMusic('Refused'), makeMusic('Next'), makeMusic('Queued'),
    ] as const
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.addToQueue(queued))
    await act(async () => currentLib.playAudio(heard))
    const acknowledged = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.reportMusicHistoryPlayback(acknowledged))
    // Same source can be selected again without a new native playing event.
    await act(async () => currentLib.playAudio({ ...heard }))
    expect(currentLib.musicHistoryOccurrence).toBe(acknowledged)
    await act(async () => currentLib.updateAudioLyrics('local authored text'))
    expect(currentLib.musicHistoryOccurrence).toBe(acknowledged)
    await act(async () => currentLib.playAudio(refused))
    const retired = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.playAudio(next))
    const live = currentLib.musicHistoryOccurrence!
    expect(retired).not.toBe(live)
    await act(async () => currentLib.reportMusicHistoryPlayback(retired))
    await act(async () => currentLib.reportMusicHistoryPlayback(live))
    expect(currentLib.audioHistory.map((track) => track.id)).toEqual([heard.id])
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual([queued.id])
    await act(async () => currentLib.playPreviousTrack())
    expect(currentLib.currentAudio?.id).toBe(heard.id)
    expect(currentLib.musicHistoryOccurrence).not.toBe(acknowledged)
    expect(currentLib.audioHistory).toEqual([])
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual([next.id, queued.id])
  })

  it('shows the next profile audio queue immediately when switching profiles', async () => {
    const betaTrack: AudioTrackState = {
      id: 'beta-track', name: 'Beta Track', provider: 'Beta Library',
      streamUrl: 'https://audio.example/beta.mp3', mediaType: 'music',
    }
    localStorage.setItem('kinora.audio_queue.v1.profile-beta', JSON.stringify([betaTrack]))
    currentProfileId = 'profile-alpha'
    let queueSeenDuringSwitch: string[] = []
    let audioStateSeenDuringSwitch: { current: string | null; playing: boolean; error: string | null; history: string[]; recent: string[]; sleepTimer: number | null } | null = null
    function ProfileHarness() {
      currentLib = usePersonalMediaLibrary(currentProfileId)
      if (currentProfileId === 'profile-beta') {
        queueSeenDuringSwitch = currentLib.audioQueue.map((track) => track.id)
        audioStateSeenDuringSwitch = {
          current: currentLib.currentAudio?.id ?? null,
          playing: currentLib.isAudioPlaying,
          error: currentLib.audioError,
          history: currentLib.audioHistory.map((track) => track.id),
          recent: currentLib.recentlyPlayedStations.map((track) => track.id),
          sleepTimer: currentLib.sleepTimerRemaining,
        }
      }
      return null
    }

    await act(async () => root.render(<ProfileHarness />))
    const alphaTrack: AudioTrackState = {
      id: 'alpha-track', name: 'Alpha Track', provider: 'Alpha Library',
      streamUrl: 'https://audio.example/alpha.mp3', mediaType: 'music',
    }
    await act(async () => currentLib.playAudio(alphaTrack))
    await act(async () => currentLib.playAudio({ ...alphaTrack, id: 'alpha-track-2', name: 'Alpha Track 2' }))
    await act(async () => currentLib.setAudioError('Alpha error'))
    await act(async () => currentLib.setSleepTimer(10))
    expect(currentLib.currentAudio?.id).toBe('alpha-track-2')
    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.sleepTimerRemaining).toBe(600)

    currentProfileId = 'profile-beta'
    await act(async () => root.render(<ProfileHarness />))
    expect(queueSeenDuringSwitch).toEqual(['beta-track'])
    expect(audioStateSeenDuringSwitch).toEqual({ current: null, playing: false, error: null, history: [], recent: [], sleepTimer: null })
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.isAudioPlaying).toBe(false)
    expect(currentLib.audioHistory).toEqual([])
    expect(currentLib.sleepTimerRemaining).toBeNull()
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual(['beta-track'])
  })

  it('isolates shuffle, repeat, server music favourites, and persistent music history per profile and supports exact queue jump', async () => {
    const trackA: AudioTrackState = {
      id: 'ms:srv-1:lib-1:t1', name: 'Server One', provider: 'Artist A · Album A',
      streamUrl: 'kinora-ms-audio://srv-1/lib-1/t1', mediaType: 'music',
    }
    const trackB: AudioTrackState = {
      id: 'la_local2', name: 'Local Two', provider: 'Artist B · Album B',
      streamUrl: 'kstream://localhost/local/la_local2/stream', mediaType: 'music',
    }
    const trackC: AudioTrackState = { ...trackA, name: 'Server One Copy' }

    currentProfileId = 'alpha-music'
    await act(async () => root.render(<TestHookComponent />))

    await act(async () => {
      currentLib.toggleAudioShuffle()
      currentLib.cycleAudioRepeatMode()
      currentLib.cycleAudioRepeatMode()
      expect(currentLib.setServerMusicFavourite('ms:srv-1:lib-1:t1', true)).toBe(true)
      expect(currentLib.setServerMusicFavourite('ms:../bad:lib:id', true)).toBe(false)
      expect(currentLib.addAllToQueue([trackA, trackB, trackC])).toBe(true)
    })

    expect(currentLib.audioShuffle).toBe(true)
    expect(currentLib.audioRepeatMode).toBe('one')
    expect([...currentLib.serverMusicFavourites]).toEqual(['ms:srv-1:lib-1:t1'])
    expect(currentLib.mySources.some((item) => item.resourceId.includes('server-music-favourite'))).toBe(false)

    // Jump directly to index 2 (trackC) using exact queue snapshot; stale snapshot is refused.
    const snapshot = currentLib.audioQueue
    await act(async () => {
      expect(currentLib.playQueuedTrack([...snapshot], 2)).toBe(false)
      expect(currentLib.playQueuedTrack(snapshot, 2)).toBe(true)
    })
    expect(currentLib.currentAudio).toBe(trackC)
    expect(currentLib.audioQueue).toEqual([trackA, trackB])

    // Confirm playback twice for the same occurrence -> recorded once with playCount 1.
    await act(async () => {
      currentLib.reportMusicHistoryPlayback(currentLib.musicHistoryOccurrence!)
      currentLib.reportMusicHistoryPlayback(currentLib.musicHistoryOccurrence!)
    })
    expect(currentLib.musicHistory).toHaveLength(1)
    expect(currentLib.musicHistory[0]).toMatchObject({ track: { id: 'ms:srv-1:lib-1:t1' }, playCount: 1 })

    // Switch to beta-music: shuffle, repeat, favourites, and listening history must be isolated.
    currentProfileId = 'beta-music'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.audioShuffle).toBe(false)
    expect(currentLib.audioRepeatMode).toBe('off')
    expect(currentLib.serverMusicFavourites.size).toBe(0)
    expect(currentLib.musicHistory).toEqual([])

    // Switch back to alpha-music: shuffle, repeat, favourites, and history reload intact.
    currentProfileId = 'alpha-music'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.audioShuffle).toBe(true)
    expect(currentLib.audioRepeatMode).toBe('one')
    expect([...currentLib.serverMusicFavourites]).toEqual(['ms:srv-1:lib-1:t1'])
    expect(currentLib.musicHistory).toHaveLength(1)

    await act(async () => {
      expect(currentLib.removeMusicHistoryEntry(trackC)).toBe(true)
    })
    expect(currentLib.musicHistory).toEqual([])
  })

  it('reports an unconfirmed music history clear when storage readback fails', async () => {
    const key = 'kinora.music_history.v1.default'
    localStorage.setItem(key, '[]')
    const storage = window.localStorage
    const originalGetItem = storage.getItem.bind(storage)
    const getItem = vi.spyOn(storage, 'getItem').mockImplementation((requested: string) => {
      if (requested === key) throw new Error('fixture storage read denied')
      return originalGetItem(requested)
    })
    try {
      await act(async () => {
        expect(currentLib.clearMusicHistory()).toBe(false)
      })
      expect(currentLib.musicHistorySaveError).toBe(true)
    } finally {
      getItem.mockRestore()
    }
  })

  it('reports an unconfirmed music history clear when browser storage is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => { throw new Error('fixture storage unavailable') },
    })
    try {
      await act(async () => {
        expect(currentLib.clearMusicHistory()).toBe(false)
      })
      expect(currentLib.musicHistorySaveError).toBe(true)
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })
})
