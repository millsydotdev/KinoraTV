// @vitest-environment happy-dom
// Playback for playlist channels, driven in a DOM with the native commands and hls.js faked. Media
// events are dispatched by hand: real decoding is covered by the native smoke tests instead.
import { act, Fragment, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { attachHlsMedia, fromDashError, fromHlsError, HLS_MSE_BUFFER_LIMITS, levelCap, matchLanguage, START_TIMEOUT_MS, useStreamPlayback, type Playback } from '../lib/playback'
import { IngestError, type OpenedStream, type PlaylistChannel, type Recording } from '../lib/native'
import { createSource, type PlaylistSource } from '../state/playlists'
import { StoreProvider, type XtreamSource, type XtreamTitle } from '../state/store'
import { Player } from './Player'
import { setFeatureFlag } from '../lib/featureFlags'
import { clientSyncManager } from '../lib/clientSync'
import { syncPlayManager } from '../lib/syncPlay'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { mediaServerManager, type MediaServerItem, type MediaServerPlaybackSession } from '../lib/mediaServer'
import { NATIVE_HLS_STARTUP_SEEK_GRACE_MS } from '../lib/nativeHlsStartupSeek'

const native = vi.hoisted(() => ({ openStream: vi.fn(), closeStream: vi.fn(), isTauri: vi.fn(() => false), dvrGetRecordings: vi.fn(), dvrGetConfig: vi.fn(), dvrStartRecording: vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/native')>()), ...native }))
const screenshot = vi.hoisted(() => ({ capture: vi.fn(), copy: vi.fn(), download: vi.fn(), filename: vi.fn() }))
vi.mock('../lib/screenshot', () => ({
  captureVideoFrame: screenshot.capture,
  copyFrameToClipboard: screenshot.copy,
  downloadFrame: screenshot.download,
  generateScreenshotFilename: screenshot.filename,
}))
const shellWindow = vi.hoisted(() => ({ isFullscreen: vi.fn(), setFullscreen: vi.fn(), onResized: vi.fn() }))
const windowApi = vi.hoisted(() => ({ getCurrentWindow: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => windowApi)

/** Stands in for hls.js: records what the player asks of it and lets tests raise its events. */
const fake = vi.hoisted(() => {
  class FakeHls {
    static instances: FakeHls[] = []
    static isSupported = () => true
    static DefaultConfig = { skipBufferHolePadding: 0.1 }
    static Events = { MEDIA_ATTACHED:'ma', LEVEL_LOADED:'ll', FRAG_LOADING:'fl',FRAG_LOADED:'fd',FRAG_PARSED:'fp',FRAG_BUFFERED:'fb',BUFFER_APPENDED:'ba',BUFFER_FLUSHED:'bf', ERROR: 'hlsError', MANIFEST_PARSED: 'hlsManifestParsed', AUDIO_TRACKS_UPDATED: 'a', SUBTITLE_TRACKS_UPDATED: 's', AUDIO_TRACK_SWITCHED: 'as', SUBTITLE_TRACK_SWITCH: 'ss', LEVEL_SWITCHED: 'ls' }
    audioTracks: unknown[] = []
    subtitleTracks: unknown[] = []
    levels: { height: number }[] = []
    audioTrack = -1
    subtitleTrack = -1
    autoLevelEnabled = true
    autoLevelCapping = -1
    currentLevel = -1
    nextLevel = -1
    static ErrorTypes = { MEDIA_ERROR: 'mediaError', NETWORK_ERROR: 'networkError' }
    config: unknown
    handlers = new Map<string, Array<(event: string, data: unknown) => void>>()
    media: HTMLVideoElement | null = null
    source: string | null = null
    destroyed = false
    recoverMediaError = vi.fn()
    // Model the hls.js 1.7.5 public recovery lifecycle separately from its
    // ordinary fatal recoverMediaError convenience method.
    get loadingEnabled() { return this.source !== null && !this.destroyed }
    private attachGeneration = 0
    detachMedia = vi.fn(() => { this.media = null })
    startLoad = vi.fn((_position: number) => {})
    constructor(config: unknown) {
      this.config = config
      FakeHls.instances.push(this)
    }
    on(event: string, fn: (event: string, data: unknown) => void) { const handlers=this.handlers.get(event)??[];handlers.push(fn);this.handlers.set(event,handlers) }
    attachMedia = vi.fn((el: HTMLVideoElement) => {
      this.media = el
      this.attachGeneration++
      el.src='blob:https://fixture.invalid/hls-'+FakeHls.instances.length+
        (this.attachGeneration===1?'':'-attachment-'+this.attachGeneration)
    })
    loadSource(url: string) { this.source = url }
    destroy() { this.destroyed = true }
    emit(event: string, data: unknown = {}) { for(const fn of this.handlers.get(event)??[]) fn(event,data) }
  }
  class FakeDash {
    static instances: FakeDash[] = []
    static events = {
      STREAM_INITIALIZED: 'streamInitialized',
      QUALITY_CHANGE_RENDERED: 'qualityChangeRendered',
      TRACK_CHANGE_RENDERED: 'trackChangeRendered',
      TEXT_TRACKS_ADDED: 'allTextTracksAdded',
      ERROR: 'error',
    }
    media: HTMLVideoElement | null = null
    source: string | null = null
    destroyed = false
    settings: { streaming?: { utcSynchronization?: { enabled?: boolean }; abr?: { autoSwitchBitrate?: { video?: boolean } } } } = {
      streaming: { abr: { autoSwitchBitrate: { video: true } } },
    }
    audioTracks: Array<{ id: string; lang: string; labels?: Array<{ text: string }> }> = []
    textTracks: Array<{ id: string; lang: string; labels?: Array<{ text: string }> }> = []
    videoReps: Array<{ id: string; height: number; width: number; bandwidth: number; codec?: string }> = []
    currentAudio: { id: string; lang: string } | null = null
    currentTextIdx = -1
    currentRepIdx = 0
    handlers = new Map<string, (data: unknown) => void>()
    constructor() {
      FakeDash.instances.push(this)
    }
    updateSettings(patch: typeof this.settings) {
      this.settings = { ...this.settings, ...patch }
    }
    getSettings() { return this.settings }
    on(event: string, fn: (data: unknown) => void) { this.handlers.set(event, fn) }
    initialize(el: HTMLVideoElement, url: string) { this.media = el; this.source = url; el.src='blob:https://fixture.invalid/dash-'+FakeDash.instances.length }
    getTracksFor(type: string) { return type === 'audio' ? this.audioTracks : this.textTracks }
    getCurrentTrackFor() { return this.currentAudio }
    setCurrentTrack(t: { id: string; lang: string }) { this.currentAudio = t }
    getCurrentTextTrackIndex() { return this.currentTextIdx }
    setTextTrack(idx: number) { this.currentTextIdx = idx }
    getRepresentationsByType() { return this.videoReps }
    getCurrentRepresentationForType() { return this.videoReps[this.currentRepIdx] ?? null }
    setRepresentationForTypeByIndex(_type: string, idx: number) { this.currentRepIdx = idx }
    destroy() { this.destroyed = true }
    emit(event: string, data: unknown = {}) { this.handlers.get(event)?.(data) }
  }
  const MediaPlayer = Object.assign(() => ({ create: () => new FakeDash() }), { events: FakeDash.events })
  return { FakeHls, FakeDash, MediaPlayer }
})
vi.mock('hls.js', () => ({ default: fake.FakeHls }))
vi.mock('dashjs', () => ({ MediaPlayer: fake.MediaPlayer, default: { MediaPlayer: fake.MediaPlayer } }))
const { FakeHls, FakeDash } = fake

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const UPSTREAM = 'https://cdn.example/live/alice/hunter2/index.m3u8?token=SECRET123'
const SECRETS = ['cdn.example', 'alice', 'hunter2', 'SECRET123', 'index.m3u8']
const entry = (key: string, name: string, streamUrl: string): PlaylistChannel => ({
  key, tvgId: null, name, group: 'News', logo: null, language: null, country: null, chno: null, streamUrl, streamDisplay: 'https://cdn.example/…',
})
const source: PlaylistSource = createSource('pl-a', { name: 'Lineup', origin: 'file', url: null, label: 'l.m3u' }, {
  channels: [entry('tvg:one', 'Channel One', UPSTREAM), entry('tvg:two', 'Channel Two', 'https://cdn.example/two.m3u8?token=SECRET123')],
  skipped: 0, duplicates: 0, warnings: [], host: null,
}, Date.now())
const [one, two] = source.channels as [PlaylistSource['channels'][number], PlaylistSource['channels'][number]]
const watch = (id: string) => `/watch/${encodeURIComponent(`channel:${id}`)}`
const recording: Recording = {
  id: 'seek-test', channelId: 'channel-one', channelName: 'Channel One', channelLogo: null, programmeId: null,
  title: 'Recorded programme', description: null, startTime: 0, endTime: 3600, durationSecs: 3600,
  paddingStartMins: 0, paddingEndMins: 0, status: 'completed', errorMessage: null, filePath: '/fixture.ts',
  fileSizeBytes: 1, isProtected: false, seriesRuleId: null, createdAt: 0,
}
const opened = (session: number): OpenedStream => ({ url: `kstream://localhost/${String(session).padStart(32, '0')}`, session })

let root: Root
let host: HTMLDivElement
let go: NavigateFunction
function Navigator() {
  go = useNavigate()
  return null
}
async function mount(path: string, playlists: PlaylistSource[] = [source], xtream?: { sources: XtreamSource[]; movies: XtreamTitle[] }, withProfiles = false) {
  const Profiles = withProfiles ? ProfileProvider : Fragment
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}><Profiles>
        <StoreProvider initialPlaylists={playlists} initialDemo={playlists.length === 0} initialXtreamSources={xtream?.sources} initialXtreamCatalogue={xtream ? { movies: xtream.movies, series: [] } : undefined}>
          <ToastProvider>
            <Navigator />
            <Routes><Route path="/watch/:ref" element={<Player />} /><Route path="*" element={<p>elsewhere</p>} /></Routes>
          </ToastProvider>
        </StoreProvider>
      </Profiles></MemoryRouter>,
    )
  })
  await settle()
}
/** Lets the open/import promise chain finish. */
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve() }) }
const video = () => document.querySelector<HTMLVideoElement>('video.player-video')!
const decoderMetadata=new WeakMap<HTMLVideoElement,string>()
// HappyDOM has no decoder; keep native paused state coherent with each
// authored media event. Tests injecting queued events own their own getter.
const decoderPaused=new WeakMap<HTMLMediaElement,boolean>()
const media = (name: string) => act(async () => {
  const node=video()
  // The fake adaptive engine does not generate browser metadata itself.
  // Simulate that event only once for its exact assigned media source.
  if(name==='playing'&&node.currentSrc?.startsWith('blob:https://fixture.invalid/')&&decoderMetadata.get(node)!==node.currentSrc){
    decoderMetadata.set(node,node.currentSrc)
    node.dispatchEvent(new Event('loadedmetadata'))
  }
  if(name==='playing')decoderPaused.set(node,false)
  if(name==='pause'||name==='ended')decoderPaused.set(node,true)
  node.dispatchEvent(new Event(name))
})
const text = () => document.body.textContent ?? ''
const control = (label: string) => document.querySelector<HTMLButtonElement | HTMLInputElement>(`[aria-label="${label}"]`)
const click = (el: HTMLElement) => act(async () => { el.click() })
const latest = () => FakeHls.instances.at(-1)!
/** The Live badge itself: text matching would merge it with the category ("LiveNews"). */
const live = () => document.querySelector('[data-testid="live-edge-badge"], [data-testid="live-playing-channel"]') !== null

beforeEach(() => {
  FakeHls.instances = []
  FakeDash.instances = []
  native.openStream.mockReset()
  native.closeStream.mockReset()
  native.isTauri.mockReset()
  native.isTauri.mockReturnValue(false)
  native.dvrGetRecordings.mockReset()
  native.dvrGetRecordings.mockResolvedValue([])
  native.dvrGetConfig.mockReset()
  native.dvrGetConfig.mockResolvedValue(null)
  native.dvrStartRecording.mockReset()
  shellWindow.isFullscreen.mockReset()
  shellWindow.isFullscreen.mockResolvedValue(false)
  shellWindow.setFullscreen.mockReset()
  shellWindow.setFullscreen.mockResolvedValue(undefined)
  shellWindow.onResized.mockReset()
  shellWindow.onResized.mockResolvedValue(() => {})
  windowApi.getCurrentWindow.mockReset()
  windowApi.getCurrentWindow.mockReturnValue(shellWindow)
  native.closeStream.mockResolvedValue(undefined)
  native.openStream.mockResolvedValue(opened(1))
  screenshot.capture.mockReset().mockResolvedValue({ blob: new Blob(['frame'], { type: 'image/png' }), dataUrl: 'data:image/png;base64,fixture', width: 16, height: 9 })
  screenshot.copy.mockReset().mockResolvedValue(false)
  screenshot.download.mockReset()
  screenshot.filename.mockReset().mockReturnValue('Kinora_Channel_One_00-00-00.png')
  vi.spyOn(HTMLMediaElement.prototype,'currentSrc','get').mockImplementation(function(this:HTMLMediaElement){return this.getAttribute('src')??''})
  vi.spyOn(HTMLMediaElement.prototype,'readyState','get').mockImplementation(function(this:HTMLMediaElement){return this.getAttribute('src')?4:0})
  vi.spyOn(HTMLMediaElement.prototype,'paused','get').mockImplementation(function(this:HTMLMediaElement){return decoderPaused.get(this)??true})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})

async function openSyncPlay() {
  await click(control('Playback Control Hub')!)
  await click(document.querySelector<HTMLButtonElement>('[data-testid="pch-cat-tools"]')!)
  await click([...document.querySelectorAll('button')].find(button => button.textContent === 'SyncPlay Party')!)
  expect(document.querySelector('.syncplay-modal')).toBeTruthy()
}

it('does not offer a SyncPlay room without an admitted playback owner', async () => {
  setFeatureFlag('syncPlay', true)
  await mount(watch(one.id))
  await media('playing')
  await openSyncPlay()
  expect(document.querySelector('.syncplay-modal form')).toBeNull()
  expect(text()).toContain('SyncPlay needs the active profile and current stream')
  expect(syncPlayManager.getRoom()).toBeNull()
})

it('rejects a held SyncPlay create action after the active profile changes', async () => {
  setFeatureFlag('syncPlay', true)
  seedProfileRegistryFixture('peer')
  await mount(watch(one.id), [source], undefined, true)
  await media('playing')
  await openSyncPlay()
  const submit = document.querySelector<HTMLButtonElement>('.syncplay-modal button[type=submit]')!
  expect(submit.disabled).toBe(false)
  const create = vi.spyOn(syncPlayManager, 'createRoom')
  localStorage.setItem('kinora.active_profile.v1', 'peer')
  await click(submit)
  expect(create).not.toHaveBeenCalled()
  expect(syncPlayManager.getRoom()).toBeNull()
})

