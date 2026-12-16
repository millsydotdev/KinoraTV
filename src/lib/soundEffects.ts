/**
 * Synthesized Web Audio feedback tones for navigation and channel switching.
 * Zero external audio assets: works completely offline and avoids media element muting.
 */

let audioContext: AudioContext | null = null
let soundEnabled = true
let soundLevel = 1
let soundContextFailed = false

export const interfaceSoundCategories = [
  { id: 'navigation', title: 'TV navigation' },
  { id: 'tuning', title: 'Channel tuning' },
  { id: 'favourite', title: 'Guide favourites' },
  { id: 'confirm', title: 'Copy confirmation' },
  { id: 'error', title: 'Copy errors' },
  { id: 'reminder', title: 'Programme reminders' },
] as const
export type SoundCategory = (typeof interfaceSoundCategories)[number]['id']
export type SoundCategoryLevels = Record<SoundCategory, number>
export const defaultSoundCategoryLevels: Readonly<SoundCategoryLevels> = Object.freeze({
  navigation: 100, tuning: 100, favourite: 100, confirm: 0, error: 0, reminder: 0,
})
export function sanitizeSoundCategoryLevels(value: unknown): SoundCategoryLevels {
  const values = value && typeof value === 'object' ? value as Partial<SoundCategoryLevels> : {}
  const read = (id: SoundCategory) => {
    const level = values[id]
    return typeof level === 'number' && Number.isFinite(level) ? Math.max(0, Math.min(100, Math.round(level))) : defaultSoundCategoryLevels[id]
  }
  return { navigation: read('navigation'), tuning: read('tuning'), favourite: read('favourite'),
    confirm: read('confirm'), error: read('error'), reminder: read('reminder') }
}
let soundCategoryLevels = defaultSoundCategoryLevels
export function setSoundCategoryLevels(levels: SoundCategoryLevels): void {
  soundCategoryLevels = sanitizeSoundCategoryLevels(levels)
}

type FeedbackKind = 'navigation' | 'action'
let occupiedUntil = 0
let nextNavigation = 0
let lastFeedback: FeedbackKind | null = null

function reserveFeedback(context: AudioContext, kind: FeedbackKind, duration: number): number | null {
  const now = context.currentTime
  const busy = now < occupiedUntil
  if (kind === 'navigation' && (busy || now < nextNavigation)) return null
  if (kind === 'action' && busy && lastFeedback !== 'navigation') return null
  // An intentional action can follow the current 20ms navigation tick, but
  // never overlap it. Do not queue repeated actions or directional key repeats.
  const start = busy ? occupiedUntil : now
  occupiedUntil = start + duration
  nextNavigation = start + 0.055
  lastFeedback = kind
  return start
}

const getAudioContextConstructor = () => typeof window !== 'undefined'
  ? window.AudioContext
  : (globalThis as { AudioContext?: typeof AudioContext }).AudioContext

export function isSoundFeedbackAvailable(): boolean {
  return !soundContextFailed && typeof getAudioContextConstructor() === 'function'
}

function withSoundContext(
  category: SoundCategory,
  render: (context: AudioContext, level: number) => void,
  existingOnly = false,
): void {
  const level = soundLevel * soundCategoryLevels[category] / 100
  if (!soundEnabled || level === 0 || !isSoundFeedbackAvailable()) return
  if (existingOnly && audioContext?.state !== 'running') return
  const AudioCtx = getAudioContextConstructor()
  if (!AudioCtx) return
  try {
    const context = audioContext ??= new AudioCtx()
    ensureRunningContext(context)
    render(context, level)
  } catch {
    // Optional feedback must never block a channel change, focus marker, or scroll.
    soundContextFailed = true
    audioContext = null
  }
}

export function resetAudioContextForTesting(): void {
  audioContext = null
  soundContextFailed = false
  occupiedUntil = 0
  nextNavigation = 0
  lastFeedback = null
}

export function setSoundFeedbackEnabled(enabled: boolean): void {
  soundEnabled = enabled
}

export function setInterfaceSoundLevel(percent: number): void {
  soundLevel = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) / 100 : 1
}

export function isSoundFeedbackEnabled(): boolean {
  return soundEnabled
}

/**
 * Resumes audio context if suspended by browser autoplay policy.
 */
function ensureRunningContext(context: AudioContext): void {
  if (context.state === 'suspended') {
    void context.resume().catch(() => undefined)
  }
}

