// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PICTURE_SETTINGS, DEFAULT_AB_LOOP } from '../lib/videoGeometry'
import { DEFAULT_SUBTITLE_STYLES } from '../lib/subtitles'
import { initGlobalRemoteNav } from '../lib/remoteNav'
import type { ControlHubCategoryId } from '../lib/playerOverlayController'
import { PlayerControlHub, type PlayerControlHubProps } from './PlayerControlHub'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PlayerControlHub context and capability groups', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  function baseProps(activeCategory: ControlHubCategoryId | null = null): PlayerControlHubProps {
    return {
      activeCategory,
      onSelectCategory: vi.fn(),
      onClose: vi.fn(),
      isLive: true,
      hasRealStream: true,
      qualityLabel: '1080p',
      qualityLevels: [{ id: 0, label: '1080p' }, { id: 1, label: '720p' }],
      activeQualityId: -1,
      onSelectQuality: vi.fn(),
      aspectRatio: 'auto' as const,
      onSelectAspectRatio: vi.fn(),
      pictureSettings: DEFAULT_PICTURE_SETTINGS,
      onChangePictureSettings: vi.fn(),
      isAudioEnhancerEnabled: true,
      audioTracks: [{ id: 0, label: 'English 5.1' }],
      activeAudioTrackId: 0,
      onSelectAudioTrack: vi.fn(),
      eqPreset: 'flat' as const,
      onSelectEqPreset: vi.fn(),
      eqBands: { eqBass: 2, eqLowMid: 0, eqMid: 3, eqPresence: 1, eqTreble: 0 },
      onChangeEqBand: vi.fn(),
      dialogueBoost: false,
      onToggleDialogueBoost: vi.fn(),
      nightMode: false,
      onToggleNightMode: vi.fn(),
      autoLoudness: false,
      onToggleAutoLoudness: vi.fn(),
      volumeBoost: 1.0,
      onChangeVolumeBoost: vi.fn(),
      audioDelayMs: 0,
      onChangeAudioDelayMs: vi.fn(),
      subtitleTracks: [{ id: 0, label: 'English SDH' }],
      activeSubtitleTrackId: 0,
      onSelectSubtitleTrack: vi.fn(),
      subtitlesFallbackOn: false,
      onToggleFallbackSubtitles: vi.fn(),
      subStyles: DEFAULT_SUBTITLE_STYLES,
      onChangeSubStyles: vi.fn(),
      subtitleSyncOffset: 0,
      onNudgeSubtitleSync: vi.fn(),
      onOpenSubtitleSearch: vi.fn(),
      onLoadExternalSubtitle: vi.fn(),
      playbackRate: 1.0,
      onSelectPlaybackRate: vi.fn(),
      abLoop: DEFAULT_AB_LOOP,
      onSetLoopA: vi.fn(),
      onSetLoopB: vi.fn(),
      onClearLoop: vi.fn(),
      chapters: [],
      onSeekTo: vi.fn(),
      sleepPresetMinutes: null,
      sleepRemainingMinutes: null,
      onSelectSleepTimer: vi.fn(),
      livePlaybackStatus: 'playing' as const satisfies NonNullable<PlayerControlHubProps['livePlaybackStatus']>,
      canJumpToLive: true,
      isTimeshiftDelayed: false,
      timeshiftOffsetSecs: 0,
      onJumpToLive: vi.fn(),
      onRecallPreviousChannel: vi.fn(),
      onOpenBroadcastHub: vi.fn(),
      onOpenMiniGuide: vi.fn(),
      isRecording: false,
      onToggleRecord: vi.fn(),
      streamOptions: [],
      onOpenServersDrawer: vi.fn(),
      cinemaMode: false,
      onToggleCinemaMode: vi.fn(),
      fullscreen: false,
      onToggleFullscreen: vi.fn(),
      onTogglePip: vi.fn(),
      isLiveMosaicEnabled: true,
      onToggleMosaic: vi.fn(),
      isDlnaCastingEnabled: true,
      onOpenCast: vi.fn(),
      isSyncPlayEnabled: true,
      onOpenSyncPlay: vi.fn(),
      statsHudOpen: false,
      onToggleStatsHud: vi.fn(),
      onOpenDiagnostics: vi.fn(),
      onTakeSnapshot: vi.fn(),
      canSeek: true,
      onFrameStep: vi.fn(),
    }
  }

  it('exposes the video mode and picture look actually selected by the user', () => {
    function Fixture() {
      const [aspectRatio, onSelectAspectRatio] = useState<PlayerControlHubProps['aspectRatio']>('auto')
      const [pictureSettings, onChangePictureSettings] = useState(DEFAULT_PICTURE_SETTINGS)
      return <PlayerControlHub {...baseProps('video')} {...{aspectRatio,onSelectAspectRatio,pictureSettings,onChangePictureSettings}} />
    }
    act(() => root.render(<Fixture />))
    const button = (name: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent?.trim() === name)!
    expect(button('Auto (1080p)').getAttribute('aria-pressed')).toBe('true')
    expect(button('720p').getAttribute('aria-pressed')).toBe('false')
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(button('Standard').getAttribute('aria-pressed')).toBe('true')
    act(() => button('4:3').click())
    act(() => button('Monochrome').click())
    expect(button('4:3').getAttribute('aria-pressed')).toBe('true')
    expect(button('Auto').getAttribute('aria-pressed')).toBe('false')
    expect(button('Monochrome').getAttribute('aria-pressed')).toBe('true')
    expect(button('Standard').getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector<HTMLElement>('.pch-cal-swatch')!.style.filter).toContain('saturate(0)')
  })

  it('leaves Home and ArrowRight on the focused caption range for native handling', () => {
    const previousMode = document.documentElement.dataset.mode
    document.documentElement.dataset.mode = 'tv'
    const cleanup = initGlobalRemoteNav()
    try {
      host.id = 'main'
      function ControlledHub() {
        const [subStyles, setSubStyles] = useState(DEFAULT_SUBTITLE_STYLES)
        return <PlayerControlHub {...baseProps('subtitles')} subStyles={subStyles}
          onChangeSubStyles={(next) => setSubStyles(previous => ({
            ...previous,
            fontSizePercent: next.fontSizePercent,
            outline: next.outline,
          }))} />
      }
      act(() => root.render(<ControlledHub />))
      const row = [...host.querySelectorAll('label.pch-slider-row')]
        .find(label => label.textContent?.includes('Font Size'))
      const slider = row?.querySelector<HTMLInputElement>('input[type="range"]')
      expect(slider).not.toBeNull()
      expect(slider?.getAttribute('data-native-range-keys')).toBe('true')
      expect(slider?.getAttribute('min')).toBe('75')
      expect(slider?.getAttribute('max')).toBe('175')
      expect(slider?.getAttribute('step')).toBe('5')

      const next = document.createElement('button')
      next.textContent = 'Following focus target'
      host.appendChild(next)
      vi.spyOn(slider!, 'getBoundingClientRect').mockReturnValue({left:10,right:110,top:10,bottom:50,width:100,height:40} as DOMRect)
      vi.spyOn(next, 'getBoundingClientRect').mockReturnValue({left:130,right:230,top:10,bottom:50,width:100,height:40} as DOMRect)
      slider!.focus()
      expect(document.activeElement).toBe(slider)
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      expect(valueSetter).toBeTypeOf('function')
      for (const [key, nativeValue] of [['Home', '75'], ['ArrowRight', '80']]) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        slider!.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(slider)
        act(() => {
          valueSetter!.call(slider, nativeValue)
          slider!.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(slider!.value).toBe(nativeValue)
        expect(document.activeElement).toBe(slider)
      }
    } finally {
      cleanup()
      if (previousMode === undefined) delete document.documentElement.dataset.mode
      else document.documentElement.dataset.mode = previousMode
    }
  })

  it('announces the session telemetry toggle without changing its label', () => {
    function Fixture() {
      const [statsHudOpen, setStatsHudOpen] = useState(false)
      return <PlayerControlHub {...baseProps('tools')} statsHudOpen={statsHudOpen}
        onToggleStatsHud={() => setStatsHudOpen(open => !open)} />
    }
    act(() => root.render(<Fixture />))
    const button = Array.from(host.querySelectorAll('button'))
      .find(element => element.textContent?.trim() === 'Telemetry HUD (Shift+D)')!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    act(() => button.click())
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.textContent?.trim()).toBe('Telemetry HUD (Shift+D)')
    act(() => button.click())
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it('renders all 11 categories and their submenus only for a capable live setup', async () => {
    const categories: ControlHubCategoryId[] = [
      'video', 'audio', 'subtitles', 'playback', 'livetv',
      'recording', 'sources', 'display', 'devices', 'tools', 'a11y',
    ]

    await act(async () => {
      root.render(<PlayerControlHub {...baseProps(null)} />)
    })
    for (const id of categories) {
      expect(host.querySelector(`[data-testid="pch-cat-${id}"]`)).not.toBeNull()
    }

    // Verify each of the 11 submenus renders its dedicated panel
    for (const id of categories) {
      await act(async () => {
        root.render(<PlayerControlHub {...baseProps(id)} />)
      })
      expect(host.querySelector(`[data-testid="pch-sub-${id}"]`)).not.toBeNull()
    }
  })

  it('labels categories honestly when a sample title has no connected stream', async () => {
    const props = baseProps(null)
    props.hasRealStream = false
    props.isLive = false
    props.onToggleRecord = undefined
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(host.querySelector('[data-testid="pch-cat-playback"]')?.getAttribute('aria-label')).toContain('No stream')
    expect(host.querySelector('[data-testid="pch-cat-audio"]')?.getAttribute('aria-label')).toContain('No stream')
    expect(host.querySelector('[data-testid="pch-cat-livetv"]')).toBeNull()
    expect(host.querySelector('[data-testid="pch-cat-recording"]')).toBeNull()
    expect(host.textContent).not.toContain('Live Edge')
    expect(host.textContent).not.toContain('Diagnostics available')
  })

  it('unwinds a selected live category on a transition to playing on-demand media', async () => {
    const onSelectCategory = vi.fn()
    await act(async () => root.render(<PlayerControlHub {...baseProps('livetv')} onSelectCategory={onSelectCategory} />))
    expect(host.querySelector('[data-testid="pch-sub-livetv"]')).not.toBeNull()
    await act(async () => root.render(<PlayerControlHub {...baseProps('livetv')} onSelectCategory={onSelectCategory} isLive={false} />))
    expect(onSelectCategory).toHaveBeenCalledOnce()
    expect(onSelectCategory).toHaveBeenCalledWith(null)
    expect(host.querySelector('[data-testid="pch-sub-livetv"]')).toBeNull()
    expect(host.querySelector('[data-testid="pch-cat-recording"]')).toBeNull()
    expect(host.querySelector('[data-testid="pch-cat-playback"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="pch-cat-sources"]')).not.toBeNull()
    expect(document.activeElement).toBe(host.querySelector('[data-testid="pch-cat-video"]'))
  })

  it.each([
    [false, 'demo', false, 'Sample channel'],
    [true, 'connecting', false, 'Connecting'],
    [true, 'buffering', false, 'Buffering'],
    [true, 'failed', false, 'Unavailable'],
    [true, 'playing', false, 'Playing channel'],
    [true, 'unconfirmed', false, 'Playback not confirmed'],
    [true, undefined, false, 'Position unknown'],
    [true, 'playing', true, 'Live Edge'],
  ] as const)('reflects live capability and status without claiming a false live edge (%s, %s, %s)', async (hasRealStream, livePlaybackStatus, canJumpToLive, label) => {
    const onJumpToLive = vi.fn()
    await act(async () => root.render(
      <PlayerControlHub {...baseProps('livetv')} {...{ hasRealStream, livePlaybackStatus, canJumpToLive, onJumpToLive }} />,
    ))
    expect(host.querySelector('.pch-card-box')?.textContent).toContain(label)
    expect(Boolean(host.querySelector('.pch-card-box .badge-live'))).toBe(label === 'Live Edge')
    const jump = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Jump to Live'))
    expect(jump?.disabled).toBe(!canJumpToLive)
    await act(async () => jump?.click())
    expect(onJumpToLive).toHaveBeenCalledTimes(canJumpToLive ? 1 : 0)
    expect(Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Full Mini Guide'))?.disabled).toBe(false)
  })

  it('shows recording only when the current channel can record or already is recording', async () => {
    const props = baseProps()
    props.onToggleRecord = undefined
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(host.querySelector('[data-testid="pch-cat-recording"]')).toBeNull()
    await act(async () => root.render(<PlayerControlHub {...props} isRecording />))
    expect(host.querySelector('[data-testid="pch-cat-recording"]')?.getAttribute('aria-label')).toContain('Recording')
  })

  it('does not offer an invented programme deadline and keeps programme selection separate from duration presets', async () => {
    const props = baseProps('playback')
    const onSelect = vi.fn()
    const onSelectSleepTimer = vi.fn()
    const byText = (text: string) => Array.from(host.querySelectorAll('button')).find(button => button.textContent === text)
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(byText('End of show')?.disabled).toBe(true)
    await act(async () => byText('End of show')?.click())
    expect(props.onSelectSleepTimer).not.toHaveBeenCalled()
    expect(byText('Off')?.getAttribute('aria-pressed')).toBe('true')

    const programmeSleep = { title: 'Owned late bulletin', endLabel: '22:24', selected: true, onSelect }
    await act(async () => root.render(<PlayerControlHub {...props} {...{ programmeSleep, onSelectSleepTimer }} sleepRemainingMinutes={30} />))
    expect(host.textContent).toContain('Owned late bulletin · Scheduled end 22:24')
    expect(byText('End of show')?.getAttribute('aria-pressed')).toBe('true')
    expect(byText('Off')?.getAttribute('aria-pressed')).toBe('false')
    expect(byText('30m')?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => byText('End of show')?.click())
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onSelectSleepTimer).not.toHaveBeenCalled()
    await act(async () => byText('Off')?.click())
    expect(onSelectSleepTimer).toHaveBeenCalledWith(null)

    await act(async () => root.render(<PlayerControlHub {...props} {...{ programmeSleep, onSelectSleepTimer }} isLive={false} />))
    expect(byText('End of show')).toBeUndefined()
  })

  it('hides frame stepping when the media has no seekable range', async () => {
    const props = baseProps('tools')
    props.canSeek = false
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(host.textContent).not.toContain('Step -1 Frame')
    expect(host.textContent).not.toContain('Step +1 Frame')
    expect(host.textContent).not.toContain('A-B Repeat Loop')
  })

  it('labels the visible EQ as illustrative and never highlights Flat for custom gains', async () => {
    await act(async () => {
      root.render(<PlayerControlHub {...baseProps('audio')} eqPreset="custom" />)
    })
    expect(host.querySelector('.pch-eq-svg polyline')).not.toBeNull()
    expect(host.querySelectorAll('.pch-eq-faders input[type="range"]').length).toBe(5)
    expect(host.textContent).toContain('Requested band gains (illustrative, not measured)')
    expect(host.textContent).toContain('Equaliser: Custom')
    expect(host.textContent).not.toContain('Live Response Curve')
    const presets = [...host.querySelectorAll<HTMLButtonElement>('.pch-eq-console button')]
    expect(presets.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false'])
    const flat = { eqBass: 0, eqLowMid: 0, eqMid: 0, eqPresence: 0, eqTreble: 0 }
    await act(async () => root.render(<PlayerControlHub {...baseProps('audio')} eqBands={flat} />))
    expect(host.querySelector('.pch-eq-console button[aria-pressed="true"]')?.textContent).toBe('Flat')
  })

  it('distinguishes a retained DSP preference from confirmed Web Audio graph application', async () => {
    await act(async () => {
      root.render(<PlayerControlHub {...baseProps('audio')} dialogueBoost audioEnhancerApplication="unavailable" />)
    })
    expect(host.textContent).toContain('Web Audio unavailable; preferences kept')
    expect(host.textContent).toContain('Dialogue Boost: Web Audio unavailable; preferences kept')
    expect(host.textContent).not.toContain('Dialogue Boost: On')
    expect(host.textContent).toContain('This reports graph application only, not audible output.')
    expect(host.textContent).not.toContain('audible output confirmed')
  })

  it('announces the controlled DSP toggle state even when graph application is unavailable', async () => {
    function Fixture() {
      const [dialogueBoost, setDialogueBoost] = useState(false)
      const [nightMode, setNightMode] = useState(false)
      const [autoLoudness, setAutoLoudness] = useState(false)
      return <PlayerControlHub {...baseProps('audio')} {...{
        dialogueBoost,
        onToggleDialogueBoost: () => setDialogueBoost(value => !value),
        nightMode,
        onToggleNightMode: () => setNightMode(value => !value),
        autoLoudness,
        onToggleAutoLoudness: () => setAutoLoudness(value => !value),
      }} audioEnhancerApplication="unavailable" />
    }
    const button = (prefix: string) => [...host.querySelectorAll<HTMLButtonElement>('.pch-grid-2 button')]
      .find(item => item.textContent?.startsWith(prefix))!
    await act(async () => root.render(<Fixture />))
    const dialogue = button('Dialogue Boost:')
    const night = button('Night Mode:')
    const compression = button('Dynamic-range compression:')
    expect([dialogue, night, compression].map(item => item.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false'])
    await act(async () => { dialogue.click(); night.click(); compression.click() })
    expect([dialogue, night, compression].map(item => item.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true'])
    expect(host.textContent).toContain('Dialogue Boost: Web Audio unavailable; preferences kept')
    expect(host.textContent).toContain('Night Mode: Web Audio unavailable; preferences kept')
    expect(host.textContent).toContain('Dynamic-range compression: Web Audio unavailable; preferences kept')
  })

  it('does not claim an audio output device is active when the endpoint is unknown', async () => {
    await act(async () => {
      root.render(<PlayerControlHub {...baseProps('devices')} />)
    })
    expect(host.textContent).toContain('Operating-system audio')
    expect(host.textContent).toContain('Route unknown')
    expect(host.textContent).not.toContain('System Default Audio')
    expect(host.textContent).not.toContain('Active')
  })
})