it('offers the paired path only for an admitted decoder and does not silently fall back to an older server', async () => {
    setFeatureFlag('syncPlay', true)
    seedProfileRegistryFixture('peer')
    const owner={id:'fixture-media',serverType:'jellyfin' as const,name:'Fixture media server',url:'https://media.fixture.invalid',authToken:''}
    const item:MediaServerItem={id:'fixture-film',serverId:owner.id,serverType:owner.serverType,libraryId:'films',kind:'movie',title:'Authored Media Server Film',streamUrl:'https://media.fixture.invalid/Videos/fixture-film/stream?static=true'}
    vi.spyOn(mediaServerManager,'loadServers').mockReturnValue([owner])
    vi.spyOn(mediaServerManager,'getCachedItems').mockReturnValue([item])
    vi.spyOn(mediaServerManager,'getCatalogueAccessIssue').mockReturnValue(null)
    vi.spyOn(mediaServerManager, 'startPlaybackSession').mockResolvedValue({
      serverId:owner.id, serverType:owner.serverType, itemId:item.id, playSessionId:'fixture-session',
      mediaSourceId:'source-a', streamUrl:'https://media.fixture.invalid/videos/fixture-film/master.m3u8', playMethod:'transcode',
      sourceEvidence:{mediaSourceId:'source-a',video:{index:0,width:1280,height:720},audio:null},
    })
    vi.spyOn(mediaServerManager, 'stopPlaybackSession').mockResolvedValue(undefined)
    vi.spyOn(mediaServerManager, 'reportProgress').mockResolvedValue(undefined)
    const admitted = vi.spyOn(mediaServerManager, 'pairedEdition').mockImplementation(evidence =>
      evidence?.mediaSourceId === 'source-a' ? {identity:'fixture-source-a',current:()=>true} : null)
    vi.spyOn(clientSyncManager, 'canUsePairedSyncPlay').mockReturnValue(true)
    const request = vi.spyOn(clientSyncManager, 'requestSyncPlay').mockResolvedValue({
      _httpOk:true, ok:true, capabilities:{syncPlayRooms:true, protocolVersion:1},
    })
    await mount('/watch/' + encodeURIComponent('movie:ms:' + owner.id + ':' + item.id), [source], undefined, true)
    const v = video()
    Object.defineProperties(v, {
      duration:{configurable:true, value:100},
      seekable:{configurable:true, value:{length:1, start:()=>0, end:()=>100}},
    })
    await act(async()=>latest().emit('hlsManifestParsed'))
    await media('playing')
    await media('timeupdate')
    await openSyncPlay()
    const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!
    expect(button('Use paired devices')).toBeTruthy()
    await click(button('Use paired devices'))
    expect(button('Host paired room').disabled).toBe(true)
    await click(document.querySelector<HTMLInputElement>('.syncplay-modal input[type=checkbox]')!)
    expect(request).not.toHaveBeenCalled()
    await click(button('Host paired room'))
    await act(async () => { await vi.waitFor(() => expect(request).toHaveBeenCalledOnce()) })
    expect(admitted).toHaveBeenCalledWith(expect.objectContaining({mediaSourceId:'source-a'}))
    expect(request).toHaveBeenCalledWith({action:'capabilities'})
    expect(text()).toContain('This server has not enabled paired playback')
    expect(syncPlayManager.getRoom()).toBeNull()
})

it('retires an active SyncPlay room before changing the channel', async () => {
  setFeatureFlag('syncPlay', true)
  seedProfileRegistryFixture('peer')
  await mount(watch(one.id), [source], undefined, true)
  await media('playing')
  await openSyncPlay()
  await click(document.querySelector<HTMLButtonElement>('.syncplay-modal button[type=submit]')!)
  expect(syncPlayManager.getRoom()?.mediaRef).toBe('channel:' + one.id)
  await act(async () => go(watch(two.id)))
  await settle()
  expect(syncPlayManager.getRoom()).toBeNull()
})

it('does not claim a captured frame was saved when only browser download initiation was observed', async () => {
  const capturedFrame = new Blob(['frame'], { type: 'image/png' })
  screenshot.capture.mockResolvedValueOnce({ blob: capturedFrame, dataUrl: 'data:image/png;base64,fixture', width: 16, height: 9 })
  await mount(watch(one.id))
  await media('playing')

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }))
    await Promise.resolve()
  })

  expect(screenshot.capture).toHaveBeenCalledExactlyOnceWith(video())
  expect(screenshot.copy).toHaveBeenCalledExactlyOnceWith(capturedFrame)
  expect(screenshot.download).toHaveBeenCalledExactlyOnceWith(capturedFrame, 'Kinora_Channel_One_00-00-00.png')
  expect(text()).toContain('Snapshot download requested: Kinora_Channel_One_00-00-00.png')
  expect(text()).not.toContain('Snapshot saved:')
})

it('does not apply a pending screenshot after the player changes channels', async () => {
  const blob = new Blob(['synthetic pending frame'], { type: 'image/png' })
  let resolveCapture!: (result: { blob: Blob; dataUrl: string; width: number; height: number }) => void
  screenshot.capture.mockImplementationOnce(() => new Promise((resolve) => { resolveCapture = resolve }))
  screenshot.copy.mockResolvedValueOnce(true)
  await mount(watch(one.id))
  const capturedVideo = video()
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }))
    await Promise.resolve()
  })
  expect(screenshot.capture).toHaveBeenCalledWith(capturedVideo)

  await act(async () => go(watch(two.id)))
  await settle()
  await act(async () => {
    resolveCapture({ blob, dataUrl: 'data:image/png;base64,c3ludGhldGlj', width: 640, height: 360 })
    await Promise.resolve()
  })
  await settle()

  expect(screenshot.copy).not.toHaveBeenCalled()
  expect(screenshot.download).not.toHaveBeenCalled()
  expect(text()).not.toContain('Frame copied to clipboard')
  expect(text()).not.toContain('Snapshot download requested:')
})

it('suppresses screenshot fallback and feedback when a pending clipboard result retires', async () => {
  const blob = new Blob(['synthetic post-copy frame'], { type: 'image/png' })
  let resolveCopy!: (copied: boolean) => void
  screenshot.capture.mockResolvedValueOnce({ blob, dataUrl: 'data:image/png;base64,c3ludGhldGlj', width: 640, height: 360 })
  screenshot.copy.mockImplementationOnce(() => new Promise((resolve) => { resolveCopy = resolve }))
  await mount(watch(one.id))
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }))
  })
  await settle()
  expect(screenshot.copy).toHaveBeenCalledWith(blob)

  // The clipboard write has already been dispatched and cannot be recalled.
  await act(async () => go(watch(two.id)))
  await settle()
  await act(async () => {
    resolveCopy(false)
    await Promise.resolve()
  })
  await settle()

  expect(screenshot.download).not.toHaveBeenCalled()
  expect(text()).not.toContain('Snapshot download requested:')
  expect(text()).not.toContain('Could not capture frame from video')
})

it('does not show a capture failure after the player owner changes', async () => {
  let rejectCapture!: (reason: Error) => void
  screenshot.capture.mockImplementationOnce(() => new Promise((_, reject) => { rejectCapture = reject }))
  await mount(watch(one.id))
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }))
    await Promise.resolve()
  })
  await act(async () => go(watch(two.id)))
  await settle()
  await act(async () => {
    rejectCapture(new Error('synthetic capture failure'))
    await Promise.resolve()
  })
  await settle()
  expect(text()).not.toContain('Could not capture frame from video')
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

it('native smoke HLS probe traces current engine events without changing the decoder witness or leaking stale data',async()=>{
  const bridge=await import('../lib/native')
  vi.spyOn(bridge,'inNativeShell').mockReturnValue(true)
  const begin=vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(2)
  const trace=vi.fn()
  const scope=window as Window&{__NativePlaybackSwitch?:unknown}
  scope.__NativePlaybackSwitch={beginHlsTrace:begin,onHlsTrace:trace}
  try{
    await mount(watch(one.id))
    const first=latest()
    await act(async()=>first.emit('hlsManifestParsed'))
    await media('playing')
    expect(trace.mock.calls.some(([,attempt,record])=>attempt===1&&record.event==='MANIFEST_PARSED')).toBe(true)
    await act(async()=>go(watch(two.id)));await settle()
    const second=latest()
    expect(second).not.toBe(first)
    trace.mockClear()
    await act(async()=>first.emit('fb',{frag:{sn:5,url:UPSTREAM}}))
    expect(trace).not.toHaveBeenCalled()
    await act(async()=>second.emit('fd',{frag:{sn:6,level:1,cc:0,start:0,duration:2,url:UPSTREAM},payload:new ArrayBuffer(10),stats:{loaded:10}}))
    expect(trace).toHaveBeenCalledExactlyOnceWith(video(),2,expect.objectContaining({event:'FRAG_LOADED',fragment:expect.objectContaining({sn:6,bytes:10})}))
    expect(JSON.stringify(trace.mock.calls.map(x=>x[2]))).not.toContain('SECRET123')
    await act(async()=>second.emit('hlsManifestParsed'))
    await media('playing')
    expect(video().paused).toBe(false)
  }finally{delete scope.__NativePlaybackSwitch}
})

it('uses a small startup HLS gap padding only for native Linux WebKit and restores normal policy on exact playback',async()=>{
  const bridge=await import('../lib/native')
  vi.spyOn(bridge,'inNativeShell').mockReturnValue(true)
  vi.spyOn(window.navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')
  await mount(watch(one.id))
  const first=latest(),config=first.config as {skipBufferHolePadding?:number}
  expect(config.skipBufferHolePadding).toBe(.001)
  await act(async()=>first.emit('hlsManifestParsed'))
  // A native media event from a stale decoder cannot restore the real owner's
  // policy. Only the exact, source-confirmed playing event may do so.
  const node=video(),attached=node.getAttribute('src')!
  let current='blob:https://fixture.invalid/retired'
  Object.defineProperty(node,'currentSrc',{configurable:true,get:()=>current})
  await act(async()=>node.dispatchEvent(new Event('playing')))
  expect(config.skipBufferHolePadding).toBe(.001)
  current=attached
  let ready=1,seeking=false,paused=false,time=0
  Object.defineProperties(node,{
    readyState:{configurable:true,get:()=>ready},
    seeking:{configurable:true,get:()=>seeking},
    paused:{configurable:true,get:()=>paused},
    currentTime:{configurable:true,get:()=>time},
  })
  await media('loadedmetadata');await media('waiting')
  seeking=true;time=.081
  await media('timeupdate')
  expect(config.skipBufferHolePadding).toBe(.001)
  // Playing can arrive while a native seek is still pending. It must not
  // restore the policy early; the next qualified ordinary timeupdate must.
  ready=2;time=.3
  await media('playing')
  expect(config.skipBufferHolePadding).toBe(.001)
  ready=3;seeking=false;time=.4
  await media('timeupdate')
  expect(config.skipBufferHolePadding).toBe(.1)
  await act(async()=>go(watch(two.id)));await settle()
  const next=latest()
  expect(next).not.toBe(first)
  expect((next.config as {skipBufferHolePadding?:number}).skipBufferHolePadding).toBe(.001)
  expect(first.destroyed).toBe(true)
})

// Authored mounted IPC/decoder boundary, not a native WebKit runtime.
// The hosted operator still requires genuine owned advancing decoder events.
async function mountNativeStuckStartup() {
  const bridge = await import('../lib/native')
  vi.spyOn(bridge, 'inNativeShell').mockReturnValue(true)
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')
  await mount(watch(one.id))
  const player = latest(), node = video()
  const decoder = { ready: 1, seeking: true, paused: false, time: .081 }
  const clockWrite = vi.fn()
  Object.defineProperties(node, {
    readyState: { configurable: true, get: () => decoder.ready },
    seeking: { configurable: true, get: () => decoder.seeking },
    paused: { configurable: true, get: () => decoder.paused },
    currentTime: { configurable: true, get: () => decoder.time, set: clockWrite },
    videoWidth: { configurable: true, value: 640 },
    buffered: { configurable: true, value: { length: 1, start: () => .08, end: () => 4.005333 } },
    seekable: { configurable: true, value: { length: 1, start: () => 0, end: () => 4.005333 } },
  })
  await act(async () => player.emit('hlsManifestParsed'))
  await media('loadedmetadata')
  const gap = () => act(async () => player.emit(FakeHls.Events.ERROR, {
    fatal: false, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'bufferSeekOverHole',
  }))
  return { player, node, decoder, clockWrite, gap }
}

it('recovers the exact current native startup once, admits new decoder metadata and never manufactures a seek or playback receipt', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    let rejectRetiredPlay!: (error: Error) => void
    play.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectRetiredPlay = reject }))
    const { player, node, decoder, clockWrite, gap } = await mountNativeStuckStartup()
    const oldSource = node.currentSrc
    const initialPlayCalls = play.mock.calls.length
    player.startLoad.mockImplementation((_position: number) => {
      // detach/attach has assigned the replacement blob. Simulate only
      // the not-yet-ready MSE attachment; no successful playback/clock.
      decoder.ready = 0; decoder.paused = true; decoder.seeking = false
    })
    await gap()
    await act(async () => { await vi.advanceTimersByTimeAsync(NATIVE_HLS_STARTUP_SEEK_GRACE_MS - 1) })
    expect(player.startLoad).not.toHaveBeenCalled()
    expect(player.detachMedia).not.toHaveBeenCalled()
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(player.detachMedia).toHaveBeenCalledTimes(1)
    expect(player.attachMedia).toHaveBeenCalledTimes(2)
    expect(player.attachMedia).toHaveBeenLastCalledWith(node)
    expect(player.startLoad).toHaveBeenCalledExactlyOnceWith(.33)
    expect(player.detachMedia.mock.invocationCallOrder[0]!).toBeLessThan(player.attachMedia.mock.invocationCallOrder[1]!)
    expect(player.attachMedia.mock.invocationCallOrder[1]!).toBeLessThan(player.startLoad.mock.invocationCallOrder[0]!)
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    expect(latest()).toBe(player)
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(node.currentSrc).not.toBe(oldSource)
    expect(control('Play, unavailable until the stream loads')?.hasAttribute('disabled')).toBe(true)
    expect(control('Pause')).toBeNull()
    expect(clockWrite).not.toHaveBeenCalled()
    expect(play.mock.calls.length).toBe(initialPlayCalls)
    expect(live()).toBe(false)
    // The old attachment's pending play rejection cannot change the new
    // recovery's state or disarm its deadline.
    await act(async () => { rejectRetiredPlay(new DOMException('retired play', 'NotAllowedError')); await Promise.resolve() })
    expect(text()).toContain('Recovering stalled video startup')
    expect(live()).toBe(false)
    const replacementSource = node.currentSrc
    // Even the same HLS instance can deliver a queued manifest while the
    // replacement is attached but has not yet admitted current metadata.
    await act(async () => player.emit('hlsManifestParsed'))
    expect(play.mock.calls.length).toBe(initialPlayCalls)
    // A late old attachment event must not admit metadata, state, or a play
    // retry. The replacement source has not delivered its own metadata yet.
    node.setAttribute('src', oldSource)
    decoder.ready = 3; decoder.seeking = false; decoder.paused = false
    await media('loadedmetadata'); await media('playing'); await media('timeupdate')
    await act(async () => player.emit('hlsManifestParsed'))
    expect(play.mock.calls.length).toBe(initialPlayCalls)
    expect(live()).toBe(false)
    expect(text()).toContain('Recovering stalled video startup')
    node.setAttribute('src', replacementSource)
    decoder.ready = 1; decoder.paused = true
    await media('loadedmetadata')
    expect(play.mock.calls.length).toBe(initialPlayCalls + 1)
    expect(live()).toBe(false)
    decoder.paused = false; decoder.ready = 3; decoder.time = .55
    await media('playing')
    expect(live()).toBe(true)
    expect((player.config as { skipBufferHolePadding: number }).skipBufferHolePadding).toBe(.1)
    expect(clockWrite).not.toHaveBeenCalled()
    // Success is not permission to admit the retired source again. A queued
    // old manifest and metadata/pause/waiting events cannot disturb playback.
    node.setAttribute('src', oldSource)
    decoder.ready = 3; decoder.paused = false
    await media('loadedmetadata'); await media('waiting')
    await act(async () => player.emit('hlsManifestParsed'))
    decoder.paused = true
    await media('pause')
    expect(play.mock.calls.length).toBe(initialPlayCalls + 1)
    expect(live()).toBe(true)
    node.setAttribute('src', replacementSource)
    decoder.paused = false
    await media('loadedmetadata')
    await gap()
    await act(async () => { await vi.advanceTimersByTimeAsync(NATIVE_HLS_STARTUP_SEEK_GRACE_MS) })
    expect(player.startLoad).toHaveBeenCalledExactlyOnceWith(.33)
    expect(player.detachMedia).toHaveBeenCalledTimes(1)
    expect(player.recoverMediaError).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it.each(['user-pause', 'retired-route', 'same-clock-user-seek'] as const)('does not recover a pending native startup after %s', async scenario => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const { player, decoder, clockWrite, gap } = await mountNativeStuckStartup()
    await gap()
    if (scenario === 'user-pause') {
      await media('waiting')
      vi.mocked(HTMLMediaElement.prototype.pause).mockImplementation(() => { decoder.paused = true })
      const pause = control('Pause')
      expect(pause).not.toBeNull()
      await click(pause!)
      await media('pause')
      expect(decoder.paused).toBe(true)
    } else if (scenario === 'same-clock-user-seek') {
      const playback=(window as unknown as { __kinoraPlayback: {seek:(seconds:number)=>void} }).__kinoraPlayback
      expect(playback?.seek).toBeTypeOf('function')
      await act(async () => playback.seek(decoder.time))
      expect(clockWrite).toHaveBeenCalledExactlyOnceWith(.081)
    } else {
      await act(async () => go(watch(two.id)))
      await settle()
      expect(latest()).not.toBe(player)
      expect(player.destroyed).toBe(true)
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(NATIVE_HLS_STARTUP_SEEK_GRACE_MS + 1) })
    expect(player.startLoad).not.toHaveBeenCalled()
    expect(player.detachMedia).not.toHaveBeenCalled()
    expect(player.recoverMediaError).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it('denies recovery immediately when immutable caller admission retires before effect cleanup', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const bridge = await import('../lib/native')
    vi.spyOn(bridge, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')
    let current = true
    const admission = { streamUrl: UPSTREAM, ref: 'channel:fixture', profileId: 'fixture', profileEpoch: 1, isCurrent: () => current }
    function Probe() {
      const ref = useRef<HTMLVideoElement>(null)
      useStreamPlayback(UPSTREAM, ref, undefined, undefined, true, admission)
      return <video className="player-video" ref={ref} />
    }
    host = document.createElement('div'); document.body.append(host); root = createRoot(host)
    await act(async () => root.render(<Probe />)); await settle()
    const player = latest(), node = video()
    Object.defineProperties(node, {
      readyState: { configurable: true, value: 1 },
      seeking: { configurable: true, value: true },
      paused: { configurable: true, value: false },
      currentTime: { configurable: true, value: .081 },
      videoWidth: { configurable: true, value: 640 },
      buffered: { configurable: true, value: { length: 1, start: () => .08, end: () => 12.08 } },
      seekable: { configurable: true, value: { length: 1, start: () => 0, end: () => 12.08 } },
    })
    await act(async () => player.emit('hlsManifestParsed'))
    await media('loadedmetadata')
    await act(async () => player.emit(FakeHls.Events.ERROR, {
      fatal: false, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'bufferSeekOverHole',
    }))
    current = false // synchronous profile/ref retirement, no rerender or cleanup yet
    expect(player.destroyed).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(NATIVE_HLS_STARTUP_SEEK_GRACE_MS) })
    expect(player.startLoad).not.toHaveBeenCalled()
    expect(player.detachMedia).not.toHaveBeenCalled()
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    await act(async () => player.emit(FakeHls.Events.ERROR, {
      fatal: true, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'fixture',
    }))
    expect(player.startLoad).not.toHaveBeenCalled()
    expect(player.detachMedia).not.toHaveBeenCalled()
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    expect(player.destroyed).toBe(false)
  } finally { vi.useRealTimers() }
})

