export type MotionIntensity = 'full' | 'refined' | 'minimal' | 'reduced'

export interface MotionConfig {
  version: 1
  intensity: MotionIntensity
}

export const defaultMotion: MotionConfig = { version: 1, intensity: 'refined' }

export function sanitizeMotion(value: unknown): MotionConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultMotion
  const intensity = (value as Partial<MotionConfig>).intensity
  return { version: 1, intensity: ['full', 'refined', 'minimal', 'reduced'].includes(intensity ?? '') ? intensity as MotionIntensity : defaultMotion.intensity }
}

export function resolveMotion(value: MotionConfig, options: { reduceMotion?: boolean; animatedTransitions?: boolean; systemReducedMotion?: boolean } = {}) {
  const config = sanitizeMotion(value)
  const reduced = Boolean(options.reduceMotion || options.animatedTransitions === false || options.systemReducedMotion || config.intensity === 'reduced')
  const intensity: MotionIntensity = reduced ? 'reduced' : config.intensity
  const scale = intensity === 'full' ? 1.2 : intensity === 'refined' ? 1 : intensity === 'minimal' ? 0.65 : 0
  const duration = (ms: number) => `${Math.round(ms * scale)}ms`
  const tokens = {
    '--motion-immediate': duration(70),
    '--motion-fast': duration(140),
    '--motion-standard': duration(190),
    '--motion-panel': duration(260),
    '--motion-navigation': duration(220),
    '--motion-selection': duration(160),
    '--motion-loading': duration(480),
    '--motion-distance-small': intensity === 'full' ? '8px' : intensity === 'refined' ? '6px' : '0px',
    '--motion-distance-panel': intensity === 'full' ? '20px' : intensity === 'refined' ? '14px' : '0px',
    '--motion-ease-standard': 'cubic-bezier(0.2, 0, 0, 1)',
    '--motion-ease-emphasized': 'cubic-bezier(0.16, 1, 0.3, 1)',
  }
  return { config, intensity, reduced, tokens }
}


/** Imperative scrolling must follow the same resolved policy as CSS motion. */
export function uiScrollBehavior(animate = true): 'instant' | 'smooth' {
  if (!animate) return 'instant'
  const motion = typeof document === 'undefined' ? undefined : document.documentElement.dataset.motion
  const system = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return system || motion === 'reduce' || motion === 'minimal' ? 'instant' : 'smooth'
}
