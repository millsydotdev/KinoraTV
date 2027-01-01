// @vitest-environment happy-dom
import { act, useEffect, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PlaybackProvider,
  isPlayerVolumeOwnerCurrent,
  usePlaybackTime,
  useUniversalPlayback,
  type ActiveStreamItem,
  type StreamVariant,
  type UniversalPlaybackContextValue,
  type PlayerVolumeOwner,
} from './playbackContext'
import { addMirror } from '../lib/xtreamFallback'
import { dispatchKinoraCommand } from '../lib/commands'
import { executeVoiceAction } from '../lib/voiceCommand'
import { handleIncomingRemoteCommand } from '../lib/remoteServerSync'
import { StoreProvider, useStore } from './store'
import { getProfileRestoreGeneration, ProfileProvider, useProfiles } from './profiles'
import * as native from '../lib/native'
import { mediaServerManager } from '../lib/mediaServer'
import { AudioEnhancer } from '../lib/audioEnhancer'
import { calibrationOwnerKey, calibrationStorageKey } from '../lib/playerCalibration'
import { seedProfileRegistryFixture } from './profileRegistry.fixture'
import type { Channel } from '../data/types'
import { toSaved, type PlaylistSource } from './playlists'
import { clientSyncManager } from '../lib/clientSync'
import { publishOwnedStalkerVod, retireOwnedStalkerVod } from '../lib/stalker'
import * as trakt from '../lib/trakt'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Universal PlaybackContext', () => {
  let host: HTMLDivElement
  let root: Root
  let currentContext: UniversalPlaybackContextValue | null = null
  let currentVolumeOwner: PlayerVolumeOwner | null = null

  it('fences captured volume authority against current provider stream and profile epoch', () => {
    const expectedStream = { ref: 'watch:one', streamUrl: 'fixture://one', title: 'Fixture' } satisfies ActiveStreamItem
    const input = {
      expectedStream,
      currentStream: expectedStream,
      expectedProfileId: 'profile-a',
      currentProfileId: 'profile-a',
      expectedProfileEpoch: 7,
      currentProfileIdFromAuthority: 'profile-a',
      currentProfileEpoch: 7,
      expectedRestoreGeneration: 11,
      profileAuthorityCurrent: true,
      restoreBoundaryCurrent: true,
      currentRestoreGeneration: 11,
      playbackReady: true,
      expectedTelemetryOwner: {} as object,
      currentTelemetryOwner: null as object | null,
      expectedVideo: document.createElement('video'),
      currentVideo: null as HTMLVideoElement | null,
      leaseActive: true,
      policyAllowed: true,
    }
    input.currentTelemetryOwner = input.expectedTelemetryOwner
    input.currentVideo = input.expectedVideo
    expect(isPlayerVolumeOwnerCurrent(input)).toBe(true)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentStream: { ...expectedStream } })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentProfileEpoch: 8 })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentProfileId: 'profile-b' })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentRestoreGeneration: 12 })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, profileAuthorityCurrent: false })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, restoreBoundaryCurrent: false })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, playbackReady: false })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentTelemetryOwner: {} })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, currentVideo: document.createElement('video') })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, leaseActive: false })).toBe(false)
    expect(isPlayerVolumeOwnerCurrent({ ...input, policyAllowed: false })).toBe(false)
  })

  function TestConsumer({ withVideo = false }: { withVideo?: boolean }) {
    const ctx = useUniversalPlayback()
    const store = useStore()
    const profiles = useProfiles()
    useEffect(() => {
      currentContext = ctx
      const snapshot = profiles.getProfileOwnershipSnapshot()
      currentVolumeOwner = ctx.activeStream && snapshot?.profileId === store.activeProfile.id
        ? { stream: ctx.activeStream, profileId: store.activeProfile.id, profileEpoch: snapshot.epoch, restoreGeneration: getProfileRestoreGeneration() }
        : null
    })
    return withVideo ? <video ref={ctx.videoRef} /> : null
  }

  // Direct local-shaped decoder fixture: real hook publishes current pipeline,
  // metadata and playback state; no network or native playback is claimed.
  const rateTarget = () => {
    const stream = currentContext?.activeStream
    return {ref:stream?.ref??'',streamUrl:stream?.streamUrl??'',sourceId:stream?.sourceId,selectedServerId:stream?.selectedServerId}
  }
  const openRateDecoder = async (ref: string, suffix = 'one', isLive = false) => {
    const streamUrl = `http://kstream.localhost/stream-${suffix}.mp4`
    await act(async () => { currentContext?.playStream({ref,streamUrl,title:ref,isLive}) })
    const video = currentContext?.videoRef.current
    if (!video) throw new Error('No owned decoder')
    // The hook itself must attach the requested source. Happy DOM does not
    // decode it; model the fresh load transition before metadata, including
    // when a different owner reuses the exact same URL.
    expect(video.src).toBe(streamUrl)
    let ready=0
    Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>streamUrl})
    Object.defineProperty(video,'readyState',{configurable:true,get:()=>ready})
    Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
    await act(async () => {
      video.dispatchEvent(new Event('loadstart'))
      ready=2
      video.dispatchEvent(new Event('loadedmetadata'))
      video.dispatchEvent(new Event('playing'))
    })
    expect(currentContext?.telemetryReady).toBe(true)
    return video
  }

  it('rejects a captured provider volume lease after the provider retires its stream', async () => {
    const previousRegistry = localStorage.getItem('kinora.profiles.v1')
    const previousActive = localStorage.getItem('kinora.active_profile.v1')
    seedProfileRegistryFixture()
    try {
      await act(async () => root.render(
        <ProfileProvider><StoreProvider><TestConsumer withVideo /></StoreProvider></ProfileProvider>,
      ))
      const video = await openRateDecoder('movie:volume-lease', 'volume-lease')
      const owner = currentVolumeOwner
      if (!owner || !currentContext) throw new Error('Expected a current profile and stream owner')
      const lease = currentContext.acquirePlayerVolumeLease(owner, true)
      if (!lease) throw new Error('Expected a ready provider volume lease')
      expect(currentContext.setVolumeForLease(lease, 0.42)).toBe(true)
      expect(video.volume).toBeCloseTo(0.42)
      await act(async () => currentContext?.stopPlayback())
      expect(currentContext?.setVolumeForLease(lease, 0.8)).toBe(false)
      expect(video.volume).toBeCloseTo(0.42)
      currentContext?.releasePlayerVolumeLease(lease)
    } finally {
      if (previousRegistry === null) localStorage.removeItem('kinora.profiles.v1')
      else localStorage.setItem('kinora.profiles.v1', previousRegistry)
      if (previousActive === null) localStorage.removeItem('kinora.active_profile.v1')
      else localStorage.setItem('kinora.active_profile.v1', previousActive)
    }
  })

  beforeEach(() => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    currentContext = null
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    delete window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__
    vi.restoreAllMocks()
  })

  it('does not save the previous decoder position to the newly selected title',async()=>{
    let currentStore:ReturnType<typeof useStore>|null=null
    function ProgressProbe(){
      const store=useStore()
      useEffect(()=>{currentStore=store})
      return <TestConsumer />
    }
    await act(async()=>root.render(<StoreProvider><PlaybackProvider><ProgressProbe/></PlaybackProvider></StoreProvider>))
    const video=await openRateDecoder('movie:fixture-a','a')
    let source='http://kstream.localhost/stream-a.mp4'
    let position=15
    Object.defineProperties(video,{
      currentSrc:{configurable:true,get:()=>source},
      currentTime:{configurable:true,get:()=>position,set:(v:number)=>{position=v}},
      duration:{configurable:true,get:()=>100},
    })
    await act(async()=>currentContext?.playStream({ref:'movie:fixture-b',streamUrl:'http://kstream.localhost/stream-b.mp4',title:'B',isLive:false}))
    const progress=vi.spyOn(currentStore!,'setProgress')
    await act(async()=>video.dispatchEvent(new Event('timeupdate')))
    expect(progress).not.toHaveBeenCalled()
    source='http://kstream.localhost/stream-b.mp4'
    position=20
    await act(async()=>{
      video.dispatchEvent(new Event('loadedmetadata'))
      video.dispatchEvent(new Event('playing'))
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(progress).toHaveBeenCalledWith('movie:fixture-b',20,100)
    progress.mockRestore()
  })

  it('stops a Plex session with its last owned decoder position after the element changes source',async()=>{
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const session={serverId:'plex-fixture',serverType:'plex' as const,itemId:'a',playSessionId:'session-a',
      streamUrl:'https://fixture.invalid/a.mp4',playMethod:'direct' as const}
    vi.spyOn(mediaServerManager,'startPlaybackSession').mockResolvedValue(session)
    const stop=vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue()
    await act(async()=>root.render(<StoreProvider><PlaybackProvider><TestConsumer/></PlaybackProvider></StoreProvider>))
    await act(async()=>currentContext?.playStream({ref:'movie:ms:plex-fixture:a',streamUrl:'mediaserver://plex-fixture/a',title:'A',isLive:false}))
    const video=currentContext!.videoRef.current!
    let source=session.streamUrl,position=30
    Object.defineProperties(video,{
      currentSrc:{configurable:true,get:()=>source},currentTime:{configurable:true,get:()=>position,set:(v:number)=>{position=v}},
      duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>2},paused:{configurable:true,get:()=>false},
    })
    await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'));video.dispatchEvent(new Event('timeupdate'))})
    source='https://fixture.invalid/b.mp4'
    position=99
    await act(async()=>currentContext?.stopPlayback())
    expect(stop).toHaveBeenCalledWith(session,30000)
  })

  it('retires a same-URL different-ref decoder synchronously and requires a fresh direct load before progress or seek',async()=>{
    let currentStore:ReturnType<typeof useStore>|null=null
    const observedTime:{value:ReturnType<typeof usePlaybackTime>|null}={value:null}
    const observedStores=new WeakSet<ReturnType<typeof useStore>>()
    const progress=vi.fn<(...args:Parameters<ReturnType<typeof useStore>['setProgress']>)=>void>()
    const snapshot=()=>currentStore?.library.progress
    function ProgressProbe(){
      const store=useStore()
      useLayoutEffect(()=>{
        currentStore=store
        if(observedStores.has(store))return
        observedStores.add(store)
        // StoreProvider publishes a fresh context object after a real write.
        // Observe every actual exposed writer and call through, never replace
        // its ownership or persistence semantics with a mocked result.
        const write=store.setProgress
        vi.spyOn(store,'setProgress').mockImplementation((...args)=>{
          progress(...args)
          return write(...args)
        })
      },[store])
      const time=usePlaybackTime()
      useEffect(()=>{observedTime.value=time},[time])
      return <TestConsumer/>
    }
    await act(async()=>root.render(<StoreProvider><PlaybackProvider><ProgressProbe/></PlaybackProvider></StoreProvider>))
    const video=await openRateDecoder('movie:shared-a','shared')
    const url='http://kstream.localhost/stream-shared.mp4'
    let source=url,position=15,ready=2,seeking=false,rejectSeek=false
    const writes:number[]=[]
    Object.defineProperties(video,{
      currentSrc:{configurable:true,get:()=>source},
      currentTime:{configurable:true,get:()=>position,set:(value:number)=>{if(rejectSeek){rejectSeek=false;throw new DOMException('seek refused','NotSupportedError')}writes.push(value);seeking=true}},
      duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>ready},
      seeking:{configurable:true,get:()=>seeking},
      seekable:{configurable:true,get:()=>({length:1,start:()=>0,end:()=>100})},
    })
    await act(async()=>video.dispatchEvent(new Event('timeupdate')))
    expect(progress).toHaveBeenCalledWith('movie:shared-a',15,100)
    expect(snapshot()?.['movie:shared-a']).toMatchObject({pos:15,dur:100})
    progress.mockClear()
    await act(async()=>{
      currentContext?.playStream({ref:'movie:shared-b',streamUrl:url,title:'B',isLive:false})
      // Before React flushes, both calls still have the old persistent element.
      currentContext?.seek(55)
      video.dispatchEvent(new Event('timeupdate'))
      expect(writes).toEqual([])
      expect(progress).not.toHaveBeenCalled()
    })
    expect(currentContext?.telemetryReady).toBe(false)
    await act(async()=>{
      video.dispatchEvent(new Event('loadedmetadata'))
      video.dispatchEvent(new Event('playing'))
      video.dispatchEvent(new Event('timeupdate'))
      currentContext?.seek(60)
    })
    expect(progress).not.toHaveBeenCalled()
    expect(writes).toEqual([])
    expect(snapshot()?.['movie:shared-b']).toBeUndefined()
    expect(video.src).toBe(url)
    ready=0
    await act(async()=>video.dispatchEvent(new Event('loadstart')))
    ready=2;position=20
    await act(async()=>{
      video.dispatchEvent(new Event('loadedmetadata'))
      video.dispatchEvent(new Event('playing'))
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(progress).toHaveBeenCalledWith('movie:shared-b',20,100)
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:20,dur:100})
    progress.mockClear()
    await act(async()=>currentContext?.seek(35))
    expect(writes).toEqual([35])
    expect(progress).not.toHaveBeenCalled()
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:20,dur:100})
    expect(observedTime.value?.currentTime).toBe(20)
    position=34.75
    seeking=false
    await act(async()=>video.dispatchEvent(new Event('seeked')))
    expect(progress).toHaveBeenCalledWith('movie:shared-b',34,100)
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:34,dur:100})
    expect(observedTime.value?.currentTime).toBe(34.75)
    expect(snapshot()?.['movie:shared-a']).toMatchObject({pos:15,dur:100})
    expect(progress.mock.calls.every(call=>call[0]==='movie:shared-b')).toBe(true)

    progress.mockClear()
    rejectSeek=true
    await act(async()=>currentContext?.seek(50))
    expect(progress).not.toHaveBeenCalled()
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:34,dur:100})
    expect(observedTime.value?.currentTime).toBe(34.75)

    // A retired seek completion cannot publish while the next owner is not
    // decoder-ready; once ready, seeked can persist only its measured value.
    await act(async()=>currentContext?.seek(44))
    await act(async()=>currentContext?.playStream({ref:'movie:shared-c',streamUrl:'http://kstream.localhost/stream-c.mp4',title:'C',isLive:false}))
    expect(currentContext?.telemetryReady).toBe(false)
    await act(async()=>video.dispatchEvent(new Event('seeked')))
    expect(progress).not.toHaveBeenCalled()
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:34,dur:100})
    source='http://kstream.localhost/stream-c.mp4'
    ready=0
    await act(async()=>video.dispatchEvent(new Event('loadstart')))
    ready=2;position=10.25;seeking=false
    await act(async()=>{
      video.dispatchEvent(new Event('loadedmetadata'))
      video.dispatchEvent(new Event('playing'))
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(progress).toHaveBeenCalledWith('movie:shared-c',10,100)
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:34,dur:100})
    progress.mockClear()
    await act(async()=>video.dispatchEvent(new Event('seeked')))
    expect(progress).toHaveBeenCalledWith('movie:shared-c',10,100)
    expect(progress.mock.calls.every(call=>call[0]==='movie:shared-c')).toBe(true)
    expect(snapshot()?.['movie:shared-b']).toMatchObject({pos:34,dur:100})
  })

  it('retires same-URL same-ref VOD on a real profile ownership handoff before React flush',async()=>{
    const registry=localStorage.getItem('kinora.profiles.v1'),active=localStorage.getItem('kinora.active_profile.v1')
    seedProfileRegistryFixture('guest')
    let profile:ReturnType<typeof useProfiles>|undefined,currentStore:ReturnType<typeof useStore>|null=null
    function ProgressProbe(){profile=useProfiles();const store=useStore();useEffect(()=>{currentStore=store});return <TestConsumer/>}
    try{
      await act(async()=>root.render(<ProfileProvider><StoreProvider><PlaybackProvider><ProgressProbe/></PlaybackProvider></StoreProvider></ProfileProvider>))
      const video=await openRateDecoder('movie:profile-shared','profile-shared')
      const url='http://kstream.localhost/stream-profile-shared.mp4'
      let position=15,ready=2
      const writes:number[]=[]
      Object.defineProperties(video,{currentTime:{configurable:true,get:()=>position,set:(v:number)=>{writes.push(v);position=v}},
        duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>ready},
        seekable:{configurable:true,get:()=>({length:1,start:()=>0,end:()=>100})}})
      const oldProgress=vi.spyOn(currentStore!,'setProgress')
      await act(async()=>{
        await profile?.switchProfile('guest')
        expect(profile?.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        currentContext?.seek(90)
        video.dispatchEvent(new Event('timeupdate'))
        expect(oldProgress).not.toHaveBeenCalled()
        expect(writes).toEqual([])
      })
      expect(currentContext?.activeStream).toBeNull()
      await act(async()=>currentContext?.playStream({ref:'movie:profile-shared',streamUrl:url,title:'Guest title',isLive:false}))
      const nextVideo=currentContext!.videoRef.current!
      // The persistent node may be detached on explicit stop. Either way, a
      // retained old element is not newly owned simply because URL/ref match.
      if(nextVideo!==video){
        Object.defineProperties(nextVideo,{currentSrc:{configurable:true,get:()=>url},
          currentTime:{configurable:true,get:()=>position,set:(v:number)=>{writes.push(v);position=v}},
          duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>ready},
          paused:{configurable:true,get:()=>false},seekable:{configurable:true,get:()=>({length:1,start:()=>0,end:()=>100})}})
      }
      const guestProgress=vi.spyOn(currentStore!,'setProgress')
      await act(async()=>{nextVideo.dispatchEvent(new Event('timeupdate'));currentContext?.seek(90)})
      expect(guestProgress).not.toHaveBeenCalled()
      expect(writes).toEqual([])
      ready=0
      await act(async()=>nextVideo.dispatchEvent(new Event('loadstart')))
      ready=2;position=20
      await act(async()=>{nextVideo.dispatchEvent(new Event('loadedmetadata'));nextVideo.dispatchEvent(new Event('playing'));nextVideo.dispatchEvent(new Event('timeupdate'))})
      expect((currentStore as ReturnType<typeof useStore>|null)?.activeProfile.id).toBe('guest')
      expect(guestProgress).toHaveBeenCalledWith('movie:profile-shared',20,100)
    }finally{
      for(const [key,value] of [['kinora.profiles.v1',registry],['kinora.active_profile.v1',active]] as const)
        if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)
    }
  })

  it.each(['watchdog','error'] as const)('stops a failed owned provider attempt using only its last admitted position (%s)',async(failure)=>{
    vi.useFakeTimers()
    try{
      vi.spyOn(native,'inNativeShell').mockReturnValue(false)
      const session={serverId:'plex-fixture',serverType:'plex' as const,itemId:'a',playSessionId:'session-a',
        streamUrl:'https://fixture.invalid/a.mp4',playMethod:'direct' as const}
      vi.spyOn(mediaServerManager,'startPlaybackSession').mockResolvedValue(session)
      const stop=vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue()
      await act(async()=>root.render(<StoreProvider><PlaybackProvider><TestConsumer/></PlaybackProvider></StoreProvider>))
      await act(async()=>currentContext?.playStream({ref:'movie:ms:plex-fixture:a',streamUrl:'mediaserver://plex-fixture/a',title:'A',isLive:false}))
      const video=currentContext!.videoRef.current!
      let source=session.streamUrl,position=30,error:MediaError|null=null
      Object.defineProperties(video,{
        currentSrc:{configurable:true,get:()=>source},currentTime:{configurable:true,get:()=>position},
        duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>2},paused:{configurable:true,get:()=>false},
        error:{configurable:true,get:()=>error},
      })
      await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'));video.dispatchEvent(new Event('timeupdate'))})
      expect(stop).not.toHaveBeenCalled()
      if(failure==='watchdog'){
        await act(async()=>video.dispatchEvent(new Event('waiting')))
        source='https://fixture.invalid/unowned.mp4';position=99
        await act(async()=>{await vi.advanceTimersByTimeAsync(30000)})
      }else{
        position=99;error={code:3,message:'Decoder error'} as MediaError
        await act(async()=>video.dispatchEvent(new Event('error')))
      }
      expect(stop).toHaveBeenCalledTimes(1)
      expect(stop).toHaveBeenLastCalledWith(session,30000)
      await act(async()=>currentContext?.stopPlayback())
      expect(stop).toHaveBeenCalledTimes(1)
    }finally{vi.useRealTimers()}
  })

  it.each(['manual','watchdog','error','late','measured-zero'] as const)('does not invent a provider stop position without an owned decoder measurement (%s)',async(mode)=>{
    if(mode==='watchdog')vi.useFakeTimers()
    try{
      vi.spyOn(native,'inNativeShell').mockReturnValue(false)
      const session={serverId:'plex-fixture',serverType:'plex' as const,itemId:'a',playSessionId:'session-a',
        streamUrl:'https://fixture.invalid/a.mp4',playMethod:'direct' as const}
      let release!:(value:typeof session)=>void
      const held=new Promise<typeof session>(resolve=>{release=resolve})
      const start=vi.spyOn(mediaServerManager,'startPlaybackSession')
      if(mode==='late')start.mockReturnValue(held)
      else start.mockResolvedValue(session)
      const stop=vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue()
      await act(async()=>root.render(<StoreProvider><PlaybackProvider><TestConsumer/></PlaybackProvider></StoreProvider>))
      await act(async()=>currentContext?.playStream({ref:'movie:ms:plex-fixture:a',streamUrl:'mediaserver://plex-fixture/a',title:'A',isLive:false}))
      expect(start).toHaveBeenCalledTimes(1)
      const video=currentContext!.videoRef.current!
      let error:MediaError|null=null
      let rawReads=0
      Object.defineProperties(video,{
        currentSrc:{configurable:true,get:()=>session.streamUrl},
        currentTime:{configurable:true,get:()=>{rawReads++;return mode==='measured-zero'?0:99}},
        duration:{configurable:true,get:()=>100},readyState:{configurable:true,get:()=>2},
        paused:{configurable:true,get:()=>false},error:{configurable:true,get:()=>error},
      })
      expect(stop).not.toHaveBeenCalled()
      if(mode==='watchdog'){
        await act(async()=>{await vi.advanceTimersByTimeAsync(30000)})
      }else if(mode==='error'){
        error={code:3,message:'Decoder error'} as MediaError
        await act(async()=>video.dispatchEvent(new Event('error')))
      }else if(mode==='late'){
        await act(async()=>currentContext?.stopPlayback())
        expect(stop).not.toHaveBeenCalled()
        await act(async()=>{release(session);await held})
      }else{
        if(mode==='measured-zero')await act(async()=>{
          video.dispatchEvent(new Event('loadedmetadata'))
          video.dispatchEvent(new Event('playing'))
          video.dispatchEvent(new Event('timeupdate'))
        })
        await act(async()=>currentContext?.stopPlayback())
      }
      expect(stop).toHaveBeenCalledTimes(1)
      expect(stop).toHaveBeenCalledWith(session,mode==='measured-zero'?0:null)
      if(mode==='measured-zero')expect(rawReads).toBeGreaterThan(0)
      await act(async()=>currentContext?.stopPlayback())
      expect(stop).toHaveBeenCalledTimes(1)
    }finally{if(mode==='watchdog')vi.useRealTimers()}
  })

  it('applies remembered nonzero calibration to a cold dock decoder after its actual attached source event, without requiring Player mount',async()=>{
    const previousRegistry=localStorage.getItem('kinora.profiles.v1'),previousActive=localStorage.getItem('kinora.active_profile.v1')
    seedProfileRegistryFixture()
    const ref='channel:pl-cal-a~same',variant:StreamVariant={id:'pl-cal-a:pl-cal-a~same',sourceId:'pl-cal-a',channelId:'pl-cal-a~same',
      providerChannelId:'same',sourceName:'Owned playlist',streamUrl:'http://kstream.localhost/calibration-direct.mp4'}
    const key=calibrationOwnerKey(['real',ref,variant.sourceId,variant.id,'same'])
    const storageKey=calibrationStorageKey('default'),previousCalibration=localStorage.getItem(storageKey)
    localStorage.setItem(storageKey,JSON.stringify({version:2,offsets:{[key]:{audioDelayMs:50,subDelaySecs:0}}}))
    const attached=new WeakMap<AudioEnhancer,HTMLVideoElement>(),applied:number[]=[]
    const attach=vi.spyOn(AudioEnhancer.prototype,'attach').mockImplementation(function(this:AudioEnhancer,video){attached.set(this,video);return true})
    vi.spyOn(AudioEnhancer.prototype,'isAttached').mockImplementation(function(this:AudioEnhancer){return attached.has(this)})
    vi.spyOn(AudioEnhancer.prototype,'isAttachedTo').mockImplementation(function(this:AudioEnhancer,video){return attached.get(this)===video})
    vi.spyOn(AudioEnhancer.prototype,'apply').mockImplementation(settings=>{applied.push(settings.audioDelayMs??0)})
    vi.spyOn(AudioEnhancer.prototype,'observeDelayState').mockImplementation((_video,listener)=>{listener(applied.at(-1)??null);return ()=>{}})
    function ColdDock(){
      const ctx=useUniversalPlayback()
      useEffect(()=>{currentContext=ctx})
      return ctx.activeStream ? <video ref={ctx.videoRef}/> : null
    }
    try{
      await act(async()=>root.render(<ProfileProvider><StoreProvider><PlaybackProvider><ColdDock/></PlaybackProvider></StoreProvider></ProfileProvider>))
      expect(currentContext?.videoRef.current).toBeNull()
      await act(async()=>currentContext?.playStream({ref,title:'Owned Alpha',streamUrl:variant.streamUrl!,isLive:true,
        sourceId:variant.sourceId,streamOptions:[variant],selectedServerId:variant.id}))
      const video=currentContext?.videoRef.current!
      expect(video).toBeTruthy();expect(currentContext?.audioDelayMs).toBe(50)
      let source=''
      Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>source})
      Object.defineProperty(video,'readyState',{configurable:true,get:()=>2})
      Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
      await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
      expect(currentContext?.telemetryReady).toBe(false)
      expect(attach).not.toHaveBeenCalled()
      source=variant.streamUrl!
      await act(async()=>{video.dispatchEvent(new Event('loadstart'));video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
      expect(currentContext?.telemetryReady).toBe(true)
      expect(currentContext?.isCalibrationOwnerCurrent(key)).toBe(true)
      expect(attach).toHaveBeenCalledTimes(1)
      expect(attach).toHaveBeenCalledWith(video)
      expect(applied.at(-1)).toBe(50)
      expect(currentContext?.appliedAudioDelayMs).toBe(50)
      await act(async()=>currentContext?.setPipMode('fullscreen'))
      await act(async()=>currentContext?.setPipMode('docked'))
      expect(attach).toHaveBeenCalledTimes(1)
    }finally{
      vi.restoreAllMocks()
      for(const [key,raw] of [[storageKey,previousCalibration],['kinora.profiles.v1',previousRegistry],['kinora.active_profile.v1',previousActive]] as const)
        if(raw===null)localStorage.removeItem(key);else localStorage.setItem(key,raw)
    }
  })

  it('typed pause and resume refuse idle/unattached/retired decoders and accept only current attached transport requests',async()=>{
    // StoreProvider already mounts PlaybackProvider. Use the one real dock
    // and command authority, not a nested second idle provider/listener.
    await act(async()=>root.render(<StoreProvider><TestConsumer/></StoreProvider>))
    const voice=(command:'pause'|'play')=>executeVoiceAction({type:'playback',command},()=>{})
    const voicePiP=()=>executeVoiceAction({type:'playback',command:'toggle_pip'},()=>{})
    expect(voice('pause')).toBe(false);expect(voice('play')).toBe(false)
    expect(voicePiP()).toBe(false);expect(currentContext?.pipMode).toBe('hidden')
    await act(async()=>{ currentContext?.playStream({ref:'movie:voice-owned',title:'Owned stream',streamUrl:'http://kstream.localhost/voice-owned.mp4',isLive:false}) })
    expect(currentContext?.telemetryReady).toBe(false)
    expect(currentContext?.pipMode).toBe('docked')
    await act(async()=>{ expect(voicePiP()).toBe(true) })
    expect(currentContext?.pipMode).toBe('minimized')
    await act(async()=>{ expect(voicePiP()).toBe(true) })
    expect(currentContext?.pipMode).toBe('docked')
    const video=currentContext!.videoRef.current!
    let paused=false
    Object.defineProperty(video,'paused',{configurable:true,get:()=>paused})
    const pause=vi.spyOn(video,'pause').mockImplementation(()=>{paused=true;video.dispatchEvent(new Event('pause'))})
    const play=vi.spyOn(video,'play').mockImplementation(async()=>{paused=false;video.dispatchEvent(new Event('playing'))})
    pause.mockClear();play.mockClear()
    expect(voice('pause')).toBe(false);expect(voice('play')).toBe(false)
    expect(pause).not.toHaveBeenCalled();expect(play).not.toHaveBeenCalled()
    Object.defineProperty(video,'currentSrc',{configurable:true,get:()=> 'http://kstream.localhost/voice-owned.mp4'})
    Object.defineProperty(video,'readyState',{configurable:true,get:()=>2})
    await act(async()=>{video.dispatchEvent(new Event('loadstart'));video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
    expect(currentContext?.telemetryReady).toBe(true)
    pause.mockClear();play.mockClear()
    await act(async()=>{expect(voice('pause')).toBe(true);expect(voice('pause')).toBe(true)})
    expect(pause).toHaveBeenCalledTimes(1);expect(paused).toBe(true)
    await act(async()=>{expect(voice('play')).toBe(true);expect(voice('play')).toBe(true)})
    expect(play).toHaveBeenCalledTimes(1);expect(paused).toBe(false)
    // Async refusal is not a playback success. The existing engine must expose
    // its paused state and recovery hint after accepting the transport request.
    await act(async()=>expect(voice('pause')).toBe(true))
    play.mockRejectedValueOnce(new Error('Decoder refused start'))
    await act(async()=>expect(voice('play')).toBe(true))
    expect(currentContext?.playbackState).toMatchObject({status:'paused',message:'Press Play to start.'})
    expect(paused).toBe(true)
    const writes=[pause.mock.calls.length,play.mock.calls.length]
    // A reused node with another source is no longer that admitted attachment.
    Object.defineProperty(video,'currentSrc',{configurable:true,get:()=> 'http://kstream.localhost/foreign.mp4'})
    expect(voice('pause')).toBe(false);expect(voice('play')).toBe(false)
    expect([pause.mock.calls.length,play.mock.calls.length]).toEqual(writes)
    await act(async()=>currentContext?.stopPlayback())
    expect(voice('pause')).toBe(false);expect(voice('play')).toBe(false)
    expect(voicePiP()).toBe(false);expect(currentContext?.pipMode).toBe('hidden')
  })

  it.each(['switch', 'switch-back', 'replacement', 'delete-refused', 'restore'] as const)(
    'retires only the guarded live decoder of the previous profile occurrence (%s)', async mode => {
      const keys = ['kinora.profiles.v1', 'kinora.active_profile.v1']
      const saved = keys.map(key => localStorage.getItem(key))
      seedProfileRegistryFixture('guest')
      const row: Channel = {
        id: 'pl-test~7', sourceId: 'pl-test', number: 7, name: 'Seven', group: 'General',
        categories: ['General'], logoUrl: null, mark: { text: '7', tone: 'neutral' },
        streamUrl: 'https://fixture.invalid/seven.mp4', hd: false, tvgId: null,
      }
      const sources: PlaylistSource[] = [{
        id: 'pl-test', name: 'Test', origin: 'file', url: null, label: 'Test', addedAt: 1,
        status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1, channels: [row],
        entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
      }]
      let store!: ReturnType<typeof useStore>
      let profiles!: ReturnType<typeof useProfiles>
      function Probe() {
        store = useStore()
        profiles = useProfiles()
        return <TestConsumer />
      }
      const opened = (session: number) => ({
        session, format: 'direct' as const, url: 'http://kstream.localhost/stream-' + session + '.mp4',
      })
      const open = vi.spyOn(native, 'openStream').mockResolvedValueOnce(opened(71)).mockResolvedValue(opened(72))
      const close = vi.spyOn(native, 'closeStream').mockResolvedValue()
      const tune = () => {
        const resolve = store.captureChannelTune({ id: row.id, sourceId: row.sourceId })
        expect(resolve()).toBe(row)
        expect(resolve.retainsStream(row)).toBe(true)
        currentContext!.playStream({
          ref: 'channel:' + row.id, title: row.name, streamUrl: row.streamUrl!, channel: row,
          isLive: true, sourceId: row.sourceId!, sourceOwner: resolve.owner, sourceAdmission: () => resolve() === row && resolve.retainsStream(row),
        })
      }
      try {
        await act(async () => root.render(<ProfileProvider><StoreProvider initialPlaylists={sources}><Probe /></StoreProvider></ProfileProvider>))
        const catalogue = store.channels
        const epoch = profiles.getProfileOwnershipSnapshot()!.epoch
        const captured = store.captureChannelTune({ id: row.id, sourceId: row.sourceId })
        await act(async () => tune())
        const video = currentContext!.videoRef.current!
        expect(video.src).toBe(opened(71).url)
        const pause = vi.spyOn(video, 'pause')
        if (mode === 'replacement') pause.mockImplementationOnce(tune)
        await act(async () => {
          if (mode === 'delete-refused') {
            vi.spyOn(trakt, 'clearTraktTokens').mockRejectedValueOnce(new Error('Fixture refusal'))
            expect(await profiles.deleteProfile('guest')).toBe(false)
          } else if (mode === 'restore') {
            const lease = profiles.acquireProfileRestoreLease(profiles.getProfileOwnershipSnapshot())
            expect(lease).toBeTruthy()
            lease!.release()
          } else {
            profiles.switchProfile('guest')
            if (mode !== 'switch') profiles.switchProfile('default')
          }
        })
        expect(profiles.activeProfile.id).toBe(mode === 'switch' ? 'guest' : 'default')
        if (mode !== 'restore') expect(profiles.getProfileOwnershipSnapshot()!.epoch).toBeGreaterThan(epoch)
        expect(store.channels).toBe(catalogue)
        expect(captured()).toBeUndefined()
        expect(captured.retainsStream(row)).toBe(false)
        expect(pause).toHaveBeenCalled()
        expect(close.mock.calls).toEqual([[71]])
        if (mode === 'replacement') {
          expect(open).toHaveBeenCalledTimes(2)
          expect(currentContext!.videoRef.current!.src).toBe(opened(72).url)
          expect(currentContext!.activeStream?.sourceAdmission?.()).toBe(true)
        } else {
          expect(open).toHaveBeenCalledOnce()
          expect(currentContext!.activeStream).toBeNull()
          expect(video.hasAttribute('src')).toBe(false)
        }
      } finally {
        await act(async () => root.render(null))
        keys.forEach((key, i) => {
          const value = saved[i]
          if (value == null) localStorage.removeItem(key)
          else localStorage.setItem(key, value)
        })
      }
    },
  )

  it('keeps an admitted live decoder through Night Mode audio preference changes', async () => {
    const channel: Channel = {
      id: 'fixture~night', sourceId: 'fixture', number: 1, name: 'Night Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'N', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/live.m3u8',
      hd: false, tvgId: 'fixture.live',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    const opened = { session: 99, format: 'direct' as const, url: 'http://kstream.localhost/night-live.mp4' }
    const open = vi.spyOn(native, 'openStream').mockResolvedValue(opened)
    const close = vi.spyOn(native, 'closeStream').mockResolvedValue()
    const receipts: unknown[] = []
    window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__ = { onLiveAdmissionRetired: receipt => receipts.push(receipt) }
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe /><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    expect(resolve()).toBe(channel)
    await act(async () => currentContext?.playStream({
      ref: 'channel:' + channel.id, streamUrl: channel.streamUrl!, title: channel.name,
      isLive: true, channel, sourceId: channel.sourceId!, sourceOwner: resolve.owner,
      sourceAdmission: () => resolve() === channel && resolve.retainsStream(channel),
    }))
    expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
    const video = currentContext!.videoRef.current!
    const pause = vi.spyOn(video, 'pause')
    const originalStream = currentContext!.activeStream
    const originalCatalogue = store.channels
    await act(async () => currentContext?.setAudioEnhancerSettings({ dialogueBoost: false, nightMode: true, volumeBoost: 1, audioDelayMs: 0, autoLoudness: false, eqPreset: 'flat', eqBass: 0, eqLowMid: 0, eqMid: 0, eqPresence: 0, eqTreble: 0 }))
    expect(currentContext?.activeStream).toBe(originalStream)
    expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
    await act(async () => currentContext?.setAudioEnhancerSettings({ dialogueBoost: false, nightMode: false, volumeBoost: 1, audioDelayMs: 0, autoLoudness: false, eqPreset: 'flat', eqBass: 0, eqLowMid: 0, eqMid: 0, eqPresence: 0, eqTreble: 0 }))
    expect(store.channels).toBe(originalCatalogue)
    expect(currentContext?.activeStream).toBe(originalStream)
    expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
    expect(currentContext?.videoRef.current).toBe(video)
    expect(video.getAttribute('src')).toBe(opened.url)
    expect(receipts).toHaveLength(0)
    expect(pause).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
  })

  it('reports the exact stale channel owner while preserving source-removal retirement', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~retired', sourceId: 'fixture', number: 1, name: 'Retired Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'R', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/retired.m3u8',
      hd: false, tvgId: 'fixture.retired',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    const receipts: unknown[] = []
    window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__ = { onLiveAdmissionRetired: receipt => {
      receipts.push(receipt)
      throw new Error('Test-only observer must not alter playback')
    } }
    vi.spyOn(native, 'openStream').mockResolvedValue({ url: 'http://kstream.localhost/retired.mp4', session: 1, format: 'direct' })
    try {
      await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe /><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
      const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
      await act(async () => currentContext?.playStream({
        ref: 'channel:' + channel.id, streamUrl: channel.streamUrl!, title: channel.name,
        isLive: true, channel, sourceId: channel.sourceId!, sourceOwner: resolve.owner,
        sourceAdmission: () => resolve() === channel && resolve.retainsStream(channel),
        sourceAdmissionDiagnostics: () => resolve.diagnoseStreamRetention(channel),
      }))
      expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
      expect(receipts).toHaveLength(0)
      await act(async () => { expect(await store.removePlaylist(source.id)).toBe('session') })
      expect(currentContext?.activeStream).toBeNull()
      expect(receipts).toHaveLength(1)
      expect(receipts[0]).toMatchObject({
        event: 'live-admission-retired',
        nightMode: false,
        admission: { failedAt: 'source-admission-rejected', sourceAdmissionResult: false },
        sourceOwner: { generationCurrent: true, ownerPresent: true, capturedOwnerCurrent: false,
          retained: false, resolvedChannelMatches: false, sourceMutationKind: 'selected-row-removed',
          sourceRowSnapshotUnique: true, currentSourceRowUnique: false,
          capturedChannelOccurrenceUnique: true, currentChannelOccurrenceUnique: false },
      })
    } finally {
      delete window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__
    }
  })

  it('retains an admitted live source across an unrelated playlist-array update', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~owned', sourceId: 'fixture', number: 1, name: 'Owned Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'F', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/owned.m3u8',
      hd: false, tvgId: 'fixture.owned',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    const receipts: unknown[] = []
    window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__ = { onLiveAdmissionRetired: receipt => receipts.push(receipt) }
    vi.spyOn(native, 'openStream').mockResolvedValue({ url: 'http://kstream.localhost/owned.mp4', session: 1, format: 'direct' })
    try {
      await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe /><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
      const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
      await act(async () => currentContext?.playStream({
        ref: 'channel:' + channel.id, streamUrl: channel.streamUrl!, title: channel.name,
        isLive: true, channel, sourceId: channel.sourceId!, sourceOwner: resolve.owner,
        sourceAdmission: () => resolve.retainsStream(channel),
        sourceAdmissionDiagnostics: () => resolve.diagnoseStreamRetention(channel),
      }))
      expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
      await act(async () => {
        store.addPlaylist({ name: 'Unrelated', origin: 'file', url: null, label: 'Unrelated' },
          { channels: [], skipped: 0, duplicates: 0, warnings: [], host: null })
      })
      expect(resolve()).toBeUndefined() // Delayed tune resolution stays fenced to its captured array.
      expect(resolve.retainsStream(channel)).toBe(true)
      expect(resolve.diagnoseStreamRetention(channel)).toMatchObject({
        sourceMutationKind: 'unrelated-row-change', sourceSnapshotCurrent: true,
        channelSnapshotCurrent: true, pairingAuthorityCurrent: true, retained: true,
      })
      expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
      expect(currentContext?.activeStream).toBeTruthy()
      expect(receipts).toHaveLength(0)
    } finally {
      delete window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__
    }
  })

  it.each(['replacement-with-same-id', 'in-place-stream-change', 'in-place-source-url-change'] as const)(
    'rejects a selected live-source mutation (%s)', async mutation => {
      vi.mocked(native.inNativeShell).mockReturnValue(false)
      const channel: Channel = {
        id: 'fixture~changed', sourceId: 'fixture', number: 1, name: 'Changed Fixture',
        group: 'General', categories: ['General'], logoUrl: null,
        mark: { text: 'C', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/original.m3u8',
        hd: false, tvgId: 'fixture.changed',
      }
      const source: PlaylistSource = {
        id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
        addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
        channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
      }
      let store!: ReturnType<typeof useStore>
      function StoreProbe() { store = useStore(); return null }
      const receipts: unknown[] = []
      window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__ = { onLiveAdmissionRetired: receipt => receipts.push(receipt) }
      vi.spyOn(native, 'openStream').mockResolvedValue({ url: 'http://kstream.localhost/changed.mp4', session: 1, format: 'direct' })
      try {
        await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe /><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
        const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
        await act(async () => currentContext?.playStream({
          ref: 'channel:' + channel.id, streamUrl: channel.streamUrl!, title: channel.name,
          isLive: true, channel, sourceId: channel.sourceId!, sourceOwner: resolve.owner,
          sourceAdmission: () => resolve.retainsStream(channel),
          sourceAdmissionDiagnostics: () => resolve.diagnoseStreamRetention(channel),
        }))
        expect(currentContext?.activeStream?.sourceAdmission?.()).toBe(true)
        if (mutation === 'replacement-with-same-id') {
          source.channels[0] = { ...channel, streamUrl: 'https://fixture.invalid/replacement.m3u8' }
        } else if (mutation === 'in-place-stream-change') {
          channel.streamUrl = 'https://fixture.invalid/in-place-change.m3u8'
        } else {
          source.url = 'https://fixture.invalid/changed-list.m3u'
        }
        await act(async () => {
          store.addPlaylist({ name: 'Unrelated', origin: 'file', url: null, label: 'Unrelated' },
            { channels: [], skipped: 0, duplicates: 0, warnings: [], host: null })
        })
        expect(resolve.retainsStream(channel)).toBe(false)
        expect(receipts).toHaveLength(1)
        expect(receipts[0]).toMatchObject({
          sourceOwner: {
            retained: false, sourceMutationKind: 'selected-row-replaced',
            sourceSnapshotCurrent: mutation !== 'in-place-source-url-change',
            channelSnapshotCurrent: mutation !== 'in-place-stream-change',
            currentChannelOccurrenceUnique: mutation === 'replacement-with-same-id' ? false : true,
          },
        })
      } finally {
        delete window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__
      }
    },
  )

  it.each(['duplicate-source-row', 'duplicate-channel-occurrence'] as const)(
    'rejects an ambiguous selected source (%s)', async ambiguity => {
      vi.mocked(native.inNativeShell).mockReturnValue(false)
      const channel: Channel = {
        id: 'fixture~ambiguous', sourceId: 'fixture', number: 1, name: 'Ambiguous Fixture',
        group: 'General', categories: ['General'], logoUrl: null,
        mark: { text: 'A', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/ambiguous.m3u8',
        hd: false, tvgId: 'fixture.ambiguous',
      }
      const source: PlaylistSource = {
        id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
        addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
        channels: ambiguity === 'duplicate-channel-occurrence' ? [channel, channel] : [channel],
        entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
      }
      const playlists = ambiguity === 'duplicate-source-row' ? [source, { ...source }] : [source]
      let store!: ReturnType<typeof useStore>
      function StoreProbe() { store = useStore(); return null }
      await act(async () => root.render(<StoreProvider initialPlaylists={playlists}><StoreProbe /></StoreProvider>))
      const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
      expect(resolve.retainsStream(channel)).toBe(false)
      expect(resolve.diagnoseStreamRetention(channel).retained).toBe(false)
    },
  )

  it('rejects a local retained stream if pairing starts after admission', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~pairing', sourceId: 'fixture', number: 1, name: 'Pairing Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'P', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/pairing.m3u8',
      hd: false, tvgId: 'fixture.pairing',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><StoreProbe /></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    expect(resolve.retainsStream(channel)).toBe(true)
    const currentState = clientSyncManager.getState()
    const currentRevision = clientSyncManager.getCastPairingRevision()
    vi.spyOn(clientSyncManager, 'getState').mockReturnValue({ ...currentState, status: 'connected' })
    vi.spyOn(clientSyncManager, 'getCastPairingRevision').mockReturnValue(currentRevision + 1)
    expect(resolve.retainsStream(channel)).toBe(false)
    expect(resolve.diagnoseStreamRetention(channel)).toMatchObject({
      pairingAuthorityCurrent: false, retained: false,
    })
  })

  it('retains a paired owner while its exact pairing revision and channels remain current', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'paired~fixture', sourceId: 'paired-source', number: 1, name: 'Paired Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'P', tone: 'neutral' }, streamUrl: 'client-sync://paired-fixture',
      hd: false, tvgId: null,
    }
    let pairedState = { ...clientSyncManager.getState(), status: 'connected' as const,
      channels: [channel], serverUrl: 'https://fixture.invalid', authToken: 'fixture-token', tlsFingerprint: 'fixture-fingerprint' }
    let pairingRevision = 41
    vi.spyOn(clientSyncManager, 'getState').mockImplementation(() => pairedState)
    vi.spyOn(clientSyncManager, 'getCastPairingRevision').mockImplementation(() => pairingRevision)
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    await act(async () => root.render(<StoreProvider initialPlaylists={[]}><StoreProbe /></StoreProvider>))
    const projected = store.channels.find(row => row.id === channel.id)!
    const resolve = store.captureChannelTune({ id: projected.id, sourceId: projected.sourceId })
    expect(resolve()).toBe(projected)
    expect(resolve.retainsStream(projected)).toBe(true)
    pairingRevision++
    expect(resolve.retainsStream(projected)).toBe(false)
  })

  it('rejects a paired owner when its current channel snapshot changes', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'paired~changed', sourceId: 'paired-source', number: 1, name: 'Paired Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'P', tone: 'neutral' }, streamUrl: 'client-sync://paired-fixture',
      hd: false, tvgId: null,
    }
    let pairedState = { ...clientSyncManager.getState(), status: 'connected' as const,
      channels: [channel], serverUrl: 'https://fixture.invalid', authToken: 'fixture-token', tlsFingerprint: 'fixture-fingerprint' }
    vi.spyOn(clientSyncManager, 'getState').mockImplementation(() => pairedState)
    vi.spyOn(clientSyncManager, 'getCastPairingRevision').mockReturnValue(42)
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    await act(async () => root.render(<StoreProvider initialPlaylists={[]}><StoreProbe /></StoreProvider>))
    const projected = store.channels.find(row => row.id === channel.id)!
    const resolve = store.captureChannelTune({ id: projected.id, sourceId: projected.sourceId })
    expect(resolve.retainsStream(projected)).toBe(true)
    pairedState = { ...pairedState, channels: [{ ...channel }] }
    expect(resolve.retainsStream(projected)).toBe(false)
  })

  it('rejects the old channel occurrence during same-id playlist reimport', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~reimport', sourceId: 'fixture', number: 1, name: 'Reimport Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'R', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/reimport.m3u8',
      hd: false, tvgId: 'fixture.reimport',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><StoreProbe /></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    expect(resolve.retainsStream(channel)).toBe(true)
    let finishRead!: (report: Awaited<ReturnType<typeof native.readPlaylistFile>>) => void
    const read = vi.spyOn(native, 'readPlaylistFile').mockReturnValue(new Promise(resolve => { finishRead = resolve }))
    let reimport!: Promise<unknown>
    await act(async () => {
      reimport = store.reimportPlaylist(source.id, new File(['fixture'], 'fixture-reimport.m3u'))
      await Promise.resolve()
    })
    expect(read).toHaveBeenCalledOnce()
    expect(resolve()).toBeUndefined()
    expect(resolve.retainsStream(channel)).toBe(false)
    await act(async () => {
      finishRead(null)
      await reimport
    })
  })

  it.each(['begin', 'fail', 'cancel'] as const)(
    'classifies selected refresh %s separately while keeping retention fenced', async transition => {
      vi.mocked(native.inNativeShell).mockReturnValue(false)
      const channel: Channel = {
        id: 'fixture~refresh', sourceId: 'fixture', number: 1, name: 'Refresh Fixture',
        group: 'General', categories: ['General'], logoUrl: null,
        mark: { text: 'F', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/refresh.m3u8',
        hd: false, tvgId: 'fixture.refresh',
      }
      const source: PlaylistSource = {
        id: 'fixture', name: 'Fixture', origin: 'url', url: 'https://fixture.invalid/list.m3u', label: 'Fixture',
        addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
        channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
      }
      let store!: ReturnType<typeof useStore>
      function StoreProbe() { store = useStore(); return null }
      await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><StoreProbe /></StoreProvider>))
      const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
      expect(resolve.retainsStream(channel)).toBe(true)
      let finishFetch!: (report: Awaited<ReturnType<typeof native.fetchPlaylist>>) => void
      let rejectFetch!: (reason: Error) => void
      vi.spyOn(native, 'fetchPlaylist').mockReturnValue(new Promise((done, fail) => {
        finishFetch = done
        rejectFetch = fail
      }))
      let refresh!: Promise<unknown>
      await act(async () => {
        refresh = store.refreshPlaylist(source)
        await Promise.resolve()
      })
      const beginReceipt = resolve.diagnoseStreamRetention(channel)
      expect(beginReceipt).toMatchObject({
        sourceMutationKind: 'selected-row-state-only', sourceRowStateOnlyShape: true,
        sourceRowLineageCurrent: true, retained: true,
      })
      expect(resolve.retainsStream(channel)).toBe(true)
      if (transition === 'cancel') {
        const importing = store.playlists.find(row => row.id === source.id)!
        await act(async () => expect(await store.cancelRefreshPlaylist(source.id, importing.op)).toBe('retired'))
      }
      if (transition === 'fail') rejectFetch(new Error('fixture failure'))
      else finishFetch(null)
      await act(async () => { await refresh })
      const terminalReceipt = resolve.diagnoseStreamRetention(channel)
      expect(terminalReceipt).toMatchObject({
        sourceMutationKind: 'selected-row-state-only', sourceRowStateOnlyShape: true,
        sourceRowLineageCurrent: true, retained: true,
      })
    },
  )

  it('rejects the old channel after a successful same-id refresh replaces its catalogue', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~refresh-success', sourceId: 'fixture', number: 1, name: 'Refresh Success Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'S', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/old.m3u8',
      hd: false, tvgId: 'fixture.refresh-success',
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'url', url: 'https://fixture.invalid/list.m3u', label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><StoreProbe /></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    expect(resolve.retainsStream(channel)).toBe(true)
    vi.spyOn(native, 'fetchPlaylist').mockResolvedValue({
      channels: [], skipped: 0, duplicates: 0, warnings: [], host: null,
    })
    await act(async () => { expect(await store.refreshPlaylist(source)).toMatchObject({ ok: true }) })
    expect(resolve()).toBeUndefined()
    expect(resolve.retainsStream(channel)).toBe(false)
  })

  it.each([false, true])('retires active playback on session-only source removal, preserving replacement=%s', async replacement => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    const channel: Channel = {
      id: 'fixture~one', sourceId: 'fixture', number: 1, name: 'Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'F', tone: 'neutral' }, streamUrl: 'https://example.invalid/one.mp4',
      hd: false, tvgId: null,
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    vi.spyOn(native, 'openStream').mockImplementation(async url => ({
      url: url.includes('one') ? 'http://kstream.localhost/one.mp4' : 'http://kstream.localhost/two.mp4',
      session: 0, format: 'direct',
    }))
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe/><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    const diagnose = vi.fn(() => resolve.diagnoseStreamRetention(channel))
    await act(async () => currentContext?.playStream({
      ref: 'channel:fixture', streamUrl: channel.streamUrl!, title: 'Fixture', isLive: true,
      channel, sourceOwner: resolve.owner, sourceAdmission: () => resolve() === channel,
      sourceAdmissionDiagnostics: diagnose,
    }))
    expect(currentContext?.activeStream?.ref).toBe('channel:fixture')
    await act(async () => {
      expect(await store.removePlaylist(source.id)).toBe('session')
      if (replacement) currentContext?.playStream({ ref: 'channel:replacement', streamUrl: 'https://example.invalid/two.mp4', title: 'Replacement', isLive: true })
    })
    expect(currentContext?.activeStream?.ref ?? null).toBe(replacement ? 'channel:replacement' : null)
    expect(diagnose).not.toHaveBeenCalled()
  })


  it.each([false, true])('retires active playback on source removal, preserving replacement=%s', async replacement => {
    const channel: Channel = {
      id: 'fixture~one', sourceId: 'fixture', number: 1, name: 'Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'F', tone: 'neutral' }, streamUrl: 'https://example.invalid/one.mp4',
      hd: false, tvgId: null,
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    function StoreProbe() { store = useStore(); return null }
    vi.spyOn(native, 'loadSources').mockResolvedValue({ sources: [toSaved(source)], guides: [], mappings: [], xtreamSources: [], notice: null })
    const save = vi.spyOn(native, 'saveSources').mockResolvedValue()
    vi.spyOn(native, 'openStream').mockImplementation(async url => ({
      url: url.includes('one') ? 'http://kstream.localhost/one.mp4' : 'http://kstream.localhost/two.mp4',
      session: 0, format: 'direct',
    }))
    await act(async () => root.render(<StoreProvider initialPlaylists={[source]}><PlaybackProvider><StoreProbe/><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    const resolve = store.captureChannelTune({ id: channel.id, sourceId: channel.sourceId })
    await act(async () => currentContext?.playStream({
      ref: 'channel:fixture', streamUrl: channel.streamUrl!, title: 'Fixture', isLive: true,
      channel, sourceOwner: resolve.owner, sourceAdmission: () => resolve() === channel,
    }))
    expect(currentContext?.activeStream?.ref).toBe('channel:fixture')
    let removal!: ReturnType<typeof store.removePlaylist>
    await act(async () => {
      removal = store.removePlaylist(source.id)
      if (replacement) currentContext?.playStream({ ref: 'channel:replacement', streamUrl: 'https://example.invalid/two.mp4', title: 'Replacement', isLive: true })
    })
    expect(await removal).toBe('saved')
    expect(save.mock.calls.at(-1)?.[0].sources).toEqual([])
    expect(resolve()).toBeUndefined()
    expect(currentContext?.activeStream?.ref ?? null).toBe(replacement ? 'channel:replacement' : null)
  })

  it.each(['handoff', 'same-turn ABA'] as const)('retires guarded live playback on profile %s even with the same catalogue', async change => {
    const channel: Channel = {
      id: 'fixture~same', sourceId: 'fixture', number: 1, name: 'Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'F', tone: 'neutral' }, streamUrl: 'https://fixture.invalid/same.mp4',
      hd: false, tvgId: null,
    }
    const source: PlaylistSource = {
      id: 'fixture', name: 'Fixture', origin: 'file', url: null, label: 'Fixture',
      addedAt: 1, status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
      channels: [channel], entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
    }
    let store!: ReturnType<typeof useStore>
    let profiles!: ReturnType<typeof useProfiles>
    function Probe() { store = useStore(); profiles = useProfiles(); return <TestConsumer withVideo /> }
    const open = vi.spyOn(native, 'openStream').mockResolvedValue({
      url: 'http://kstream.localhost/stream-profile.mp4', session: 0, format: 'direct',
    })
    const registry = localStorage.getItem('kinora.profiles.v1')
    const active = localStorage.getItem('kinora.active_profile.v1')
    seedProfileRegistryFixture('guest')
    try {
      await act(async () => root.render(<ProfileProvider><StoreProvider initialPlaylists={[source]}><Probe /></StoreProvider></ProfileProvider>))
      const capture = () => store.captureChannelTune({ number: '1' })
      const tune = (resolve: ReturnType<typeof capture>) => currentContext?.playStream({
        ref: 'channel:fixture', streamUrl: channel.streamUrl!, title: 'Fixture', isLive: true,
        channel, sourceOwner: resolve.owner, sourceAdmission: () => resolve() === channel,
      })
      const old = capture()
      expect(old()).toBe(channel)
      await act(async () => tune(old))
      expect(currentContext?.activeStream?.channel).toBe(channel)
      const pause = vi.spyOn(currentContext!.videoRef.current!, 'pause')
      const before = profiles.getProfileOwnershipSnapshot()!
      await act(async () => {
        profiles.switchProfile('guest')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        if (change === 'same-turn ABA') profiles.switchProfile('default')
        expect(profiles.getProfileOwnershipSnapshot()?.epoch).toBeGreaterThan(before.epoch)
        expect(old()).toBeUndefined()
      })
      expect(profiles.activeProfile.id).toBe(change === 'handoff' ? 'guest' : 'default')
      expect(currentContext?.activeStream).toBeNull()
      expect(pause).toHaveBeenCalled()
      const fresh = capture()
      expect(fresh.owner).not.toBe(old.owner)
      expect(fresh()).toBe(channel)
      await act(async () => tune(fresh))
      await act(async () => tune(old))
      expect(currentContext?.activeStream?.sourceOwner).toBe(fresh.owner)
      expect(open).toHaveBeenCalledTimes(2)
    } finally {
      if (registry === null) localStorage.removeItem('kinora.profiles.v1')
      else localStorage.setItem('kinora.profiles.v1', registry)
      if (active === null) localStorage.removeItem('kinora.active_profile.v1')
      else localStorage.setItem('kinora.active_profile.v1', active)
    }
  })

  it('retires an attached Stalker stream when its native publication changes', async () => {
    const id = 'pl-fixture-playback'
    const receipt = (publication: number): native.OwnedStalkerSourceReceipt => ({
      source: { id, name: id, origin: 'url', url: 'https://portal.example/c', label: 'Stalker Portal', addedAt: 1, lastSuccess: 2, skipped: 0, duplicates: 0,
        channels: [{ key: 'stalker-live:7', tvgId: `stalker:${id}/7`, name: 'Live', group: 'Fixture', chno: 1, broadcastRole: 'channel' }] },
      catalogue: { ownerId: id, publication, name: id, genres: [{ id: 'g', title: 'Fixture', alias: 'Fixture' }],
        channels: [{ id: '7', number: 1, name: 'Live', genreId: 'g', hasLogo: true }], vod: [] },
    })
    vi.spyOn(native, 'openStream').mockResolvedValue({ url: 'http://kstream.localhost/live.mp4', session: 0, format: 'direct' })
    try {
      await act(async () => root.render(<StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
      // Initial source restore retires orphaned publications before a native result can arrive.
      expect(publishOwnedStalkerVod(receipt(1))).toBe(true)
      await act(async () => currentContext?.playStream({
        ref: 'channel:stalker-fixture', streamUrl: native.ownedStalkerStreamUrl({ ownerId: id, role: 'live', itemId: '7', publication: 1 }),
        title: 'Fixture', isLive: true,
      }))
      expect(currentContext?.activeStream?.ref).toBe('channel:stalker-fixture')
      await act(async () => { expect(publishOwnedStalkerVod(receipt(2))).toBe(true) })
      expect(currentContext?.activeStream).toBeNull()
    } finally {
      retireOwnedStalkerVod(id)
    }
  })

  it('reuses only the same current guarded channel occurrence', async () => {
    const open = vi.spyOn(native, 'openStream').mockResolvedValue(null)
    const owner = {}
    const nextOwner = {}
    let current = true
    await act(async () => root.render(<StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    const tune = (sourceOwner?: object, sourceAdmission?: () => boolean) => currentContext?.playStream({
      ref: 'channel:fixture', streamUrl: 'https://example.invalid/live.m3u8',
      title: 'Fixture', isLive: true, sourceOwner, sourceAdmission,
    })
    await act(async () => tune(owner, () => current))
    await act(async () => tune(owner, () => current))
    expect(open).toHaveBeenCalledTimes(1)
    await act(async () => tune(nextOwner, () => current))
    expect(open).toHaveBeenCalledTimes(2)
    await act(async () => tune())
    expect(open).toHaveBeenCalledTimes(3)
    await act(async () => tune(owner, () => current))
    expect(open).toHaveBeenCalledTimes(4)
    current = false
    await act(async () => tune(owner, () => true))
    expect(open).toHaveBeenCalledTimes(5)
  })

  it('closes a stream opened after its channel source was retired', async () => {
    let current = true
    let release!: (value: NonNullable<Awaited<ReturnType<typeof native.openStream>>>) => void
    const held = new Promise<NonNullable<Awaited<ReturnType<typeof native.openStream>>>>(resolve => { release = resolve })
    const open = vi.spyOn(native, 'openStream').mockReturnValue(held)
    const close = vi.spyOn(native, 'closeStream').mockResolvedValue()
    await act(async () => root.render(<StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    await act(async () => currentContext?.playStream({
      ref: 'channel:fixture', streamUrl: 'https://example.invalid/live.m3u8',
      title: 'Fixture', isLive: true, sourceAdmission: () => current,
    }))
    expect(open).toHaveBeenCalledOnce()
    current = false
    await act(async () => { release({ url: 'kstream://localhost/fixture', session: 42, format: 'hls' }) })
    expect(close).toHaveBeenCalledWith(42)
    expect(currentContext?.videoRef.current?.getAttribute('src')).toBeNull()
    expect(currentContext?.playbackState.status).toBe('error')
  })

  it.each(['retired', 'repaired', 'missing', 'rejected'])('guards delayed paired proxy completion (%s)', async mode => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(false)
    await act(async () => root.render(<StoreProvider><TestConsumer withVideo /></StoreProvider>))
    let current = true
    let generation = 1
    const paired = { ...clientSyncManager.getState(), status: 'connected' as const,
      serverUrl: 'https://fixture.invalid', authToken: 'fixture' }
    vi.spyOn(clientSyncManager, 'getState').mockReturnValue(paired)
    vi.spyOn(clientSyncManager, 'getCastPairingRevision').mockImplementation(() => generation)
    type Result = Awaited<ReturnType<typeof clientSyncManager.openServerStream>>
    let release!: (value: Result) => void
    let reject!: () => void
    const pending = new Promise<Result>((resolve, fail) => { release = resolve; reject = () => fail(new Error('Unavailable')) })
    const open = vi.spyOn(clientSyncManager, 'openServerStream').mockReturnValue(pending)
    const close = vi.spyOn(clientSyncManager, 'closeServerStream').mockResolvedValue()
    await act(async () => currentContext?.playStream({
      ref: 'channel:fixture', streamUrl: 'client-sync://fixture',
      title: 'Fixture', isLive: true, sourceAdmission: () => current,
    }))
    expect(open).toHaveBeenCalledExactlyOnceWith('fixture')
    if (mode === 'repaired') generation++
    else current = false
    await act(async () => {
      if (mode === 'rejected') reject()
      else release(mode === 'missing' ? null : { streamUrl: 'http://kstream.localhost/fixture.mp4', sessionKey: 'original', proxyPath: '/fixture', format: 'direct' })
    })
    expect(currentContext?.videoRef.current?.getAttribute('src')).toBeNull()
    expect(currentContext?.playbackState).toMatchObject({status:'error', message:'Channel source changed. Select the channel again.'})
    await act(async () => currentContext?.stopPlayback())
    if (mode === 'retired') expect(close).toHaveBeenCalledExactlyOnceWith('original')
    else expect(close).not.toHaveBeenCalled()
  })

  it('routes absolute remote seek once to the active seekable decoder', async () => {
    const unownedVideo = document.createElement('video')
    const attachedUrl='http://kstream.localhost/stream-remote-seek-owner.mp4'
    const open=vi.spyOn(native,'openStream').mockResolvedValue({url:attachedUrl,session:0,format:'direct'})
    host.before(unownedVideo)
    try {
      await act(async () => {
        root.render(<StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider>)
      })
      await act(async () => {
        currentContext?.playStream({
          ref: 'movie:remote-seek-owner',
          streamUrl: 'https://example.invalid/media.mp4',
          title: 'Remote seek owner',
          isLive: false,
        })
      })
      const video = currentContext?.videoRef.current
      if (!video) throw new Error('No owned decoder')
      expect(currentContext?.activeStream?.ref).toBe('movie:remote-seek-owner')
      expect(open).toHaveBeenCalledOnce()
      expect(open.mock.calls.at(0)?.[0]).toBe('https://example.invalid/media.mp4')
      expect(video.src).toBe(attachedUrl)
      let ready=0,source=''
      Object.defineProperties(video,{
        currentSrc:{configurable:true,get:()=>source},
        readyState:{configurable:true,get:()=>ready},
        paused:{configurable:true,get:()=>false},
      })
      let current = 12
      const writes: number[] = []
      Object.defineProperty(video, 'currentTime', {
        configurable: true,
        get: () => current,
        set: (value: number) => { writes.push(value); current = value },
      })
      Object.defineProperty(video, 'duration', { configurable: true, value: 300 })
      Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 0 } })
      const remoteSeek = (positionSec: number) => handleIncomingRemoteCommand({
        command: 'seek_to', payload: { positionSec }, timestamp: Date.now(),
      })
      await act(async () => remoteSeek(40))
      expect(writes).toEqual([])
      expect(unownedVideo.currentTime).toBe(0)

      Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 300 } })
      // Seekable ranges alone cannot authorize an unconfirmed decoder.
      await act(async () => remoteSeek(40))
      expect(writes).toEqual([])
      expect(unownedVideo.currentTime).toBe(0)
      await act(async () => {
        video.dispatchEvent(new Event('loadstart'))
        source=attachedUrl;ready=2
        video.dispatchEvent(new Event('loadedmetadata'))
        video.dispatchEvent(new Event('playing'))
      })
      expect(currentContext?.telemetryReady).toBe(true)
      await act(async () => remoteSeek(40))
      expect(writes).toEqual([40])
      expect(unownedVideo.currentTime).toBe(0)

      // Put the active decoder first to detect two writes to the same media.
      host.after(unownedVideo)
      await act(async () => remoteSeek(52))
      expect(writes).toEqual([40, 52])
      await act(async () => remoteSeek(-1))
      expect(writes).toEqual([40, 52])

      const remote = (command: string, payload: Record<string, unknown> = {}) =>
        handleIncomingRemoteCommand({ command, payload, timestamp: Date.now() })
      await act(async () => {
        remote('mcp_seek_relative', { deltaSec: 10 })
        remote('mcp_set_volume', { level: 0.4 })
        remote('volume_up')
      })
      expect(writes).toEqual([40, 52, 62])
      expect(video.volume).toBeCloseTo(0.5)
      expect(unownedVideo.volume).toBe(1)

      const muteWrites: boolean[] = []
      let muted = false
      Object.defineProperty(video, 'muted', {
        configurable: true,
        get: () => muted,
        set: (value: boolean) => { muteWrites.push(value); muted = value },
      })
      for (const desired of [true, false]) {
        await act(async () => {
          dispatchKinoraCommand({ type: 'setMuted', payload: { muted: desired }, source: 'voice' })
          dispatchKinoraCommand({ type: 'setMuted', payload: { muted: desired }, source: 'voice' })
        })
        expect(video.muted).toBe(desired)
      }
      expect(muteWrites).toEqual([true, false])
      expect(unownedVideo.muted).toBe(false)
    } finally {
      unownedVideo.remove()
    }
  })

  it('provides fallback defaults when consumed outside provider', async () => {
    function PlaybackOnlyConsumer() {
      const ctx = useUniversalPlayback()
      useEffect(() => { currentContext = ctx })
      return null
    }

    await act(async () => {
      root.render(<PlaybackOnlyConsumer />)
    })

    expect(currentContext).not.toBeNull()
    expect(currentContext?.activeStream).toBeNull()
    expect(currentContext?.pipMode).toBe('hidden')
    expect(currentContext?.playbackState.status).toBe('idle')
  })

  it('updates active stream and initiates docked pip mode on playStream', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const sampleItem: ActiveStreamItem = {
      ref: 'movie:test-title',
      streamUrl: 'https://example.com/live/master.m3u8',
      title: 'Test Live Stream',
      isLive: true,
    }

    await act(async () => {
      currentContext?.playStream(sampleItem)
    })

    expect(currentContext?.activeStream).toEqual(sampleItem)
    expect(currentContext?.pipMode).toBe('docked')
  })

  it.each(['switch', 'restore', 'replacement'] as const)(
    'retires the exact on-demand decoder across %s without stopping a replacement', async mode => {
      const keys = ['kinora.profiles.v1', 'kinora.active_profile.v1']
      const saved = keys.map(key => localStorage.getItem(key))
      seedProfileRegistryFixture('guest')
      let profile!: ReturnType<typeof useProfiles>
      function ProfileProbe() { profile = useProfiles(); return null }
      const first = { ref: 'movie:fixture-a', streamUrl: 'https://fixture.invalid/a.mp4', title: 'A' }
      const next = { ref: 'movie:fixture-b', streamUrl: 'https://fixture.invalid/b.mp4', title: 'B' }
      const open = vi.spyOn(native, 'openStream').mockResolvedValueOnce({
        session: 81, format: 'direct', url: 'http://kstream.localhost/a.mp4',
      }).mockResolvedValue({
        session: 82, format: 'direct', url: 'http://kstream.localhost/b.mp4',
      })
      const close = vi.spyOn(native, 'closeStream').mockResolvedValue()
      try {
        await act(async () => root.render(<ProfileProvider><ProfileProbe /><StoreProvider>
          <PlaybackProvider><TestConsumer withVideo /></PlaybackProvider>
        </StoreProvider></ProfileProvider>))
        await act(async () => currentContext?.playStream(first))
        const video = currentContext!.videoRef.current!
        expect(video.src).toBe('http://kstream.localhost/a.mp4')
        const pause = vi.spyOn(video, 'pause')
        if (mode === 'replacement') pause.mockImplementationOnce(() => currentContext?.playStream(next))
        await act(async () => {
          if (mode === 'restore') {
            const lease = profile.acquireProfileRestoreLease(profile.getProfileOwnershipSnapshot())
            expect(lease).toBeTruthy()
            lease!.release()
          } else profile.switchProfile('guest')
        })
        expect(pause).toHaveBeenCalled()
        expect(close.mock.calls).toEqual([[81]])
        if (mode === 'replacement') {
          expect(currentContext?.activeStream?.ref).toBe(next.ref)
          expect(open).toHaveBeenCalledTimes(2)
          expect(video.src).toBe('http://kstream.localhost/b.mp4')
        } else {
          expect(currentContext?.activeStream).toBeNull()
          expect(video.hasAttribute('src')).toBe(false)
        }
      } finally {
        await act(async () => root.render(null))
        keys.forEach((key, i) => {
          const value = saved[i]
          if (value == null) localStorage.removeItem(key)
          else localStorage.setItem(key, value)
        })
      }
    },
  )

  it('refuses a new on-demand decoder while a profile restore lease is held', async () => {
    const keys = ['kinora.profiles.v1', 'kinora.active_profile.v1']
    const saved = keys.map(key => localStorage.getItem(key))
    seedProfileRegistryFixture('guest')
    let profile!: ReturnType<typeof useProfiles>
    function ProfileProbe() { profile = useProfiles(); return null }
    const item = { ref: 'movie:restore-boundary', streamUrl: 'https://fixture.invalid/restore.mp4', title: 'Restore boundary' }
    const open = vi.spyOn(native, 'openStream').mockResolvedValue({
      session: 83, format: 'direct', url: 'http://kstream.localhost/restore.mp4',
    })
    try {
      await act(async () => root.render(<ProfileProvider><ProfileProbe /><StoreProvider>
        <PlaybackProvider><TestConsumer withVideo /></PlaybackProvider>
      </StoreProvider></ProfileProvider>))
      let lease: ReturnType<ReturnType<typeof useProfiles>['acquireProfileRestoreLease']> | undefined
      await act(async () => { lease = profile.acquireProfileRestoreLease(profile.getProfileOwnershipSnapshot()) })
      expect(lease).toBeTruthy()
      try {
        await act(async () => currentContext?.playStream(item))
        expect(open).not.toHaveBeenCalled()
        expect(currentContext?.activeStream).toBeNull()
      } finally {
        await act(async () => { lease?.release() })
      }
      await act(async () => currentContext?.playStream(item))
      expect(open).toHaveBeenCalledOnce()
      expect(currentContext?.activeStream?.ref).toBe(item.ref)
    } finally {
      await act(async () => root.render(null))
      keys.forEach((key, i) => {
        const value = saved[i]
        if (value == null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      })
    }
  })

  it('retires only a previous profile’s on-demand decoder without giving it to the next profile', async () => {
    const key = 'kinora.profiles.v1'
    const activeKey = 'kinora.active_profile.v1'
    const original = localStorage.getItem(key)
    const originalActive = localStorage.getItem(activeKey)
    localStorage.setItem(key, JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem(activeKey, 'default')
    let profile: ReturnType<typeof useProfiles> | undefined
    const ReadProfile = () => { profile = useProfiles(); return null }
    try {
      await act(async () => {
        root.render(<ProfileProvider><ReadProfile /><StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider></ProfileProvider>)
      })
      const vod = { ref: 'movie:shared-title', streamUrl: 'blob:owned-video', title: 'Shared title' }
      await act(async () => { currentContext?.playStream(vod) })
      expect(currentContext?.activeStream?.ref).toBe(vod.ref)
      await act(async () => { profile?.switchProfile('guest') })
      expect(profile?.activeProfile.id).toBe('guest')
      expect(currentContext?.activeStream).toBeNull()
      expect(currentContext?.pipMode).toBe('hidden')
      await act(async () => { currentContext?.playStream({ ...vod, position: 7 }) })
      expect(currentContext?.activeStream).toMatchObject({ ref: vod.ref, position: 7 })
      const live = { ...vod, isLive: true }
      await act(async () => { currentContext?.playStream(live) })
      await act(async () => { profile?.switchProfile('default') })
      expect(profile?.activeProfile.id).toBe('default')
      expect(currentContext?.activeStream).toMatchObject({ ref: vod.ref, isLive: true })
    } finally {
      if (original === null) localStorage.removeItem(key)
      else localStorage.setItem(key, original)
      if (originalActive === null) localStorage.removeItem(activeKey)
      else localStorage.setItem(activeKey, originalActive)
    }
  })

  it('adjusts playback volume relatively and clamps at the media range', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer withVideo />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => currentContext?.playStream({
      ref: 'movie:volume-test',
      streamUrl: 'https://example.com/volume-test.m3u8',
      title: 'Volume test',
    }))

    await act(async () => dispatchKinoraCommand({ type: 'adjustVolume', payload: { delta: -0.1 }, source: 'voice' }))
    expect(currentContext?.videoRef.current?.volume).toBeCloseTo(0.9)
    await act(async () => dispatchKinoraCommand({ type: 'adjustVolume', payload: { delta: 0.1 }, source: 'voice' }))
    expect(currentContext?.videoRef.current?.volume).toBeCloseTo(1)

    await act(async () => currentContext?.setVolume(0.05))
    await act(async () => dispatchKinoraCommand({ type: 'adjustVolume', payload: { delta: -0.1 }, source: 'voice' }))
    expect(currentContext?.videoRef.current?.volume).toBe(0)
  })

  it('cannot fabricate early recovery without an active decoder owner', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => currentContext?.triggerAutoRecovery())
    expect(currentContext?.retryAttempt).toBe(0)
    expect(currentContext?.activeStream).toBeNull()

    await act(async () => currentContext?.triggerAutoRecovery())
    expect(currentContext?.retryAttempt).toBe(0)
    expect(currentContext?.watchdogState).toBe('healthy')
    expect(currentContext?.fallbackNotice).toBeNull()
  })

  it('preserves existing stream without restarting when playing identical streamUrl', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const item1: ActiveStreamItem = {
      streamUrl: 'https://example.com/same-stream.m3u8',
      title: 'Initial Title',
    }

    const item2: ActiveStreamItem = {
      streamUrl: 'https://example.com/same-stream.m3u8',
      title: 'Updated Metadata',
    }

    await act(async () => {
      currentContext?.playStream(item1)
    })

    const initialStream = currentContext?.activeStream

    await act(async () => {
      currentContext?.playStream(item2)
    })

    expect(currentContext?.activeStream?.title).toBe('Updated Metadata')
    expect(currentContext?.activeStream?.streamUrl).toBe(initialStream?.streamUrl)
  })

  it('resets stream and hides dock on stopPlayback', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        streamUrl: 'https://example.com/test.m3u8',
        title: 'Playing Stream',
      })
    })

    expect(currentContext?.activeStream).not.toBeNull()

    await act(async () => {
      currentContext?.stopPlayback()
    })

    expect(currentContext?.activeStream).toBeNull()
    expect(currentContext?.pipMode).toBe('hidden')
  })

  it('updates pipMode between docked, minimized, and fullscreen', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.setPipMode('minimized')
    })
    expect(currentContext?.pipMode).toBe('minimized')

    await act(async () => {
      currentContext?.setPipMode('fullscreen')
    })
    expect(currentContext?.pipMode).toBe('fullscreen')

    await act(async () => {
      currentContext?.setPipMode('docked')
    })
    expect(currentContext?.pipMode).toBe('docked')
  })

  it('responds to global playMedia commands via central dispatcher', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      dispatchKinoraCommand({
        type: 'playMedia',
        payload: {
          streamUrl: 'https://example.com/remote-cmd.m3u8',
          title: 'Remote Command Stream',
          isLive: true,
        },
      })
    })

    expect(currentContext?.activeStream?.streamUrl).toBe('https://example.com/remote-cmd.m3u8')
    expect(currentContext?.activeStream?.title).toBe('Remote Command Stream')
    expect(currentContext?.pipMode).toBe('docked')
  })

  it('Scenario 1: starts playback from Movies with correct activeStream and presentation', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'movie:sci-fi-odyssey',
        streamUrl: 'https://example.com/movies/odyssey.m3u8',
        title: 'Sci-Fi Odyssey',
        isLive: false,
      })
    })

    expect(currentContext?.activeStream?.ref).toBe('movie:sci-fi-odyssey')
    expect(currentContext?.activeStream?.title).toBe('Sci-Fi Odyssey')
    expect(currentContext?.pipMode).toBe('docked')
  })

  it('Scenario 2: navigates to Home while playback continues in dock', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'movie:sci-fi-odyssey',
        streamUrl: 'https://example.com/movies/odyssey.m3u8',
        title: 'Sci-Fi Odyssey',
      })
      currentContext?.setPipMode('fullscreen')
    })

    expect(currentContext?.pipMode).toBe('fullscreen')

    await act(async () => {
      currentContext?.setPipMode('docked')
    })

    expect(currentContext?.pipMode).toBe('docked')
    expect(currentContext?.activeStream?.ref).toBe('movie:sci-fi-odyssey')
  })

  it('Scenario 3: restores full player without reopening stream', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const item: ActiveStreamItem = {
      ref: 'channel:laughs',
      streamUrl: 'https://example.com/live/laughs.m3u8',
      title: 'Laughs Channel',
      isLive: true,
    }

    await act(async () => {
      currentContext?.playStream(item)
    })

    const streamBefore = currentContext?.activeStream

    await act(async () => {
      currentContext?.setPipMode('fullscreen')
    })

    expect(currentContext?.pipMode).toBe('fullscreen')
    expect(currentContext?.activeStream).toBe(streamBefore)
  })

  it('Scenario 4: minimises and restores playback', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        streamUrl: 'https://example.com/stream.m3u8',
        title: 'Background Audio',
      })
      currentContext?.setPipMode('minimized')
    })

    expect(currentContext?.pipMode).toBe('minimized')
    expect(currentContext?.activeStream?.title).toBe('Background Audio')

    await act(async () => {
      currentContext?.setPipMode('docked')
    })

    expect(currentContext?.pipMode).toBe('docked')
    expect(currentContext?.activeStream?.title).toBe('Background Audio')
  })

  it('Scenario 5: explicitly stops playback and cleans up state', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        streamUrl: 'https://example.com/stream.m3u8',
        title: 'Playing Media',
      })
    })

    expect(currentContext?.activeStream).not.toBeNull()

    await act(async () => {
      currentContext?.stopPlayback()
    })

    expect(currentContext?.activeStream).toBeNull()
    expect(currentContext?.pipMode).toBe('hidden')
  })

  it('Scenario 6: switches channels in Live TV cleanly', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:ch-1',
        streamUrl: 'https://example.com/ch1.m3u8',
        title: 'Channel One',
        isLive: true,
      })
    })

    expect(currentContext?.activeStream?.title).toBe('Channel One')

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:ch-2',
        streamUrl: 'https://example.com/ch2.m3u8',
        title: 'Channel Two',
        isLive: true,
      })
    })

    expect(currentContext?.activeStream?.title).toBe('Channel Two')
    expect(currentContext?.activeStream?.ref).toBe('channel:ch-2')
  })

  it('Scenario 7: switches servers for a multi-server channel', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const servers: StreamVariant[] = [
      {
        id: 'srv-primary',
        name: 'Primary UK',
        streamUrl: 'https://srv1.example.com/live.m3u8',
        channelId: 'sports-hd',
        sourceId: 'src-1',
        sourceName: 'Source 1',
      },
      {
        id: 'srv-backup',
        name: 'Backup EU',
        streamUrl: 'https://srv2.example.com/live.m3u8',
        channelId: 'sports-hd',
        sourceId: 'src-1',
        sourceName: 'Source 1',
      },
    ]

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:sports-hd',
        streamUrl: servers[0]?.streamUrl ?? 'https://srv1.example.com/live.m3u8',
        title: 'Sports HD',
        streamOptions: servers,
        selectedServerId: 'srv-primary',
      })
    })

    expect(currentContext?.selectedServerId).toBe('srv-primary')
    expect(currentContext?.activeStream?.streamUrl).toBe('https://srv1.example.com/live.m3u8')

    await act(async () => {
      currentContext?.selectServer('srv-backup')
    })

    expect(currentContext?.selectedServerId).toBe('srv-backup')
    expect(currentContext?.activeStream?.streamUrl).toBe('https://srv2.example.com/live.m3u8')

    // A corrupted/ambiguous variant catalogue must never let an id-only
    // selection open a different source than the requested row.
    const duplicate={...servers[1]!,id:'duplicate',sourceId:'src-2'}
    const other={...duplicate,sourceId:'src-3',streamUrl:'https://third.example/live.m3u8'}
    await act(async()=>currentContext?.playStream({ref:'channel:sports-duplicate',title:'Owned channel',
      streamUrl:servers[0]!.streamUrl!,selectedServerId:'srv-primary',streamOptions:[servers[0]!,duplicate,other]}))
    await act(async()=>currentContext?.selectServer('duplicate'))
    expect(currentContext?.selectedServerId).toBe('srv-primary')
    expect(currentContext?.activeStream?.streamUrl).toBe(servers[0]!.streamUrl)
  })

  it('Scenario 8: protects against race conditions when switching media rapidly', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({ ref: 'media:1', streamUrl: 'https://example.com/1.m3u8', title: 'Media 1' })
      currentContext?.playStream({ ref: 'media:2', streamUrl: 'https://example.com/2.m3u8', title: 'Media 2' })
      currentContext?.playStream({ ref: 'media:3', streamUrl: 'https://example.com/3.m3u8', title: 'Media 3' })
    })

    expect(currentContext?.activeStream?.ref).toBe('media:3')
    expect(currentContext?.activeStream?.title).toBe('Media 3')
    expect(currentContext?.activeStream?.streamUrl).toBe('https://example.com/3.m3u8')
  })

  it('Scenario 9: navigates between Live TV and full player seamlessly', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:news-24',
        streamUrl: 'https://example.com/news.m3u8',
        title: 'News 24',
        isLive: true,
      })
    })
    expect(currentContext?.pipMode).toBe('docked')

    await act(async () => {
      currentContext?.setPipMode('fullscreen')
    })
    expect(currentContext?.pipMode).toBe('fullscreen')
    expect(currentContext?.activeStream?.title).toBe('News 24')

    await act(async () => {
      currentContext?.setPipMode('docked')
    })
    expect(currentContext?.pipMode).toBe('docked')
    expect(currentContext?.activeStream?.title).toBe('News 24')
  })

  it('Scenario 10: ensures EPG preview yields to active playback', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:main',
        streamUrl: 'https://example.com/main.m3u8',
        title: 'Main Channel',
      })
    })

    expect(currentContext?.activeStream).not.toBeNull()
    const hasActivePlayback = Boolean(currentContext?.activeStream)
    expect(hasActivePlayback).toBe(true)
  })

  it('Scenario 11: ensures old session cleanup does not close a newer active session', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({ ref: 'stream:first', streamUrl: 'https://example.com/first.m3u8', title: 'First' })
    })
    expect(currentContext?.activeStream?.ref).toBe('stream:first')

    await act(async () => {
      currentContext?.playStream({ ref: 'stream:second', streamUrl: 'https://example.com/second.m3u8', title: 'Second' })
    })

    expect(currentContext?.activeStream?.ref).toBe('stream:second')
    expect(currentContext?.activeStream?.streamUrl).toBe('https://example.com/second.m3u8')
  })

  it('Scenario 12: audio delay, subtitle delay and speed settings survive presentation transitions', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const video = await openRateDecoder('movie:custom-settings')
    await act(async () => {
      currentContext?.setAudioDelayMs(250)
      currentContext?.setSubDelaySecs(1.5)
      expect(currentContext?.setPlaybackSpeed(1.25,rateTarget())).toBe('applied')
    })
    expect(video.playbackRate).toBe(1.25)

    expect(currentContext?.audioDelayMs).toBe(250)
    expect(currentContext?.subDelaySecs).toBe(1.5)
    expect(currentContext?.playbackSpeed).toBe(1.25)

    await act(async () => {
      currentContext?.setPipMode('fullscreen')
    })
    expect(currentContext?.audioDelayMs).toBe(250)
    expect(currentContext?.subDelaySecs).toBe(1.5)
    expect(currentContext?.playbackSpeed).toBe(1.25)

    await act(async () => {
      currentContext?.setPipMode('docked')
    })
    expect(currentContext?.audioDelayMs).toBe(250)
    expect(currentContext?.subDelaySecs).toBe(1.5)
    expect(currentContext?.playbackSpeed).toBe(1.25)
  })

  it('keeps requested DSP preferences while reporting failed attachment separately from Web Audio graph application', async () => {
    const attach = vi.spyOn(AudioEnhancer.prototype, 'attach').mockReturnValue(false)
    const apply = vi.spyOn(AudioEnhancer.prototype, 'apply').mockImplementation(() => {})
    await act(async () => {
      root.render(<StoreProvider><TestConsumer /></StoreProvider>)
    })
    const video = await openRateDecoder('movie:dsp-application-status', 'dsp-status')
    expect(currentContext?.activeStream?.ref).toBe('movie:dsp-application-status')
    expect(video.isConnected).toBe(true)

    await act(async () => currentContext?.setAudioEnhancerSettings((current) => ({ ...current, dialogueBoost: true })))
    expect(attach).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
    expect(currentContext?.audioEnhancerSettings.dialogueBoost).toBe(true)
    expect(currentContext?.audioEnhancerApplication).toBe('unavailable')

    attach.mockReturnValue(true)
    await act(async () => currentContext?.setAudioEnhancerSettings((current) => ({ ...current, nightMode: true })))
    expect(apply).toHaveBeenCalledTimes(1)
    expect(currentContext?.audioEnhancerSettings.dialogueBoost).toBe(true)
    expect(currentContext?.audioEnhancerApplication).toBe('graph-applied')

    apply.mockImplementationOnce(() => { throw new Error('graph application failed') })
    await act(async () => currentContext?.setAudioEnhancerSettings((current) => ({ ...current, volumeBoost: 1.5 })))
    expect(currentContext?.audioEnhancerApplication).toBe('error')
  })

  it('retires a graph-application receipt when the decoder owner changes', async () => {
    vi.spyOn(AudioEnhancer.prototype, 'attach').mockReturnValue(true)
    vi.spyOn(AudioEnhancer.prototype, 'apply').mockImplementation(() => {})
    await act(async () => {
      root.render(<StoreProvider><TestConsumer /></StoreProvider>)
    })
    await openRateDecoder('movie:dsp-owner-a', 'dsp-owner-a')
    await act(async () => currentContext?.setAudioEnhancerSettings((current) => ({ ...current, dialogueBoost: true })))
    expect(currentContext?.audioEnhancerApplication).toBe('graph-applied')

    await act(async () => currentContext?.playStream({
      ref: 'movie:dsp-owner-b',
      streamUrl: 'http://kstream.localhost/stream-dsp-owner-b.mp4',
      title: 'movie:dsp-owner-b',
      isLive: false,
    }))
    expect(currentContext?.activeStream?.ref).toBe('movie:dsp-owner-b')
    expect(currentContext?.audioEnhancerApplication).toBe('inactive')
  })

  it('Scenario 13: HTML video element identity remains unchanged across presentation transitions', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    await act(async () => {
      currentContext?.playStream({
        streamUrl: 'https://example.com/persistent.m3u8',
        title: 'Persistent Video Element Test',
      })
    })

    const initialVideoEl = currentContext?.videoRef.current
    expect(initialVideoEl).not.toBeNull()

    await act(async () => {
      currentContext?.setPipMode('fullscreen')
    })
    expect(currentContext?.videoRef.current).toBe(initialVideoEl)

    await act(async () => {
      currentContext?.setPipMode('minimized')
    })
    expect(currentContext?.videoRef.current).toBe(initialVideoEl)

    await act(async () => {
      currentContext?.setPipMode('docked')
    })
    expect(currentContext?.videoRef.current).toBe(initialVideoEl)
  })

  it('resets per-stream speed, aspect ratio and A-B loop when switching to a different stream', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const video = await openRateDecoder('movie:one')
    await act(async () => {
      expect(currentContext?.setPlaybackSpeed(1.5,rateTarget())).toBe('applied')
      currentContext?.setAspectRatio('fill')
      currentContext?.setAbLoop({ a: 10, b: 30 })
    })
    expect(video.playbackRate).toBe(1.5)

    expect(currentContext?.playbackSpeed).toBe(1.5)
    expect(currentContext?.aspectRatio).toBe('fill')
    expect(currentContext?.abLoop).toEqual({ a: 10, b: 30 })

    // Switching to a different stream resets per-stream controls
    await act(async () => {
      currentContext?.playStream({
        ref: 'movie:two',
        streamUrl: 'https://example.com/movie-2.m3u8',
        title: 'Movie Two',
      })
    })

    expect(currentContext?.playbackSpeed).toBe(1.0)
    expect(currentContext?.aspectRatio).toBe('auto')
    expect(currentContext?.abLoop).toEqual({ a: null, b: null })
  })

  it('confirms decoder speed exactly once, and refuses throws, silent rejection and retired owners', async () => {
    await act(async () => {
      root.render(<StoreProvider><PlaybackProvider><TestConsumer /></PlaybackProvider></StoreProvider>)
    })
    expect(currentContext?.setPlaybackSpeed(1.5,rateTarget())).toBe('unavailable')
    const video = await openRateDecoder('movie:source-one','same')
    const stale = currentContext!.setPlaybackSpeed
    let actual = 1
    const writes:number[] = []
    let failure: 'none' | 'throw' | 'ignore' = 'none'
    Object.defineProperty(video,'playbackRate',{
      configurable:true,get:()=>actual,set:(next:number)=>{
        writes.push(next)
        if(failure==='throw')throw Error('Decoder rejected speed')
        if(failure==='none')actual=next
      },
    })
    await act(async () => { expect(currentContext?.setPlaybackSpeed(1.25,rateTarget())).toBe('applied') })
    expect(writes).toEqual([1.25])
    expect(currentContext?.playbackSpeed).toBe(1.25)
    expect(currentContext?.playbackSpeedConfirmed).toBe(true)
    // Caller-provided wrong item/source/variant must not control the active dock.
    for(const wrong of [{...rateTarget(),ref:'movie:sample'}, {...rateTarget(),sourceId:'other'}, {...rateTarget(),selectedServerId:'other'}]){
      expect(currentContext?.setPlaybackSpeed(2,wrong)).toBe('unavailable')
    }
    expect(writes).toEqual([1.25])
    failure='throw'
    await act(async () => { expect(currentContext?.setPlaybackSpeed(1.5,rateTarget())).toBe('refused') })
    failure='ignore'
    await act(async () => { expect(currentContext?.setPlaybackSpeed(2,rateTarget())).toBe('refused') })
    expect(writes).toEqual([1.25,1.5,2])
    expect(actual).toBe(1.25)
    expect(currentContext?.playbackSpeed).toBe(1.25)
    failure='none'
    await openRateDecoder('movie:source-two','same')
    await openRateDecoder('movie:source-one','same')
    const before = [...writes]
    await act(async () => { expect(stale(2,rateTarget())).toBe('unavailable') })
    expect(writes).toEqual(before)
    expect(currentContext?.playbackSpeed).toBe(1)
  })

  it.each(['manual', 'automatic', 'mirror'])('keeps an active Guide return only within the same channel during %s server switching', async mode => {
    const ref = 'channel:fixture'
    const primary = 'https://fixture.invalid/primary.mp4'
    const useMirror = mode === 'mirror'
    const alternate = useMirror ? 'https://mirror.invalid/primary.mp4' : 'https://fixture.invalid/alternate.mp4'
    const key = 'kinora.xtream_fallback.v1'
    const saved = localStorage.getItem(key)
    const channel: Channel = {
      id: 'fixture', sourceId: 'source', number: 1, name: 'Fixture',
      group: 'General', categories: ['General'], logoUrl: null,
      mark: { text: 'F', tone: 'neutral' }, streamUrl: primary, hd: false, tvgId: null,
    }
    const variants: StreamVariant[] = [
      { id: 'primary', channelId: channel.id, sourceId: 'source', sourceName: 'Primary', streamUrl: primary },
      { id: 'alternate', channelId: channel.id, sourceId: 'peer', sourceName: 'Peer', streamUrl: alternate },
    ]
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const open = vi.spyOn(native, 'openStream').mockImplementation(async url => {
      if (url === primary) {
        await held
        if (mode !== 'manual') throw new Error('Fixture primary refused')
      }
      return { url: 'http://kstream.localhost/fixture.mp4', session: 0, format: 'direct' }
    })
    vi.spyOn(native, 'closeStream').mockResolvedValue(undefined)
    await act(async () => root.render(<StoreProvider><PlaybackProvider><TestConsumer withVideo /></PlaybackProvider></StoreProvider>))
    const start = () => currentContext!.playStream({
      ref, title: channel.name, isLive: true, channel, streamUrl: primary, sourceId: 'source',
      selectedServerId: 'primary', streamOptions: useMirror ? [] : variants, sourceOwner: {}, sourceAdmission: () => true,
    })
    const receipt = () => currentContext!.currentChannelReturn(ref, channel)
    try {
      if (useMirror) addMirror('source', 'https://mirror.invalid', 'Fixture mirror')
      await act(async () => start())
      expect(open).toHaveBeenCalledWith(primary)
      const first = receipt()
      expect(first).toBeTruthy()
      await act(async () => { release(); await held })
      if (mode === 'manual') await act(async () => currentContext!.selectServer('alternate'))
      await vi.waitFor(() => expect(currentContext?.activeStream?.streamUrl).toBe(alternate))
      if (!useMirror) expect(currentContext!.activeStream?.selectedServerId).toBe('alternate')
      expect(open).toHaveBeenCalledWith(alternate)
      expect(receipt()).toBe(first)
      expect(currentContext!.currentChannelReturn(ref, { ...channel })).toBeUndefined()
      await act(async () => currentContext!.stopPlayback())
      expect(receipt()).toBeUndefined()
      await act(async () => start())
      expect(receipt()).toBeTruthy()
      expect(receipt()).not.toBe(first)
    } finally {
      release()
      if (useMirror) {
        if (saved === null) localStorage.removeItem(key)
        else localStorage.setItem(key, saved)
      }
    }
  })

  it('retains a confirmed rate on same-title server failover but retires the prior attempt callback', async () => {
    await act(async()=>{root.render(<StoreProvider><PlaybackProvider><TestConsumer/></PlaybackProvider></StoreProvider>)})
    const primary='http://kstream.localhost/stream-primary.mp4', alternate='http://kstream.localhost/stream-alternate.mp4'
    const variants:StreamVariant[]=[
      {id:'primary',channelId:'channel',sourceId:'source-A',sourceName:'Source A',streamUrl:primary},
      {id:'alternate',channelId:'channel',sourceId:'source-B',sourceName:'Source B',streamUrl:alternate},
    ]
    await act(async()=>{currentContext?.playStream({ref:'channel:qualified',streamUrl:primary,title:'Same channel',isLive:true,sourceId:'source-A',selectedServerId:'primary',streamOptions:variants})})
    const video=currentContext!.videoRef.current!
    let src=primary
    Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>src})
    Object.defineProperty(video,'readyState',{configurable:true,get:()=>2})
    Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
    const ready=()=>act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
    await ready()
    const old=currentContext!.setPlaybackSpeed
    await act(async()=>{expect(old(1.5,rateTarget())).toBe('applied')})
    expect(currentContext?.playbackSpeedConfirmed).toBe(true)
    src=alternate
    await act(async()=>{currentContext?.selectServer('alternate')})
    expect(currentContext?.playbackSpeedConfirmed).toBe(false)
    await ready()
    expect(currentContext?.activeStream?.selectedServerId).toBe('alternate')
    expect(video.playbackRate).toBe(1.5)
    expect(currentContext?.playbackSpeedConfirmed).toBe(true)
    await act(async()=>{expect(old(2,rateTarget())).toBe('unavailable')})
    expect(video.playbackRate).toBe(1.5)
  })

  it('retires old profile speed callbacks on A-to-B-to-A even for one retained live decoder', async () => {
    const registryKey='kinora.profiles.v1', activeKey='kinora.active_profile.v1'
    const previousRegistry=localStorage.getItem(registryKey), previousActive=localStorage.getItem(activeKey)
    seedProfileRegistryFixture('guest')
    let profile: ReturnType<typeof useProfiles> | undefined
    const OwnerProbe=()=>{profile=useProfiles();return null}
    try {
      await act(async () => { root.render(<ProfileProvider><OwnerProbe/><StoreProvider><PlaybackProvider><TestConsumer/></PlaybackProvider></StoreProvider></ProfileProvider>) })
      const video=await openRateDecoder('channel:stable','live',true)
      const stale=currentContext!.setPlaybackSpeed
      await act(async()=>{expect(stale(1.5,rateTarget())).toBe('applied')})
      expect(video.playbackRate).toBe(1.5)
      const lease=profile?.acquireProfileRestoreLease(profile.getProfileOwnershipSnapshot())
      expect(lease).toBeTruthy()
      try {
        expect(currentContext?.setPlaybackSpeed(2,rateTarget())).toBe('unavailable')
        expect(video.playbackRate).toBe(1.5)
      } finally { lease?.release() }
      let actual=1.5, refuseReset=true
      Object.defineProperty(video,'playbackRate',{configurable:true,get:()=>actual,set:(rate:number)=>{
        if(!refuseReset)actual=rate
      }})
      await act(async()=>{profile?.switchProfile('guest')})
      expect(profile?.activeProfile.id).toBe('guest')
      expect(currentContext?.videoRef.current).toBe(video)
      expect(video.playbackRate).toBe(1.5)
      expect(currentContext?.playbackSpeedConfirmed).toBe(false)
      // A subsequent decoder attempt must try normal, not adopt old 1.5.
      refuseReset=false
      await openRateDecoder('channel:other','new-live',true)
      expect(video.playbackRate).toBe(1)
      expect(currentContext?.playbackSpeedConfirmed).toBe(true)
      await act(async()=>{profile?.switchProfile('default')})
      expect(profile?.activeProfile.id).toBe('default')
      await act(async()=>{expect(stale(2,rateTarget())).toBe('unavailable')})
      expect(video.playbackRate).toBe(1)
      expect(currentContext?.playbackSpeed).toBe(1)
      // Same-document authority loss is a refusal even without a rerender.
      const current=currentContext!.setPlaybackSpeed
      localStorage.setItem(activeKey,'unknown')
      await act(async()=>{expect(current(1.25,rateTarget())).toBe('unavailable')})
      expect(video.playbackRate).toBe(1)
    } finally {
      if(previousRegistry===null)localStorage.removeItem(registryKey);else localStorage.setItem(registryKey,previousRegistry)
      if(previousActive===null)localStorage.removeItem(activeKey);else localStorage.setItem(activeKey,previousActive)
    }
  })

  it('deterministically falls back to an enabled alternate only at the owned early stall deadline', async () => {
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']})
    const prefKey='kinora.userPreferences.v1.default', previous=localStorage.getItem(prefKey)
    localStorage.setItem(prefKey,JSON.stringify({version:1,autoFallbackEnabled:true}))
    try{
      await act(async () => {
        root.render(<StoreProvider><PlaybackProvider><TestConsumer /></PlaybackProvider></StoreProvider>)
      })
      const primary='http://kstream.localhost/stream-primary.mp4', alternate='http://kstream.localhost/stream-alternate.mp4'
      const servers:StreamVariant[]=[
        {id:'srv-1',name:'Primary',streamUrl:primary,channelId:'ch-multi',sourceId:'src-1',sourceName:'Source 1'},
        {id:'srv-2',name:'Backup',streamUrl:alternate,channelId:'ch-multi',sourceId:'src-1',sourceName:'Source 1'},
      ]
      await act(async()=>currentContext?.playStream({ref:'channel:ch-multi',streamUrl:primary,title:'Multi Server Channel',
        isLive:true,streamOptions:servers,selectedServerId:'srv-1'}))
      const video=currentContext!.videoRef.current!
      let src=primary
      Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>src})
      Object.defineProperty(video,'readyState',{configurable:true,get:()=>2})
      Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
      await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
      expect(currentContext?.playbackState.status).toBe('playing')
      // A healthy decoder cannot trigger an early replacement.
      await act(async()=>currentContext?.triggerAutoRecovery())
      expect(currentContext?.selectedServerId).toBe('srv-1')
      await act(async()=>{video.dispatchEvent(new Event('waiting'))})
      expect(currentContext?.playbackState.status).toBe('buffering')
      await act(async()=>{await vi.advanceTimersByTimeAsync(9_999)})
      expect(currentContext?.selectedServerId).toBe('srv-1')
      await act(async()=>{await vi.advanceTimersByTimeAsync(1)})
      expect(currentContext?.selectedServerId).toBe('srv-2')
      expect(currentContext?.activeStream?.streamUrl).toBe(alternate)
      expect(currentContext?.fallbackNotice).toContain('Backup')
      expect(currentContext?.retryAttempt).toBe(0)
      src=alternate
      await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
      expect(currentContext?.playbackState.status).toBe('playing')
      expect(currentContext?.watchdogState).toBe('healthy')
    }finally{
      vi.useRealTimers()
      if(previous===null)localStorage.removeItem(prefKey);else localStorage.setItem(prefKey,previous)
    }
  })

  it('isolates high-frequency time updates from UniversalPlaybackContext consumers', async () => {
    let controlRenderCount = 0
    let latestTime = 0

    function ControlOnlyConsumer() {
      const ctx = useUniversalPlayback()
      controlRenderCount += 1
      useEffect(() => {
        currentContext = ctx
      })
      return null
    }

    function TimeOnlyConsumer() {
      const { currentTime } = usePlaybackTime()
      latestTime = currentTime
      return null
    }

    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <ControlOnlyConsumer />
            <TimeOnlyConsumer />
          </PlaybackProvider>
        </StoreProvider>
      )
    })

    const decoder=await openRateDecoder('movie:time-test','time')
    Object.defineProperty(decoder,'duration',{configurable:true,value:100})

    const rendersBeforeTicks = controlRenderCount
    const videoEl = currentContext?.videoRef.current
    expect(videoEl).not.toBeNull()

    await act(async () => {
      if (videoEl) {
        Object.defineProperty(videoEl, 'currentTime', { configurable: true, writable: true, value: 12.5 })
        videoEl.dispatchEvent(new Event('timeupdate'))
        Object.defineProperty(videoEl, 'currentTime', { configurable: true, writable: true, value: 13.0 })
        videoEl.dispatchEvent(new Event('timeupdate'))
      }
    })

    expect(latestTime).toBe(13.0)
    expect(controlRenderCount).toBe(rendersBeforeTicks)
  })

  it('never fabricates a synthetic timeshift rewind offset when media exposes no seekable or buffered range', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:unseekable-live',
        streamUrl: 'https://example.com/live.m3u8',
        title: 'Live Unseekable',
        isLive: true,
      })
    })

    const videoEl = currentContext?.videoRef.current
    expect(videoEl).not.toBeNull()
    if (videoEl) {
      Object.defineProperty(videoEl, 'seekable', { configurable: true, value: { length: 0, start: () => 0, end: () => 0 } })
      Object.defineProperty(videoEl, 'buffered', { configurable: true, value: { length: 0, start: () => 0, end: () => 0 } })
    }

    await act(async () => {
      currentContext?.seekTimeshift(-15)
    })
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)
  })

  it.each([0, 1])('rejects a missing or degenerate seekable range (length %s) despite a real forward buffer', async (ranges) => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:buffered-only-live',
        streamUrl: 'https://example.com/buffered-only.m3u8',
        title: 'Buffered Only Live',
        isLive: true,
      })
    })

    const videoEl = currentContext?.videoRef.current
    expect(videoEl).not.toBeNull()
    if (!videoEl) return
    let currentTime = 120
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (value: number) => { currentTime = value },
    })
    Object.defineProperty(videoEl, 'seekable', { configurable: true, value: { length: ranges, start: () => 0, end: () => 0 } })
    Object.defineProperty(videoEl, 'buffered', { configurable: true, value: { length: 1, start: () => 0, end: () => 150 } })

    await act(async () => videoEl.dispatchEvent(new Event('timeupdate')))
    expect(currentContext?.hasTimeshiftWindow).toBe(false)
    expect(currentContext?.jumpToLiveEdge()).toBe(false)

    await act(async () => currentContext?.seekTimeshift(-30))
    expect(currentTime).toBe(120)
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)
  })

  it('supports >30s live rewind when the stream exposes a real seekable DVR window and jumps cleanly to live edge', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })

    await act(async () => {
      currentContext?.playStream({
        ref: 'channel:dvr-window-live',
        streamUrl: 'https://example.com/dvr-live.m3u8',
        title: 'Live DVR Window',
        isLive: true,
      })
    })

    const videoEl = currentContext?.videoRef.current
    expect(videoEl).not.toBeNull()
    if (videoEl) {
      Object.defineProperty(videoEl, 'currentTime', { configurable: true, writable: true, value: 180 })
      Object.defineProperty(videoEl, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 180 } })
      Object.defineProperty(videoEl, 'buffered', { configurable: true, value: { length: 1, start: () => 150, end: () => 180 } })
    }

    await act(async () => {
      currentContext?.seekTimeshift(-90)
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })
    expect(videoEl?.currentTime).toBe(90)
    expect(currentContext?.timeshiftOffsetSecs).toBe(90)
    expect(currentContext?.hasTimeshiftWindow).toBe(true)

    let jumped = false
    await act(async () => {
      jumped = currentContext?.jumpToLiveEdge() ?? false
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })
    expect(jumped).toBe(true)
    expect(videoEl?.currentTime).toBe(177.5)
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)

    // A real fragmented tail: the seekable edge is not proof of a contiguous buffer.
    // Prefer the older buffered interval within the live band rather than a
    // new, sub-second isolated tail or the unbuffered gap between them.
    Object.defineProperty(videoEl!, 'buffered', { configurable: true, value: {
      length: 2, start: (i: number) => [170, 179.6][i], end: (i: number) => [177.8, 180][i],
    } })
    await act(async () => {
      jumped = currentContext?.jumpToLiveEdge() ?? false
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })
    expect(jumped).toBe(true)
    expect(videoEl!.currentTime).toBeCloseTo(176.8)
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)

    // Actual observed native smoke shape: contiguous latest 2s segments,
    // separated from old decoded bytes by a real gap.
    Object.defineProperty(videoEl!, 'seekable', { configurable: true, value: {
      length: 1, start: () => 0, end: () => 38.005333,
    } })
    Object.defineProperty(videoEl!, 'buffered', { configurable: true, value: {
      length: 2, start: (i: number) => [10.016, 34.016][i], end: (i: number) => [32, 38][i],
    } })
    await act(async () => {
      jumped = currentContext?.jumpToLiveEdge() ?? false
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })
    expect(jumped).toBe(true)
    expect(videoEl!.currentTime).toBeCloseTo(35.505333)
    expect(38 - videoEl!.currentTime).toBeGreaterThan(1)
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)

    // No buffer is not proof of playability; the seekable range alone admits
    // a request, including a short live window with a nonzero starting offset.
    Object.defineProperty(videoEl!, 'seekable', { configurable: true, value: {
      length: 2, start: (i: number) => [0, 200][i], end: (i: number) => [180, 201.2][i],
    } })
    Object.defineProperty(videoEl!, 'buffered', { configurable: true, value: { length: 0 } })
    await act(async () => {
      jumped = currentContext?.jumpToLiveEdge() ?? false
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })
    expect(jumped).toBe(true)
    expect(videoEl!.currentTime).toBeCloseTo(200.25)
    expect(currentContext?.timeshiftOffsetSecs).toBe(0)
    Object.defineProperty(videoEl!, 'seekable', { configurable: true, value: {
      length: 1, start: () => 200, end: () => 200.5,
    } })
    await act(async () => { jumped = currentContext?.jumpToLiveEdge() ?? true })
    expect(jumped).toBe(false)
    expect(videoEl!.currentTime).toBeCloseTo(200.25)
  })

  it('keeps the delayed state when Jump to Live rejects the seek or range disappears', async () => {
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <TestConsumer />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })
    await act(async () => currentContext?.playStream({
      ref: 'channel:dvr-rejected-live',
      streamUrl: 'https://example.com/dvr-live.m3u8',
      title: 'Live DVR Window',
      isLive: true,
    }))

    const videoEl = currentContext?.videoRef.current
    expect(videoEl).not.toBeNull()
    if (!videoEl) return
    expect(currentContext?.hasTimeshiftWindow).toBe(false)

    let currentTime = 120
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (value: number) => {
        if (value > 115) throw new Error('seek rejected')
        currentTime = value
      },
    })
    Object.defineProperty(videoEl, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
    Object.defineProperty(videoEl, 'buffered', { configurable: true, value: { length: 1, start: () => 90, end: () => 120 } })

    await act(async () => videoEl.dispatchEvent(new Event('progress')))
    expect(currentContext?.hasTimeshiftWindow).toBe(true)

    await act(async () => {
      currentContext?.seekTimeshift(-30)
      videoEl.dispatchEvent(new Event('timeupdate'))
    })
    expect(currentContext?.timeshiftOffsetSecs).toBe(30)

    let jumped = true
    await act(async () => { jumped = currentContext?.jumpToLiveEdge() ?? true })
    expect(jumped).toBe(false)
    expect(videoEl.currentTime).toBe(90)
    expect(currentContext?.timeshiftOffsetSecs).toBe(30)
  })
})