/**
 * Rising confirmation chime on channel switch (660 Hz to 990 Hz over 70ms).
 */
export function playChannelSwitchSound(): void {
  withSoundContext('tuning', (context, level) => {
    const now = reserveFeedback(context, 'action', 0.12)
    if (now === null) return
    const osc = context.createOscillator()
    const gain = context.createGain()

    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, now)
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.07)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.15 * level, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11)

    osc.connect(gain)
    gain.connect(context.destination)

    osc.start(now)
    osc.stop(now + 0.12)
    osc.addEventListener('ended', () => {
      osc.disconnect()
      gain.disconnect()
    })
  })
}

/**
 * Soft tactile micro-click for TV remote D-pad navigation.
 */
export function playNavTickSound(): void {
  withSoundContext('navigation', (context, level) => {
    const now = reserveFeedback(context, 'navigation', 0.02)
    if (now === null) return
    const osc = context.createOscillator()
    const gain = context.createGain()

    osc.type = 'triangle'
    osc.frequency.setValueAtTime(1200, now)
    osc.frequency.exponentialRampToValueAtTime(800, now + 0.012)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(0.05 * level, now + 0.003)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018)

    osc.connect(gain)
    gain.connect(context.destination)

    osc.start(now)
    osc.stop(now + 0.02)
    osc.addEventListener('ended', () => {
      osc.disconnect()
      gain.disconnect()
    })
  })
}

/**
 * Cheerful two-tone chime when starring or favoriting an item (C5 -> E5).
 */
export function playFavoriteSound(): void {
  withSoundContext('favourite', (context, level) => {
    const now = reserveFeedback(context, 'action', 0.17)
    if (now === null) return

    // First tone: 523.25 Hz (C5)
    const osc1 = context.createOscillator()
    const gain1 = context.createGain()
    osc1.type = 'sine'
    osc1.frequency.setValueAtTime(523.25, now)
    gain1.gain.setValueAtTime(0.0001, now)
    gain1.gain.exponentialRampToValueAtTime(0.12 * level, now + 0.01)
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.08)
    osc1.connect(gain1)
    gain1.connect(context.destination)
    osc1.start(now)
    osc1.stop(now + 0.09)
    osc1.addEventListener('ended', () => {
      osc1.disconnect()
      gain1.disconnect()
    })

    // Second tone: 659.25 Hz (E5)
    const osc2 = context.createOscillator()
    const gain2 = context.createGain()
    osc2.type = 'sine'
    osc2.frequency.setValueAtTime(659.25, now + 0.07)
    gain2.gain.setValueAtTime(0.0001, now + 0.07)
    gain2.gain.exponentialRampToValueAtTime(0.14 * level, now + 0.08)
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.16)
    osc2.connect(gain2)
    gain2.connect(context.destination)
    osc2.start(now + 0.07)
    osc2.stop(now + 0.17)
    osc2.addEventListener('ended', () => {
      osc2.disconnect()
      gain2.disconnect()
    })
  })
}

/** Optional outcome of an explicit, UI-owned copy action. Never used for background notifications. */
export function playCopyOutcomeSound(copied: boolean): void {
  withSoundContext(copied ? 'confirm' : 'error', (context, level) => {
    const now = reserveFeedback(context, 'action', 0.09)
    if (now === null) return
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(copied ? 440 : 320, now)
    oscillator.frequency.exponentialRampToValueAtTime(copied ? 588 : 240, now + 0.055)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(0.06 * level, now + 0.009)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.09)
    oscillator.addEventListener('ended', () => {
      oscillator.disconnect()
      gain.disconnect()
    })
  })
}

/** A trusted reminder action may unlock feedback without sending a startup cue. */
export function primeProgrammeReminderSound(): void {
  withSoundContext('reminder', () => undefined)
}

/** Never wake a suspended audio graph or a hidden tab for a background alert. */
export function playProgrammeReminderSound(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  withSoundContext('reminder', (context, level) => {
    const now = reserveFeedback(context, 'action', 0.12)
    if (now === null) return
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'triangle'
    oscillator.frequency.setValueAtTime(520, now)
    oscillator.frequency.exponentialRampToValueAtTime(700, now + 0.082)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(0.055 * level, now + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.12)
    oscillator.addEventListener('ended', () => { oscillator.disconnect(); gain.disconnect() })
  }, true)
}
