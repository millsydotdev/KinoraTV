export type CounterRollDirection = 'up' | 'down'
export type CounterRollPhase = 'waiting' | 'rolling' | 'anticipating' | 'landing' | 'rest'

export type CounterRoll = {
  from: number
  to: number
  steps: number
  direction: CounterRollDirection
  startedAt: number
  delayMs: number
  rollMs: number
}

export type CounterRollFrame = {
  position: number
  phase: CounterRollPhase
  scale: number
  liftEm: number
  done: boolean
}

const CYCLE = 10
const CENTER = 20
const STEP_MS = 130
const COLUMN_STAGGER_MS = 90
const ANTICIPATION_MS = 100
const LANDING_MS = 740
const ANTICIPATION_SCALE = 0.94
const LANDING_PEAK = 1.03
const ANTICIPATION_LIFT_EM = 0.125

function positiveModulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor
}

function buildRoll(from: number, targetDigit: number, direction: CounterRollDirection, column: number, startedAt: number): CounterRoll | null {
  const currentDigit = positiveModulo(from, CYCLE)
  const forward = positiveModulo(targetDigit - currentDigit, CYCLE)
  const distance = direction === 'up' ? forward : forward === 0 ? 0 : forward - CYCLE
  if (distance === 0) return null
  const steps = Math.abs(distance)
  return {
    from,
    to: from + distance,
    steps,
    direction,
    startedAt,
    delayMs: Math.max(0, column) * COLUMN_STAGGER_MS,
    rollMs: steps * STEP_MS,
  }
}

export function startCounterRoll(fromDigit: number, targetDigit: number, direction: CounterRollDirection, column: number, startedAt: number): CounterRoll | null {
  if (![fromDigit, targetDigit].every(digit => Number.isInteger(digit) && digit >= 0 && digit < CYCLE)) return null
  return buildRoll(CENTER + fromDigit, targetDigit, direction, column, startedAt)
}

export function counterRollFrame(roll: CounterRoll, now: number): CounterRollFrame {
  const elapsed = now - roll.startedAt - roll.delayMs
  if (elapsed < 0) return { position: roll.from, phase: 'waiting', scale: 1, liftEm: 0, done: false }
  if (elapsed < roll.rollMs) {
    const progress = elapsed / roll.rollMs
    return { position: roll.from + (roll.to - roll.from) * progress, phase: 'rolling', scale: 1, liftEm: 0, done: false }
  }
  const afterRoll = elapsed - roll.rollMs
  if (afterRoll < ANTICIPATION_MS) {
    const progress = afterRoll / ANTICIPATION_MS
    return {
      position: roll.to,
      phase: 'anticipating',
      scale: 1 + (ANTICIPATION_SCALE - 1) * progress,
      liftEm: -ANTICIPATION_LIFT_EM * progress,
      done: false,
    }
  }
  const landingProgress = (afterRoll - ANTICIPATION_MS) / LANDING_MS
  if (landingProgress >= 1) return { position: roll.to, phase: 'rest', scale: 1, liftEm: 0, done: true }
  const easeOut = (value: number) => 1 - (1 - value) ** 3
  const scale = landingProgress <= 0.45
    ? ANTICIPATION_SCALE + (LANDING_PEAK - ANTICIPATION_SCALE) * easeOut(landingProgress / 0.45)
    : LANDING_PEAK + (1 - LANDING_PEAK) * easeOut((landingProgress - 0.45) / 0.55)
  return {
    position: roll.to,
    phase: 'landing',
    scale,
    liftEm: -ANTICIPATION_LIFT_EM * (1 - landingProgress),
    done: false,
  }
}

export function retargetCounterRoll(
  active: CounterRoll | null,
  displayedDigit: number,
  targetDigit: number,
  direction: CounterRollDirection,
  column: number,
  now: number,
): CounterRoll | null {
  if (!Number.isInteger(targetDigit) || targetDigit < 0 || targetDigit >= CYCLE) return null
  const position = active ? counterRollFrame(active, now).position : CENTER + displayedDigit
  const normalized = CENTER + positiveModulo(position, CYCLE)
  return buildRoll(normalized, targetDigit, direction, column, now)
}
