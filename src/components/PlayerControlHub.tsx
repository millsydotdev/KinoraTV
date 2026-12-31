import { useEffect, useRef } from 'react'
import type { ControlHubCategoryId } from '../lib/playerOverlayController'
import type { HubStreamStatus } from './BroadcastHub'
import type { AspectRatioMode, PictureCalibrationSettings, AbLoopPoints } from '../lib/videoGeometry'
import { EQ_BAND_KEYS, EQ_BANDS, EQ_PRESET_LABELS, EQ_PRESETS, type EqBand, type EqBands, type EqPreset, type EqSelection } from '../lib/audioEnhancer'
import { subtitleAppearanceSample, type SubtitleCueMode, type SubtitleCueSize, type SubtitleStyleSettings, type SubtitlePlacement } from '../lib/subtitles'
import type { ChapterInfo } from '../lib/chapters'
import type { StreamVariant } from '../data/types'
import { timecode } from '../lib/time'
import { Icon, type IconName } from './Icon'
import './PlayerControlHub.css'

export type PlayerActionFeedback = {scope:'calibration'|'speed'|'caption'|'server';message:string;error:boolean}
export function PlayerActionFeedbackNotice({feedback}:{feedback:PlayerActionFeedback}) {
  return <p className="player-action-feedback" data-error={feedback.error?'true':undefined}
    data-testid={feedback.scope==='speed'?'player-speed-feedback':feedback.scope==='server'?'player-server-feedback':'player-calibration-feedback'}
    role={feedback.error?'alert':'status'}>{feedback.message}</p>
}

export interface PlayerControlHubProps {
  activeCategory: ControlHubCategoryId | null
  onSelectCategory: (cat: ControlHubCategoryId | null) => void
  onClose: () => void
  // Media context
  isLive: boolean
  hasRealStream: boolean
  // Video & Picture
  qualityLabel: string
  qualityLevels: { id: number; label: string }[]
  activeQualityId: number
  onSelectQuality: (id: number) => void
  aspectRatio: AspectRatioMode
  onSelectAspectRatio: (mode: AspectRatioMode) => void
  pictureSettings: PictureCalibrationSettings
  onChangePictureSettings: (next: PictureCalibrationSettings) => void
  // Audio & 5-Band EQ
  isAudioEnhancerEnabled: boolean
  audioEnhancerApplication?: 'inactive' | 'requested' | 'graph-applied' | 'unavailable' | 'error'
  audioTracks: { id: number; label: string }[]
  activeAudioTrackId: number
  onSelectAudioTrack: (id: number) => void
  eqPreset: EqSelection['preset']
  onSelectEqPreset: (preset: EqPreset) => void
  eqBands: EqBands
  onChangeEqBand: (band: EqBand, val: number) => void
  dialogueBoost: boolean
  onToggleDialogueBoost: () => void
  nightMode: boolean
  onToggleNightMode: () => void
  autoLoudness: boolean
  onToggleAutoLoudness: () => void
  volumeBoost: number
  onChangeVolumeBoost: (val: number) => void
  audioDelayMs: number
  audioDelayCapability?: string
  actionFeedback?: PlayerActionFeedback
  onChangeAudioDelayMs: (ms: number) => void
  // Subtitles
  subtitleTracks: { id: number; label: string }[]
  activeSubtitleTrackId: number
  onSelectSubtitleTrack: (id: number) => void
  subtitlesFallbackOn: boolean
  onToggleFallbackSubtitles: () => void
  subStyles: SubtitleStyleSettings
  subtitleAppearanceMode?: SubtitleCueMode
  subtitleAppearanceSize?: SubtitleCueSize
  subtitleAppearanceAvailable?: boolean
  subtitleAppearanceError?: string
  subtitleAppearanceLegacyNotice?: string
  onChangeSubtitleAppearance?: (change: {color?:string;backgroundOpacity?:number}) => void
  onRetrySubtitleAppearance?: () => void
  onChangeSubStyles: (next: SubtitleStyleSettings) => void
  subtitleSyncOffset: number
  canSyncSubtitleTiming?: boolean
  subtitlePlacement?: SubtitlePlacement
  onChangeSubtitlePlacement?: (value: SubtitlePlacement) => void
  onNudgeSubtitleSync: (deltaSec: number) => void
  onOpenSubtitleSearch: () => void
  onLoadExternalSubtitle: () => void
  externalSubtitle?: { label: string; fileName: string | null }
  onRemoveExternalSubtitle?: () => boolean
  // Playback, Chapters, A-B & Sleep
  playbackRate: number | null
  onSelectPlaybackRate: (rate: number) => void
  abLoop: AbLoopPoints
  onSetLoopA: () => void
  onSetLoopB: () => void
  onClearLoop: () => void
  chapters: ChapterInfo[]
  onSeekTo: (secs: number) => void
  sleepPresetMinutes: number | null
  sleepRemainingMinutes: number | null
  onSelectSleepTimer: (mins: number | null) => void
  programmeSleep?: { title: string; endLabel: string; selected: boolean; onSelect: () => void }
  // Live TV & DVR
  livePlaybackStatus?: HubStreamStatus
  canJumpToLive?: boolean
  isTimeshiftDelayed: boolean
  timeshiftOffsetSecs: number
  onJumpToLive: () => void
  onRecallPreviousChannel: () => void
  onOpenBroadcastHub: () => void
  onOpenMiniGuide: () => void
  isRecording: boolean
  onToggleRecord?: () => void
  // Sources
  streamOptions: StreamVariant[]
  onOpenServersDrawer: () => void
  // Display, Devices & Tools
  cinemaMode: boolean
  onToggleCinemaMode: () => void
  fullscreen: boolean
  onToggleFullscreen: () => void
  onTogglePip: () => void
  isLiveMosaicEnabled: boolean
  onToggleMosaic: () => void
  isDlnaCastingEnabled: boolean
  canDiscoverCastTargets?: boolean
  onOpenCast: () => void
  isSyncPlayEnabled: boolean
  onOpenSyncPlay: () => void
  statsHudOpen: boolean
  onToggleStatsHud: () => void
  onOpenDiagnostics: () => void
  onTakeSnapshot: () => void
  canSeek: boolean
  onFrameStep: (delta: 1 | -1) => void
}

