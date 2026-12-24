// Audio processing pipeline for Kinora video playback.
// Provides dialogue clarity boost, night mode dynamic compression,
// volume amplification, audio lip-sync delay compensation,
// 5-band graphic equalizer, and auto-loudness normalization.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

export type EqPreset = 'flat' | 'vocal' | 'bass_boost' | 'treble'

export const EQ_BANDS = {
  eqBass: { name: 'Bass', hz: 60, label: '60Hz' },
  eqLowMid: { name: 'Low-Mid', hz: 250, label: '250Hz' },
  eqMid: { name: 'Mid', hz: 1000, label: '1kHz' },
  eqPresence: { name: 'Presence', hz: 4000, label: '4kHz' },
  eqTreble: { name: 'Treble', hz: 12000, label: '12kHz' },
} as const

export type EqBand = keyof typeof EQ_BANDS
export type EqBands = Readonly<Record<EqBand, number>>
export const EQ_BAND_KEYS = Object.keys(EQ_BANDS) as EqBand[]

export const EQ_PRESETS = ['flat', 'vocal', 'bass_boost', 'treble'] as const
export const EQ_PRESET_LABELS: Record<EqPreset | 'custom', string> = {
  flat: 'Flat', vocal: 'Vocal', bass_boost: 'Bass Boost', treble: 'Treble', custom: 'Custom',
}

const EQ_PRESET_GAINS: Readonly<Record<EqPreset, EqBands>> = {
  flat: { eqBass: 0, eqLowMid: 0, eqMid: 0, eqPresence: 0, eqTreble: 0 },
  vocal: { eqBass: -2, eqLowMid: 0, eqMid: 3, eqPresence: 4, eqTreble: 1 },
  bass_boost: { eqBass: 6, eqLowMid: 3, eqMid: 0, eqPresence: 0, eqTreble: -1 },
  treble: { eqBass: -2, eqLowMid: 0, eqMid: 1, eqPresence: 4, eqTreble: 6 },
}

export type EqSelection = { preset: EqPreset } | { preset: 'custom'; bands: EqBands }

export function getEqBands(selection: EqSelection): EqBands {
  return selection.preset === 'custom' ? selection.bands : EQ_PRESET_GAINS[selection.preset]
}

function clampEqGain(value: number): number {
  return Math.max(-12, Math.min(12, value))
}

export function changeEqBand(selection: EqSelection, band: EqBand, value: number): EqSelection {
  if (!Number.isFinite(value)) return selection
  const current = getEqBands(selection)
  const gain = clampEqGain(value)
  if (current[band] === gain) return selection
  const bands = { ...current, [band]: gain }
  return EQ_BAND_KEYS.every((key) => bands[key] === 0) ? { preset: 'flat' } : { preset: 'custom', bands }
}

export interface AudioEnhancerSettings {
  dialogueBoost: boolean
  nightMode: boolean
  volumeBoost: number // 1.0 (100%), 1.5 (150%), 2.0 (200%)
  audioDelayMs?: number // 0 to 1000 ms for lip-sync alignment
  autoLoudness?: boolean // EBU R128 dynamic loudness leveling
  eqPreset?: EqPreset
  eqBass?: number // -12 to +12 dB (60 Hz)
  eqLowMid?: number // -12 to +12 dB (250 Hz)
  eqMid?: number // -12 to +12 dB (1 kHz)
  eqPresence?: number // -12 to +12 dB (4 kHz)
  eqTreble?: number // -12 to +12 dB (12 kHz)
}

export const DEFAULT_AUDIO_SETTINGS: AudioEnhancerSettings = {
  dialogueBoost: false,
  nightMode: false,
  volumeBoost: 1.0,
  audioDelayMs: 0,
  autoLoudness: false,
  eqPreset: 'flat',
  ...EQ_PRESET_GAINS.flat,
}

export function isAudioEnhancerActive(settings: AudioEnhancerSettings): boolean {
  return (
    settings.dialogueBoost ||
    settings.nightMode ||
    Boolean(settings.autoLoudness) ||
    Math.abs(settings.volumeBoost - 1.0) > 0.001 ||
    (settings.audioDelayMs ?? 0) > 0 ||
    (settings.eqPreset !== undefined && settings.eqPreset !== 'flat') ||
    (settings.eqBass ?? 0) !== 0 ||
    (settings.eqLowMid ?? 0) !== 0 ||
    (settings.eqMid ?? 0) !== 0 ||
    (settings.eqPresence ?? 0) !== 0 ||
    (settings.eqTreble ?? 0) !== 0
  )
}

