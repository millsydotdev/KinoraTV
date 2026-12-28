// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioNowPlayingModal } from './AudioNowPlayingModal'
import type { AudioTrackState } from '../state/mediaLibrary'
import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from '../data/discoveredResources'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('AudioNowPlayingModal visualizer status', () => {
  let host: HTMLDivElement
  let root: Root

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  it('refuses synthetic outside gestures and retargeted slider/header presses while retaining explicit sheet close', async () => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const onClose = vi.fn()
    const props = {
      isOpen: true, phone: true, onClose,
      track: {id:'owned-sheet', name:'Owned chapter', provider:'Fixture', streamUrl:'https://audio.example.test/chapter.mp3', mediaType:'audiobook' as const},
      isPlaying: true, volume: 0.8, onTogglePlay: () => {}, onVolumeChange: () => {},
    }
    await act(async () => root.render(<AudioNowPlayingModal {...props} />))
    const sheet = host.querySelector('dialog.audio-phone-sheet')!
    const inner = sheet.querySelector('.audio-phone-sheet-inner')!
    const header = sheet.querySelector('h2')!
    const geometry = vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 100, 370, 700))
    const point = (target: Element, type: string, x: number, y: number, id=1) =>
      target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,isPrimary:true,pointerId:id,pointerType:'mouse',button:0,clientX:x,clientY:y}))
    const click = (target: Element,x:number,y:number,detail=1) =>
      target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail,button:0,clientX:x,clientY:y}))
    // Browser common-ancestor retarget: starting inside, releasing outside
    // must not dismiss. Dialog's own inside padding is also not backdrop.
    point(inner,'pointerdown',120,400)
    point(sheet,'pointerup',5,50)
    click(sheet,5,50)
    point(sheet,'pointerdown',20,150)
    point(header,'pointerup',120,150)
    click(sheet,20,150)
    point(sheet,'pointerdown',5,50)
    point(sheet,'pointercancel',5,50)
    click(sheet,5,50)
    point(sheet,'pointerdown',5,50,1)
    point(sheet,'pointerup',5,50,2)
    click(sheet,5,50)
    click(sheet,5,50,0)
    expect(onClose).not.toHaveBeenCalled()
    point(sheet,'pointerdown',5,50)
    point(sheet,'pointerup',5,50)
    click(sheet,5,50)
    expect(onClose).not.toHaveBeenCalled()
    click(sheet,5,50)
    expect(onClose).not.toHaveBeenCalled()
    // A replacement phone pane cannot inherit a completed gesture.
    point(sheet,'pointerdown',5,50)
    point(sheet,'pointerup',5,50)
    await act(async () => root.render(<AudioNowPlayingModal {...props} phonePane="queue" />))
    click(sheet,5,50)
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => sheet.querySelector<HTMLButtonElement>('button[aria-label="Close Up Next"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
    geometry.mockRestore()
  })

  it('does not simulate audio analysis when there is no analyser data', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'podcast-fixture', name: 'Episode', provider: 'Example Feed', streamUrl: 'https://audio.example.test/episode.mp3', mediaType: 'podcast' }}
        isPlaying
        volume={0.8}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))

    expect(host.textContent).toContain('Audio analysis unavailable')
    expect(host.textContent).not.toContain('Simulated')
    expect(host.querySelector('.anp-bar')).toBeNull()
    expect(host.querySelector('.anp-live-badge')).toBeNull()
    expect(host.querySelector('.anp-media-badge')?.textContent).toBe('Podcast')
  })

  it('renders historical catalogue credit instead of capability prose without changing the track', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const source = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-music-imslp')!
    const legacy:AudioTrackState = { id:source.id, name:source.name, provider:source.provides,
      streamUrl:source.playbackUrl!, mediaType:'music' }
    const before = JSON.stringify(legacy)
    const render = (track:AudioTrackState, phone:boolean) => act(async () => root.render(
      <AudioNowPlayingModal isOpen phone={phone} track={track} isPlaying={false} onClose={()=>{}}
        volume={0.8} onTogglePlay={()=>{}} onVolumeChange={()=>{}} />))
    for (const phone of [false,true]) {
      const credit=()=>host.querySelector(phone ? '.audio-phone-provider' : '.anp-provider')?.textContent
      await render(legacy,phone)
      expect(credit()).toBe(UNKNOWN_CATALOGUE_PUBLISHER)
      expect(host.textContent).not.toContain(legacy.provider)
      await render({...legacy,provider:'Owner supplied credit'},phone)
      expect(credit()).toBe('Owner supplied credit')
      await render({...legacy,streamUrl:'https://fixture.invalid/different.wav'},phone)
      expect(credit()).toBe(legacy.provider)
      await render({id:'authored-spoken',name:'Episode',provider:'Owner supplied publisher',
        collectionTitle:'Authored collection',streamUrl:'https://fixture.invalid/episode.wav',mediaType:'podcast',podcastCreditSource:'itunes'},phone)
      expect(credit()).toBe('Authored collection')
      expect(host.querySelector(phone ? '.audio-phone-publisher' : '.anp-publisher')?.textContent).toBe('Owner supplied publisher')
      await render({id:'authored-direct-podcast',name:'Direct podcast',provider:'Owner supplied source',
        streamUrl:'https://fixture.invalid/direct.m4a',mediaType:'podcast',podcastCreditSource:'catalogue'},phone)
      expect(credit()).toBe('Owner supplied source')
      await render({id:'uncredited-direct-podcast',name:'Uncredited podcast',provider:'Old unproven contact',
        streamUrl:'https://fixture.invalid/uncredited.m4a',mediaType:'podcast'},phone)
      expect(credit()).toBe('RSS Feed')
      await render({id:'legacy-spoken',name:'Episode',provider:'legacy-contact@example.test',collectionTitle:'Legacy collection',streamUrl:'https://fixture.invalid/legacy.wav',mediaType:'podcast'},phone)
      expect(host.textContent).not.toContain('legacy-contact@example.test')
    }
    expect(JSON.stringify(legacy)).toBe(before)
  })

  it('keeps the radio identity honest, compact and without on-demand controls', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'radio-fixture', name: 'Station', provider: 'Example Radio', streamUrl: 'https://audio.example.test/live.mp3', mediaType: 'radio' }}
        isPlaying
        volume={0.8}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))

    expect(host.querySelector('.anp-live-badge')?.textContent).toBe('Radio station')
    expect(host.querySelector('.anp-media-badge')).toBeNull()
    expect(host.querySelector('.anp-identity-mark')).not.toBeNull()
    expect(host.querySelector('.anp-artwork')).toBeNull()
    expect(host.querySelector('input[aria-label="Seek audio position"]')).toBeNull()
    expect(host.querySelector('.anp-transport button[aria-label="Pause"]')).not.toBeNull()
  })

  it('distinguishes live browser mixer evidence from unreported source and output format', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const track: AudioTrackState = {
      id: 'format-hints', name: 'FLAC Lossless 320 kbps', provider: 'AAC FM',
      streamUrl: 'https://audio.example.test/live.mp3?alt=.flac', mediaType: 'radio',
    }
    const render = (mixerSampleRate: number | null, phone: boolean) => (
      <AudioNowPlayingModal isOpen phone={phone} onClose={() => {}} track={track} isPlaying
        volume={0.8} onTogglePlay={() => {}} onVolumeChange={() => {}}
        mixerSampleRate={mixerSampleRate} />
    )
    const evidence = () => host.querySelector('[role="group"][aria-label="Audio format evidence"]')
    for (const phone of [false, true]) {
      await act(async () => root.render(render(48000, phone)))
      if (phone) {
        const tools = host.querySelector<HTMLDetailsElement>('.audio-phone-tools')!
        expect(tools).not.toBeNull()
        await act(async () => { tools.open = true })
        expect(tools.contains(evidence())).toBe(true)
      }
      expect(host.querySelectorAll('[aria-label="Audio format evidence"]')).toHaveLength(1)
      const labels = () => phone
        ? evidence()?.textContent?.trim().split(' · ')
        : Array.from(evidence()?.querySelectorAll('.anp-format-badge') ?? [], (item) => item.textContent)
      expect(labels()).toEqual(['Browser mixer: 48 kHz', 'Source format not reported', 'Hardware output not verified'])
      await act(async () => root.render(render(null, phone)))
      expect(labels()).toEqual(['Source format not reported', 'Hardware output not verified'])
    }
  })

  it('keeps identity, seek controls and transport when switching listening views', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onSeek = vi.fn()
    const onPlayNext = vi.fn()
    const onCycleSpeed = vi.fn()
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'music-fixture', name: 'A Room at Dusk', provider: 'Kinora Studio', streamUrl: 'https://audio.example.test/track.mp3', mediaType: 'music' }}
        isPlaying={false}
        volume={0.8}
        currentTime={25}
        duration={120}
        onSeek={onSeek}
        onPlayNext={onPlayNext}
        hasQueue
        onCycleSpeed={onCycleSpeed}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))
    const title = host.querySelector('.anp-title')
    const transport = host.querySelector('.anp-transport')
    const selected = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!
    await act(async () => {
      selected.focus()
      selected.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Lyrics')
    expect(document.activeElement?.textContent).toBe('Lyrics')
    expect(host.querySelector('.anp-title')).toBe(title)
    expect(host.querySelector('.anp-transport')).toBe(transport)
    expect(transport?.querySelector('input[aria-label="Seek audio position"]')).not.toBeNull()
    await act(async () => transport?.querySelector<HTMLButtonElement>('button[aria-label="Skip to next track"]')?.click())
    await act(async () => transport?.querySelector<HTMLButtonElement>('button[aria-label="Playback speed 1x"]')?.click())
    expect(onPlayNext).toHaveBeenCalledOnce()
    expect(onCycleSpeed).toHaveBeenCalledOnce()
  })

  it.each(['radio', 'podcast', 'audiobook', undefined] as const)(
    'has listening tools but no lyrics or pretend transcript for %s on desktop and phone',
    async mediaType => {
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)
      const track: AudioTrackState = {
        id: 'not-lyrics-media', name: 'Example', provider: 'Fixture',
        streamUrl: 'https://audio.example.test/station.ogg', mediaType,
        lyrics: 'Old generic text must not render for this media',
      }
      for (const phone of [false, true]) {
        await act(async () => root.render(<AudioNowPlayingModal isOpen phone={phone}
          track={track} onClose={() => {}} volume={0.8} isPlaying
          onTogglePlay={() => {}} onVolumeChange={() => {}} />))
        expect(host.textContent).toContain('Audio analysis unavailable')
        expect(host.querySelector('[role="tablist"]')).toBeNull()
        expect(host.querySelector('[role="tabpanel"]')).toBeNull()
        expect(host.querySelector('[aria-label="Synchronized Lyrics"]')).toBeNull()
        expect(host.textContent).not.toMatch(/Old generic text|Transcript|Load LRC/)
      }
    },
  )

  it('keeps user-supplied Music lyrics seekable and restores focus when an old Lyrics view is removed', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onSeek = vi.fn()
    const onUpdateLyrics = vi.fn()
    const music: AudioTrackState = {
      id: 'actual-song', name: 'Fixture Music', provider: 'Fixture Artist',
      streamUrl: 'https://audio.example.test/song.ogg', mediaType: 'music',
    }
    const render = (track: AudioTrackState) => act(async () => root.render(<AudioNowPlayingModal isOpen
      track={track} onClose={() => {}} volume={0.8} isPlaying duration={20}
      onTogglePlay={() => {}} onVolumeChange={() => {}} onSeek={onSeek} onUpdateLyrics={onUpdateLyrics} />))
    const click = async (name: string) => {
      const control = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === name)
      expect(control).toBeDefined()
      await act(async () => { control!.focus(); control!.click() })
    }
    await render(music)
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Visualizer')
    await click('Lyrics')
    await click('Paste')
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!
    const value = '[00:02.75]A line supplied for this song'
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value)
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('Apply Lyrics')
    const line = host.querySelector<HTMLButtonElement>('.lyrics-line-btn')!
    expect(line.textContent).toBe('A line supplied for this song')
    expect(onUpdateLyrics).toHaveBeenCalledExactlyOnceWith(value)
    await act(async () => { line.focus(); line.click() })
    expect(onSeek).toHaveBeenCalledExactlyOnceWith(2.75)
    expect(document.activeElement).toBe(line)

    await render({ ...music, mediaType: 'radio' })
    expect(line.isConnected).toBe(false)
    expect(document.activeElement?.textContent).toBe('Listening view')
    expect(host.querySelector('[role="tablist"]')).toBeNull()

    await render({ ...music, id: 'different-song' })
    const lyricsTab = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(button => button.textContent?.trim() === 'Lyrics')
    await act(async () => { lyricsTab!.click() })
    expect(host.textContent).toContain('No lyrics available')
    expect(host.textContent).not.toContain('A line supplied for this song')
  })

  it('does not apply a pending Music lyrics file after the exact owner has changed', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onUpdateLyrics = vi.fn()
    let finishFileRead: (() => void) | undefined
    class DeferredReader {
      onload: ((event: { target: { result: string } }) => void) | null = null
      readAsText() {
        finishFileRead = () => this.onload?.({ target: { result: '[00:01.00]Original song' } })
      }
    }
    vi.stubGlobal('FileReader', DeferredReader)
    const music: AudioTrackState = {
      id: 'pending-song', name: 'Fixture Music', provider: 'Fixture Artist',
      streamUrl: 'https://audio.example.test/song.ogg', mediaType: 'music',
    }
    const render = (track: AudioTrackState) => act(async () => root.render(<AudioNowPlayingModal isOpen
      track={track} onClose={() => {}} volume={0.8} isPlaying duration={20}
      onTogglePlay={() => {}} onVolumeChange={() => {}} onUpdateLyrics={onUpdateLyrics} />))
    await render(music)
    await act(async () => { host.querySelector<HTMLButtonElement>('button[id$="-lyrics"]')!.click() })
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [new File(['old body'], 'old.lrc')], configurable: true })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(finishFileRead).toBeDefined()
    await render({ ...music, streamUrl: 'https://audio.example.test/same-id-replacement.ogg' })
    await act(async () => { finishFileRead!() })
    expect(onUpdateLyrics).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('Original song')
  })

  it.each([false, true])('renders one actionable seek notice in the active %s phone transport and restores focus', async (phone) => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const run = vi.fn()
    const close = vi.fn()
    const track: AudioTrackState = { id: 'seek-feedback', name: 'Episode', provider: 'Example Feed',
      streamUrl: 'https://audio.example.test/episode.m4a', mediaType: 'podcast' }
    const render = (action?: { label: string; run: () => void }, pane?: 'queue', duration = 20) => (
      <AudioNowPlayingModal isOpen phone={phone} phonePane={pane} phonePaneContent={<p>Queue contents</p>}
        phoneSeekable seekFeedback={{ notice: 'Audio seek was not confirmed. Previous saved progress was retained.', action }}
        onClose={close} track={track} isPlaying={false} volume={0.8} currentTime={3} duration={duration}
        onSeek={() => {}} onTogglePlay={() => {}} onVolumeChange={() => {}} />
    )
    await act(async () => root.render(render({ label: 'Retry seek', run })))
    const sheet = host.querySelector(phone ? 'dialog.audio-phone-sheet' : '.audio-now-playing-overlay')!
    const notice = sheet.querySelector('.anp-seek-feedback')!
    expect(notice.querySelector('[role="status"]')?.textContent).toContain('Previous saved progress was retained')
    expect(host.querySelectorAll('.anp-seek-feedback')).toHaveLength(1)
    const action = notice.querySelector('button')!
    expect(action.textContent).toBe('Retry seek')
    action.focus()
    await act(async () => action.click())
    expect(run).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(sheet.querySelector('[aria-label="Seek audio position"]'))
    expect(close).not.toHaveBeenCalled()
    await act(async () => root.render(render()))
    expect(sheet.querySelector('.anp-seek-feedback button')).toBeNull()
    // Late decoder acknowledgement removes a focused action without a click.
    await act(async () => root.render(render({ label: 'Retry seek', run })))
    const late = sheet.querySelector<HTMLButtonElement>('.anp-seek-feedback button')!
    await act(async () => late.focus())
    await act(async () => root.render(render()))
    expect(document.activeElement).toBe(sheet.querySelector('[aria-label="Seek audio position"]'))
    // A different currently focused control must not lose focus on acknowledgement.
    await act(async () => root.render(render({ label: 'Retry seek', run })))
    const stableClose = sheet.querySelector<HTMLButtonElement>('.anp-close-btn, .audio-phone-sheet-close')!
    await act(async () => stableClose.focus())
    await act(async () => root.render(render()))
    expect(document.activeElement).toBe(stableClose)
    // Same player pane Reload: the newly admitted decoder retires old slider.
    await act(async () => root.render(render({ label: 'Reload audio', run })))
    const reloadPlayer = sheet.querySelector<HTMLButtonElement>('.anp-seek-feedback button')!
    await act(async () => { reloadPlayer.focus(); reloadPlayer.click() })
    expect(document.activeElement).toBe(stableClose)
    await act(async () => root.render(render(undefined, undefined, 0)))
    expect(sheet.querySelector('[aria-label="Seek audio position"]')).toBeNull()
    expect(document.activeElement).toBe(stableClose)
    expect(run).toHaveBeenCalledTimes(2)
    if (phone) {
      await act(async () => root.render(render({ label: 'Reload audio', run }, 'queue')))
      expect(host.querySelectorAll('.anp-seek-feedback')).toHaveLength(1)
      const reload = sheet.querySelector<HTMLButtonElement>('.anp-seek-feedback button')!
      expect(reload.textContent).toBe('Reload audio')
      reload.focus()
      await act(async () => reload.click())
      expect(run).toHaveBeenCalledTimes(3)
      expect(document.activeElement).toBe(sheet.querySelector('[aria-label="Close Up Next"]'))
      expect(close).not.toHaveBeenCalled()
    }
  })

  it('reuses one native phone sheet for the real transport and a selected audio pane', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onClose = vi.fn()
    const onTogglePlay = vi.fn()
    const onOpenPhonePane = vi.fn()
    const onPhoneStop = vi.fn()
    const track = { id: 'radio-mobile', name: 'Station', provider: 'Example Radio', streamUrl: 'https://audio.example.test/live.mp3', mediaType: 'radio' as const }
    const render = (pane?: 'queue' | 'timer') => (
      <AudioNowPlayingModal isOpen phone phonePane={pane} phonePaneContent={pane && <p>Actual pane content</p>}
        phoneTimerRemaining={900} canSetPhoneTimer onClose={onClose} onOpenPhonePane={onOpenPhonePane}
        onPhoneStop={onPhoneStop} track={track} playbackStatus="Playing" isPlaying volume={0.8}
        onTogglePlay={onTogglePlay} onVolumeChange={() => {}} />
    )
    await act(async () => root.render(render()))
    const native = host.querySelector('dialog.audio-phone-sheet')!
    expect(native).not.toBeNull()
    expect(host.querySelector('.audio-now-playing-overlay')).toBeNull()
    expect(native.querySelector('input[aria-label="Seek audio position"]')).toBeNull()
    expect(native.querySelector('[role="status"]')?.textContent).toBe('Live radio')
    const click = async (el: Element | null) => {
      expect(el).not.toBeNull()
      await act(async () => { (el as HTMLButtonElement).click() })
    }
    await click(native.querySelector('button[aria-label="Pause audio"]'))
    expect(onTogglePlay).toHaveBeenCalledOnce()
    await click(native.querySelector('[data-audio-return-action="queue"]'))
    expect(onOpenPhonePane).toHaveBeenLastCalledWith('queue', expect.any(HTMLButtonElement))
    expect(native.querySelector('[data-audio-return-action="timer"]')?.textContent).toContain('15 min')
    await act(async () => root.render(render('queue')))
    expect(host.querySelector('dialog.audio-phone-sheet')).toBe(native)
    expect(host.querySelectorAll('dialog')).toHaveLength(1)
    expect(native.textContent).toContain('Actual pane content')
    expect(native.querySelector('button[aria-label="Pause audio"]')).toBeNull()
    await click(native.querySelector('button[aria-label="Close Up Next"]'))
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => root.render(render()))
    await click(native.querySelector('.audio-phone-stop'))
    expect(onPhoneStop).toHaveBeenCalledOnce()
  })

  it('exposes shuffle, previous, repeat, and error recovery controls in desktop expanded Now Playing', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onToggleShuffle = vi.fn()
    const onPrevious = vi.fn()
    const onCycleRepeatMode = vi.fn()
    const onRetryPlayback = vi.fn()
    const onDismissError = vi.fn()

    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{
          id: 'ms:srv:lib:1',
          name: 'Symphony No. 5',
          provider: 'Orchestra · Live',
          streamUrl: 'kinora-ms-audio://srv/lib/1',
          mediaType: 'music',
        }}
        isPlaying={false}
        playbackStatus="Unavailable"
        playbackError="Could not reach the audio source."
        onRetryPlayback={onRetryPlayback}
        onDismissError={onDismissError}
        volume={0.8}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
        onToggleShuffle={onToggleShuffle}
        shuffle={true}
        onPrevious={onPrevious}
        onCycleRepeatMode={onCycleRepeatMode}
        repeatMode="one"
      />,
    ))

    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not reach the audio source.')
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Disable shuffle"]')?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Previous track or restart"]')?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Repeat mode: one"]')?.click())
    const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Retry')
    await act(async () => retry?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss audio playback error"]')?.click())

    expect(onToggleShuffle).toHaveBeenCalledOnce()
    expect(onPrevious).toHaveBeenCalledOnce()
    expect(onCycleRepeatMode).toHaveBeenCalledOnce()
    expect(onRetryPlayback).toHaveBeenCalledOnce()
    expect(onDismissError).toHaveBeenCalledOnce()
  })

})