interface CategoryDef {
  id: ControlHubCategoryId
  icon: IconName
  label: string
  shortLabel: string
  meta: string
}

const SUB_COLORS = ['#ffffff', '#fde047', '#67e8f9', '#86efac']

export function PlayerControlHub(props: PlayerControlHubProps) {
  const audioApplication = props.audioEnhancerApplication ?? 'inactive'
  const hasRequestedAudioSettings = props.dialogueBoost || props.nightMode || props.autoLoudness || props.volumeBoost > 1 || props.audioDelayMs > 0 ||
    props.eqPreset !== 'flat' || Object.values(props.eqBands).some((gain) => gain !== 0)
  const audioApplicationLabel = audioApplication === 'graph-applied' ? 'Web Audio graph applied' :
    audioApplication === 'unavailable' ? 'Web Audio unavailable; preferences kept' :
    audioApplication === 'error' ? 'Web Audio application failed; preferences kept' :
    audioApplication === 'requested' || (audioApplication === 'inactive' && hasRequestedAudioSettings)
      ? 'Requested; application unconfirmed' : 'Off'
  const { activeCategory: requestedCategory, onSelectCategory, onClose } = props
  const showRecording = props.isLive && Boolean(props.isRecording || props.onToggleRecord)
  const activeCategory = (requestedCategory === 'livetv' && !props.isLive) ||
    (requestedCategory === 'recording' && !showRecording) ? null : requestedCategory
  const rootRef = useRef<HTMLDivElement | null>(null)
  const loadCaptionRef = useRef<HTMLButtonElement | null>(null)
  const prevCategoryRef = useRef<ControlHubCategoryId | null>(null)

  useEffect(() => {
    if (requestedCategory !== activeCategory) onSelectCategory(activeCategory)
  }, [activeCategory, onSelectCategory, requestedCategory])

  // Deterministic keyboard/remote focus restoration across nested submenu drill-down and unwind
  useEffect(() => {
    const prev = prevCategoryRef.current
    prevCategoryRef.current = activeCategory
    const root = rootRef.current
    if (!root) return
    if (activeCategory !== null && prev === null) {
      const backBtn = root.querySelector<HTMLButtonElement>('[data-testid="pch-back-btn"]')
      backBtn?.focus()
    } else if (activeCategory === null && prev !== null) {
      const catBtn = root.querySelector<HTMLButtonElement>(`[data-testid="pch-cat-${prev}"]`) ??
        root.querySelector<HTMLButtonElement>('.pch-category-tile')
      catBtn?.focus()
    }
  }, [activeCategory])

  const liveStatus = props.hasRealStream ? (props.livePlaybackStatus ?? 'unknown') : 'demo'
  const livePositionKnown = Boolean(props.hasRealStream && props.canJumpToLive && (liveStatus === 'playing' || liveStatus === 'paused'))
  const delayed = livePositionKnown && props.isTimeshiftDelayed
  const atLiveEdge = livePositionKnown && liveStatus === 'playing' && !delayed
  const liveStatusText = delayed
    ? `${liveStatus === 'paused' ? 'Paused · ' : ''}-${timecode(props.timeshiftOffsetSecs)}`
    : {
        playing: atLiveEdge ? 'Live Edge' : 'Playing channel',
        paused: 'Paused',
        connecting: 'Connecting',
        buffering: 'Buffering',
        reconnecting: 'Reconnecting',
        failed: 'Unavailable',
        demo: 'Sample channel',
        unconfirmed: 'Playback not confirmed',
        unknown: 'Position unknown',
      }[liveStatus]

  const categories = ([
    { id: 'video', icon: 'remote', label: 'Video & Picture Calibration', shortLabel: 'Picture', meta: props.hasRealStream ? `${props.qualityLabel} · ${props.aspectRatio}` : 'No stream' },
    { id: 'audio', icon: 'volume', label: 'Audio, 5-Band EQ & Lip-Sync', shortLabel: 'Audio', meta: !props.hasRealStream ? 'No stream' : props.isAudioEnhancerEnabled ? `EQ ${EQ_PRESET_LABELS[props.eqPreset]}` : 'DSP Disabled' },
    { id: 'subtitles', icon: 'subtitles', label: 'Subtitles & Live Style Studio', shortLabel: 'Subtitles', meta: `${props.subStyles.fontSizePercent}%` },
    { id: 'playback', icon: 'play', label: 'Playback, Chapters, A-B & Sleep', shortLabel: 'Playback', meta: props.hasRealStream ? `${props.playbackRate===null?'Speed not confirmed':`${props.playbackRate}x`}${props.sleepRemainingMinutes ? ` · ${props.sleepRemainingMinutes}m left` : ''}` : 'No stream' },
    { id: 'livetv', icon: 'tv', label: 'Live TV, Timeshift & Catch-Up', shortLabel: 'Live TV', meta: liveStatusText },
    { id: 'recording', icon: 'record', label: 'DVR Recording & Schedule', shortLabel: 'Recording', meta: props.isRecording ? 'Recording' : 'Available' },
    { id: 'sources', icon: 'sources', label: 'Stream Sources & Ping Test', shortLabel: 'Sources', meta: `${props.streamOptions.length} source${props.streamOptions.length === 1 ? '' : 's'}` },
    { id: 'display', icon: 'fullscreen', label: 'Display, PiP & Overlay Prefs', shortLabel: 'Display', meta: props.cinemaMode ? 'Cinema' : 'Standard' },
    { id: 'devices', icon: 'cast', label: 'Audio Routing & Video Casting', shortLabel: 'Devices', meta: !props.isDlnaCastingEnabled ? 'Casting off' : props.canDiscoverCastTargets ? 'Find receivers' : 'Casting unavailable' },
    { id: 'tools', icon: 'activity', label: 'Tools, Snapshot & SyncPlay', shortLabel: 'Tools', meta: props.statsHudOpen ? 'HUD on' : 'Tools available' },
    { id: 'a11y', icon: 'keyboard', label: 'Accessibility & Conflict-Free Keys', shortLabel: 'Accessibility', meta: 'Shortcuts' },
  ] satisfies CategoryDef[]).filter(({ id }) => id === 'livetv' ? props.isLive : id === 'recording' ? showRecording : true)

  const currentMeta = categories.find((c) => c.id === activeCategory)

  const eqValues = EQ_BAND_KEYS.map((key) => props.eqBands[key])
  const eqCoords = eqValues.map((v, i) => ({ x: 34 + i * 72, y: 38 - v * 2.2 }))
  const eqSvgPoints = eqCoords.map((p) => `${p.x},${p.y}`).join(' ')
  const eqAreaPoints = `34,74 ${eqSvgPoints} 322,74`
  const subtitleMode = props.subtitleAppearanceMode ?? 'shadow'
  const subtitleSample = subtitleAppearanceSample(props.subStyles, subtitleMode, props.subtitleAppearanceSize ?? 'medium')
  const pictureLooks = [
    ['Standard', 1, 1, 1],
    ['Vivid', 1.06, 1.16, 1.25],
    ['Cinema', 0.96, 1.08, 0.92],
    ['Monochrome', 1, 1.15, 0],
  ] as const
  const calFilter = `brightness(${props.pictureSettings.brightness}) contrast(${props.pictureSettings.contrast}) saturate(${props.pictureSettings.saturation})`

  return (
    <div className="pch-root material-surface" ref={rootRef} data-material-surface="playerHub" data-testid="player-control-hub">
      <div className="pch-head">
        <div className="pch-head-left">
          {activeCategory !== null && (
            <button
              type="button"
              className="pch-icon-btn"
              onClick={() => onSelectCategory(null)}
              aria-label="Back to all control categories"
              data-testid="pch-back-btn"
            >
              <Icon name="left" size={16} />
            </button>
          )}
          <h3 className="pch-title">{currentMeta ? currentMeta.label : `Playback Control Hub (${categories.length})`}</h3>
        </div>
        <button type="button" className="pch-icon-btn" onClick={onClose} aria-label="Close Playback Control Hub" data-autofocus="true">
          <Icon name="close" size={15} />
        </button>
      </div>

      {props.actionFeedback && ((activeCategory==='audio'&&props.actionFeedback.scope==='calibration'&&props.isAudioEnhancerEnabled)||
        (activeCategory==='subtitles'&&(props.actionFeedback.scope==='caption'||props.actionFeedback.scope==='calibration'))||
        (activeCategory==='playback'&&props.actionFeedback.scope==='speed')||
        (activeCategory==='sources'&&props.actionFeedback.scope==='server')) &&
        <PlayerActionFeedbackNotice feedback={props.actionFeedback}/>}
      <div className="pch-body">
        {/* Show only the controls that apply to the current media. */}
        {activeCategory === null && (
          <div className="pch-category-grid" role="group" aria-label="Player control categories">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className="pch-category-tile"
                aria-label={`${cat.label}, ${cat.meta}`}
                title={cat.label}
                data-testid={`pch-cat-${cat.id}`}
                onClick={() => onSelectCategory(cat.id)}
              >
                <span className="pch-category-icon" aria-hidden="true">
                  <Icon name={cat.icon} size={18} />
                </span>
                <span className="pch-category-copy">
                  <span className="pch-category-title">{cat.shortLabel}</span>
                  <span className="pch-category-meta">{cat.meta}</span>
                </span>
                <Icon name="right" size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {/* M-01: Video & Picture Calibration */}
        {activeCategory === 'video' && (
          <div className="pch-section-stack" data-testid="pch-sub-video">
            <div className="pch-group-label">Adaptive Streaming Quality</div>
            <div className="pch-grid-2">
              <button
                type="button"
                className={`pch-opt-btn ${props.activeQualityId === -1 ? 'is-active' : ''}`}
                aria-pressed={props.activeQualityId === -1}
                onClick={() => props.onSelectQuality(-1)}
              >
                Auto ({props.qualityLabel})
              </button>
              {props.qualityLevels.map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={`pch-opt-btn tnum ${props.activeQualityId === lvl.id ? 'is-active' : ''}`}
                  aria-pressed={props.activeQualityId === lvl.id}
                  onClick={() => props.onSelectQuality(lvl.id)}
                >
                  {lvl.label}
                </button>
              ))}
            </div>

            <div className="pch-group-label">Aspect Ratio &amp; Scaling</div>
            <div className="pch-grid-3">
              {(['auto', '16:9', '4:3', 'fill', 'smart-stretch', '21:9'] satisfies AspectRatioMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`pch-opt-btn ${props.aspectRatio === mode ? 'is-active' : ''}`}
                  aria-pressed={props.aspectRatio === mode}
                  onClick={() => props.onSelectAspectRatio(mode)}
                >
                  {mode === 'auto' ? 'Auto' : mode === 'fill' ? 'Fill / Zoom' : mode === 'smart-stretch' ? 'Smart Stretch' : mode}
                </button>
              ))}
            </div>

            <div className="pch-group-label">Player picture adjustments</div>
            <div className="pch-card-box">
              <div className="pch-cal-preview" data-testid="pch-cal-preview" aria-label="Illustrative tone preview using the selected player adjustments">
                <div className="pch-cal-swatch" style={{ filter: calFilter }}>
                  <span className="pch-cal-label">Illustrative preview</span>
                  <div className="pch-cal-steps" aria-hidden="true">
                    <i style={{ background: '#141821' }} />
                    <i style={{ background: '#3b4d6b' }} />
                    <i style={{ background: '#b86e3c' }} />
                    <i style={{ background: '#e8c488' }} />
                    <i style={{ background: '#f5f6f8' }} />
                  </div>
                </div>
              </div>
              <label className="pch-slider-row">
                <span>Brightness</span>
                <input
                  type="range"
                  min={0.6}
                  max={1.4}
                  step={0.05}
                  value={props.pictureSettings.brightness}
                  onChange={(e) => props.onChangePictureSettings({ ...props.pictureSettings, brightness: Number(e.target.value) })}
                />
                <span className="tnum">{Math.round(props.pictureSettings.brightness * 100)}%</span>
              </label>
              <label className="pch-slider-row">
                <span>Contrast</span>
                <input
                  type="range"
                  min={0.6}
                  max={1.5}
                  step={0.05}
                  value={props.pictureSettings.contrast}
                  onChange={(e) => props.onChangePictureSettings({ ...props.pictureSettings, contrast: Number(e.target.value) })}
                />
                <span className="tnum">{Math.round(props.pictureSettings.contrast * 100)}%</span>
              </label>
              <label className="pch-slider-row">
                <span>Saturation</span>
                <input
                  type="range"
                  min={0}
                  max={1.6}
                  step={0.05}
                  value={props.pictureSettings.saturation}
                  onChange={(e) => props.onChangePictureSettings({ ...props.pictureSettings, saturation: Number(e.target.value) })}
                />
                <span className="tnum">{Math.round(props.pictureSettings.saturation * 100)}%</span>
              </label>
              <div className="pch-row-wrap">
                {pictureLooks.map(([label, brightness, contrast, saturation]) => {
                  const active = props.pictureSettings.brightness === brightness &&
                    props.pictureSettings.contrast === contrast && props.pictureSettings.saturation === saturation
                  return (
                    <button key={label} type="button" className={`pch-pill-btn${active ? ' is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => props.onChangePictureSettings({ brightness, contrast, saturation })}>
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* M-02: Audio, 5-Band EQ & Lip-Sync */}
        {activeCategory === 'audio' && (
          <div className="pch-section-stack pch-audio" data-testid="pch-sub-audio">
            {props.audioTracks.length > 0 && (
              <>
                <div className="pch-group-label">Audio Tracks</div>
                <div className="pch-cat-list">
                  {props.audioTracks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`pch-opt-btn ${props.activeAudioTrackId === t.id ? 'is-active' : ''}`}
                      aria-pressed={props.activeAudioTrackId === t.id}
                      onClick={() => props.onSelectAudioTrack(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {props.isAudioEnhancerEnabled ? (
              <>
                <div className="pch-group-label">5-Band Graphic Equaliser: {EQ_PRESET_LABELS[props.eqPreset]}</div>
                <p className="pch-note" role="status">{audioApplicationLabel}. This reports graph application only, not audible output.</p>
                <p className="pch-note">Requested band gains (illustrative, not measured)</p>
                <div className="pch-card-box pch-eq-console">
                  <svg className="pch-eq-svg" data-testid="pch-eq-curve" viewBox="0 0 344 76" aria-hidden="true">
                    <defs>
                      <linearGradient id="pchEqFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <line x1="26" y1="12" x2="334" y2="12" stroke="rgba(255,255,255,0.08)" />
                    <line x1="26" y1="38" x2="334" y2="38" stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
                    <line x1="26" y1="64" x2="334" y2="64" stroke="rgba(255,255,255,0.08)" />
                    <text x="4" y="15" fill="rgba(255,255,255,0.45)" fontSize="8" fontFamily="monospace">+12</text>
                    <text x="8" y="41" fill="rgba(255,255,255,0.55)" fontSize="8" fontFamily="monospace">0</text>
                    <text x="4" y="67" fill="rgba(255,255,255,0.45)" fontSize="8" fontFamily="monospace">-12</text>
                    <polygon fill="url(#pchEqFill)" points={eqAreaPoints} />
                    <polyline fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" points={eqSvgPoints} />
                    {eqCoords.map((pt, i) => (
                      <circle key={EQ_BAND_KEYS[i]} cx={pt.x} cy={pt.y} r="4" fill="var(--accent)" stroke="#ffffff" strokeWidth="1.5" />
                    ))}
                  </svg>
                  <div className="pch-eq-faders">
                    {EQ_BAND_KEYS.map((key) => {
                      const band = EQ_BANDS[key]
                      const val = props.eqBands[key]
                      return (
                        <label key={key} className="pch-eq-col">
                          <span className="tnum">{val > 0 ? `+${val}` : val}</span>
                          <input
                            type="range"
                            min={-12}
                            max={12}
                            step={1}
                            value={val}
                            aria-label={`${band.label} band gain`}
                            onChange={(e) => props.onChangeEqBand(key, Number(e.target.value))}
                          />
                          <span className="tnum">{band.label}</span>
                        </label>
                      )
                    })}
                  </div>
                  <div className="pch-grid-4">
                    {EQ_PRESETS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`pch-pill-btn ${props.eqPreset === p ? 'is-active' : ''}`}
                        aria-pressed={props.eqPreset === p}
                        onClick={() => props.onSelectEqPreset(p)}
                      >
                        {p === 'bass_boost' ? 'Bass' : EQ_PRESET_LABELS[p]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pch-grid-2">
                  <button type="button" className={`pch-opt-btn ${props.dialogueBoost ? 'is-active' : ''}`} aria-pressed={props.dialogueBoost} onClick={props.onToggleDialogueBoost}>Dialogue Boost: {props.dialogueBoost ? audioApplicationLabel : 'Off'}</button>
                  <button type="button" className={`pch-opt-btn ${props.nightMode ? 'is-active' : ''}`} aria-pressed={props.nightMode} onClick={props.onToggleNightMode}>Night Mode: {props.nightMode ? audioApplicationLabel : 'Off'}</button>
                  <button type="button" className={`pch-opt-btn ${props.autoLoudness ? 'is-active' : ''}`} aria-pressed={props.autoLoudness} onClick={props.onToggleAutoLoudness}>Dynamic-range compression: {props.autoLoudness ? audioApplicationLabel : 'Off'}</button>
                  <button
                    type="button"
                    className={`pch-opt-btn tnum ${props.volumeBoost > 1 ? 'is-active' : ''}`}
                    onClick={() => props.onChangeVolumeBoost(props.volumeBoost >= 2 ? 1.0 : props.volumeBoost >= 1.5 ? 2.0 : 1.5)}
                  >
                    Boost: {Math.round(props.volumeBoost * 100)}%
                  </button>
                </div>

                <div className="pch-card-box">
                  <label className="pch-slider-row">
                    <span>Lip-Sync Delay</span>
                    <input
                      type="range"
                      min={0}
                      max={1000}
                      step={25}
                      value={props.audioDelayMs}
                      onChange={(e) => props.onChangeAudioDelayMs(Number(e.target.value))}
                    />
                    <span className="tnum">+{props.audioDelayMs} ms</span>
                  </label>
                  {props.audioDelayCapability && <p className="pch-note" role="status">{props.audioDelayCapability}</p>}
                </div>
              </>
            ) : (
              <div className="pch-note">Audio Enhancer DSP is currently disabled in Settings &gt; Feature Flags.</div>
            )}
          </div>
        )}

        {/* M-03: Subtitles & Live Style Studio */}
        {activeCategory === 'subtitles' && (
          <div className="pch-section-stack" data-testid="pch-sub-subtitles">
            {props.subtitleTracks.length > 0 ? (
              <>
                <div className="pch-group-label">Available tracks</div>
                <div className="pch-grid-2" role="group" aria-label="Caption track selection">
                  <button type="button"
                    aria-pressed={props.activeSubtitleTrackId < 0 && !props.externalSubtitle}
                    className={`pch-opt-btn ${props.activeSubtitleTrackId < 0 && !props.externalSubtitle ? 'is-active' : ''}`}
                    onClick={() => props.onSelectSubtitleTrack(-1)}>Off</button>
                  {props.subtitleTracks.map((st) => (
                    <button key={st.id} type="button"
                      aria-pressed={props.activeSubtitleTrackId === st.id && !props.externalSubtitle}
                      className={`pch-opt-btn ${props.activeSubtitleTrackId === st.id && !props.externalSubtitle ? 'is-active' : ''}`}
                      onClick={() => props.onSelectSubtitleTrack(st.id)}>{st.label}</button>
                  ))}
                </div>
              </>
            ) : !props.externalSubtitle && (
              <div className="pch-row-wrap">
                <button type="button" aria-pressed={props.subtitlesFallbackOn}
                  className={`pch-opt-btn ${props.subtitlesFallbackOn ? 'is-active' : ''}`} onClick={props.onToggleFallbackSubtitles}>
                  {props.hasRealStream ? 'Automatic captions' : 'Captions'}: {props.subtitlesFallbackOn ? 'On' : 'Off'}
                </button>
              </div>
            )}
            <div className="pch-group-label">External captions</div>
            {props.externalSubtitle && (
              <div className="pch-card-box pch-row-wrap" role="group" aria-label="Loaded external captions">
                <p className="pch-note" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
                  {props.externalSubtitle.fileName ? 'Loaded file: ' : 'Selected caption: '}
                  <strong>{props.externalSubtitle.fileName ?? props.externalSubtitle.label}</strong>
                </p>
                {props.onRemoveExternalSubtitle && (
                  <button type="button" className="pch-pill-btn" onClick={() => {
                    if (props.onRemoveExternalSubtitle?.()) loadCaptionRef.current?.focus()
                  }}>{props.externalSubtitle.fileName ? 'Remove loaded file' : 'Remove external caption'}</button>
                )}
              </div>
            )}
            <div className="pch-grid-2">
              <button type="button" className="pch-opt-btn" onClick={props.onOpenSubtitleSearch}>OpenSubtitles Search</button>
              <button ref={loadCaptionRef} type="button" className="pch-opt-btn" onClick={props.onLoadExternalSubtitle}>Load .srt / .vtt File</button>
            </div>

            <div className="pch-group-label">Subtitle Timing Sync</div>
            <div className="pch-row-between pch-card-box">
              <button type="button" className="pch-pill-btn tnum" disabled={!props.canSyncSubtitleTiming} onClick={() => props.onNudgeSubtitleSync(-0.25)}>-250ms</button>
              <strong className="tnum">{props.subtitleSyncOffset >= 0 ? `+${props.subtitleSyncOffset.toFixed(2)}s` : `${props.subtitleSyncOffset.toFixed(2)}s`}</strong>
              <button type="button" className="pch-pill-btn tnum" disabled={!props.canSyncSubtitleTiming} onClick={() => props.onNudgeSubtitleSync(0.25)}>+250ms</button>
            </div>

            {!props.canSyncSubtitleTiming && <p className="pch-note">Load a .srt or .vtt file to adjust timing. Stream timing is not adjustable here.</p>}
            <div className="pch-group-label">Live Subtitle Appearance Studio</div>
            <div className="pch-card-box">
              <p className="pch-note">Illustrative subtitle preview</p>
              <div className="pch-sub-preview-stage" data-placement={props.canSyncSubtitleTiming ? props.subtitlePlacement ?? 'auto' : 'auto'}>
                <span className="pch-sub-preview-cue" style={subtitleSample} data-testid="pch-subtitle-sample">
                  Check the northern berth manifest before tide turns.
                </span>
              </div>
              <div className="pch-row-wrap" role="group" aria-label="Subtitle position">
                {(['auto','raised'] as const).map(value=>(
                  <button key={value} type="button" className="pch-pill-btn"
                    aria-pressed={(props.subtitlePlacement ?? 'auto')===value}
                    disabled={!props.canSyncSubtitleTiming || !props.onChangeSubtitlePlacement}
                    onClick={() => props.onChangeSubtitlePlacement?.(value)}>
                    {value==='auto'?'Automatic':'Raised'}
                  </button>
                ))}
              </div>
              {props.canSyncSubtitleTiming ? <p className="pch-note">Automatic keeps loaded captions above the lower screen edge. Raised moves them further up.</p> : <p className="pch-note">Position is adjustable for loaded subtitle files only.</p>}
              <label className="pch-slider-row">
                <span>Font Size</span>
                <input
                  type="range"
                  data-native-range-keys="true"
                  min={75}
                  max={175}
                  step={5}
                  value={props.subStyles.fontSizePercent}
                  onChange={(e) => props.onChangeSubStyles({ ...props.subStyles, fontSizePercent: Number(e.target.value) })}
                />
                <span className="tnum">{props.subStyles.fontSizePercent}%</span>
              </label>
              {subtitleMode==='boxed'&&<p className="pch-note">The box contrasts with the selected text color.</p>}
              <label className="pch-slider-row">
                <span>{subtitleMode === 'boxed' ? 'Subtitle Backdrop' : 'Backdrop (Boxed style only)'}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  disabled={subtitleMode !== 'boxed' || props.subtitleAppearanceAvailable === false}
                  value={props.subStyles.backgroundOpacity}
                  onChange={(e) => props.onChangeSubtitleAppearance ? props.onChangeSubtitleAppearance({backgroundOpacity:Number(e.target.value)}) : props.onChangeSubStyles({ ...props.subStyles, backgroundOpacity: Number(e.target.value) })}
                />
                <span className="tnum">{subtitleMode === 'boxed' ? `${Math.round(props.subStyles.backgroundOpacity * 100)}%` : 'Not applied'}</span>
              </label>
              <div className="pch-row-between">
                <div className="pch-row-wrap">
                  {SUB_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`pch-color-dot ${props.subStyles.color === hex ? 'is-active' : ''}`}
                      style={{ background: hex }}
                      aria-label={`Subtitle color ${hex}`}
                      aria-pressed={props.subStyles.color === hex}
                      disabled={props.subtitleAppearanceAvailable === false}
                      onClick={() => props.onChangeSubtitleAppearance ? props.onChangeSubtitleAppearance({color:hex}) : props.onChangeSubStyles({ ...props.subStyles, color: hex })}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className={`pch-pill-btn ${props.subStyles.outline ? 'is-active' : ''}`}
                  aria-pressed={props.subStyles.outline}
                  onClick={() => props.onChangeSubStyles({ ...props.subStyles, outline: !props.subStyles.outline })}
                >
                  Subtitle edge: {props.subStyles.outline ? 'On' : 'Off'}
                </button>
              </div>
              {props.subtitleAppearanceLegacyNotice && <p className="pch-note" role="note">{props.subtitleAppearanceLegacyNotice}</p>}
              {props.subtitleAppearanceError && <div className="pch-note">
                <p role="alert">{props.subtitleAppearanceError}</p>
                <button type="button" className="pch-pill-btn" onClick={props.onRetrySubtitleAppearance}>Reload subtitle appearance</button>
              </div>}
            </div>
          </div>
        )}

        {/* M-04: Playback, Chapters, A-B & Sleep */}
        {activeCategory === 'playback' && (
          <div className="pch-section-stack" data-testid="pch-sub-playback">
            <div className="pch-group-label">Playback Speed</div>
            {props.playbackRate===null && <p role="status" className="muted">Playback speed has not been confirmed for this video.</p>}
            <div className="pch-grid-3">
              {[0.5, 0.75, 1.0, 1.25, 1.5, 2.0].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className={`pch-opt-btn tnum ${props.playbackRate === rate ? 'is-active' : ''}`}
                  aria-pressed={props.playbackRate===rate}
                  onClick={() => props.onSelectPlaybackRate(rate)}
                >
                  {rate}x
                </button>
              ))}
            </div>

            {props.canSeek && <>
              <div className="pch-group-label">A-B Repeat Loop</div>
              <div className="pch-card-box">
                <div className="pch-grid-3">
                  <button type="button" className={`pch-opt-btn ${props.abLoop.a !== null ? 'is-active' : ''}`} onClick={props.onSetLoopA}>
                    {props.abLoop.a !== null ? `A: ${timecode(props.abLoop.a)}` : 'Set A'}
                  </button>
                  <button type="button" className={`pch-opt-btn ${props.abLoop.b !== null ? 'is-active' : ''}`} onClick={props.onSetLoopB}>
                    {props.abLoop.b !== null ? `B: ${timecode(props.abLoop.b)}` : 'Set B'}
                  </button>
                  <button type="button" className="pch-opt-btn" onClick={props.onClearLoop}>Clear</button>
                </div>
              </div>
            </>}

            <div className="pch-group-label">Sleep Timer</div>
            <div className="pch-grid-3">
              {[null, 15, 30, 45, 60].map((m) => {
                const selected = m === null ? props.sleepRemainingMinutes === null : props.sleepPresetMinutes === m
                return (
                  <button
                    key={String(m)}
                    type="button"
                    className={`pch-opt-btn tnum ${selected ? 'is-active' : ''}`}
                    aria-pressed={selected}
                    onClick={() => props.onSelectSleepTimer(m)}
                  >
                    {m === null ? 'Off' : `${m}m`}
                  </button>
                )
              })}
              {props.isLive && props.hasRealStream && (
                <button
                  type="button"
                  className={`pch-opt-btn ${props.programmeSleep?.selected ? 'is-active' : ''}`}
                  aria-pressed={props.programmeSleep?.selected ?? false}
                  aria-label={props.programmeSleep ? `End of show (${props.programmeSleep.title})` : 'End of show'}
                  disabled={!props.programmeSleep}
                  onClick={props.programmeSleep?.onSelect}
                >
                  End of show
                </button>
              )}
            </div>
            {props.isLive && props.hasRealStream && (
              <p className="pch-note">
                {props.programmeSleep
                  ? `${props.programmeSleep.title} · Scheduled end ${props.programmeSleep.endLabel}`
                  : 'Available while watching live with a confirmed programme end time.'}
              </p>
            )}

            {props.chapters.length > 0 && (
              <>
                <div className="pch-group-label">Chapters ({props.chapters.length})</div>
                {!props.canSeek && <p className="pch-note" role="status">Chapter times are available, but this stream does not currently support seeking.</p>}
                <div className="pch-cat-list">
                  {props.chapters.map((ch) => (
                    <button key={ch.id} type="button" className="pch-cat-btn" disabled={!props.canSeek} onClick={() => props.onSeekTo(ch.startSec)}>
                      <span>{ch.title}</span>
                      <span className="tnum">{timecode(ch.startSec)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* M-05: Live TV, Timeshift & Catch-Up */}
        {activeCategory === 'livetv' && (
          <div className="pch-section-stack" data-testid="pch-sub-livetv">
            <div className="pch-card-box">
              <div className="pch-row-between">
                <span>{livePositionKnown ? 'Broadcast position' : 'Channel status'}</span>
                <span className={delayed ? 'badge-delay tnum' : atLiveEdge ? 'badge-live' : 'pch-pill-neutral'}>
                  {liveStatusText}
                </span>
              </div>
            </div>
            <div className="pch-grid-2">
              <button type="button" className="pch-opt-btn" onClick={props.onJumpToLive} disabled={!livePositionKnown}>Jump to Live (Shift+L)</button>
              <button type="button" className="pch-opt-btn" onClick={props.onRecallPreviousChannel} disabled={!props.isLive}>Previous Channel (Q)</button>
              <button type="button" className="pch-opt-btn" onClick={props.onOpenBroadcastHub} disabled={!props.isLive}>Broadcast Hub (I)</button>
              <button type="button" className="pch-opt-btn" onClick={props.onOpenMiniGuide} disabled={!props.isLive}>Full Mini Guide (G)</button>
            </div>
          </div>
        )}

        {/* M-06: DVR Recording & Schedule */}
        {activeCategory === 'recording' && (
          <div className="pch-section-stack" data-testid="pch-sub-recording">
            <div className="pch-card-box pch-row-between">
              <span>DVR Recording State</span>
              <span className={props.isRecording ? 'badge-rec' : 'pch-pill-neutral'}>{props.isRecording ? 'REC Active' : 'Idle'}</span>
            </div>
            {props.onToggleRecord ? (
              <button type="button" className={`pch-opt-btn ${props.isRecording ? 'is-active' : ''}`} onClick={props.onToggleRecord}>
                {props.isRecording ? 'Stop Recording' : 'Start Recording Now'}
              </button>
            ) : (
              <div className="pch-note">DVR recording needs the desktop app, available DVR storage and a supported live channel.</div>
            )}
          </div>
        )}

        {/* M-07: Stream Sources & Ping Test */}
        {activeCategory === 'sources' && (
          <div className="pch-section-stack" data-testid="pch-sub-sources">
            <div className="pch-note">
              Inspect alternative stream providers and run SSRF-guarded connection checks without interrupting playback.
            </div>
            <button type="button" className="pch-opt-btn is-active" onClick={props.onOpenServersDrawer}>
              Open Stream Servers &amp; Ping Tester ({props.streamOptions.length})
            </button>
          </div>
        )}

        {/* M-08: Display, PiP & Overlay Prefs */}
        {activeCategory === 'display' && (
          <div className="pch-section-stack" data-testid="pch-sub-display">
            <div className="pch-grid-2">
              <button type="button" className={`pch-opt-btn ${props.cinemaMode ? 'is-active' : ''}`} onClick={props.onToggleCinemaMode}>
                Cinema Mode (Shift+H)
              </button>
              <button type="button" className={`pch-opt-btn ${props.fullscreen ? 'is-active' : ''}`} onClick={props.onToggleFullscreen}>
                {props.fullscreen ? 'Exit Fullscreen' : 'Fullscreen (F)'}
              </button>
              <button type="button" className="pch-opt-btn" onClick={props.onTogglePip}>Picture-in-Picture</button>
              {props.isLiveMosaicEnabled && props.isLive && (
                <button type="button" className="pch-opt-btn" onClick={props.onToggleMosaic}>Multiview 2x2 (V)</button>
              )}
            </div>
          </div>
        )}

        {/* M-09: Audio Routing & Video Casting */}
        {activeCategory === 'devices' && (
          <div className="pch-section-stack material-surface" data-material-surface="device" data-testid="pch-sub-devices">
            <div className="pch-group-label">Audio Output Routing</div>
            <div className="pch-card-box">
              <div className="pch-row-between">
                <span>Operating-system audio</span>
                <span className="pch-pill-neutral">Route unknown</span>
              </div>
              <div className="pch-note" style={{ marginTop: 6 }}>
                The operating system selects the output device. Kinora cannot read the active endpoint in this player.
              </div>
            </div>

            <div className="pch-group-label">Video Casting</div>
            {props.isDlnaCastingEnabled && props.canDiscoverCastTargets ? (
              <button type="button" className="pch-opt-btn is-active" onClick={props.onOpenCast}>
                Open Video Cast Targets
              </button>
            ) : (
              <div className="pch-note">{props.isDlnaCastingEnabled
                ? 'Receiver discovery is unavailable in this browser. Open the desktop app to look for receivers.'
                : 'Casting to TVs is off. Enable it in Settings > Feature Flags.'}</div>
            )}
          </div>
        )}

        {/* M-10: Advanced Tools, Snapshot & SyncPlay */}
        {activeCategory === 'tools' && (
          <div className="pch-section-stack" data-testid="pch-sub-tools">
            <div className="pch-grid-2">
              <button type="button" className="pch-opt-btn" onClick={props.onTakeSnapshot}>Snapshot (Alt+S)</button>
              <button type="button" className="pch-opt-btn" onClick={props.onOpenDiagnostics}>Diagnostics (D)</button>
              {props.canSeek && <>
                <button type="button" className="pch-opt-btn" onClick={() => props.onFrameStep(-1)}>Step -1 Frame (,)</button>
                <button type="button" className="pch-opt-btn" onClick={() => props.onFrameStep(1)}>Step +1 Frame (.)</button>
              </>}
              <button type="button" className={`pch-opt-btn ${props.statsHudOpen ? 'is-active' : ''}`} aria-pressed={props.statsHudOpen} onClick={props.onToggleStatsHud}>
                Telemetry HUD (Shift+D)
              </button>
              {props.isSyncPlayEnabled && (
                <button type="button" className="pch-opt-btn" onClick={props.onOpenSyncPlay}>SyncPlay Party</button>
              )}
            </div>
          </div>
        )}

        {/* M-11: Accessibility & Conflict-Free Keys */}
        {activeCategory === 'a11y' && (
          <div className="pch-section-stack" data-testid="pch-sub-a11y">
            <div className="pch-group-label">Conflict-Free Player Shortcuts</div>
            <div className="pch-card-box pch-key-list">
              <div className="pch-row-between"><span>Cinema Mode (0% chrome)</span><kbd>Shift+H</kbd></div>
              <div className="pch-row-between"><span>Jump to Live Edge</span><kbd>Shift+L</kbd></div>
              <div className="pch-row-between"><span>Frame Snapshot</span><kbd>Alt+S</kbd></div>
              <div className="pch-row-between"><span>Stream Servers</span><kbd>S</kbd></div>
              <div className="pch-row-between"><span>Quick Channel Drawer</span><kbd>Shift+C / Z / L</kbd></div>
              <div className="pch-row-between"><span>Toggle Subtitles</span><kbd>C</kbd></div>
              <div className="pch-row-between"><span>Broadcast Hub / Mini Guide</span><kbd>I / G</kbd></div>
              <div className="pch-row-between"><span>Unwind Active Layer</span><kbd>Esc</kbd></div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