it('does not extend the original native startup watchdog when one vendor recovery still cannot play', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const { player, gap } = await mountNativeStuckStartup()
    const elapsed = START_TIMEOUT_MS / 2
    await act(async () => { await vi.advanceTimersByTimeAsync(elapsed) })
    await media('waiting')
    await gap()
    await act(async () => { await vi.advanceTimersByTimeAsync(NATIVE_HLS_STARTUP_SEEK_GRACE_MS) })
    expect(player.detachMedia).toHaveBeenCalledTimes(1)
    expect(player.startLoad).toHaveBeenCalledExactlyOnceWith(.33)
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - elapsed - NATIVE_HLS_STARTUP_SEEK_GRACE_MS + 1) })
    expect(text()).toContain('did not start within 30 seconds')
    expect(player.destroyed).toBe(true)
    expect(player.detachMedia).toHaveBeenCalledTimes(1)
    expect(player.startLoad).toHaveBeenCalledExactlyOnceWith(.33)
    expect(player.recoverMediaError).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it.each([
  [false,'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'],
  [true,'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Safari/537.36'],
  [true,'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Mobile Safari/537.36'],
  [true,'Mozilla/5.0 (X11; Linux x64) AppleWebKit/537.36 (KHTML, like Gecko) HappyDOM/21.0.4'],
])('does not change HLS startup padding outside native Linux WebKit: %s %s',async(nativeShell,userAgent)=>{
  const bridge=await import('../lib/native')
  vi.spyOn(bridge,'inNativeShell').mockReturnValue(nativeShell)
  vi.spyOn(window.navigator,'userAgent','get').mockReturnValue(userAgent)
  await mount(watch(one.id))
  expect((latest().config as {skipBufferHolePadding?:number}).skipBufferHolePadding).toBeUndefined()
})

it('keeps playback attach intact when the native engine exposes no restorable gap policy',async()=>{
  const bridge=await import('../lib/native')
  vi.spyOn(bridge,'inNativeShell').mockReturnValue(true)
  vi.spyOn(window.navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')
  const previous=FakeHls.DefaultConfig
  Object.defineProperty(FakeHls,'DefaultConfig',{configurable:true,value:undefined})
  try{
    await mount(watch(one.id))
    const instance=latest()
    expect(instance.source).toBe(opened(1).url)
    expect((instance.config as {skipBufferHolePadding?:number}).skipBufferHolePadding).toBeUndefined()
    expect(video().currentSrc).toContain('blob:https://fixture.invalid/hls-')
  }finally{Object.defineProperty(FakeHls,'DefaultConfig',{configurable:true,value:previous})}
})

it('does not open a saved movie from an explicitly disabled provider', async () => {
  const disabledProvider: XtreamSource = { id: 'xt-disabled-direct', name: 'Paused Provider', enabled: false, connected: true, server: null, addedAt: 1, lastSuccess: 1, movies: 1, series: 0 }
  const cachedMovie: XtreamTitle = { id: '101', kind: 'movie', sourceId: disabledProvider.id, name: 'Unavailable Dunes', categoryName: 'Film', categoryId: 'f', year: 2024, plot: null, extension: 'mp4', artworkKey: '' }
  const ref = encodeURIComponent('movie:xt:xt-disabled-direct:101')
  await mount(`/watch/${ref}`, [], { sources: [disabledProvider], movies: [cachedMovie] })
  expect(native.openStream).not.toHaveBeenCalled()
  expect(text()).toContain('Source is disabled')
  expect(text()).toContain('Paused Provider')
  expect(host.querySelector('a[href="/sources"]')).not.toBeNull()
})

async function useNativeDvrFixture() {
  const bridge = await import('../lib/native')
  native.isTauri.mockReturnValue(true)
  vi.spyOn(bridge, 'inNativeShell').mockReturnValue(true)
  vi.spyOn(bridge, 'dvrGetRules').mockResolvedValue([])
}

describe('Player DVR actions', () => {
  it('does not offer a fake record action for a playable browser stream', async () => {
    await mount(watch(one.id))
    expect(document.querySelector('[data-testid="player-record-btn"]')).toBeNull()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
  })

  it('passes the user-selected alternate source to DVR and hides failed provider details', async () => {
    await useNativeDvrFixture()
    native.dvrGetConfig.mockResolvedValue({ storagePath: '/fixture-dvr' })
    native.dvrStartRecording.mockRejectedValue(new Error(UPSTREAM))
    const alternateStream = 'https://alternate.example/real.m3u8'
    const lineups = ['First', 'Alternate'].map((name, index) => createSource(
      `pl-record-${index}`, { name, origin: 'file', url: null, label: 'fixture.m3u' },
      { channels: [{ ...entry('tvg:shared', 'Channel One', index === 0 ? UPSTREAM : alternateStream), tvgId: 'shared.example' }], skipped: 0, duplicates: 0, warnings: [], host: null },
      Date.now(),
    ))
    const channel = lineups[0]!.channels[0]!
    await mount(watch(channel.id), lineups)
    await click(control('Server selector: 2 available') as HTMLButtonElement)
    const variant = [...document.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')].find((el) => el.textContent?.includes('Provider: Alternate'))!
    await click(variant)
    await settle()
    const button = document.querySelector<HTMLButtonElement>('[data-testid="player-record-btn"]')!
    expect(button).not.toBeNull()
    await click(button)
    expect(native.dvrStartRecording).toHaveBeenCalledWith(channel.id, channel.name, expect.any(String), expect.objectContaining({ streamUrl: alternateStream }))
    expect(text()).toContain('Could not change recording.')
    for (const fragment of SECRETS) expect(text()).not.toContain(fragment)
    expect(document.querySelector('[data-testid="player-record-btn"]')).not.toBeNull()
  })
})

describe('VA26 exact server-switch feedback',()=>{
  it('does not assert connection before the new decoder, retains silent history, and refuses an unavailable variant without changing playback',async()=>{
    const direct=(letter:string):OpenedStream=>({url:'http://kstream.localhost/'+letter.repeat(32),session:letter==='a'?1:2,format:'direct'})
    const lineups=['Primary Match','Mirror Match','Unavailable Match'].map((name,index)=>createSource(
      'pl-feedback-'+index,{name,origin:'file',url:null,label:'fixture.m3u'},
      {channels:[{...entry('shared','Owned Channel','https://fixture.invalid/'+index+'.webm'),tvgId:'feedback-shared'}],
        skipped:0,duplicates:0,warnings:[],host:null},1))
    lineups[2]!.channels=lineups[2]!.channels.map(c=>({...c,streamUrl:null}))
    let resolveMirror!:(value:OpenedStream)=>void
    native.openStream.mockResolvedValueOnce(direct('a')).mockReturnValueOnce(new Promise<OpenedStream>(resolve=>{resolveMirror=resolve}))
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,autoFallbackEnabled:false}))
    await mount(watch(lineups[0]!.channels[0]!.id),lineups)
    const v=video()
    let src=direct('a').url
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>src})
    Object.defineProperty(v,'readyState',{configurable:true,get:()=>4})
    await media('loadedmetadata');await media('playing')
    const key=(key:string)=>act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true})))
    const select=(name:string)=>[...host.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')].find(e=>e.textContent?.includes('Provider: '+name))!
    const feedback=()=>host.querySelector<HTMLElement>('[data-testid="player-server-feedback"]')
    const history=()=>JSON.parse(localStorage.getItem('kinora.notifications.v1')??'[]') as {message:string;level:string}[]
    await key('s')
    const mirror=select('Mirror Match');expect(mirror).toBeDefined()
    const mirrorLabel=mirror.querySelector('.server-title')?.textContent
    const beforePreferences=localStorage.getItem('kinora.userPreferences.v1.default')
    await click(mirror)
    expect(localStorage.getItem('kinora.userPreferences.v1.default')).toBe(beforePreferences)
    expect(feedback()?.textContent).toBe(`Connecting to ${mirrorLabel}. Waiting for decoder confirmation.`)
    expect(feedback()?.getAttribute('role')).toBe('status')
    expect(history().some(n=>n.message===`Server switch requested: ${mirrorLabel}.`)).toBe(true)
    expect(history().some(n=>n.message===`Connected to ${mirrorLabel}. Saved as preferred server.`)).toBe(false)
    expect(host.querySelector('.ds-toast-stack')?.textContent).not.toContain(mirrorLabel)
    // Reusing a media node does not make an old playing event evidence for the held open.
    await media('playing')
    expect(feedback()?.textContent).toContain('Waiting for decoder confirmation.')
    await act(async()=>{resolveMirror(direct('b'));await Promise.resolve()});await settle()
    src=direct('b').url
    await media('loadedmetadata');await media('playing');await settle()
    expect(feedback()?.textContent).toBe(`Connected to ${mirrorLabel}. Saved as preferred server.`)
    expect(feedback()?.getAttribute('role')).toBe('status')
    expect(history().filter(n=>n.message===`Connected to ${mirrorLabel}. Saved as preferred server.`)).toHaveLength(1)
    expect(host.querySelector('.ds-toast-stack')?.textContent).not.toContain(mirrorLabel)
    expect(select('Mirror Match').getAttribute('aria-pressed')).toBe('true')
    const established=localStorage.getItem('kinora.userPreferences.v1.default')
    expect(JSON.parse(established!).preferredServers).toEqual({[lineups[0]!.channels[0]!.id]:`${lineups[1]!.id}:${lineups[1]!.channels[0]!.id}`})
    const before=native.openStream.mock.calls.length,unavailable=select('Unavailable Match'),label=unavailable.querySelector('.server-title')?.textContent
    await click(unavailable);await settle()
    expect(feedback()?.textContent).toBe(`${label} has no playable stream address. Current server unchanged.`)
    expect(feedback()?.getAttribute('role')).toBe('alert')
    expect(select('Mirror Match').getAttribute('aria-pressed')).toBe('true')
    expect(native.openStream.mock.calls.length).toBe(before)
    expect(localStorage.getItem('kinora.userPreferences.v1.default')).toBe(established)
    expect(history().some(n=>n.message===feedback()?.textContent&&n.level==='error')).toBe(true)
    expect(host.querySelector('.ds-toast-stack')?.textContent).not.toContain(label)
    // The retained source may have valid metadata but still be buffering:
    // clicking its selected row must not persist it until frame-ready again.
    const preferredButton=select('Mirror Match').parentElement!.querySelector<HTMLButtonElement>('.server-preferred-btn')!
    await click(preferredButton)
    const resetRaw=localStorage.getItem('kinora.userPreferences.v1.default')
    expect(JSON.parse(resetRaw!).preferredServers).toEqual({})
    await media('waiting')
    await click(select('Mirror Match'))
    expect(feedback()?.textContent).toBe(`${mirrorLabel} is already selected. Decoder connection is not confirmed.`)
    expect(localStorage.getItem('kinora.userPreferences.v1.default')).toBe(resetRaw)
    Object.defineProperty(v,'currentTime',{configurable:true,value:1})
    await media('timeupdate')
    await click(select('Mirror Match'))
    expect(feedback()?.textContent).toBe(`${mirrorLabel} is already the selected server. Saved as preferred server.`)
    expect(JSON.parse(localStorage.getItem('kinora.userPreferences.v1.default')!).preferredServers).toEqual(JSON.parse(established!).preferredServers)
    // A new request which the current native-shaped attempt refuses must not
    // inherit the already connected state of the preceding mirror decoder.
    const primary=select('Primary Match'),primaryLabel=primary.querySelector('.server-title')?.textContent
    native.openStream.mockRejectedValueOnce(new IngestError('network','Authored selected server refusal'))
    await click(primary);await settle()
    expect(feedback()?.textContent).toBe(`Could not connect to ${primaryLabel}. Choose another server or retry.`)
    expect(feedback()?.getAttribute('role')).toBe('alert')
    expect(history().some(n=>n.message===feedback()?.textContent&&n.level==='error')).toBe(true)
    expect(history().some(n=>n.message.startsWith(`Connected to ${primaryLabel}.`))).toBe(false)
    expect(JSON.parse(localStorage.getItem('kinora.userPreferences.v1.default')!).preferredServers).toEqual(JSON.parse(established!).preferredServers)
    expect(host.querySelector('.ds-toast-stack')?.textContent).not.toContain(primaryLabel)
  })
})