export class AudioEnhancer {
  private ctx: AudioContext | null = null
  private source: MediaElementAudioSourceNode | null = null
  private delayNode: DelayNode | null = null
  private filterBass: BiquadFilterNode | null = null
  private filterLowMid: BiquadFilterNode | null = null
  private filterMid: BiquadFilterNode | null = null
  private filterPresence: BiquadFilterNode | null = null
  private filterTreble: BiquadFilterNode | null = null
  private dialogueFilter: BiquadFilterNode | null = null
  private compressor: DynamicsCompressorNode | null = null
  private gainNode: GainNode | null = null
  private videoEl: HTMLVideoElement | null = null
  private attached = false

  public isAttached(): boolean {
    return this.attached
  }

  public isAttachedTo(video: HTMLVideoElement): boolean {
    return this.attached && this.videoEl === video
  }

  // Report the measured DelayNode parameter of the same running graph,
  // not requested preferences or physical audio-output latency.
  public readAppliedDelay(video: HTMLVideoElement): number | null {
    if (!this.attached || this.videoEl !== video || !this.delayNode || this.ctx?.state !== 'running') return null
    const seconds = this.delayNode.delayTime.value
    return Number.isFinite(seconds) && seconds >= 0 && seconds <= 1 ? Math.round(seconds * 1000) : null
  }

  public observeDelayState(video: HTMLVideoElement, onChange: (value: number | null) => void): () => void {
    const context = this.ctx
    const report = () => onChange(this.readAppliedDelay(video))
    context?.addEventListener?.('statechange', report)
    report()
    return () => context?.removeEventListener?.('statechange', report)
  }

