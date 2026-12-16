// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

class MockAudioParam {
  setValueAtTime = vi.fn()
  exponentialRampToValueAtTime = vi.fn()
  linearRampToValueAtTime = vi.fn()
}

class MockOscillator {
  type = 'sine'
  frequency = new MockAudioParam()
  connect = vi.fn()
  disconnect = vi.fn()
  start = vi.fn()
  stop = vi.fn()
  private listeners = new Map<string, () => void>()

  addEventListener = vi.fn((event: string, callback: () => void) => {
    this.listeners.set(event, callback)
  })

  emit(event: string) {
    this.listeners.get(event)?.()
  }
}

class MockGain {
  gain = new MockAudioParam()
  connect = vi.fn()
  disconnect = vi.fn()
}

class MockAudioContext {
  state: AudioContextState = 'running'
  currentTime = 0
  destination = { name: 'destination' }
  resume = vi.fn(async () => {
    this.state = 'running'
  })
  createOscillator = vi.fn(() => new MockOscillator())
  createGain = vi.fn(() => new MockGain())
}

async function loadService() {
  return import('./soundEffects')
}

describe('soundEffects', () => {
  let context: MockAudioContext
  let AudioContextMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.resetModules()
    context = new MockAudioContext()
    AudioContextMock = vi.fn(function MockAudioContextCtor() {
      return context
    })
    vi.stubGlobal('AudioContext', AudioContextMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('plays channel switch rising blip and disconnects on ended', async () => {
    const { playChannelSwitchSound, setSoundFeedbackEnabled } = await loadService()
    setSoundFeedbackEnabled(true)

    playChannelSwitchSound()

    expect(AudioContextMock).toHaveBeenCalledTimes(1)
    expect(context.createOscillator).toHaveBeenCalled()
    expect(context.createGain).toHaveBeenCalled()

    const osc = context.createOscillator.mock.results[0]!.value as MockOscillator
    const gain = context.createGain.mock.results[0]!.value as MockGain
    expect(osc.type).toBe('sine')
    expect(osc.connect).toHaveBeenCalledWith(gain)
    expect(gain.connect).toHaveBeenCalledWith(context.destination)
    expect(osc.start).toHaveBeenCalled()
    expect(osc.stop).toHaveBeenCalled()

    // Simulate ended event
    osc.emit('ended')
    expect(osc.disconnect).toHaveBeenCalled()
    expect(gain.disconnect).toHaveBeenCalled()
  })

  it('plays navigation tick micro-click', async () => {
    const { playNavTickSound, setSoundFeedbackEnabled } = await loadService()
    setSoundFeedbackEnabled(true)

    playNavTickSound()

    const osc = context.createOscillator.mock.results[0]!.value as MockOscillator
    expect(osc.type).toBe('triangle')
    expect(osc.start).toHaveBeenCalled()
    expect(osc.stop).toHaveBeenCalled()
  })

  it('plays favorite two-tone chime', async () => {
    const { playFavoriteSound, setSoundFeedbackEnabled } = await loadService()
    setSoundFeedbackEnabled(true)

    playFavoriteSound()

    expect(context.createOscillator).toHaveBeenCalledTimes(2)
    expect(context.createGain).toHaveBeenCalledTimes(2)
  })

  it('plays one brief navigation cue for an input burst without queueing the rest', async () => {
    const { playNavTickSound } = await loadService()
    playNavTickSound()
    context.currentTime = 0.01
    playNavTickSound()
    context.currentTime = 0.03
    playNavTickSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(1)
    context.currentTime = 0.056
    playNavTickSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(2)
  })

  it('lets the channel confirmation follow the navigation tail without stacking another cue', async () => {
    const { playChannelSwitchSound, playNavTickSound } = await loadService()
    playNavTickSound()
    context.currentTime = 0.008
    playChannelSwitchSound()
    context.currentTime = 0.018
    playChannelSwitchSound()
    context.currentTime = 0.06
    playNavTickSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(2)
    const [nav, tune] = context.createOscillator.mock.results.map(({ value }) => value as MockOscillator)
    expect(nav?.stop).toHaveBeenCalledWith(0.02)
    expect(tune?.start).toHaveBeenCalledWith(0.02)
    expect(tune?.stop.mock.calls[0]?.[0]).toBeCloseTo(0.14)

    context.currentTime = 0.14
    playNavTickSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(3)
  })

  it('treats the intentional two-note favourite as one cue, not two independent actions', async () => {
    const { playFavoriteSound, playNavTickSound, playChannelSwitchSound } = await loadService()
    playFavoriteSound()
    context.currentTime = 0.09
    playChannelSwitchSound()
    playNavTickSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(2)
    context.currentTime = 0.171
    playChannelSwitchSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(3)
  })

  it('sets the cue gain without changing the original envelope timing', async () => {
    const { playChannelSwitchSound, playNavTickSound, playFavoriteSound, setInterfaceSoundLevel } = await loadService()
    setInterfaceSoundLevel(50)
    playChannelSwitchSound()
    expect(context.createGain.mock.results[0]!.value.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.075, 0.012)
    context.currentTime = 1
    playNavTickSound()
    expect(context.createGain.mock.results[1]!.value.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.025, 1.003)
    context.currentTime = 2
    playFavoriteSound()
    expect(context.createGain.mock.results[2]!.value.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.06, 2.01)
    expect(context.createGain.mock.results[3]!.value.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.07, 2.08)
  })

  it('scales and silences each category independently without reserving a silent cue', async () => {
    const { playChannelSwitchSound, playNavTickSound, playFavoriteSound, setInterfaceSoundLevel, setSoundCategoryLevels,
      sanitizeSoundCategoryLevels } = await loadService()
    expect(sanitizeSoundCategoryLevels({ tuning: -2, favourite: 140, navigation: '0' }))
      .toEqual({ tuning: 0, favourite: 100, navigation: 100, confirm: 0, error: 0, reminder: 0 })
    setInterfaceSoundLevel(50)
    setSoundCategoryLevels({ navigation: 0, tuning: 40, favourite: 20, confirm: 0, error: 0, reminder: 0 })
    playNavTickSound()
    expect(AudioContextMock).not.toHaveBeenCalled()
    playChannelSwitchSound()
    expect(context.createGain.mock.results[0]!.value.gain.exponentialRampToValueAtTime)
      .toHaveBeenCalledWith(expect.closeTo(0.03), 0.012)
    context.currentTime = 1
    playFavoriteSound()
    expect(context.createGain.mock.results[1]!.value.gain.exponentialRampToValueAtTime)
      .toHaveBeenCalledWith(expect.closeTo(0.012), 1.01)
    expect(context.createOscillator).toHaveBeenCalledTimes(3)
  })

  it('does not play copy feedback by default and reserves only enabled outcomes', async () => {
    const { playCopyOutcomeSound, setSoundCategoryLevels, defaultSoundCategoryLevels,
      setSoundFeedbackEnabled } = await loadService()
    playCopyOutcomeSound(true)
    playCopyOutcomeSound(false)
    expect(AudioContextMock).not.toHaveBeenCalled()
    setSoundCategoryLevels({ ...defaultSoundCategoryLevels, error: 50 })
    playCopyOutcomeSound(true)
    expect(AudioContextMock).not.toHaveBeenCalled()
    playCopyOutcomeSound(false)
    playCopyOutcomeSound(false)
    expect(context.createOscillator).toHaveBeenCalledTimes(1)
    expect(context.createGain.mock.results[0]!.value.gain.linearRampToValueAtTime)
      .toHaveBeenCalledWith(0.03, 0.009)
    context.currentTime = 1
    setSoundFeedbackEnabled(false)
    playCopyOutcomeSound(false)
    expect(context.createOscillator).toHaveBeenCalledTimes(1)
  })

  it('reminder is opt-in, cannot wake the graph and shares non-overlapping output', async () => {
    const { defaultSoundCategoryLevels, primeProgrammeReminderSound, playProgrammeReminderSound,
      setSoundCategoryLevels, setInterfaceSoundLevel } = await loadService()
    primeProgrammeReminderSound()
    expect(AudioContextMock).not.toHaveBeenCalled()
    setSoundCategoryLevels({ ...defaultSoundCategoryLevels, reminder: 40 })
    playProgrammeReminderSound()
    expect(AudioContextMock).not.toHaveBeenCalled()
    setInterfaceSoundLevel(50)
    primeProgrammeReminderSound()
    expect(context.createOscillator).not.toHaveBeenCalled()
    playProgrammeReminderSound()
    playProgrammeReminderSound()
    expect(context.createOscillator).toHaveBeenCalledTimes(1)
    expect(context.createGain.mock.results[0]!.value.gain.linearRampToValueAtTime)
      .toHaveBeenCalledWith(expect.closeTo(0.011), 0.01)
  })

  it('does not start an audio graph at zero and keeps global Off authoritative', async () => {
    const { playChannelSwitchSound, playNavTickSound, playFavoriteSound, setInterfaceSoundLevel, setSoundFeedbackEnabled } = await loadService()
    setInterfaceSoundLevel(0)
    playChannelSwitchSound()
    playNavTickSound()
    playFavoriteSound()
    expect(AudioContextMock).not.toHaveBeenCalled()
    setSoundFeedbackEnabled(false)
    setInterfaceSoundLevel(30)
    playChannelSwitchSound()
    expect(AudioContextMock).not.toHaveBeenCalled()
    setSoundFeedbackEnabled(true)
    playChannelSwitchSound()
    expect(context.createGain.mock.results[0]!.value.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.045, 0.012)
  })

  it('silences all sound effects when disabled', async () => {
    const { playChannelSwitchSound, playNavTickSound, setSoundFeedbackEnabled } = await loadService()
    setSoundFeedbackEnabled(false)

    playChannelSwitchSound()
    playNavTickSound()

    expect(context.createOscillator).not.toHaveBeenCalled()
  })

  it('does not interrupt interface actions when an exposed AudioContext cannot start', async () => {
    AudioContextMock.mockImplementation(() => { throw new Error('Audio output unavailable') })
    const { playChannelSwitchSound, playNavTickSound, isSoundFeedbackAvailable } = await loadService()
    expect(isSoundFeedbackAvailable()).toBe(true)
    expect(() => playNavTickSound()).not.toThrow()
    expect(isSoundFeedbackAvailable()).toBe(false)
    expect(() => playChannelSwitchSound()).not.toThrow()
    expect(AudioContextMock).toHaveBeenCalledTimes(1)
  })

  it('contains graph errors and does not keep retrying optional audio', async () => {
    context.createOscillator.mockImplementation(() => { throw new Error('Could not allocate audio graph') })
    const { playChannelSwitchSound, playNavTickSound, isSoundFeedbackAvailable } = await loadService()
    expect(() => playChannelSwitchSound()).not.toThrow()
    expect(isSoundFeedbackAvailable()).toBe(false)
    expect(() => playNavTickSound()).not.toThrow()
    expect(context.createOscillator).toHaveBeenCalledTimes(1)
  })

  it('safely handles missing AudioContext without throwing', async () => {
    vi.stubGlobal('AudioContext', undefined)
    const { playChannelSwitchSound, playNavTickSound, playFavoriteSound } = await loadService()

    expect(() => {
      playChannelSwitchSound()
      playNavTickSound()
      playFavoriteSound()
    }).not.toThrow()
  })
})