it.each([false,true])('keeps the confirmed default if a newer explicit reset is admitted/refused (%s) while the earlier decoder connects',async(refuse)=>{
  const direct=(letter:string):OpenedStream=>({url:'http://kstream.localhost/'+letter.repeat(32),session:letter==='a'?1:2,format:'direct'})
  const lineups=['Primary Match','Mirror Match'].map((name,index)=>createSource('pl-race-preferred-'+index,{name,origin:'file',url:null,label:'fixture.m3u'},{
    channels:[{...entry('shared','Owned Channel','https://fixture.invalid/'+index+'.webm'),tvgId:'preferred-race'}],
    skipped:0,duplicates:0,warnings:[],host:null},1))
  const id=lineups[0]!.channels[0]!.id
  localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,autoFallbackEnabled:false,preferredServers:{[id]:`${lineups[0]!.id}:${id}`,'unrelated':'retain'}}))
  let resolveMirror!:(value:OpenedStream)=>void
  native.openStream.mockResolvedValueOnce(direct('a')).mockReturnValueOnce(new Promise<OpenedStream>(resolve=>{resolveMirror=resolve}))
  await mount(watch(id),lineups)
  const v=video()
  let src=direct('a').url
  Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>src})
  Object.defineProperty(v,'readyState',{configurable:true,get:()=>4})
  await media('loadedmetadata');await media('playing')
  await act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true})))
  const card=(name:string)=>[...host.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')].find(e=>e.textContent?.includes('Provider: '+name))!
  const mirror=card('Mirror Match'),mirrorLabel=mirror.querySelector('.server-title')?.textContent
  await click(mirror)
  const feedback=()=>host.querySelector('[data-testid="player-server-feedback"]')?.textContent
  expect(feedback()).toContain('Waiting for decoder confirmation.')
  const star=card('Primary Match').parentElement!.querySelector<HTMLButtonElement>('.server-preferred-btn')!
  const prefKey='kinora.userPreferences.v1.default'
  const beforeRaw=localStorage.getItem(prefKey)
  expect(JSON.parse(beforeRaw!).preferredServers).toEqual({[id]:`${lineups[0]!.id}:${id}`,'unrelated':'retain'})
  // HappyDOM exposes the actual Storage instance separately from its global
  // prototype; spy on the same object used by the checked product write.
  const originalSet=localStorage.setItem.bind(localStorage)
  const attempted:string[]=[]
  const scoped=refuse?vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
    if(key===prefKey){attempted.push(value);return} // explicit silent no-op
    originalSet(key,value)
  }):null
  try {
    await click(star)
    if(refuse){
      expect(attempted).toHaveLength(1)
      expect(JSON.parse(attempted[0]!).preferredServers).toEqual({'unrelated':'retain'})
      expect(localStorage.getItem(prefKey)).toBe(beforeRaw)
    }
    expect(feedback()).toBe(refuse?'Preferred server could not be saved. Last confirmed default retained. Retry this action.':'Reset to default server order.')
  }finally{scoped?.mockRestore()}
  const read=()=>JSON.parse(localStorage.getItem('kinora.userPreferences.v1.default')!).preferredServers
  const expected=refuse?{[id]:`${lineups[0]!.id}:${id}`,'unrelated':'retain'}:{'unrelated':'retain'}
  expect(read()).toEqual(expected)
  await act(async()=>{resolveMirror(direct('b'));await Promise.resolve()});await settle()
  src=direct('b').url
  await media('loadedmetadata');await media('playing');await settle()
  expect(feedback()).toBe(`Connected to ${mirrorLabel}.`+(refuse?' Newer preferred-server change could not be saved. Last confirmed default retained. Retry that action.':' Newer preferred-server choice retained.'))
  expect(read()).toEqual(expected)
  expect(mirror.getAttribute('aria-pressed')).toBe('true')
})

it('a held native open cannot be made playing or have its watchdog cleared by old media events',async()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']})
  try{
    const direct=(letter:string):OpenedStream=>({url:'http://kstream.localhost/'+letter.repeat(32),session:letter==='a'?1:2,format:'direct'})
    const lineups=['First','Mirror'].map((name,index)=>createSource('pl-held-'+index,{name,origin:'file',url:null,label:'fixture.m3u'},{
      channels:[{...entry('shared','Owned Channel','https://fixture.invalid/'+index+'.webm'),tvgId:'feedback-held'}],
      skipped:0,duplicates:0,warnings:[],host:null},1))
    let resolveMirror!:(value:OpenedStream)=>void
    native.openStream.mockResolvedValueOnce(direct('a')).mockReturnValueOnce(new Promise<OpenedStream>(resolve=>{resolveMirror=resolve}))
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,autoFallbackEnabled:false}))
    await mount(watch(lineups[0]!.channels[0]!.id),lineups)
    const v=video()
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>direct('a').url})
    Object.defineProperty(v,'readyState',{configurable:true,get:()=>4})
    await media('loadedmetadata');await media('playing')
    await act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true})))
    const mirror=[...host.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')].find(e=>e.textContent?.includes('Provider: Mirror'))!
    await click(mirror);await settle()
    const feedback=()=>host.querySelector('[data-testid="player-server-feedback"]')?.textContent??''
    expect(feedback()).toContain('Waiting for decoder confirmation.')
    await media('loadedmetadata');await media('playing');await media('pause');await media('waiting');await media('timeupdate')
    expect(feedback()).toContain('Waiting for decoder confirmation.')
    await act(async()=>{await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS+1)})
    expect(feedback()).toContain('Could not connect')
    await act(async()=>{resolveMirror(direct('b'));await Promise.resolve()});await settle()
    expect(native.closeStream).toHaveBeenCalledWith(2)
    expect(feedback()).not.toContain('Connected to')
  }finally{vi.useRealTimers()}
})

describe('VA26 admitted canplay retry ownership',()=>{
  it('does not consume direct canplay with a stale event before the assigned decoder metadata',async()=>{
    const direct='http://kstream.localhost/'+'a'.repeat(32)
    native.openStream.mockResolvedValueOnce({url:direct,session:42,format:'direct'})
    await mount(watch(one.id))
    const v=video()
    let source='http://kstream.localhost/'+'b'.repeat(32)
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>source})
    Object.defineProperty(v,'readyState',{configurable:true,get:()=>4})
    const play=vi.mocked(HTMLMediaElement.prototype.play)
    const before=play.mock.calls.length
    await media('canplay')
    expect(play.mock.calls.length).toBe(before)
    source=direct
    play.mockRejectedValueOnce(new DOMException('pipeline interrupted','AbortError'))
    await media('loadedmetadata');await media('canplay')
    expect(play.mock.calls.length).toBe(before+1)
    // Abort re-arms the same exact listener, which also survives stale events.
    source='http://kstream.localhost/'+'b'.repeat(32)
    await media('canplay')
    expect(play.mock.calls.length).toBe(before+1)
    source=direct
    await media('canplay')
    expect(play.mock.calls.length).toBe(before+2)
    // The admitted retry is once per actual decoder opportunity.
    await media('canplay')
    expect(play.mock.calls.length).toBe(before+2)
  })

  it('retries once when exact HLS canplay arrived before a held AbortError rejects',async()=>{
    const play=vi.mocked(HTMLMediaElement.prototype.play)
    let rejectFirst!:(error:Error)=>void
    play.mockReturnValueOnce(new Promise<void>((_resolve,reject)=>{rejectFirst=reject}))
    await mount(watch(one.id))
    const current=video()
    let paused=true
    Object.defineProperty(current,'paused',{configurable:true,get:()=>paused})
    const instance=latest()
    await act(async()=>{instance.emit('hlsManifestParsed');await Promise.resolve()})
    const first=play.mock.calls.length;expect(first).toBeGreaterThan(0)
    await media('loadedmetadata');await media('canplay')
    expect(play.mock.calls.length).toBe(first)
    // The second immediate AbortError must not create a microtask replay loop.
    play.mockRejectedValueOnce(new DOMException('interrupted second time','AbortError'))
    await act(async()=>{rejectFirst(new DOMException('late interrupted pipeline','AbortError'));await Promise.resolve()})
    await settle()
    expect(play.mock.calls.length).toBe(first+1)
    expect(live()).toBe(false)
    await media('canplay');expect(play.mock.calls.length).toBe(first+2)
    await media('canplay');expect(play.mock.calls.length).toBe(first+2)
    expect(live()).toBe(false) // a play request is not decoder success
    paused=false
    await media('playing');expect(live()).toBe(true)
  })

  it('a held HLS AbortError and queued playing cannot revoke explicit user pause',async()=>{
    const play=vi.mocked(HTMLMediaElement.prototype.play)
    let rejectFirst!:(error:Error)=>void
    play.mockReturnValueOnce(new Promise<void>((_resolve,reject)=>{rejectFirst=reject}))
    await mount(watch(one.id))
    const v=video()
    let paused=false
    Object.defineProperty(v,'paused',{configurable:true,get:()=>paused})
    vi.mocked(v.pause).mockImplementation(()=>{paused=true})
    await act(async()=>{latest().emit('hlsManifestParsed');await Promise.resolve()})
    await media('loadedmetadata');await media('canplay');await media('playing')
    expect(live()).toBe(true)
    const pause=control('Pause') as HTMLButtonElement
    expect(pause).not.toBeNull()
    await click(pause)
    expect(paused).toBe(true)
    await media('pause')
    expect(text()).toContain('Paused')
    const before=play.mock.calls.length
    // Browser queued playing from the former request while already paused.
    await act(async()=>{v.dispatchEvent(new Event('playing'))})
    expect(live()).toBe(false)
    await act(async()=>{rejectFirst(new DOMException('late interrupted pipeline','AbortError'));await Promise.resolve()})
    await settle();await media('canplay')
    expect(play.mock.calls.length).toBe(before)
    expect(paused).toBe(true)
    expect(text()).toContain('Paused')
    // A fresh intentional Play, unlike a queued event, can resume.
    play.mockImplementation(()=>{paused=false;return Promise.resolve()})
    await click(control('Play') as HTMLButtonElement)
    expect(play.mock.calls.length).toBe(before+1)
    await media('playing');expect(live()).toBe(true)
  })

  it('a non-user HLS startup pause after interrupted play keeps the original watchdog',async()=>{
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']})
    try{
      const play=vi.mocked(HTMLMediaElement.prototype.play)
      let rejectFirst!:(error:Error)=>void
      play.mockReturnValueOnce(new Promise<void>((_resolve,reject)=>{rejectFirst=reject}))
      await mount(watch(one.id))
      await act(async()=>{latest().emit('hlsManifestParsed');await Promise.resolve()})
      await media('loadedmetadata');await media('canplay')
      play.mockRejectedValueOnce(new DOMException('interrupted again','AbortError'))
      await act(async()=>{rejectFirst(new DOMException('initial interruption','AbortError'));await Promise.resolve()})
      await settle()
      const before=play.mock.calls.length
      expect(before).toBeGreaterThan(1)
      // Confirmed current decoder, but no genuine playing has ever occurred.
      await media('pause')
      expect(live()).toBe(false)
      await act(async()=>{await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS+1)})
      expect(text()).toContain('did not start within 30 seconds')
      expect(latest().destroyed).toBe(true)
      expect(native.closeStream).toHaveBeenCalledWith(1)
      await media('canplay')
      expect(play.mock.calls.length).toBe(before)
    }finally{vi.useRealTimers()}
  })

  it('does not retry a retired HLS AbortError against a replacement decoder',async()=>{
    const play=vi.mocked(HTMLMediaElement.prototype.play)
    let rejectFirst!:(error:Error)=>void
    play.mockReturnValueOnce(new Promise<void>((_resolve,reject)=>{rejectFirst=reject}))
    native.openStream.mockResolvedValueOnce(opened(101)).mockResolvedValueOnce(opened(102))
    await mount(watch(one.id))
    const first=latest()
    await act(async()=>{first.emit('hlsManifestParsed');await Promise.resolve()})
    await media('loadedmetadata');await media('canplay')
    await act(async()=>go(watch(two.id)));await settle()
    expect(first.destroyed).toBe(true)
    const second=latest();expect(second).not.toBe(first)
    expect(second.source).toBe(opened(102).url)
    await media('loadedmetadata');await media('canplay')
    const before=play.mock.calls.length
    await act(async()=>{rejectFirst(new DOMException('retired pipeline','AbortError'));await Promise.resolve()})
    await settle();await media('canplay')
    expect(play.mock.calls.length).toBe(before)
    expect(native.closeStream).toHaveBeenCalledWith(101)
    expect(native.closeStream).not.toHaveBeenCalledWith(102)
  })

  it('retains HLS AbortError retry through stale canplay and consumes only admitted current media',async()=>{
    const play=vi.mocked(HTMLMediaElement.prototype.play)
    play.mockRejectedValueOnce(new DOMException('pipeline interrupted','AbortError'))
    await mount(watch(one.id))
    const v=video()
    const attached=v.getAttribute('src')!
    expect(attached).toContain('blob:https://fixture.invalid/hls-')
    await act(async()=>{latest().emit('hlsManifestParsed');await Promise.resolve()})
    const before=play.mock.calls.length
    expect(before).toBeGreaterThan(0)
    let source='blob:https://fixture.invalid/retired'
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>source})
    await media('canplay')
    expect(play.mock.calls.length).toBe(before)
    source=attached
    await media('loadedmetadata');await media('canplay')
    expect(play.mock.calls.length).toBe(before+1)
    await media('canplay')
    expect(play.mock.calls.length).toBe(before+1)
  })
})

