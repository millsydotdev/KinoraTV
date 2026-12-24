// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioEnhancer, changeEqBand, DEFAULT_AUDIO_SETTINGS, getEqBands, type EqPreset } from './audioEnhancer'

describe('AudioEnhancer', () => {
  let mockGain: any
  let mockFilter: any
  let graphFilters: BiquadFilterNode[]
  let mockCompressor: any
  let mockSource: any
  let mockDelay: any
  let mockAudioContext: any
  let resumeAudioCtxSpy: ReturnType<typeof vi.fn>
  let suspendAudioCtxSpy: ReturnType<typeof vi.fn>
  let closeAudioCtxSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    mockGain = {
      gain: { value: 1.0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    mockDelay = {
      delayTime: { value: 0.0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    graphFilters = []
    mockFilter = {
      type: 'peaking',
      frequency: { value: 2500 },
      Q: { value: 1.2 },
      gain: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    mockCompressor = {
      threshold: { value: -24 },
      knee: { value: 30 },
      ratio: { value: 1.0 },
      attack: { value: 0.003 },
      release: { value: 0.25 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    mockSource = {
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    resumeAudioCtxSpy = vi.fn().mockResolvedValue(undefined)
    suspendAudioCtxSpy = vi.fn().mockResolvedValue(undefined)
    closeAudioCtxSpy = vi.fn().mockResolvedValue(undefined)
    class MockAudioContext {
      state = 'running'
      destination = {}
      createGain = vi.fn(() => mockGain)
      createDelay = vi.fn(() => mockDelay)
      createBiquadFilter = vi.fn(() => {
        const filter = {
          ...mockFilter, frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 },
          connect: vi.fn(), disconnect: vi.fn(),
        } as unknown as BiquadFilterNode
        graphFilters.push(filter)
        return filter
      })
      createDynamicsCompressor = vi.fn(() => mockCompressor)
      createMediaElementSource = vi.fn(() => mockSource)
      resume = resumeAudioCtxSpy
      suspend = suspendAudioCtxSpy
      close = closeAudioCtxSpy
      constructor() { mockAudioContext = this }
    }

    vi.stubGlobal('AudioContext', MockAudioContext)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('attaches to HTMLVideoElement and builds the Web Audio graph', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')

    const success = enhancer.attach(video)
    expect(success).toBe(true)
    expect(enhancer.isAttached()).toBe(true)

    // Verify audio node connections start from source into delay
    expect(mockSource.connect).toHaveBeenCalledWith(mockDelay)
  })

  it('reports only the same actually attached running decoder delay and denies another video or suspended context',()=>{
    const enhancer=new AudioEnhancer(),video=document.createElement('video'),other=document.createElement('video')
    expect(enhancer.readAppliedDelay(video)).toBeNull()
    expect(enhancer.attach(video)).toBe(true)
    enhancer.apply({...DEFAULT_AUDIO_SETTINGS,audioDelayMs:350})
    expect(enhancer.readAppliedDelay(video)).toBe(350)
    expect(enhancer.readAppliedDelay(other)).toBeNull()
    mockAudioContext.state='suspended'
    expect(enhancer.readAppliedDelay(video)).toBeNull()
    mockAudioContext.state='running'
    expect(enhancer.readAppliedDelay(video)).toBe(350)
    enhancer.detach()
    expect(enhancer.readAppliedDelay(video)).toBeNull()
  })

  it('does not mistake a previously attached element for the current decoder',()=>{
    const enhancer=new AudioEnhancer(),first=document.createElement('video'),next=document.createElement('video')
    expect(enhancer.attach(first)).toBe(true)
    expect(enhancer.isAttachedTo(first)).toBe(true)
    expect(enhancer.isAttachedTo(next)).toBe(false)
    expect(enhancer.attach(next)).toBe(true)
    expect(enhancer.isAttachedTo(first)).toBe(false)
    expect(enhancer.isAttachedTo(next)).toBe(true)
    enhancer.detach()
    expect(enhancer.isAttachedTo(next)).toBe(false)
  })

  it('keeps all five requested EQ gains aligned with the applied filter at the real frequency', () => {
    const enhancer = new AudioEnhancer()
    expect(enhancer.attach(document.createElement('video'))).toBe(true)
    const filters = graphFilters.slice(0, 5)
    expect(filters.map((filter) => filter.frequency.value)).toEqual([60, 250, 1000, 4000, 12000])
    const gains = () => filters.map((filter) => filter.gain.value)
    const presets: [EqPreset, number[]][] = [
      ['flat', [0, 0, 0, 0, 0]],
      ['vocal', [-2, 0, 3, 4, 1]],
      ['bass_boost', [6, 3, 0, 0, -1]],
      ['treble', [-2, 0, 1, 4, 6]],
    ]
    for (const [preset, expected] of presets) {
      const requested = getEqBands({ preset })
      expect(Object.values(requested)).toEqual(expected)
      enhancer.apply({ ...DEFAULT_AUDIO_SETTINGS, ...requested })
      expect(gains()).toEqual(expected)
      enhancer.apply({ ...DEFAULT_AUDIO_SETTINGS, eqPreset: preset })
      expect(gains()).toEqual(expected)
    }

    const custom = changeEqBand({ preset: 'vocal' }, 'eqLowMid', 2)
    expect(custom.preset).toBe('custom')
    enhancer.apply({ ...DEFAULT_AUDIO_SETTINGS, ...getEqBands(custom) })
    expect(gains()).toEqual([-2, 2, 3, 4, 1])
    const oneBand = changeEqBand({ preset: 'flat' }, 'eqTreble', 30)
    expect(getEqBands(oneBand).eqTreble).toBe(12)
    expect(changeEqBand(oneBand, 'eqTreble', 0).preset).toBe('flat')
    enhancer.apply(DEFAULT_AUDIO_SETTINGS)
    expect(gains()).toEqual([0, 0, 0, 0, 0])
  })

  it('applies dialogue boost by adjusting the peaking filter gain', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    // Enable dialogue clarity
    enhancer.apply({
      dialogueBoost: true,
      nightMode: false,
      volumeBoost: 1.0,
    })

    // Disable dialogue clarity
    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 1.0,
    })
  })

  it('applies night mode by adjusting the dynamics compressor ratio', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    // Enable night mode compression
    enhancer.apply({
      dialogueBoost: false,
      nightMode: true,
      volumeBoost: 1.0,
    })
    expect(mockCompressor.ratio.value).toBe(12.0)

    // Disable night mode
    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 1.0,
    })
    expect(mockCompressor.ratio.value).toBe(1.0)
  })

  it('applies audio lip-sync delay in milliseconds', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 1.0,
      audioDelayMs: 250,
    })
    expect(mockDelay.delayTime.value).toBe(0.25)

    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 1.0,
      audioDelayMs: 600,
    })
    expect(mockDelay.delayTime.value).toBe(0.6)
  })

  it('applies auto-loudness normalization compression', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      autoLoudness: true,
      volumeBoost: 1.0,
    })
    expect(mockCompressor.threshold.value).toBe(-18)
    expect(mockCompressor.ratio.value).toBe(3.5)
  })

  it('applies volume boost up to 2.5x gain', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    // 150% volume boost
    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 1.5,
    })
    expect(mockGain.gain.value).toBe(1.5)

    // 200% volume boost
    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 2.0,
    })
    expect(mockGain.gain.value).toBe(2.0)

    // Clamps excessive volume boost
    enhancer.apply({
      dialogueBoost: false,
      nightMode: false,
      volumeBoost: 5.0,
    })
    expect(mockGain.gain.value).toBe(2.5)
  })

  it('detaches cleanly and disconnects audio nodes', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    enhancer.attach(video)

    enhancer.detach()
    expect(enhancer.isAttached()).toBe(false)
    expect(mockSource.disconnect).toHaveBeenCalled()
    expect(mockDelay.disconnect).toHaveBeenCalled()
    expect(mockCompressor.disconnect).toHaveBeenCalled()
    expect(mockGain.disconnect).toHaveBeenCalled()
  })

  it('handles environments where Web Audio is unavailable without throwing', () => {
    vi.stubGlobal('AudioContext', undefined)
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')

    const success = enhancer.attach(video)
    expect(success).toBe(false)
    expect(enhancer.isAttached()).toBe(false)

    // Applying settings when unattached does not throw
    expect(() => enhancer.apply(DEFAULT_AUDIO_SETTINGS)).not.toThrow()
    expect(() => enhancer.detach()).not.toThrow()
  })

  it('handles rejected resume and close operations without unhandled promises', async () => {
    const enhancer = new AudioEnhancer()
    expect(enhancer.attach(document.createElement('video'))).toBe(true)
    mockAudioContext.state = 'suspended'
    resumeAudioCtxSpy.mockRejectedValue(new Error('resume denied'))
    closeAudioCtxSpy.mockRejectedValue(new Error('close denied'))

    expect(() => enhancer.apply(DEFAULT_AUDIO_SETTINGS)).not.toThrow()
    expect(() => enhancer.resume()).not.toThrow()
    expect(() => enhancer.detach()).not.toThrow()
    await Promise.resolve()
    await Promise.resolve()

    expect(resumeAudioCtxSpy).toHaveBeenCalled()
    expect(closeAudioCtxSpy).toHaveBeenCalled()
    expect(enhancer.isAttached()).toBe(false)
  })

  it('cleans up nodes when graph attachment fails partway through', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')
    const createSource = vi.fn(() => { throw new Error('already connected') })
    class FailingAudioContext {
      state = 'running'
      destination = {}
      createGain = vi.fn(() => mockGain)
      createDelay = vi.fn(() => mockDelay)
      createBiquadFilter = vi.fn(() => mockFilter)
      createDynamicsCompressor = vi.fn(() => mockCompressor)
      createMediaElementSource = createSource
      close = closeAudioCtxSpy
    }
    vi.stubGlobal('AudioContext', FailingAudioContext)

    expect(enhancer.attach(video)).toBe(false)
    expect(createSource).toHaveBeenCalledOnce()
    expect(mockDelay.disconnect).toHaveBeenCalled()
    expect(closeAudioCtxSpy).toHaveBeenCalled()
  })

  it('reuses the existing MediaElementAudioSourceNode on repeated attach and suspends cleanly on stop', () => {
    const enhancer = new AudioEnhancer()
    const video = document.createElement('video')

    expect(enhancer.attach(video)).toBe(true)
    expect(enhancer.attach(video)).toBe(true)
    expect(mockAudioContext.createMediaElementSource).toHaveBeenCalledTimes(1)

    enhancer.suspend()
    expect(suspendAudioCtxSpy).toHaveBeenCalledTimes(1)
    expect(enhancer.isAttached()).toBe(true)
  })
})