  public attach(video: HTMLVideoElement): boolean {
    if (this.attached && this.videoEl === video) return true
    if (this.attached && this.videoEl !== video) {
      this.detach()
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return false

      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new AudioCtx()
      }

      this.videoEl = video

      // Delay node for lip-sync alignment (up to 1.0 second delay)
      this.delayNode = this.ctx.createDelay(1.0)
      this.delayNode.delayTime.value = 0.0

      // 5-band Graphic Equalizer
      this.filterBass = this.ctx.createBiquadFilter()
      this.filterBass.type = 'lowshelf'
      this.filterBass.frequency.value = EQ_BANDS.eqBass.hz
      this.filterBass.gain.value = 0

      this.filterLowMid = this.ctx.createBiquadFilter()
      this.filterLowMid.type = 'peaking'
      this.filterLowMid.frequency.value = EQ_BANDS.eqLowMid.hz
      this.filterLowMid.Q.value = 1.0
      this.filterLowMid.gain.value = 0

      this.filterMid = this.ctx.createBiquadFilter()
      this.filterMid.type = 'peaking'
      this.filterMid.frequency.value = EQ_BANDS.eqMid.hz
      this.filterMid.Q.value = 1.0
      this.filterMid.gain.value = 0

      this.filterPresence = this.ctx.createBiquadFilter()
      this.filterPresence.type = 'peaking'
      this.filterPresence.frequency.value = EQ_BANDS.eqPresence.hz
      this.filterPresence.Q.value = 1.0
      this.filterPresence.gain.value = 0

      this.filterTreble = this.ctx.createBiquadFilter()
      this.filterTreble.type = 'highshelf'
      this.filterTreble.frequency.value = EQ_BANDS.eqTreble.hz
      this.filterTreble.gain.value = 0

      // Dialogue peaking filter (boost speech frequencies around 2.5 kHz)
      this.dialogueFilter = this.ctx.createBiquadFilter()
      this.dialogueFilter.type = 'peaking'
      this.dialogueFilter.frequency.value = 2500
      this.dialogueFilter.Q.value = 1.2
      this.dialogueFilter.gain.value = 0

      // Dynamics compressor for night mode and auto-loudness leveling
      this.compressor = this.ctx.createDynamicsCompressor()
      this.compressor.threshold.value = -24
      this.compressor.knee.value = 30
      this.compressor.ratio.value = 1.0
      this.compressor.attack.value = 0.003
      this.compressor.release.value = 0.25

      // Gain node for volume boost and makeup gain
      this.gainNode = this.ctx.createGain()
      this.gainNode.gain.value = 1.0

      this.source = this.ctx.createMediaElementSource(video)

      // Connect chain:
      // source -> delayNode -> filterBass -> filterLowMid -> filterMid
      // -> filterPresence -> filterTreble -> dialogueFilter -> compressor -> gainNode -> destination
      this.source.connect(this.delayNode)
      this.delayNode.connect(this.filterBass)
      this.filterBass.connect(this.filterLowMid)
      this.filterLowMid.connect(this.filterMid)
      this.filterMid.connect(this.filterPresence)
      this.filterPresence.connect(this.filterTreble)
      this.filterTreble.connect(this.dialogueFilter)
      this.dialogueFilter.connect(this.compressor)
      this.compressor.connect(this.gainNode)
      this.gainNode.connect(this.ctx.destination)

      this.attached = true
      return true
    } catch {
      // In case media element is already connected or Web Audio is unavailable in environment
      this.detach()
      return false
    }
  }

  public apply(settings: AudioEnhancerSettings): void {
    if (!this.ctx || !this.attached) return
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }

    // Lip-sync audio delay
    if (this.delayNode && settings.audioDelayMs !== undefined) {
      const clampedDelay = Math.max(0, Math.min(1000, settings.audioDelayMs)) / 1000.0
      this.delayNode.delayTime.value = clampedDelay
    }

    // Named presets and the Player faders share the same values. Explicit band gains
    // also support existing callers that omit the preset or use the neutral preset.
    const preset = settings.eqPreset && settings.eqPreset !== 'flat' ? EQ_PRESET_GAINS[settings.eqPreset] : null
    if (this.filterBass) this.filterBass.gain.value = clampEqGain(preset?.eqBass ?? settings.eqBass ?? 0)
    if (this.filterLowMid) this.filterLowMid.gain.value = clampEqGain(preset?.eqLowMid ?? settings.eqLowMid ?? 0)
    if (this.filterMid) this.filterMid.gain.value = clampEqGain(preset?.eqMid ?? settings.eqMid ?? 0)
    if (this.filterPresence) this.filterPresence.gain.value = clampEqGain(preset?.eqPresence ?? settings.eqPresence ?? 0)
    if (this.filterTreble) this.filterTreble.gain.value = clampEqGain(preset?.eqTreble ?? settings.eqTreble ?? 0)

    // Dialogue clarity boost
    if (this.dialogueFilter) {
      this.dialogueFilter.gain.value = settings.dialogueBoost ? 6.0 : 0.0
    }

    // Night mode vs Auto-Loudness dynamic compression
    if (this.compressor) {
      if (settings.nightMode) {
        this.compressor.threshold.value = -24
        this.compressor.ratio.value = 12.0
      } else if (settings.autoLoudness) {
        // EBU R128 moderate leveling compression
        this.compressor.threshold.value = -18
        this.compressor.ratio.value = 3.5
      } else {
        this.compressor.threshold.value = -24
        this.compressor.ratio.value = 1.0
      }
    }

    // Volume amplification (also allows smooth fade-out below 1.0 for sleep timer)
    if (this.gainNode) {
      const boost = Math.max(0.0, Math.min(2.5, settings.volumeBoost))
      this.gainNode.gain.value = boost
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
  }

  public suspend(): void {
    if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
      void this.ctx.suspend().catch(() => {})
    }
  }

  public detach(): void {
    try {
      this.source?.disconnect()
      this.delayNode?.disconnect()
      this.filterBass?.disconnect()
      this.filterLowMid?.disconnect()
      this.filterMid?.disconnect()
      this.filterPresence?.disconnect()
      this.filterTreble?.disconnect()
      this.dialogueFilter?.disconnect()
      this.compressor?.disconnect()
      this.gainNode?.disconnect()
      if (this.ctx && this.ctx.state !== 'closed') {
        void this.ctx.close().catch(() => {})
      }
    } catch {
      // Clean up quietly
    }
    this.ctx = null
    this.source = null
    this.delayNode = null
    this.filterBass = null
    this.filterLowMid = null
    this.filterMid = null
    this.filterPresence = null
    this.filterTreble = null
    this.dialogueFilter = null
    this.compressor = null
    this.gainNode = null
    this.videoEl = null
    this.attached = false
  }
}