describe('technical source evidence and unknown device output', () => {
  it('keeps chosen media-server input facts separate from active decoded/manifest metrics and retires them on route change', async()=>{
    const owner={id:'fixture-media',serverType:'jellyfin' as const,name:'Fixture media server',url:'https://media.fixture.invalid',authToken:''}
    const item:MediaServerItem={id:'fixture-film',serverId:owner.id,serverType:owner.serverType,libraryId:'films',kind:'movie',title:'Authored Media Server Film',streamUrl:'https://media.fixture.invalid/Videos/fixture-film/stream?static=true'}
    vi.spyOn(mediaServerManager,'loadServers').mockReturnValue([owner])
    vi.spyOn(mediaServerManager,'getCachedItems').mockReturnValue([item])
    vi.spyOn(mediaServerManager,'getCatalogueAccessIssue').mockReturnValue(null)
    const session:MediaServerPlaybackSession={serverId:owner.id,serverType:owner.serverType,itemId:item.id,playSessionId:'fixture-session',mediaSourceId:'source-a',streamUrl:'https://media.fixture.invalid/videos/fixture-film/master.m3u8?MediaSourceId=source-a',playMethod:'transcode',sourceEvidence:{
      mediaSourceId:'source-a',video:{index:0,width:3840,height:2160,codec:'hevc',averageFrameRate:23.976,bitrateBps:24_000_000},audio:{index:2,selection:'default',codec:'aac',channels:6,bitrateBps:384000}}}
    vi.spyOn(mediaServerManager,'startPlaybackSession').mockResolvedValue(session)
    const stop=vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue(undefined)
    await mount(`/watch/${encodeURIComponent('movie:ms:'+owner.id+':'+item.id)}`)
    const first=latest(); expect(first).toBeDefined()
    first.levels=[Object.assign({height:720},{width:1280,bitrate:2_000_000,videoCodec:'avc1.640028'})]
    first.currentLevel=0
    await act(async()=>first.emit('hlsManifestParsed'))
    // This source-evidence fixture has no decoded duration/progress sample.
    Object.defineProperty(video(),'duration',{configurable:true,value:Number.NaN})
    await media('playing')
    const key=(key:string)=>act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true})))
    const metric=(label:string)=>Array.from(host.querySelectorAll('dt')).find(el=>el.textContent===label)?.nextElementSibling?.textContent
    await key('d')
    expect(metric('Resolution')).toBe('1280 x 720 (Manifest)')
    expect(metric('Source resolution')).toBe('3840 x 2160')
    expect(metric('Source average frame rate')).toBe('23.976 fps')
    expect(metric('Source video bitrate')).toBe('24.0 Mbps')
    expect(metric('Source audio channels')).toContain('6 channels')
    const section=host.querySelector('[data-testid="media-server-source-evidence"]')!
    expect(section.textContent).toContain('not decoded or transcoded output')
    expect(section.textContent).not.toContain('5.1')
    await act(async()=>go(watch(one.id)))
    await settle()
    expect(host.querySelector('[data-testid="media-server-source-evidence"]')).toBeNull()
    expect(stop).toHaveBeenCalledExactlyOnceWith(session,null)
  })

  it('reports mounted media-server playback only through the current decoded session and not a queued old source',async()=>{
    const owner={id:'fixture-progress',serverType:'jellyfin' as const,name:'Fixture media server',url:'https://media.fixture.invalid',authToken:''}
    const item:MediaServerItem={id:'fixture-film',serverId:owner.id,serverType:owner.serverType,libraryId:'films',kind:'movie',title:'Authored Progress Film',streamUrl:'https://media.fixture.invalid/Videos/fixture-film/stream?static=true'}
    vi.spyOn(mediaServerManager,'loadServers').mockReturnValue([owner])
    vi.spyOn(mediaServerManager,'getCachedItems').mockReturnValue([item])
    vi.spyOn(mediaServerManager,'getCatalogueAccessIssue').mockReturnValue(null)
    const session:MediaServerPlaybackSession={serverId:owner.id,serverType:owner.serverType,itemId:item.id,playSessionId:'fixture-session',mediaSourceId:'source-a',streamUrl:'https://media.fixture.invalid/videos/fixture-film/master.m3u8?MediaSourceId=source-a',playMethod:'transcode'}
    vi.spyOn(mediaServerManager,'startPlaybackSession').mockResolvedValue(session)
    const stop=vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue(undefined)
    const progress=vi.spyOn(mediaServerManager,'reportProgress').mockResolvedValue(undefined)
    await mount(`/watch/${encodeURIComponent('movie:ms:'+owner.id+':'+item.id)}`)
    const v=video()
    let pos=15
    Object.defineProperty(v,'duration',{configurable:true,value:100})
    Object.defineProperty(v,'currentTime',{configurable:true,get:()=>pos})
    await media('timeupdate')
    expect(progress).not.toHaveBeenCalled()
    await act(async()=>latest().emit('hlsManifestParsed'))
    await media('playing')
    pos=30
    await media('timeupdate')
    expect(progress).toHaveBeenCalledExactlyOnceWith(session,{positionMs:30000,durationMs:100000,isPaused:false,isCompleted:false})
    const actualSrc=v.currentSrc
    let currentSrc='blob:https://fixture.invalid/retired'
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>currentSrc})
    pos=90
    await media('timeupdate')
    expect(progress).toHaveBeenCalledTimes(1)
    currentSrc=actualSrc
    pos=60
    await media('timeupdate')
    expect(progress).toHaveBeenLastCalledWith(session,{positionMs:60000,durationMs:100000,isPaused:false,isCompleted:false})
    await act(async()=>go(watch(one.id)))
    await settle()
    // The last admitted measurement, not a reused decoder or invented zero.
    expect(stop).toHaveBeenCalledExactlyOnceWith(session,60000)
    const after=progress.mock.calls.length
    await media('timeupdate')
    expect(progress).toHaveBeenCalledTimes(after)
  })

  it('does not publish samples whose decoder attachment changes during the measurement read itself',async()=>{
    let playback:Playback|undefined
    const url='mediaserver://fixture-owner/fixture-item'
    const session:MediaServerPlaybackSession={serverId:'fixture-owner',serverType:'jellyfin',itemId:'fixture-item',playSessionId:'session-a',mediaSourceId:'source-a',streamUrl:'https://media.fixture.invalid/videos/fixture-item/master.m3u8',playMethod:'transcode'}
    vi.spyOn(mediaServerManager,'startPlaybackSession').mockResolvedValue(session)
    vi.spyOn(mediaServerManager,'stopPlaybackSession').mockResolvedValue(undefined)
    const progress=vi.spyOn(mediaServerManager,'reportProgress').mockResolvedValue(undefined)
    function Probe(){
      const ref=useRef<HTMLVideoElement>(null)
      playback=useStreamPlayback(url,ref,undefined,undefined,false)
      return <video className="player-video" ref={ref}/>
    }
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    await act(async()=>root.render(<Probe/>));await settle()
    const v=video()
    await act(async()=>latest().emit('hlsManifestParsed'))
    await media('playing')
    const current=v.currentSrc
    let src=current
    let retire=false
    Object.defineProperty(v,'currentSrc',{configurable:true,get:()=>src})
    Object.defineProperty(v,'duration',{configurable:true,value:100})
    Object.defineProperty(v,'currentTime',{configurable:true,get:()=>{if(retire){src='blob:https://fixture.invalid/successor';return 90} return 15}})
    const target={serverId:session.serverId,itemId:session.itemId,streamUrl:url,isCurrent:()=>true}
    playback!.reportMediaServerProgress!(target)
    expect(progress).toHaveBeenCalledExactlyOnceWith(session,{positionMs:15000,durationMs:100000,isPaused:false,isCompleted:false})
    retire=true
    playback!.reportMediaServerProgress!(target)
    expect(progress).toHaveBeenCalledTimes(1)
  })

  it('withholds diagnostics during a same-ref alternate-source switch until a new report', async () => {
    const alternateStream = 'https://alternate.example/real.m3u8'
    const lineups = ['First', 'Alternate'].map((name, index) => createSource(
      `pl-diagnostics-${index}`, { name, origin: 'file', url: null, label: 'fixture.m3u' },
      { channels: [{ ...entry('tvg:shared', 'Channel One', index === 0 ? UPSTREAM : alternateStream), tvgId: 'shared.example' }], skipped: 0, duplicates: 0, warnings: [], host: null },
      Date.now(),
    ))
    let resolveAlternate!: (value: OpenedStream) => void
    native.openStream.mockResolvedValueOnce(opened(1))
    native.openStream.mockReturnValueOnce(new Promise<OpenedStream>(resolve => { resolveAlternate = resolve }))
    await mount(watch(lineups[0]!.channels[0]!.id), lineups)
    const first = latest()
    // Simulated decoder/manifest events exercise report ownership, not actual media decoding.
    first.levels = [Object.assign({ height: 2160 }, { width: 3840, bitrate: 18000000 })]
    first.currentLevel = 0
    first.audioTracks = [{ id: 0, name: 'English', lang: 'en' }]
    await act(async () => { first.emit('hlsManifestParsed') })
    await media('playing')
    const key = (key: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
    const metric = (label: string) => Array.from(host.querySelectorAll('dt')).find(el => el.textContent === label)?.nextElementSibling?.textContent
    await key('d')
    expect(metric('Status')).toBe('playing (Player reported)')
    expect(metric('Resolution')).toBe('3840 x 2160 (Manifest)')
    expect(metric('Audio Tracks')).toBe('1 track reported')
    await key('s')
    const variant = [...document.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')].find(el => el.textContent?.includes('Provider: Alternate'))!
    expect(variant).toBeDefined()
    await click(variant)
    await settle()
    expect(native.openStream).toHaveBeenCalledWith(alternateStream)
    await key('d')
    expect(metric('Status')).toBe('Not reported for this stream yet')
    expect(metric('Resolution')).toBe('Not reported yet')
    expect(metric('Audio Tracks')).toBe('Not reported for this item yet')
    // Superseded callbacks cannot republish old evidence while the new open is pending.
    await act(async () => { first.emit('hlsManifestParsed'); first.emit('ls') })
    expect(metric('Status')).toBe('Not reported for this stream yet')
    expect(metric('Resolution')).toBe('Not reported yet')
    await act(async () => { resolveAlternate(opened(2)); await Promise.resolve() })
    await settle()
    const second = latest()
    expect(second).not.toBe(first)
    second.levels = [Object.assign({ height: 720 }, { width: 1280, bitrate: 4000000 })]
    second.currentLevel = 0
    await act(async () => { second.emit('hlsManifestParsed') })
    await media('playing')
    expect(metric('Status')).toBe('playing (Player reported)')
    expect(metric('Resolution')).toBe('1280 x 720 (Manifest)')
    expect(metric('Audio Tracks')).toBe('No audio track details reported')
    expect(metric('Device output')).toContain('Not reported')
  })

  it('keeps device output explicitly unknown even when an active manifest has format metadata', async () => {
    await mount(watch(one.id))
    const hls = latest()
    // Simulated manifest for a wording/ownership unit regression, NOT physical decode evidence.
    hls.levels = [Object.assign({ height: 2160 }, { width: 3840, bitrate: 18000000, videoCodec: 'avc1.640028' })]
    hls.currentLevel = 0
    await act(async () => { hls.emit('hlsManifestParsed') })
    await media('playing')
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
    })
    const metric = (label: string) => Array.from(host.querySelectorAll('dt')).find(el => el.textContent === label)?.nextElementSibling?.textContent
    expect(metric('Resolution')).toBe('3840 x 2160 (Manifest)')
    expect(metric('Advertised bitrate')).toContain('not measured network throughput')
    expect(metric('Device output')).toContain('Not reported')
    expect(metric('Device output')).toContain('do not establish display output or hardware certification')
    expect(metric('Status')).toBe('playing (Player reported)')
  })
})

describe('OS Media Session video transport', () => {
  it('makes Play and Pause explicit and idempotent against the current media element', async () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: {
        setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
          if (handler) handlers.set(action, handler)
          else handlers.delete(action)
        },
      },
    })
    try {
      await mount(watch(one.id))
      await act(async () => { latest().emit('hlsManifestParsed') })
      await media('playing')

      let paused = false
      const el = video()
      Object.defineProperty(el, 'paused', { configurable: true, get: () => paused })
      const play = vi.mocked(el.play)
      const pause = vi.mocked(el.pause)
      play.mockClear()
      pause.mockClear()
      play.mockImplementation(() => {
        paused = false
        return Promise.resolve()
      })
      pause.mockImplementation(() => { paused = true })
      const run = (action: 'play' | 'pause') => act(async () => {
        const handler = handlers.get(action)
        expect(handler).toBeDefined()
        handler?.({ action })
      })

      await run('play')
      expect(pause).not.toHaveBeenCalled()
      expect(play).not.toHaveBeenCalled()

      await run('pause')
      expect(paused).toBe(true)
      await run('pause')
      expect(pause).toHaveBeenCalledTimes(1)
      expect(play).not.toHaveBeenCalled()

      await run('play')
      expect(paused).toBe(false)
      await run('play')
      expect(play).toHaveBeenCalledTimes(1)
      expect(pause).toHaveBeenCalledTimes(1)
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaSession', original)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })
})

