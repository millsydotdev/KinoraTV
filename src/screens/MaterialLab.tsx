import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { PageHeader } from '../components/PageHeader'
import { Button, Card, Checkbox, DropdownSelect, Input, Modal, RadioGroup, SliderControl, SwitchControl, Tabs, Tooltip } from '../components/design-system'
import { ContextMenu, type ContextMenuItem } from '../components/design-system/ContextMenu'
import { PosterCard } from '../components/Tiles'
import { PlayerControlHub, type PlayerControlHubProps } from '../components/PlayerControlHub'
import { DEFAULT_AB_LOOP, DEFAULT_PICTURE_SETTINGS } from '../lib/videoGeometry'
import { DEFAULT_SUBTITLE_STYLES } from '../lib/subtitles'
import type { ControlHubCategoryId } from '../lib/playerOverlayController'
import { MATERIAL_PRESETS, classicMaterial, defaultSpatialMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial, sanitizeMaterial, type MaterialConfig, type MaterialPreset, type MaterialProperty } from '../lib/material'
import { defaultGeometry, resolveGeometry } from '../lib/geometry'
import { defaultTypography, resolveTypography } from '../lib/typography'
import { useStore } from '../state/store'
import harbourLightsArtwork from './material-lab-assets/harbour-lights.jpg'
import { resolveMotion } from '../lib/motion'
import labMotion from '../components/prism-controls/assets/lab-motion-owned.webm?url'
import './MaterialLab.css'

const environments = [
  ['graphite', 'Graphite'],
  ['mineral', 'Mineral'],
  ['smoked', 'Smoked'],
  ['warm', 'Warm cinema'],
  ['cool', 'Cool cinema'],
  ['light', 'Light'],
  ['oled', 'OLED'],
  ['detail', 'Artwork detail'],
  ['texture', 'Fine texture'],
  ['highlights', 'Bright highlights'],
  ['gradient', 'Dark gradient'],
  ['artwork', 'Owned artwork'],
  ['amber-room', 'Warm glass room'],
  ['blue-hour-room', 'Blue hour glass room'],
  ['video', 'Moving video (silent local sample)'],
  ['overlap', 'Overlapping glass layers'],
] as const
type LabEnvironment = (typeof environments)[number][0]
type LabPreset = MaterialPreset | 'classic'
type LabComponentTab = 'surfaces' | 'controls' | 'media'

const opticalControls: { key: MaterialProperty; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'opacity', label: 'Fill opacity', min: 35, max: 100, step: 1, unit: '%' },
  { key: 'blur', label: 'Backdrop blur', min: 0, max: 32, step: 1, unit: 'px' },
  { key: 'saturation', label: 'Backdrop saturation', min: 75, max: 130, step: 1, unit: '%' },
  { key: 'tint', label: 'Tint', min: 0, max: 50, step: 1, unit: '%' },
  { key: 'edge', label: 'Edge light', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'highlight', label: 'Highlight', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'reflection', label: 'Reflection cue', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'shadow', label: 'Shadow', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'elevation', label: 'Elevation', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'ambient', label: 'Ambient light', min: 0, max: 100, step: 1, unit: '%' },
]
const previewLayers = ['fill', 'backdrop', 'edge', 'highlight', 'reflection', 'shadow'] as const
type PreviewLayer = (typeof previewLayers)[number]
const labOpticalControls = [
  ['thickness', 'Surface thickness', 1, 6, 1, 'px'],
  ['curvature', 'Edge curvature', 8, 32, 1, 'px'],
  ['lightAngle', 'Directional light', 0, 345, 15, '°'],
  ['shadowSoftness', 'Shadow softness', 16, 48, 1, 'px'],
] as const
type LabOpticalControl = (typeof labOpticalControls)[number][0]
type LabOptics = Record<LabOpticalControl, number>
type PreviewLayers = Record<PreviewLayer, boolean>

export interface MaterialLabScenario {
  format: 'kinora-material-lab'
  version: 1
  material: MaterialConfig
  environment: LabEnvironment
  motion: boolean
  selectedPreset: MaterialPreset
  showConstraints: boolean
  layers: PreviewLayers
  labOptics: LabOptics
  artTone: 'accent' | 'ok' | 'warn' | 'bad'
  componentLevel: number
  componentEnabled: boolean
  componentMode: 'spatial' | 'solid'
  componentPopover: 'popover' | 'menu' | 'dialog'
  componentTab: LabComponentTab
}

