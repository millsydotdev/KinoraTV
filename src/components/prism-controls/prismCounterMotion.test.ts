import { expect, test } from 'vitest'
import { counterRollFrame, retargetCounterRoll, startCounterRoll } from './prismCounterMotion'

test('counter waits its column stagger, rolls per digit, then anticipates and settles', () => {
  const roll = startCounterRoll(0, 3, 'up', 1, 1000)!
  expect(counterRollFrame(roll, 1089)).toMatchObject({ position: 20, phase: 'waiting', scale: 1, done: false })
  expect(counterRollFrame(roll, 1090)).toMatchObject({ position: 20, phase: 'rolling' })
  expect(counterRollFrame(roll, 1285).position).toBeCloseTo(21.5)

  const rollEnd = counterRollFrame(roll, 1480)
  expect(rollEnd).toMatchObject({ position: 23, phase: 'anticipating', scale: 1 })
  expect(rollEnd.liftEm).toBeCloseTo(0)
  const anticipation = counterRollFrame(roll, 1530)
  expect(anticipation.scale).toBeCloseTo(0.97)
  expect(anticipation.liftEm).toBeCloseTo(-0.0625)

  const landingStart = counterRollFrame(roll, 1580)
  expect(landingStart).toMatchObject({ phase: 'landing', scale: 0.94, liftEm: -0.125 })
  expect(counterRollFrame(roll, 1913).scale).toBeCloseTo(1.03)
  expect(counterRollFrame(roll, 2320)).toMatchObject({ position: 23, phase: 'rest', scale: 1, liftEm: 0, done: true })
})

test('counter can reverse direction while retaining its exact in-flight position', () => {
  const first = startCounterRoll(0, 5, 'up', 0, 1000)!
  const now = 1230
  const inFlight = counterRollFrame(first, now)
  expect(inFlight.phase).toBe('rolling')

  const retargeted = retargetCounterRoll(first, 0, 1, 'down', 0, now)!
  expect(retargeted.from).toBeCloseTo(inFlight.position)
  expect(retargeted.to).toBeLessThan(retargeted.from)
  expect(counterRollFrame(retargeted, now).position).toBeCloseTo(inFlight.position)
  expect(counterRollFrame(retargeted, now + 130).position).toBeLessThan(inFlight.position)
})

test('completed and unchanged digits remain at one stable resting value', () => {
  const roll = startCounterRoll(8, 4, 'up', 0, 50)!
  const settled = counterRollFrame(roll, 50 + 6 * 130 + 100 + 740)
  expect(settled).toMatchObject({ position: 34, phase: 'rest', done: true })
  expect(startCounterRoll(4, 4, 'up', 0, 50)).toBeNull()
  expect(startCounterRoll(12, 4, 'up', 0, 50)).toBeNull()
})