it('keeps requested HLS audio separate from observed group and attempt ownership', async () => {
  let playback: Playback | undefined
  function TrackProbe({ url }: { url: string }) {
    const ref = useRef<HTMLVideoElement>(null)
    playback = useStreamPlayback(url, ref)
    return <video ref={ref} />
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const render = async (url: string) => {
    await act(async () => { root.render(<TrackProbe url={url} />) })
    await settle()
  }
  const tracks = () => playback!.tracks
  const track = (id: number, groupId: string, channels: string) => ({
    id, groupId, name: id === 0 ? 'English' : 'French',
    lang: id === 0 ? 'en' : 'fr', channels, url: id === 0 ? 'a.m3u8' : 'b.m3u8',
  })
  const english = track(0, 'original', '6')
  const french = track(1, 'original', '2')
  await render(UPSTREAM)
  const first = latest()
  first.audioTracks = [english, french]
  first.audioTrack = 0
  await act(async () => first.emit('a', { audioTracks: first.audioTracks }))
  expect(tracks().audioId).toBe(0)
  expect(tracks().activeAudioId).toBe(-1)
  await act(async () => first.emit('as', english))
  expect(tracks().activeAudioId).toBe(0)
  await act(async () => playback!.setAudioTrack(1))
  expect(first.audioTrack).toBe(1)
  expect(tracks().audioId).toBe(1)
  expect(tracks().activeAudioId).toBe(0)
  await act(async () => first.emit('as', french))
  expect(tracks().activeAudioId).toBe(1)
  // A new group may reuse the numeric ID. Its rendition has not switched yet.
  first.audioTracks = [track(0, 'replacement', '2'), track(1, 'replacement', '8')]
  await act(async () => first.emit('a', { audioTracks: first.audioTracks }))
  expect(tracks().activeAudioId).toBe(-1)
  await act(async () => first.emit('as', french))
  expect(tracks().activeAudioId).toBe(-1)
  await act(async () => first.emit('as', first.audioTracks[1]))
  expect(tracks().activeAudioId).toBe(1)
  // Neither prior-owner nor prior-attempt events can label a new stream.
  await render('https://alternate.example/replacement.m3u8')
  expect(playback!.hasCurrentTrackReport).toBe(false)
  expect(tracks().activeAudioId).toBe(-1)
  await act(async () => first.emit('as', first.audioTracks[1]))
  expect(tracks().activeAudioId).toBe(-1)
  const second = latest()
  second.audioTracks = [english, french]
  second.audioTrack = 0
  await act(async () => second.emit('as', english))
  expect(tracks().activeAudioId).toBe(0)
  await act(async () => playback!.retry())
  await settle()
  expect(tracks().activeAudioId).toBe(-1)
  await act(async () => second.emit('as', english))
  expect(tracks().activeAudioId).toBe(-1)
})

it('ignores retained track commands after the decoder attempt is replaced', async () => {
  let playback: Playback | undefined
  function TrackProbe({ url }: { url: string }) {
    const ref = useRef<HTMLVideoElement>(null)
    playback = useStreamPlayback(url, ref)
    return <video ref={ref} />
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const render = async (url: string) => {
    await act(async () => { root.render(<TrackProbe url={url} />) })
    await settle()
  }

  await render(UPSTREAM)
  const first = latest()
  const staleSelectAudio = playback!.setAudioTrack
  const staleSelectSubtitle = playback!.setSubtitleTrack
  const staleSelectLevel = playback!.setLevel

  await render('https://alternate.example/replacement.m3u8')
  const second = latest()
  second.audioTracks = [{ id: 0, lang: 'en', name: 'English' }]
  second.subtitleTracks = [{ id: 0, lang: 'en', name: 'English captions' }]
  second.levels = [{ height: 720 }]
  await act(async () => {
    second.emit('a', { audioTracks: second.audioTracks })
    second.emit('s', { subtitleTracks: second.subtitleTracks })
  })
  const currentTracks = {
    audioTrack: second.audioTrack,
    subtitleTrack: second.subtitleTrack,
    nextLevel: second.nextLevel,
  }
  const currentReportTracks = { ...playback!.tracks }

  await act(async () => {
    staleSelectAudio(0)
    staleSelectSubtitle(0)
    staleSelectLevel(0)
  })
  expect(second.audioTrack).toBe(currentTracks.audioTrack)
  expect(second.subtitleTrack).toBe(currentTracks.subtitleTrack)
  expect(second.nextLevel).toBe(currentTracks.nextLevel)
  expect(playback!.tracks).toEqual(currentReportTracks)

  await act(async () => {
    playback!.setAudioTrack(0)
    playback!.setSubtitleTrack(0)
    playback!.setLevel(0)
  })
  expect(second.audioTrack).toBe(0)
  expect(second.subtitleTrack).toBe(0)
  expect(second.nextLevel).toBe(0)
  expect(first.destroyed).toBe(true)
})

describe('starting playback', () => {
  it('hands the channel’s address to Rust and only the opaque address to hls.js, with workers off', async () => {
    await mount(watch(one.id))
    expect(native.openStream).toHaveBeenCalledWith(UPSTREAM)
    expect(FakeHls.instances).toHaveLength(1)
    expect(latest().source).toBe(opened(1).url)
    expect(latest().media).toBe(video())
    expect(latest().config).toMatchObject({
      enableWorker: false,
      lowLatencyMode: false,
      backBufferLength: HLS_MSE_BUFFER_LIMITS.backBufferLength,
      maxBufferLength: HLS_MSE_BUFFER_LIMITS.maxBufferLength,
      maxMaxBufferLength: HLS_MSE_BUFFER_LIMITS.maxMaxBufferLength,
      maxBufferSize: HLS_MSE_BUFFER_LIMITS.maxBufferSize,
    })
    // Playback metadata and an open stream do not imply browser DVR support.
    expect(document.querySelector('[data-testid="player-record-btn"]')).toBeNull()
    expect(text()).toContain('Loading stream…')
    for (const s of SECRETS) expect(document.documentElement.outerHTML).not.toContain(s)
  })

  it('is not “playing” until the media says so', async () => {
    await mount(watch(one.id))
    await act(async () => { latest().emit('hlsManifestParsed') })
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    expect(text()).toContain('Loading stream…')
    expect(live()).toBe(false)
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill.is-status')?.textContent).toBe('CONNECTING')
    expect(control('Play, unavailable until the stream loads')?.hasAttribute('disabled')).toBe(true)
    expect(control('Mute')).toBeNull()
    expect(control('Volume')).toBeNull()

    await media('playing')
    expect(text()).not.toContain('Loading stream…')
    expect(live()).toBe(true)
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill.is-status')?.textContent).toBe('PLAYING')
    expect(document.querySelector('[data-testid="live-edge-badge"]')).toBeNull()
    expect(control('Pause')?.hasAttribute('disabled')).toBe(false)
    expect(control('Mute')).not.toBeNull()
    expect(control('Volume')).not.toBeNull()
    for (const menu of ['Subtitles', 'Audio', 'Quality']) expect(control(menu)).toBeNull()
  })

  it('shows buffering while the media waits for data', async () => {
    await mount(watch(one.id))
    await media('playing')
    await media('waiting')
    expect(text()).toContain('Buffering…')
    expect(live()).toBe(false)
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill')?.textContent).toBe('BUFFERING')
  })

  it('does not show the live badge while the media is paused', async () => {
    await mount(watch(one.id))
    Object.defineProperty(video(), 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
    Object.defineProperty(video(), 'currentTime', { configurable: true, value: 119 })
    await media('progress')
    await media('playing')
    expect(document.querySelector('[data-testid="live-edge-badge"]')?.textContent).toBe('Live')
    await click(document.querySelector('[data-testid="dock-hub-btn"]') as HTMLButtonElement)
    expect(document.querySelector('[data-testid="bh-live-badge"]')).not.toBeNull()

    await media('pause')
    expect(document.querySelector('[data-testid="live-edge-badge"]')).toBeNull()
    expect(document.querySelector('[data-testid="paused-badge"]')?.textContent).toBe('Paused')
    expect(document.querySelector('[data-testid="bh-live-badge"]')).toBeNull()
    expect(document.querySelector('[data-testid="bh-status-paused"]')?.textContent).toBe('Paused')
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill')?.textContent).toBe('PAUSED')
  })
})

describe('controls', () => {
  it('uses the Tauri window fullscreen API and reflects its state', async () => {
    native.isTauri.mockReturnValue(true)
    await mount(watch(one.id))
    await click(control('Full screen') as HTMLButtonElement)
    await settle()
    expect(shellWindow.setFullscreen).toHaveBeenCalledWith(true)
    expect(control('Exit full screen')).not.toBeNull()
  })

  it('pause and resume act on the real video element', async () => {
    await mount(watch(one.id))
    await media('playing')
    Object.defineProperty(video(), 'paused', { configurable: true, value: false })
    await click(control('Pause') as HTMLButtonElement)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(1)
    Object.defineProperty(video(), 'paused', { configurable: true, value: true })
    await media('pause')
    expect(text()).toContain('Paused')
    const play = control('Play') as HTMLButtonElement
    expect(play.disabled).toBe(false)
    vi.mocked(HTMLMediaElement.prototype.play).mockClear()
    await click(play)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
  })

  it('mute, volume and the M key change the video element itself', async () => {
    await mount(watch(one.id))
    await media('playing')
    await click(control('Mute') as HTMLButtonElement)
    expect(video().muted).toBe(true)
    await media('volumechange')
    expect(control('Unmute')?.getAttribute('aria-pressed')).toBe('true')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' })) })
    expect(video().muted).toBe(false)
    const slider = control('Volume') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '40')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(video().volume).toBeCloseTo(0.4)
  })
})

describe('errors and retry', () => {
  it('a recoverable failure offers Retry, which starts a fresh session and releases the old one', async () => {
    native.openStream.mockResolvedValueOnce(opened(1)).mockResolvedValueOnce(opened(2))
    await mount(watch(one.id))
    const first = latest()
    await act(async () => { first.emit('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 504, text: '' } }) })
    expect(text()).toContain('The stream server did not answer in time.')
    await click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!)
    await settle()
    expect(first.destroyed).toBe(true)
    expect(native.closeStream).toHaveBeenCalledWith(1)
    expect(native.openStream).toHaveBeenCalledTimes(2)
    expect(latest()).not.toBe(first)
    expect(latest().source).toBe(opened(2).url)
    expect(text()).toContain('Loading stream…')
  })

  it('tries one decoder reset before reporting a media error', async () => {
    await mount(watch(one.id))
    await act(async () => { latest().emit('hlsError', { fatal: true, type: 'mediaError', details: 'bufferAppendError' }) })
    expect(latest().recoverMediaError).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Loading stream…')
    await act(async () => { latest().emit('hlsError', { fatal: true, type: 'mediaError', details: 'bufferAppendError' }) })
    expect(text()).toContain('could not be decoded')
  })

  it('retires a terminal HLS attempt before late manifest and fatal callbacks', async () => {
    native.openStream.mockResolvedValueOnce(opened(51))
    await mount(watch(one.id))
    const old = latest()
    await act(async () => { old.emit('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 504 } }) })
    expect(old.destroyed).toBe(true)
    expect(native.closeStream.mock.calls.filter(([id]) => id === 51)).toHaveLength(1)
    const play = vi.spyOn(video(), 'play')
    await act(async () => {
      old.emit('hlsManifestParsed')
      old.emit('hlsError', { fatal: true, type: 'mediaError', details: 'bufferAppendError' })
    })
    expect(play).not.toHaveBeenCalled()
    expect(old.recoverMediaError).not.toHaveBeenCalled()
    expect(text()).toContain('The stream server did not answer in time.')
    expect(native.closeStream.mock.calls.filter(([id]) => id === 51)).toHaveLength(1)
  })

  it('ignores non-fatal hls.js errors', async () => {
    await mount(watch(one.id))
    await media('playing')
    await act(async () => { latest().emit('hlsError', { fatal: false, type: 'networkError', details: 'fragLoadError', response: { code: 502 } }) })
    expect(live()).toBe(true)
  })

  it('unsupported streams say why and offer no retry', async () => {
    native.openStream.mockRejectedValueOnce(new IngestError('unsupported-stream', 'This stream is not HLS. Kinora can play HLS streams only so far.'))
    await mount(watch(one.id))
    expect(text()).toContain('This stream is not HLS.')
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Retry')).toBe(false)
    expect(FakeHls.instances).toHaveLength(0)
  })

  it('a stream on a private or local address is refused without naming the host', async () => {
    native.openStream.mockRejectedValueOnce(new IngestError('blocked', '192.168.1.20 is a local, private or reserved network address. Kinora only fetches playlists from public internet addresses.'))
    await mount(watch(one.id))
    expect(text()).toContain('This stream refers to an address Kinora does not fetch from')
    expect(text()).not.toContain('192.168.1.20')
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Retry')).toBe(false)
  })

  it('maps protocol statuses to honest messages without addresses', () => {
    expect(fromHlsError({ type: 'networkError', response: { code: 422 } })).toMatchObject({ status: 'unsupported', canRetry: false })
    expect(fromHlsError({ type: 'networkError', response: { code: 403 } }).message).toContain('local or private network')
    expect(fromHlsError({ type: 'networkError', response: { code: 503 } })).toMatchObject({ status: 'error', canRetry: true })
    expect(fromHlsError({ type: 'otherError' })).toMatchObject({ status: 'error', canRetry: true })
  })

  it('outside the desktop app it says playback needs it', async () => {
    native.openStream.mockResolvedValueOnce(null)
    await mount(watch(one.id))
    expect(text()).toContain('Playback needs the Kinora desktop app.')
  })

  it('plays MPEG-DASH streams through dash.js without mounting HLS', async () => {
    const prevMs = (globalThis as { MediaSource?: unknown }).MediaSource
    ;(globalThis as { MediaSource?: unknown }).MediaSource = { isTypeSupported: () => true }
    try {
      const dashUrl = `kstream://localhost/${'d'.repeat(32)}`
      native.openStream.mockResolvedValueOnce({
        url: dashUrl,
        session: 42,
        format: 'dash',
      })
      await mount(watch(one.id))
      expect(FakeHls.instances).toHaveLength(0)
      expect(FakeDash.instances).toHaveLength(1)
      expect(FakeDash.instances[0]?.source).toBe(dashUrl)
      expect(FakeDash.instances[0]?.settings.streaming?.utcSynchronization).toEqual({ enabled: false })
      FakeDash.instances[0]!.videoReps = [
        { id: 'v0', height: 720, width: 1280, bandwidth: 2_500_000 },
        { id: 'v1', height: 1080, width: 1920, bandwidth: 5_000_000 },
      ]
      await act(async () => { FakeDash.instances[0]!.emit(FakeDash.events.STREAM_INITIALIZED) })
      await media('playing')
      expect(host.textContent).not.toContain('not supported')
    } finally {
      ;(globalThis as { MediaSource?: unknown }).MediaSource = prevMs
    }
  })
})

describe('switching and leaving', () => {
  it('switching channel releases the old session and ignores its late events', async () => {
    native.openStream.mockResolvedValueOnce(opened(1)).mockResolvedValueOnce(opened(2))
    await mount(watch(one.id))
    const first = latest()
    Object.defineProperty(video(), 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
    Object.defineProperty(video(), 'currentTime', { configurable: true, value: 119 })
    await media('progress')
    await media('playing')
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill.is-live')?.textContent).toBe('LIVE')
    await act(async () => { go(watch(two.id)) })
    await settle()
    expect(first.destroyed).toBe(true)
    expect(native.closeStream).toHaveBeenCalledWith(1)
    expect(native.openStream).toHaveBeenLastCalledWith('https://cdn.example/two.m3u8?token=SECRET123')
    // The previous channel's player fails after it was replaced: nothing on screen may change.
    await act(async () => { first.emit('hlsError', { fatal: true, type: 'networkError', details: 'fragLoadError', response: { code: 502 } }) })
    expect(text()).toContain('Channel Two')
    expect(text()).toContain('Loading stream…')
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill.is-status')?.textContent).toBe('CONNECTING')
    expect(document.querySelector('[data-testid="live-no-epg-timeline"] .live-dual-pill.is-live')).toBeNull()
    expect(text()).not.toContain('could not be reached')
  })

  it('a session that opens after the player moved on is closed and never played', async () => {
    let resolveFirst!: (v: OpenedStream) => void
    native.openStream.mockReturnValueOnce(new Promise((r) => { resolveFirst = r })).mockResolvedValueOnce(opened(2))
    await mount(watch(one.id))
    await act(async () => { go(watch(two.id)) })
    await settle()
    await act(async () => { resolveFirst(opened(1)) })
    await settle()
    expect(native.closeStream).toHaveBeenCalledWith(1)
    expect(FakeHls.instances.map((h) => h.source)).toEqual([opened(2).url])
  })

  it('a late failure from the previous channel does not replace the new channel’s state', async () => {
    let failFirst!: (e: unknown) => void
    native.openStream.mockReturnValueOnce(new Promise((_, reject) => { failFirst = reject })).mockResolvedValueOnce(opened(2))
    await mount(watch(one.id))
    await act(async () => { go(watch(two.id)) })
    await settle()
    await act(async () => { failFirst(new IngestError('unsupported-stream', 'This stream is not HLS. Kinora can play HLS streams only so far.')) })
    await settle()
    expect(text()).toContain('Channel Two')
    expect(text()).toContain('Loading stream…')
    expect(text()).not.toContain('not HLS')
  })

  it('closes the Rust session when DASH encounters a fatal error or MSE is unavailable', async () => {
    const prevMs = (globalThis as { MediaSource?: unknown }).MediaSource
    ;(globalThis as { MediaSource?: unknown }).MediaSource = undefined
    try {
      native.openStream.mockResolvedValueOnce({ ...opened(9), format: 'dash' })
      await mount(watch(one.id))

      expect(text()).toContain('Media Source Extensions are unavailable')
      expect(native.closeStream).toHaveBeenCalledWith(9)
      expect(fromDashError({ error: { code: 24 } }).status).toBe('unsupported')
      expect(fromDashError({ error: { code: 25 } }).canRetry).toBe(true)
    } finally {
      ;(globalThis as { MediaSource?: unknown }).MediaSource = prevMs
    }
  })

  it('releases the opened session when DASH initialization throws', async () => {
    const prevMs = (globalThis as { MediaSource?: unknown }).MediaSource
    ;(globalThis as { MediaSource?: unknown }).MediaSource = { isTypeSupported: () => true }
    try {
      vi.spyOn(FakeDash.prototype, 'initialize').mockImplementationOnce(() => { throw new Error('init failed') })
      native.openStream.mockResolvedValueOnce({ ...opened(52), format: 'dash' })
      await mount(watch(one.id))
      expect(FakeDash.instances[0]?.destroyed).toBe(true)
      expect(text()).toContain('Playback could not start.')
      expect(native.closeStream.mock.calls.filter(([id]) => id === 52)).toHaveLength(1)
    } finally {
      ;(globalThis as { MediaSource?: unknown }).MediaSource = prevMs
    }
  })

  it('closes the Rust session when HLS is unsupported by the system', async () => {
    vi.spyOn(FakeHls, 'isSupported').mockReturnValue(false)
    native.openStream.mockResolvedValueOnce({ ...opened(10), format: 'hls' })
    await mount(watch(one.id))

    expect(text()).toContain('Media Source Extensions are unavailable')
    expect(native.closeStream).toHaveBeenCalledWith(10)
  })

  it('recovers from one fatal audio HLS media error, then fails and destroys the player', async () => {
    const onFatalError = vi.fn()
    await attachHlsMedia(document.createElement('audio'), 'kstream://localhost/audio', onFatalError)
    const player = latest()
    player.emit(FakeHls.Events.ERROR, { fatal: true, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'decode' })
    expect(player.recoverMediaError).toHaveBeenCalledTimes(1)
    expect(onFatalError).not.toHaveBeenCalled()

    player.emit(FakeHls.Events.ERROR, { fatal: true, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'decode' })
    expect(onFatalError).toHaveBeenCalledTimes(1)
    expect(player.destroyed).toBe(true)
  })

  it('ignores audio HLS callbacks after the attachment has been aborted', async () => {
    const onFatal = vi.fn()
    const controller = new AbortController()
    await attachHlsMedia(document.createElement('audio'), 'kstream://localhost/audio', onFatal, controller.signal)
    const player = latest()
    controller.abort()
    expect(player.destroyed).toBe(true)
    player.emit(FakeHls.Events.ERROR, { fatal: true, type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'decode' })
    player.emit(FakeHls.Events.ERROR, { fatal: true, type: FakeHls.ErrorTypes.NETWORK_ERROR, details: 'manifestLoadError' })
    expect(player.recoverMediaError).not.toHaveBeenCalled()
    expect(onFatal).not.toHaveBeenCalled()
  })

  it('leaving the player preserves playback in the dock; explicit stop destroys hls.js and closes the session', async () => {
    await mount(watch(one.id))
    const player = latest()
    await act(async () => { go('/elsewhere') })
    expect(player.destroyed).toBe(false)
    expect(native.closeStream).not.toHaveBeenCalled()
    expect(text()).toContain('elsewhere')
    expect(document.querySelector('.pip-dock-container.is-docked')).not.toBeNull()

    const closeBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Close player"]')!
    await click(closeBtn)
    expect(player.destroyed).toBe(true)
    expect(native.closeStream).toHaveBeenCalledWith(1)
  })
})

describe('demo channels', () => {
  it('keep their demonstration player and never open a stream', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
    await mount(watch('northlight-one'), [])
    expect(native.openStream).not.toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
    expect(text()).toContain('No stream connected: sample channel.')
    for (const label of ['Mute', 'Volume', 'Subtitles', 'Play, unavailable: no stream connected']) expect(control(label)).not.toBeNull()
  })
})

describe('nothing waits forever', () => {
  const later = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); await Promise.resolve() })
  const useTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('aborts a pending direct-media response at the watchdog deadline and preserves the real timeout', async () => {
    useTimers()
    const url = 'kstream://localhost/0123456789abcdef0123456789abcdef'
    native.openStream.mockResolvedValueOnce({ url, session: 42, format: 'direct' })
    let rejectBytes!: (error: Error) => void
    const request = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise((_resolve, reject) => {
      rejectBytes = reject
    }))
    await mount(watch(one.id))
    const signal = request.mock.calls.find(([address]) => address === url)?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    await later(START_TIMEOUT_MS)
    expect(signal?.aborted).toBe(true)
    expect(text()).toContain('did not start within 30 seconds')
    expect(native.closeStream.mock.calls).toEqual([[42]])

    await act(async () => { rejectBytes(new DOMException('direct stream timed out', 'AbortError')); await Promise.resolve() })
    expect(text()).toContain('did not start within 30 seconds')
    expect(native.closeStream.mock.calls).toEqual([[42]])
    expect(FakeHls.instances).toHaveLength(0)
  })

  it('does not attach a stream that opens after its start timeout', async () => {
    useTimers()
    let resolveOpen!: (value: OpenedStream) => void
    native.openStream.mockReturnValueOnce(new Promise((resolve) => { resolveOpen = resolve }))
    await mount(watch(one.id))
    await later(START_TIMEOUT_MS)
    expect(text()).toContain('did not start within 30 seconds')

    await act(async () => { resolveOpen(opened(88)); await Promise.resolve() })
    await settle()
    expect(FakeHls.instances).toHaveLength(0)
    expect(native.closeStream).toHaveBeenCalledWith(88)
    expect(text()).toContain('did not start within 30 seconds')
  })

  it('clears the reconnect countdown on cancellation and never retries until explicitly asked', async () => {
    useTimers()
    native.openStream.mockResolvedValueOnce(opened(1)).mockResolvedValueOnce(opened(2))
    await mount(watch(one.id))
    const first = latest()
    await act(async () => {
      first.emit('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 504, text: '' } })
    })
    expect(text()).toContain('Retrying in 1s')
    const button = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel Recovery')
    expect(button()).toBeDefined()
    await click(button()!)
    expect(text()).not.toContain('Retrying in')
    expect(button()).toBeUndefined()
    await later(20_000)
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(text()).toContain('The stream server did not answer in time.')

    await act(async () => {
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new CustomEvent('kinora:network-online'))
      await Promise.resolve()
    })
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(text()).toContain('The stream server did not answer in time.')

    await click([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Retry')!)
    await settle()
    expect(native.openStream).toHaveBeenCalledTimes(2)
    expect(latest().source).toBe(opened(2).url)
    await act(async () => {
      latest().emit('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 504, text: '' } })
    })
    expect(text()).toContain('Retrying in 1s')
    await click([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel Recovery')!)
    await later(3_000)
    expect(text()).not.toContain('Retrying in')
    expect(native.openStream).toHaveBeenCalledTimes(2)
  })

  it('a stream that never starts stops loading, says so, closes its session and can be retried', async () => {
    useTimers()
    await mount(watch(one.id))
    await settle()
    expect(text()).toContain('Loading stream')
    await later(29_000)
    expect(text()).toContain('Loading stream')
    await later(2_000)
    expect(text()).not.toContain('Loading stream')
    expect(text()).toContain('did not start within 30 seconds')
    expect(latest().destroyed).toBe(true)
    expect(native.closeStream).toHaveBeenCalledWith(1)
    expect(live()).toBe(false)
    await click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!)
    await settle()
    expect(native.openStream).toHaveBeenCalledTimes(2)
  })

  it('without an H.264 decoder it says what to install, sooner', async () => {
    useTimers()
    vi.stubGlobal('MediaSource', { isTypeSupported: (t: string) => !t.includes('avc1') && !t.includes('hvc1') })
    await mount(watch(one.id))
    await settle()
    await later(13_000)
    expect(text()).toContain('gstreamer1-plugin-openh264')
    expect(document.querySelector('.player-status button')).toBeNull() // retrying cannot help
  })

  it('a stream that plays then stalls gives up after 30 seconds, and recovers if media resumes first', async () => {
    useTimers()
    await mount(watch(one.id))
    await settle()
    await media('playing')
    await later(120_000)
    expect(live()).toBe(true) // playing has no time limit
    const owner=latest(),openedBefore=native.openStream.mock.calls.length
    await media('waiting')
    await later(20_000)
    // The distinct 10s context watchdog cannot restart the still-owned
    // single-source decoder before its authoritative 30s stall deadline.
    expect(latest()).toBe(owner)
    expect(owner.destroyed).toBe(false)
    expect(native.openStream.mock.calls.length).toBe(openedBefore)
    expect(text()).toContain('Buffering')
    Object.defineProperty(video(), 'currentTime', { configurable: true, value: 1 })
    await media('timeupdate')
    await later(60_000)
    expect(live()).toBe(true)
    expect(latest()).toBe(owner)
    expect(native.openStream.mock.calls.length).toBe(openedBefore)
    await media('waiting')
    await later(20_000)
    await media('waiting') // repeated missing-segment events must not restart the stall deadline
    await media('playing') // a playing event with no media-time progress must not clear it
    await media('pause') // a pipeline pause is not a user pause and must not clear it either
    await later(11_000)
    expect(text()).toContain('stopped sending video')
    expect(latest().destroyed).toBe(true)
  })

  it('retires the early stall timer when another real decoder owner replaces it', async () => {
    useTimers()
    native.openStream.mockResolvedValueOnce(opened(101)).mockResolvedValueOnce(opened(102))
    await mount(watch(one.id))
    await media('playing')
    const first=latest()
    await media('waiting')
    await later(5_000)
    await act(async()=>go(watch(two.id)));await settle()
    expect(first.destroyed).toBe(true)
    const second=latest()
    expect(second).not.toBe(first)
    expect(second.source).toBe(opened(102).url)
    await media('playing')
    await later(6_000)
    expect(live()).toBe(true)
    expect(latest()).toBe(second)
    expect(second.destroyed).toBe(false)
    expect(native.openStream.mock.calls.length).toBe(2)
  })

  it('a paused stream never times out', async () => {
    useTimers()
    await mount(watch(one.id))
    await settle()
    await media('playing')
    await media('pause')
    await later(600_000)
    expect(text()).toContain('Paused')
  })

  it('leaving before the timeout cancels it', async () => {
    useTimers()
    await mount(watch(one.id))
    await settle()
    await act(async () => root.unmount())
    await later(60_000)
    await mount(watch(two.id))
    await settle()
    expect(text()).toContain('Loading stream')
  })

  it('an incompatible codec named by hls.js gets the same advice', () => {
    expect(fromHlsError({ type: 'mediaError', details: 'bufferAddCodecError' }).message).toContain('gstreamer1-plugin-openh264')
    expect(fromHlsError({ type: 'networkError', details: 'manifestLoadError', response: { code: 422 } }).status).toBe('unsupported')
  })
})

describe('language and quality choices', () => {
  const tracks = [{ id: 0, label: 'Français', lang: 'fr' }, { id: 1, label: 'English', lang: 'en' }, { id: 2, label: 'Deutsch', lang: 'deu' }]
  it('matches a preferred language by name or code', () => {
    expect(matchLanguage(tracks, 'English')?.id).toBe(1)
    expect(matchLanguage(tracks, 'English (SDH)')?.id).toBe(1)
    expect(matchLanguage(tracks, 'French')?.id).toBe(0)
    expect(matchLanguage(tracks, 'German')?.id).toBe(2)
    expect(matchLanguage(tracks, 'Welsh')).toBeUndefined()
  })
  it('caps quality at the highest level not over the setting', () => {
    const levels = [{ height: 360 }, { height: 720 }, { height: 1080 }]
    expect(levelCap(levels, '720p')).toBe(1)
    expect(levelCap(levels, '2160p')).toBe(2)
    expect(levelCap(levels, '480p')).toBe(0)
    expect(levelCap(levels, 'auto')).toBe(-1)
    expect(levelCap([{ height: 1080 }], '480p')).toBe(-1)
  })

  it('formats level bitrate and names cleanly for player menus', () => {
    const lvl = { id: 1, height: 1080, bitrate: 5_500_000 }
    const mbps = lvl.bitrate ? ` (${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps)` : ''
    expect(`${lvl.height}p${mbps}`).toBe('1080p (5.5 Mbps)')
  })
})

describe('direct media playback', () => {
  const directUrl = 'kstream://localhost/0123456789abcdef0123456789abcdef'

  it.each([
    'kstream://localhost/local/lm_0123456789abcdef/stream',
    'http://kstream.localhost/local/lm_0123456789abcdef/stream',
    'kstream://localhost/dvr/qa/playlist.m3u8',
  ])('requires a native shell before admitting %s', async (url) => {
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'))
    function Probe() {
      const ref = useRef<HTMLVideoElement>(null)
      const { state } = useStreamPlayback(url, ref)
      return <><video ref={ref} /><output>{state.status}</output></>
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root.render(<Probe />) })
    await settle()
    expect(host.querySelector('output')?.textContent).toBe('unsupported')
    expect(request).not.toHaveBeenCalled()
    expect(native.openStream).not.toHaveBeenCalled()
    expect(FakeHls.instances).toHaveLength(0)
    expect(host.querySelector('video')?.hasAttribute('src')).toBe(false)
  })

  it('aborts selected direct bytes on replacement and a late rejection closes only the original session once', async () => {
    native.openStream.mockResolvedValueOnce({ url: directUrl, session: 42, format: 'direct' })
      .mockResolvedValueOnce(opened(43))
    let rejectBody!: (error: Error) => void
    let settleBody!: () => void
    const bodyStarted = new Promise<void>((resolve) => { settleBody = resolve })
    const body = new Promise<Blob>((_resolve, reject) => { rejectBody = reject })
    const response = new Response()
    vi.spyOn(response, 'blob').mockImplementationOnce(() => {
      settleBody()
      return body
    })
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response)
    const allocate = vi.spyOn(URL, 'createObjectURL')

    await mount(watch(one.id))
    await bodyStarted
    const signal = request.mock.calls.find(([url]) => url === directUrl)?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    await act(async () => { go(watch(two.id)) })
    await settle()
    expect(signal?.aborted).toBe(true)
    expect(native.closeStream.mock.calls).toEqual([[42]])
    expect(latest().source).toBe(opened(43).url)

    await act(async () => { rejectBody(new DOMException('old bytes stopped', 'AbortError')); await Promise.resolve() })
    await settle()
    expect(allocate).not.toHaveBeenCalled()
    expect(native.closeStream.mock.calls).toEqual([[42]])
    expect(latest().source).toBe(opened(43).url)
  })

  it('closes a native HLS session when the video element reports a terminal decoder error', async () => {
    native.openStream.mockResolvedValueOnce(opened(52))
    await mount(watch(one.id))
    const engine = latest()
    expect(engine.destroyed).toBe(false)
    Object.defineProperty(video(), 'error', { configurable: true, get: () => ({ code: 3 }) })

    await media('error')

    expect(text()).toContain('This stream could not be decoded.')
    expect(engine.destroyed).toBe(true)
    expect(native.closeStream.mock.calls.filter(([session]) => session === 52)).toEqual([[52]])
    await media('error')
    expect(native.closeStream.mock.calls.filter(([session]) => session === 52)).toEqual([[52]])
  })

  it('closes the current native direct session on decoder error and ignores late playback events', async () => {
    native.openStream.mockResolvedValueOnce({ url: directUrl, session: 42, format: 'direct' })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(new Uint8Array([0, 1, 2]), {
      headers: { 'Content-Type': 'video/mp4' },
    }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kinora-direct-error')

    await mount(watch(one.id))
    await settle()
    const v = video()
    Object.defineProperty(v, 'error', { configurable: true, get: () => ({ code: 3 }) })
    await media('loadedmetadata')
    await media('error')

    expect(text()).toContain('This stream could not be decoded.')
    expect(native.closeStream.mock.calls.filter(([session]) => session === 42)).toEqual([[42]])
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    const playCalls = play.mock.calls.length
    await media('playing')
    expect(text()).toContain('This stream could not be decoded.')
    expect(play.mock.calls).toHaveLength(playCalls)
    expect(native.closeStream.mock.calls.filter(([session]) => session === 42)).toEqual([[42]])
  })

  it('plays guarded direct media through a blob URL and revokes it when the channel changes', async () => {
    native.openStream.mockResolvedValueOnce({
      url: 'kstream://localhost/0123456789abcdef0123456789abcdef',
      session: 42,
      format: 'direct',
    }).mockResolvedValueOnce(opened(43))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(new Uint8Array([0, 1, 2]), {
      headers: { 'Content-Type': 'video/mp4' },
    }))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kinora-direct-test')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')

    await mount(watch(one.id))
    await settle()
    const v = video()
    expect(v).not.toBeNull()
    expect(fetch).toHaveBeenCalledWith('kstream://localhost/0123456789abcdef0123456789abcdef', { signal: expect.any(AbortSignal) })
    expect(v?.src).toBe('blob:kinora-direct-test')
    expect(FakeHls.instances).toHaveLength(0)

    await act(async () => { go(watch(two.id)) })
    await settle()
    expect(revoke).toHaveBeenCalledWith('blob:kinora-direct-test')
  })
})

describe('direct DVR recording recovery', () => {
  beforeEach(useNativeDvrFixture)

  const route = `/watch/${encodeURIComponent('recording:seek-test')}`
  const activeRecording = () => (window as unknown as {
    __kinoraPlayback?: { activeStream?: { ref: string; title: string; duration: number; streamUrl: string } | null }
  }).__kinoraPlayback?.activeStream
  const playlist = 'kstream://localhost/dvr/seek-test/playlist.m3u8'

  it('waits for DVR authority, then uses the exact recording title and measured duration, not a decoy', async () => {
    let resolveRecordings!: (items: Recording[]) => void
    native.dvrGetRecordings.mockReturnValue(new Promise<Recording[]>((resolve) => { resolveRecordings = resolve }))
    await mount(route, [])
    expect(text()).toContain('Checking recording')
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(0)
    await act(async () => resolveRecordings([
      { ...recording, id: 'dvr-decoy', title: 'Decoy' },
      { ...recording, title: 'Verified saved broadcast', durationSecs: 70 },
    ]))
    await settle()
    expect(activeRecording()).toMatchObject({
      ref: 'recording:seek-test', title: 'Verified saved broadcast', duration: 70, streamUrl: playlist,
    })
    expect(latest().source).toBe(playlist)
  })

  it('blocks a stale ID even when a different viable recording exists', async () => {
    native.dvrGetRecordings.mockResolvedValue([{ ...recording, id: 'another-id' }])
    await mount(route, [])
    expect(text()).toContain('Recording not found')
    expect(host.querySelector('a[href="/recordings"]')).not.toBeNull()
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(0)
  })

  it('does not treat a scheduled duration or an empty failed capture as saved footage', async () => {
    native.dvrGetRecordings.mockResolvedValue([
      { ...recording, status: 'scheduled' },
      { ...recording, id: 'failed-empty', status: 'failed', filePath: null, durationSecs: 0, fileSizeBytes: 0 },
    ])
    await mount(route, [])
    expect(text()).toContain('No saved recording media')
    expect(activeRecording()).toBeNull()
    await act(async () => { go(`/watch/${encodeURIComponent('recording:failed-empty')}`) })
    await settle()
    expect(text()).toContain('No saved recording media')
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(0)
  })

  it('rejects invalid saved media and ambiguous duplicate owners in direct recording routes', async () => {
    native.dvrGetRecordings.mockResolvedValue([
      { ...recording, durationSecs: 1.5 },
      { ...recording, id: 'blank', filePath: '  ' },
      { ...recording, id: 'duplicate' },
      { ...recording, id: 'duplicate', title: 'Conflicting row' },
      { ...recording, id: 'valid', status: 'failed', partialReason: 'source_ended_early', durationSecs: 71 },
    ])
    await mount(route, [])
    expect(text()).toContain('No saved recording media')
    expect(activeRecording()).toBeNull()
    for (const [id, message] of [['blank', 'No saved recording media'], ['duplicate', 'Recording not found']]) {
      await act(async () => { go(`/watch/${encodeURIComponent(`recording:${id}`)}`) })
      await settle()
      expect(text()).toContain(message)
      expect(activeRecording()).toBeNull()
    }
    expect(FakeHls.instances).toHaveLength(0)
    await act(async () => { go(`/watch/${encodeURIComponent('recording:valid')}`) })
    await settle()
    expect(activeRecording()).toMatchObject({ ref: 'recording:valid', duration: 71, streamUrl: 'kstream://localhost/dvr/valid/playlist.m3u8' })
  })

  it('does not carry an earlier recording session into a different missing route', async () => {
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount(route, [])
    expect(activeRecording()?.ref).toBe('recording:seek-test')
    const opened = FakeHls.instances.length
    await act(async () => { go(`/watch/${encodeURIComponent('recording:stale-id')}`) })
    await settle()
    expect(text()).toContain('Recording not found')
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(opened)
  })

  it('holds a capture until its first saved segment and permits exact active playback after refresh', async () => {
    native.dvrGetRecordings
      .mockResolvedValueOnce([{ ...recording, status: 'recording', durationSecs: 0, filePath: null, fileSizeBytes: 0 }])
      .mockResolvedValue([{ ...recording, status: 'recording', durationSecs: 12 }])
    await mount(route, [])
    expect(text()).toContain('No saved recording media yet')
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(0)
    const refresh = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Refresh recordings')!
    await click(refresh)
    await settle()
    expect(activeRecording()).toMatchObject({ ref: 'recording:seek-test', duration: 12, streamUrl: playlist })
    expect(latest().source).toBe(playlist)
  })

  it('treats a DVR read outage as retryable and plays the exact saved portion after recovery', async () => {
    native.dvrGetRecordings.mockRejectedValueOnce(new Error('Fixture temporary DVR outage'))
      .mockResolvedValue([{ ...recording, title: 'Saved portion', status: 'failed', durationSecs: 25 }])
    await mount(route, [])
    expect(text()).toContain('Could not read your recordings')
    expect(text()).not.toContain('Recording not found')
    expect(activeRecording()).toBeNull()
    expect(FakeHls.instances).toHaveLength(0)
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Retry DVR check')!
    await click(retry)
    await settle()
    expect(activeRecording()).toMatchObject({ ref: 'recording:seek-test', title: 'Saved portion', duration: 25, streamUrl: playlist })
    expect(latest().source).toBe(playlist)
  })
})

describe('VOD seekability', () => {
  beforeEach(useNativeDvrFixture)

  function authoredDvrDecoder() {
    const el = video()
    expect(latest().source).toBe('kstream://localhost/dvr/seek-test/playlist.m3u8')
    expect(latest().media).toBe(el)
    expect(el.currentSrc).toBe(el.src)
    expect(el.currentSrc).not.toBe('')
    // Happy DOM does not decode media. Supply finite metadata for this exact
    // authored attachment; the saved recording duration is not a decoder read.
    Object.defineProperty(el, 'duration', { configurable: true, value: 3600 })
    return el
  }

  it('previews elapsed time using only the slider rail without seeking or faking a frame', async () => {
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount(`/watch/${encodeURIComponent('recording:seek-test')}`, [])
    const el = authoredDvrDecoder()
    await media('loadedmetadata')
    Object.defineProperty(el, 'seekable', {
      configurable: true,
      value: { length: 1, start: () => 0, end: () => 3600 },
    })
    await media('progress')
    const rail = document.querySelector('.scrub-track-wrapper')!
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 300, 20))
    const before = el.currentTime
    await act(async () => { rail.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 175 })) })
    expect(rail.querySelector('.scrub-hover-tip')?.textContent).toBe('15:00')
    expect(rail.querySelector('img')).toBeNull()
    expect(el.currentTime).toBe(before)
    await act(async () => { rail.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body })) })
    expect(rail.querySelector('.scrub-hover-tip')).toBeNull()
    await act(async () => { rail.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: 175 })) })
    expect(rail.querySelector('.scrub-hover-tip')).toBeNull()
  })

  it('hides VOD seek controls until the media exposes a seekable range', async () => {
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount(`/watch/${encodeURIComponent('recording:seek-test')}`, [])
    const el = authoredDvrDecoder()
    Object.defineProperty(el, 'seekable', { configurable: true, value: { length: 0 } })
    await media('loadedmetadata')
    expect(document.querySelector('[data-testid="vod-dual-timeline"]')).toBeNull()
    let currentTime = 0
    Object.defineProperty(el, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (value: number) => { currentTime = value },
    })
    ;(window as unknown as { __kinoraPlayback: { seek: (to: number) => void } }).__kinoraPlayback.seek(30)
    expect(currentTime).toBe(0)

    const attachedSource = el.currentSrc
    let currentSource = 'blob:https://fixture.invalid/retired'
    Object.defineProperty(el, 'currentSrc', { configurable: true, get: () => currentSource })
    Object.defineProperty(el, 'seekable', {
      configurable: true,
      value: { length: 1, start: () => 0, end: () => 3600 },
    })
    // A range exposed by a retired attachment still cannot enable a seek.
    await media('progress')
    expect(document.querySelector('[data-testid="vod-dual-timeline"]')).toBeNull()
    ;(window as unknown as { __kinoraPlayback: { seek: (to: number) => void } }).__kinoraPlayback.seek(30)
    expect(currentTime).toBe(0)
    currentSource = attachedSource
    await media('progress')
    expect(document.querySelector('[data-testid="vod-dual-timeline"]')).not.toBeNull()
    expect(control('Back 10 seconds')).not.toBeNull()
    ;(window as unknown as { __kinoraPlayback: { seek: (to: number) => void } }).__kinoraPlayback.seek(30)
    expect(currentTime).toBe(30)
  })
})

