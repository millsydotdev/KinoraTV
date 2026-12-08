// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PICTURE_SETTINGS, DEFAULT_AB_LOOP } from '../lib/videoGeometry'
import { DEFAULT_SUBTITLE_STYLES } from '../lib/subtitles'
import type { ControlHubCategoryId } from '../lib/playerOverlayController'
import { PlayerControlHub } from './PlayerControlHub'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PlayerControlHub (all 11 bespoke player categories)', () => {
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

  function baseProps(activeCategory: ControlHubCategoryId | null = null) {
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
      sleepTimerMinutes: null,
      onSelectSleepTimer: vi.fn(),
      isTimeshiftDelayed: false,
      timeshiftOffsetSecs: 0,
      onJumpToLive: vi.fn(),
      onRecallPreviousChannel: vi.fn(),
      onOpenBroadcastHub: vi.fn(),
      onOpenMiniGuide: vi.fn(),
      isRecording: false,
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

  it('renders all 11 distinct root categories and distinct bespoke submenus for each one', async () => {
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
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(host.querySelector('[data-testid="pch-cat-playback"]')?.getAttribute('aria-label')).toContain('No stream')
    expect(host.querySelector('[data-testid="pch-cat-audio"]')?.getAttribute('aria-label')).toContain('No stream')
    expect(host.querySelector('[data-testid="pch-cat-recording"]')?.getAttribute('aria-label')).toContain('Unavailable')
    expect(host.textContent).not.toContain('Diagnostics available')
  })

  it('hides frame stepping when the media has no seekable range', async () => {
    const props = baseProps('tools')
    props.canSeek = false
    await act(async () => root.render(<PlayerControlHub {...props} />))
    expect(host.textContent).not.toContain('Step -1 Frame')
    expect(host.textContent).not.toContain('Step +1 Frame')
    expect(host.textContent).not.toContain('A-B Repeat Loop')
  })

  it('renders the interactive 5-band vertical EQ and live SVG response curve in Audio submenu', async () => {
    await act(async () => {
      root.render(<PlayerControlHub {...baseProps('audio')} />)
    })
    expect(host.querySelector('.pch-eq-svg polyline')).not.toBeNull()
    expect(host.querySelectorAll('.pch-eq-faders input[type="range"]').length).toBe(5)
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