const labPresets: { id: LabPreset; label: string }[] = [
  ...(Object.keys(MATERIAL_PRESETS) as MaterialPreset[])
    .filter((preset) => preset !== 'spatial' && preset !== 'liquid')
    .map((preset) => ({ id: preset, label: MATERIAL_PRESETS[preset].label })),
  { id: 'classic', label: 'Classic (solid)' },
]

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const isOneOf = <T extends string>(value: unknown, values: readonly T[]): value is T => typeof value === 'string' && values.includes(value as T)

export function parseMaterialLabImport(value: unknown): { kind: 'config'; config: MaterialConfig } | { kind: 'scenario'; state: MaterialLabScenario } | null {
  if (!isRecord(value)) return null
  if (Object.hasOwn(value, 'format') && value.format !== 'kinora-material-lab') return null
  const rawMaterial = value.format === 'kinora-material-lab' ? value.material : value
  if (!isRecord(rawMaterial) || !isOneOf(rawMaterial.preset, Object.keys(MATERIAL_PRESETS) as MaterialPreset[]) || !isRecord(rawMaterial.values)) return null
  const config = sanitizeMaterial(rawMaterial)
  if (value.format !== 'kinora-material-lab') return { kind: 'config', config }

  const layerValues = value.layers
  const opticalValues = value.labOptics
  const validLayers = isRecord(layerValues) && previewLayers.every((key) => typeof layerValues[key] === 'boolean')
  const validOptics = isRecord(opticalValues) && labOpticalControls.every(([key, , min, max]) => typeof opticalValues[key] === 'number' && Number.isFinite(opticalValues[key]) && opticalValues[key] >= min && opticalValues[key] <= max)
  if (
    value.version !== 1 ||
    !isOneOf(value.environment, environments.map(([id]) => id)) ||
    typeof value.motion !== 'boolean' ||
    !isOneOf(value.selectedPreset, Object.keys(MATERIAL_PRESETS) as MaterialPreset[]) ||
    typeof value.showConstraints !== 'boolean' ||
    !validLayers ||
    !validOptics ||
    !isOneOf(value.artTone, ['accent', 'ok', 'warn', 'bad'] as const) ||
    typeof value.componentLevel !== 'number' || !Number.isFinite(value.componentLevel) || value.componentLevel < 0 || value.componentLevel > 100 ||
    typeof value.componentEnabled !== 'boolean' ||
    !isOneOf(value.componentMode, ['spatial', 'solid'] as const) ||
    !isOneOf(value.componentPopover, ['popover', 'menu', 'dialog'] as const) ||
    !isOneOf(value.componentTab, ['surfaces', 'controls', 'media'] as const)
  ) return null

  return {
    kind: 'scenario',
    state: {
      format: 'kinora-material-lab', version: 1, material: config,
      environment: value.environment, motion: value.motion, selectedPreset: value.selectedPreset,
      showConstraints: value.showConstraints, layers: layerValues as PreviewLayers,
      labOptics: opticalValues as LabOptics, artTone: value.artTone,
      componentLevel: value.componentLevel, componentEnabled: value.componentEnabled,
      componentMode: value.componentMode, componentPopover: value.componentPopover,
      componentTab: value.componentTab,
    },
  }
}

function previewConfig(preset: MaterialPreset, config: MaterialConfig): MaterialConfig {
  return { ...config, preset, values: { ...materialPresetValues(preset), tier: config.values.tier }, surfaces: {} }
}

const compositionExamples = [
  { id: 'compact', label: 'Compact geometry', geometryPreset: 'compact', typography: { ...defaultTypography, density: 'compact' } },
  {
    id: 'reading', label: 'Larger reading text', geometryPreset: 'soft',
    typography: { ...defaultTypography, textScale: 150, headingScale: 125, supportingScale: 150, lineHeight: 1.65 },
  },
] as const