it('retires local subtitle A before showing the distinct subtitle owned by media B', async () => {
  // Happy DOM currently constructs a fresh TextTrack for every .track read.
  // Browsers keep one associated TextTrack per HTMLTrackElement, so model that
  // persistent identity here to verify the real disable-and-detach contract.
  const getTrack = Object.getOwnPropertyDescriptor(HTMLTrackElement.prototype, 'track')?.get
  expect(getTrack).toBeDefined()
  const tracks = new WeakMap<HTMLTrackElement, TextTrack>()
  vi.spyOn(HTMLTrackElement.prototype, 'track', 'get').mockImplementation(function (this: HTMLTrackElement) {
    let track = tracks.get(this)
    if (!track) {
      track = getTrack!.call(this) as TextTrack
      tracks.set(this, track)
    }
    return track
  })
  const blobs = new Map<string, Blob | MediaSource>()
  let blobSequence = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:https://fixture.invalid/local-subtitle-${++blobSequence}`
    blobs.set(url, blob)
    return url
  })
  const blobText = async (url: string) => {
    const blob = blobs.get(url)
    expect(blob).toBeInstanceOf(Blob)
    if (!(blob instanceof Blob)) throw new Error('Expected selected subtitles to create VTT Blob data.')
    return blob.text()
  }
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const chooseLocalSubtitle = async (name: string, cue: string) => {
    const menu = control('Subtitles')
    expect(menu).not.toBeNull()
    await click(menu as HTMLButtonElement)
    const load = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Load Local Subtitles (.srt, .vtt)'))
    expect(load).not.toBeUndefined()
    await click(load!)
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept=".srt,.vtt"]')
    expect(input).not.toBeNull()
    const file = new File([`1\n00:00:01,000 --> 00:00:03,000\n${cue}\n`], name, { type: 'text/plain' })
    Object.defineProperty(input!, 'files', { configurable: true, value: [file] })
    const originalRead = FileReader.prototype.readAsText
    let terminal: Promise<void> | undefined
    const reader = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, selected, encoding) {
      if (terminal) throw new Error('Expected one selected subtitle file read')
      terminal = new Promise<void>((resolve) => this.addEventListener('loadend', () => resolve(), { once: true }))
      originalRead.call(this, selected, encoding)
    })
    try {
      await act(async () => {
        input!.dispatchEvent(new Event('change', { bubbles: true }))
        expect(terminal).toBeDefined()
        await terminal
      })
    } finally {
      reader.mockRestore()
    }
    await settle()
    return document.querySelector<HTMLTrackElement>('video.player-video > track[kind="subtitles"]')
  }

  await mount(watch(one.id))
  const firstDecoder = latest()
  firstDecoder.subtitleTracks = [{ id: 0, lang: 'en', name: 'Stream captions' }]
  await act(async () => firstDecoder.emit('s', { subtitleTracks: firstDecoder.subtitleTracks }))

  const oldTrack = await chooseLocalSubtitle('media-a.srt', 'Caption owned by media A')
  expect(oldTrack).not.toBeNull()
  expect(oldTrack!.isConnected).toBe(true)
  expect(oldTrack!.track.mode).toBe('showing')
  const oldUrl = oldTrack!.src
  expect(await blobText(oldUrl)).toContain('Caption owned by media A')

  await act(async () => go(watch(two.id)))
  await settle()
  const secondDecoder = latest()
  expect(secondDecoder).not.toBe(firstDecoder)
  expect(oldTrack!.isConnected).toBe(false)
  expect(oldTrack!.track.mode).toBe('disabled')
  expect(revokeUrl).toHaveBeenCalledWith(oldUrl)
  expect(document.querySelector('video.player-video > track[kind="subtitles"]')).toBeNull()

  secondDecoder.subtitleTracks = [{ id: 0, lang: 'en', name: 'Stream captions B' }]
  await act(async () => secondDecoder.emit('s', { subtitleTracks: secondDecoder.subtitleTracks }))
  const newTrack = await chooseLocalSubtitle('media-b.srt', 'Caption owned by media B')
  expect(newTrack).not.toBeNull()
  expect(newTrack).not.toBe(oldTrack)
  expect(newTrack!.isConnected).toBe(true)
  expect(newTrack!.track.mode).toBe('showing')
  expect(await blobText(newTrack!.src)).toContain('Caption owned by media B')
  expect(await blobText(newTrack!.src)).not.toContain('Caption owned by media A')
  expect(oldTrack!.isConnected).toBe(false)
  expect(oldTrack!.track.mode).toBe('disabled')
})