function CompositionExamples() {
  return (
    <section className="material-lab-composition" aria-labelledby="material-lab-composition-title">
      <h2 className="type-section-title" id="material-lab-composition-title">Reading and layout comparison</h2>
      <p className="muted">The same card at two local type and geometry settings. Nothing is applied to your profile.</p>
      <div className="material-lab-composition-grid">
        {compositionExamples.map((example) => {
          const type = resolveTypography(example.typography, 'standard')
          const shape = resolveGeometry({ ...defaultGeometry, preset: example.geometryPreset })
          return (
            <Card key={example.id} variant="surface" className="material-lab-composition-card" data-layout-example={example.id}
              style={{ ...type.tokens, ...shape.tokens } as CSSProperties}>
              <div className="material-lab-composition-content">
                <p className="type-metadata muted">{example.label}</p>
                <h3 className="type-panel-title">Harbour Lights: a restoration diary</h3>
                <p className="type-supporting">A short film about rebuilding a coastal cinema, one salvaged seat and reel at a time.</p>
                <details>
                  <summary className="type-control">Show composition values</summary>
                  <p className="type-metadata muted">Supporting text {type.config.supportingScale}%; panel radius {shape.derived.floatingPanel}.</p>
                </details>
              </div>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

/** Decorative, local silent video; true decoder events drive the status. */
function LabVideoBackdrop({ running }: { running: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<'paused' | 'starting' | 'playing' | 'unavailable'>('paused')
  useEffect(() => {
    const player = video.current
    if (!player) return
    let current = true
    if (player.error) setState('unavailable')
    else if (!running) {
      player.pause()
      setState(previous => previous === 'unavailable' ? previous : 'paused')
    } else {
      setState('starting')
      void player.play().catch(() => {
        if (current) {
          player.pause()
          setState('unavailable')
        }
      })
    }
    return () => { current = false; player.pause() }
  }, [running])
  return <>
    <div className="material-lab-backdrop" aria-hidden="true">
      <video ref={video} className="material-lab-video" data-video-state={state}
        src={labMotion} poster="/art/low-orbit.jpg" muted loop playsInline preload="metadata"
        onPlaying={() => { if (running) setState('playing'); else video.current?.pause() }}
        onPause={() => setState(previous => previous === 'unavailable' ? previous : 'paused')}
        onWaiting={() => { if (running) setState(previous => previous === 'unavailable' ? previous : 'starting') }}
        onError={() => { video.current?.pause(); setState('unavailable') }} />
    </div>
    <p className="material-lab-video-status" role="status">
      {state === 'unavailable' ? 'Local video unavailable; showing still artwork.' :
        !running || state === 'paused' ? 'Silent local video paused.' :
        state === 'playing' ? 'Playing silent local video.' : 'Starting silent local video…'}
    </p>
  </>
}

export function MaterialLab() {
  const { prefs, activeProfile } = useStore()
  const [config, setConfig] = useState<MaterialConfig>(() => structuredClone(defaultSpatialMaterial))
  const [environment, setEnvironment] = useState<LabEnvironment>('amber-room')
  const [motion, setMotion] = useState(true)
  const [systemReducedMotion, setSystemReducedMotion] = useState(() =>
    typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false))
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setSystemReducedMotion(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const reducedMotion = resolveMotion(prefs.motion, {
    reduceMotion: prefs.reduceMotion, animatedTransitions: prefs.animatedTransitions, systemReducedMotion,
  }).reduced
  const effectiveMotion = motion && !reducedMotion
  const [selectedPreset, setSelectedPreset] = useState<MaterialPreset>('spatial')
  const [filter, setFilter] = useState('')
  const [showConstraints, setShowConstraints] = useState(true)
  const [layers, setLayers] = useState<PreviewLayers>({ fill: true, backdrop: true, edge: true, highlight: true, reflection: true, shadow: true })
  const [labOptics, setLabOptics] = useState<LabOptics>({ thickness: 1, curvature: 16, lightAngle: 150, shadowSoftness: 35 })
  const [artTone, setArtTone] = useState<'accent' | 'ok' | 'warn' | 'bad'>('accent')
  const [systemEnvironment, setSystemEnvironment] = useState(() => readMaterialEnvironment(prefs.reduceTransparency))
  const [importMessage, setImportMessage] = useState('')
  const [componentLevel, setComponentLevel] = useState(64)
  const [componentEnabled, setComponentEnabled] = useState(true)
  const [componentMode, setComponentMode] = useState<'spatial' | 'solid'>('spatial')
  const [componentPopover, setComponentPopover] = useState<MaterialLabScenario['componentPopover']>('popover')
  const [componentTab, setComponentTab] = useState<LabComponentTab>('surfaces')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [playerCategory, setPlayerCategory] = useState<ControlHubCategoryId | null>(null)
  const scenarioId = `${environment}-${selectedPreset}-${config.values.tier}`
  const playerPreviewProps: PlayerControlHubProps = {
    activeCategory: playerCategory, onSelectCategory: setPlayerCategory, onClose: () => setPlayerCategory(null),
    isLive: false, hasRealStream: false, qualityLabel: 'Not connected', qualityLevels: [], activeQualityId: -1,
    onSelectQuality: () => {}, aspectRatio: 'auto', onSelectAspectRatio: () => {}, pictureSettings: DEFAULT_PICTURE_SETTINGS, onChangePictureSettings: () => {},
    isAudioEnhancerEnabled: false, audioTracks: [], activeAudioTrackId: -1, onSelectAudioTrack: () => {}, eqPreset: 'flat', onSelectEqPreset: () => {},
    eqBands: { eqBass: 0, eqLowMid: 0, eqMid: 0, eqPresence: 0, eqTreble: 0 }, onChangeEqBand: () => {}, dialogueBoost: false, onToggleDialogueBoost: () => {},
    nightMode: false, onToggleNightMode: () => {}, autoLoudness: false, onToggleAutoLoudness: () => {}, volumeBoost: 1, onChangeVolumeBoost: () => {}, audioDelayMs: 0, onChangeAudioDelayMs: () => {},
    subtitleTracks: [], activeSubtitleTrackId: -1, onSelectSubtitleTrack: () => {}, subtitlesFallbackOn: false, onToggleFallbackSubtitles: () => {}, subStyles: DEFAULT_SUBTITLE_STYLES, onChangeSubStyles: () => {}, subtitleSyncOffset: 0, onNudgeSubtitleSync: () => {}, onOpenSubtitleSearch: () => {}, onLoadExternalSubtitle: () => {},
    playbackRate: 1, onSelectPlaybackRate: () => {}, abLoop: DEFAULT_AB_LOOP, onSetLoopA: () => {}, onSetLoopB: () => {}, onClearLoop: () => {}, chapters: [], onSeekTo: () => {}, sleepPresetMinutes: null, sleepRemainingMinutes: null, onSelectSleepTimer: () => {},
    isTimeshiftDelayed: false, timeshiftOffsetSecs: 0, onJumpToLive: () => {}, onRecallPreviousChannel: () => {}, onOpenBroadcastHub: () => {}, onOpenMiniGuide: () => {}, isRecording: false,
    streamOptions: [], onOpenServersDrawer: () => {}, cinemaMode: false, onToggleCinemaMode: () => {}, fullscreen: false, onToggleFullscreen: () => {}, onTogglePip: () => {}, isLiveMosaicEnabled: false, onToggleMosaic: () => {}, isDlnaCastingEnabled: false, onOpenCast: () => {}, isSyncPlayEnabled: false, onOpenSyncPlay: () => {}, statsHudOpen: false, onToggleStatsHud: () => {}, onOpenDiagnostics: () => {}, onTakeSnapshot: () => {}, canSeek: false, onFrameStep: () => {},
  }
  useEffect(() => {
    const queries = ['(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)']
    const media = queries.map((query) => window.matchMedia?.(query)).filter((item): item is MediaQueryList => Boolean(item))
    const update = () => setSystemEnvironment(readMaterialEnvironment(prefs.reduceTransparency))
    media.forEach((item) => item.addEventListener?.('change', update))
    update()
    return () => media.forEach((item) => item.removeEventListener?.('change', update))
  }, [prefs.reduceTransparency])
  const componentResolved = useMemo(() => resolveMaterial(
    componentMode === 'solid' ? { ...config, values: { ...config.values, tier: 'solid' } } : config,
    systemEnvironment,
  ), [componentMode, config, systemEnvironment])
  const selectedComponentSurface = componentResolved.surfaces[componentPopover]
  const updateValue = (key: MaterialProperty, value: number) => setConfig((current) => ({ ...current, values: { ...current.values, [key]: value } }))
  const resetPreview = () => {
    setConfig(structuredClone(defaultSpatialMaterial))
    setEnvironment('amber-room')
    setMotion(true)
    setSelectedPreset('spatial')
    setFilter('')
    setShowConstraints(true)
    setImportMessage('')
    setLayers({ fill: true, backdrop: true, edge: true, highlight: true, reflection: true, shadow: true })
    setLabOptics({ thickness: 1, curvature: 16, lightAngle: 150, shadowSoftness: 35 })
    setArtTone('accent')
    setComponentLevel(64)
    setComponentEnabled(true)
    setComponentMode('spatial')
    setComponentPopover('popover')
    setComponentTab('surfaces')
    setDialogOpen(false)
    setContextMenu(null)
    setPlayerCategory(null)
  }
  const exportScenario = () => {
    const scenario: MaterialLabScenario = {
      format: 'kinora-material-lab', version: 1, material: config, environment, motion, selectedPreset,
      showConstraints, layers, labOptics, artTone, componentLevel, componentEnabled,
      componentMode, componentPopover, componentTab,
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'kinora-material-lab-scenario.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setImportMessage('Validated preview scenario exported.')
  }
  const importScenario = async (file?: File) => {
    if (!file) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      const imported = parseMaterialLabImport(parsed)
      if (!imported) throw new Error('Choose a Kinora material config or a supported Material Lab scenario.')
      setConfig(imported.kind === 'scenario' ? imported.state.material : imported.config)
      if (imported.kind === 'scenario') {
        const state = imported.state
        setEnvironment(state.environment)
        setMotion(state.motion)
        setSelectedPreset(state.selectedPreset)
        setShowConstraints(state.showConstraints)
        setLayers(state.layers)
        setLabOptics(state.labOptics)
        setArtTone(state.artTone)
        setComponentLevel(state.componentLevel)
        setComponentEnabled(state.componentEnabled)
        setComponentMode(state.componentMode)
        setComponentPopover(state.componentPopover)
        setComponentTab(state.componentTab)
      }
      setImportMessage(imported.kind === 'scenario' ? 'Scenario validated and restored in this preview.' : 'Material config validated and loaded in this preview.')
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : 'Scenario could not be read.')
    }
  }
  const renderSample = (id: string, preset: LabPreset, label: string, opticalCandidate = false, comparison = false) => {
    const candidate = preset === 'classic' ? structuredClone(classicMaterial) : previewConfig(preset, config)
    if (opticalCandidate) candidate.values = {
      ...candidate.values,
      edge: Math.min(1, candidate.values.edge + 0.12),
      highlight: Math.min(1, candidate.values.highlight + 0.18),
    }
    const result = resolveMaterial(candidate, systemEnvironment)
    const surface = result.surfaces.popover
    const isSelected = preset !== 'classic' && selectedPreset === preset
    return <Card key={id} className={`material-lab-sample${opticalCandidate ? ' is-optical-candidate' : ''}${!comparison && isSelected ? ' is-selected' : ''}`} style={{ ...result.tokens as CSSProperties, '--material-popover-depth-effective': String((labOptics.shadowSoftness - 16) / 32) } as CSSProperties} data-material-surface="popover" data-lab-preset={id} data-lab-variant={opticalCandidate ? 'candidate' : 'baseline'} data-lab-state={comparison ? 'resting' : undefined}>
      {opticalCandidate && <span className="material-lab-directional-light" aria-hidden="true" />}
      <div className="material-lab-sample-top"><span>{label}</span><span className="material-lab-index">{surface.role} · {surface.effective.tier}</span></div>
      <div className="material-lab-art" role="img" aria-label={`${artTone === 'accent' ? 'Theme accent' : artTone} shifted Harbour Lights demonstration artwork`}>
        <img src={harbourLightsArtwork} alt="" />
      </div>
      <div className="material-lab-caption material-surface" data-material-surface="mediaCard">
        <strong>Harbour Lights</strong><span>Fictional demonstration title</span>
      </div>
      <div className="material-lab-controls-row">
        {comparison || preset === 'classic' ? <Button variant="secondary" size="small" disabled>{opticalCandidate ? 'Candidate preview' : preset === 'classic' ? 'Solid baseline' : 'Baseline reference'}</Button> : <Button variant={isSelected ? 'primary' : 'secondary'} size="small" aria-pressed={isSelected} onClick={() => setSelectedPreset(preset)}>{isSelected ? 'Selected' : 'Select preset'}</Button>}
      </div>
    </Card>
  }

  return <div className="page material-lab-page">
    <PageHeader title="Material Lab" />
    <section className="material-lab-intro" aria-labelledby="material-lab-title">
      <div>
        <p className="material-lab-kicker">SPATIAL GLASS / COMPOSITION STUDY</p>
        <h2 id="material-lab-title">Compare the same surface in different light</h2>
        <p>Use the production material resolver and design-system components. Preview values stay local to this screen, do not alter saved appearance preferences, and respect this browser's accessibility and rendering limits.</p>
      </div>
      <Button variant="secondary" onClick={resetPreview}>Reset preview</Button>
    </section>

    <section className="material-lab-controls" aria-label="Material Lab controls">
      <Input label="Filter presets" placeholder="Search materials" value={filter} onChange={(event) => setFilter(event.target.value)} />
      <label className="material-lab-select">Test environment
        <select value={environment} onChange={(event) => setEnvironment(event.target.value as typeof environment)}>
          {environments.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="material-lab-select">Rendering tier
        <select value={config.values.tier} onChange={(event) => setConfig((current) => ({ ...current, values: { ...current.values, tier: event.target.value as MaterialConfig['values']['tier'] } }))}>
          <option value="full">Full</option><option value="balanced">Balanced</option><option value="lightweight">Lightweight</option><option value="solid">Solid</option>
        </select>
      </label>
      <Button variant={motion ? 'primary' : 'secondary'} aria-pressed={motion} onClick={() => setMotion((value) => !value)}>{motion ? 'Pause environment motion' : 'Resume environment motion'}</Button>
      {motion && reducedMotion && <p className="material-lab-motion-policy" role="status">Motion limited by application or system accessibility settings.</p>}
      <Button variant="secondary" onClick={exportScenario}>Export scenario</Button>
      <label className="material-lab-import">Import scenario<input type="file" accept="application/json,.json" onChange={(event) => void importScenario(event.currentTarget.files?.[0])} /></label>
      <label className="material-lab-select">Artwork color
        <select value={artTone} onChange={(event) => setArtTone(event.target.value as typeof artTone)}>
          <option value="accent">Theme accent</option><option value="ok">Success</option><option value="warn">Warning</option><option value="bad">Alert</option>
        </select>
      </label>
    </section>
    {importMessage && <p className="material-lab-message" role="status">{importMessage}</p>}

    <fieldset className="material-lab-optics">
      <legend>Lab-only optical geometry</legend>
      {labOpticalControls.map(([key, label, min, max, step, unit]) => <label key={key} className="material-lab-range">
        <span>{label}</span><input type="range" min={min} max={max} step={step} value={labOptics[key]} onChange={(event) => setLabOptics((current) => ({ ...current, [key]: Number(event.target.value) }))} />
        <output>{labOptics[key]}{unit}</output>
      </label>)}
    </fieldset>

    <fieldset className="material-lab-layers">
      <legend>Preview layers</legend>
      {previewLayers.map((layer) => <Checkbox key={layer} checked={layers[layer]} label={{ fill: 'Surface fill', backdrop: 'Backdrop sampling', edge: 'Edge definition', highlight: 'Highlight', reflection: 'Reflection cue', shadow: 'Contact shadow' }[layer]} onChange={(event) => setLayers((current) => ({ ...current, [layer]: event.target.checked }))} />)}
    </fieldset>

    <section className={`material-lab-environment is-${environment}${effectiveMotion ? ' is-moving' : ''}`} data-art-tone={artTone} data-lab-scenario={scenarioId} aria-label={`${environments.find(([id]) => id === environment)?.[1]} material environment`}>
      {environment === 'video' ? <LabVideoBackdrop running={effectiveMotion} /> : <div className="material-lab-backdrop" aria-hidden="true" />}
      <div className="material-lab-card-grid" style={{ '--material-border-width': `${labOptics.thickness}px`, '--lab-curvature': `${labOptics.curvature}px`, '--lab-light-angle': `${labOptics.lightAngle}deg` } as CSSProperties} {...Object.fromEntries(previewLayers.map((layer) => [`data-lab-layer-${layer}`, layers[layer] ? 'on' : 'off']))}>
        <div className="material-lab-compare-heading"><h3>Controlled Spatial Glass comparison</h3><p>Same role, artwork, title and geometry. The candidate adds edge and highlight strength through the production resolver plus a directional light cue.</p></div>
        {renderSample('spatial-baseline', 'spatial', 'Spatial Glass baseline', false, true)}
        {renderSample('spatial-optical-candidate', 'spatial', 'Spatial directional-light candidate', true, true)}
        {renderSample('liquid-baseline', 'liquid', 'Liquid Glass baseline', false, true)}
        {renderSample('liquid-candidate', 'liquid', 'Liquid Glass light candidate', true, true)}
        {labPresets.map(({ id, label }) => {
          if (!label.toLowerCase().includes(filter.trim().toLowerCase())) return null
          return renderSample(id, id, label)
        })}
        {!labPresets.some(({ label }) => label.toLowerCase().includes(filter.trim().toLowerCase())) && <p className="material-lab-empty">No presets match this filter.</p>}
        {environment === 'overlap' && <div className="material-lab-nested" aria-label="Nested material surfaces"><Card className="material-lab-nested-back material-surface" data-material-surface="sidebar"><span>Navigation surface</span><Card className="material-lab-nested-front material-surface" data-material-surface="popover">Popover above the navigation surface</Card></Card></div>}
      </div>
    </section>

    <div className="material-lab-lower-grid">
      <Card className="material-lab-inspector" header={<><h2>Requested and effective</h2><p>The production resolver applies roles, tier limits and accessibility fallbacks.</p></>}>
        <div className="material-lab-values">
          {opticalControls.map(({ key, label, min, max, step, unit }) => {
            const scale = key === 'opacity' || key === 'tint' || key === 'edge' || key === 'highlight' || key === 'reflection' || key === 'shadow' || key === 'elevation' || key === 'depth' || key === 'ambient' ? 100 : key === 'saturation' ? 100 : 1
            const requested = Math.round(config.values[key] * scale)
            const effective = Math.round(componentResolved.effective[key] * scale)
            return <label key={key} className="material-lab-range">
              <span>{label}</span><input type="range" min={min} max={max} step={step} value={requested} onChange={(event) => updateValue(key, Number(event.target.value) / scale)} />
              <output>{requested}{unit}{requested !== effective ? ` / ${effective}${unit} effective` : ''}</output>
            </label>
          })}
        </div>
        <p className="material-lab-capability">Requested tier: {config.values.tier}. Effective tier: {componentResolved.effective.tier}. Preview role: {selectedComponentSurface.role}. Renderer: {selectedComponentSurface.renderingCapabilities.backdropSampling ? 'CSS backdrop filter' : 'CSS surface without backdrop sampling'}.</p>
        <Checkbox checked={showConstraints} label="Show resolver constraints" onChange={(event) => setShowConstraints(event.target.checked)} />
        {showConstraints && selectedComponentSurface.constraints.length > 0 && <ul className="material-lab-constraints">{selectedComponentSurface.constraints.map((constraint) => <li key={constraint}>{constraint}</li>)}</ul>}
      </Card>
      <Card className="material-lab-component-sample" header={<><h2>Production components</h2><p>Real design-system controls over the same test environment.</p></>}>
        <div className="material-lab-component-surface material-surface" data-material-surface={componentPopover} style={{ ...componentResolved.tokens as CSSProperties, '--material-highlight-effective': componentEnabled ? String(componentLevel / 100) : '0' } as CSSProperties}>
          <Tabs
            items={[{ id: 'surfaces', label: 'Surfaces' }, { id: 'controls', label: 'Controls' }, { id: 'media', label: 'Media & player' }]}
            activeId={componentTab}
            onChange={(id) => setComponentTab(id as LabComponentTab)}
            variant="segmented"
            size="small"
            ariaLabel="Material Lab component examples"
          />
          <section role="tabpanel" aria-label={componentTab === 'surfaces' ? 'Surface examples' : componentTab === 'controls' ? 'Control examples' : 'Media and player examples'}>
            {componentTab === 'surfaces' ? <>
              <SwitchControl checked={componentEnabled} onChange={setComponentEnabled} label="Directional highlight" description="Changes the sample surface light." />
              <SliderControl label="Highlight strength" value={componentLevel} min={0} max={100} unit="%" onChange={setComponentLevel} />
            </> : componentTab === 'controls' ? <>
              <RadioGroup name="material-lab-mode" value={componentMode} onChange={(value) => setComponentMode(value as 'spatial' | 'solid')} orientation="horizontal" ariaLabel="Sample renderer" options={[{ value: 'spatial', label: 'Spatial Glass' }, { value: 'solid', label: 'Solid fallback' }]} />
              <Input label="Sample input" placeholder="Enter a value" />
              <Checkbox checked={componentEnabled} label="Use preview setting" onChange={(event) => setComponentEnabled(event.target.checked)} />
            </> : <div className="material-lab-media-samples">
              <p>Preview only. These real components are isolated from library actions and live playback.</p>
              <div inert><PosterCard to="/movies/harbour-lights" title="Harbour Lights" art={harbourLightsArtwork} line="Fictional demonstration title" /></div>
              <div inert><PlayerControlHub {...playerPreviewProps} /></div>
            </div>}
          </section>
          <div className="material-lab-component-actions">
            <Tooltip content="This button opens a production design-system dialog." position="top">
              <Button variant="secondary" onClick={() => setDialogOpen(true)}>Open sample dialog</Button>
            </Tooltip>
            <Button variant="secondary" onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setContextMenu({ x: rect.left, y: rect.bottom + 6 })
            }}>Open sample menu</Button>
          </div>
          <Modal isOpen={dialogOpen} onClose={() => setDialogOpen(false)} title="Production dialog" description="This is the real shared dialog rendered in the Material Lab." size="small">
            <p>Dialog material, focus handling and dismissal are owned by the production component.</p>
          </Modal>
          <ContextMenu
            open={Boolean(contextMenu)}
            x={contextMenu?.x ?? 0}
            y={contextMenu?.y ?? 0}
            onClose={() => setContextMenu(null)}
            items={[
              { id: 'open', label: 'Open sample action', run: () => setContextMenu(null) },
              { id: 'more', label: 'More options', children: [{ id: 'nested', label: 'Nested sample action', run: () => setContextMenu(null) }] } satisfies ContextMenuItem,
            ]}
          />
          <Button variant="primary" onClick={() => setSelectedPreset('spatial')}>Select Spatial Glass</Button>
          <DropdownSelect
            value={componentPopover}
            options={[{ value: 'popover', label: 'Floating popover' }, { value: 'menu', label: 'Menu surface' }, { value: 'dialog', label: 'Dialog surface' }]}
            onChange={(value) => setComponentPopover(value as MaterialLabScenario['componentPopover'])}
            ariaLabel="Sample popover surface"
            variant="compact"
          />
          <Tooltip content="Show or hide effective resolver constraints." position="top">
            <Button variant="ghost" icon="info" aria-label="Toggle resolver constraints" data-lab-tour-target="" onClick={() => setShowConstraints((value) => !value)} />
          </Tooltip>
          <Button variant="secondary" onClick={() => setConfig(structuredClone(defaultSpatialMaterial))}>Reset preview values</Button>
          <Button variant="secondary" onClick={() => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance', profileId: activeProfile.id } }))}>Start Appearance tour</Button>
          <Button variant="secondary" onClick={() => window.dispatchEvent(new Event('kinora:preview-material-lab-tour'))}>Preview tour spotlight</Button>
        </div>
        <p className="material-lab-note">Buttons, cards, inputs, checkboxes, switches, sliders, radio groups, tabs, tooltips, menus and dialogs are production components. The shell sidebar and page header above are also live production components. All Lab-only control state resets locally and does not persist to appearance preferences.</p>
      </Card>
    </div>
    <CompositionExamples />
    <p className="material-lab-disclaimer">The moving environment is a CSS test pattern. It is not video, and the gradient highlight is not physically accurate refraction. Native WebView and television performance still require separate measurement.</p>
  </div>
}
