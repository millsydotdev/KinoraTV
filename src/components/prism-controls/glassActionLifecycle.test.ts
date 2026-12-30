import { expect, it } from 'vitest'
import { runGlassAction } from './glassActionLifecycle'

it('keeps an async action pending until it lands successfully', async () => {
  const states: string[] = []
  let finish!: () => void
  const action = () => new Promise<void>(resolve => { finish = resolve })
  const run = runGlassAction(action, state => states.push(state))
  expect(states).toEqual(['pending'])
  finish()
  await run
  expect(states).toEqual(['pending', 'success'])
})

it('returns a failed action to idle and reports its error', async () => {
  const states: string[] = []
  const failure = new Error('save failed')
  let reported: unknown
  await runGlassAction(() => Promise.reject(failure), state => states.push(state), () => true, error => { reported = error })
  expect(states).toEqual(['pending', 'idle'])
  expect(reported).toBe(failure)
})

it('does not let a stale completion overwrite a newer state', async () => {
  const states: string[] = []
  let finish!: () => void
  let current = true
  const run = runGlassAction(() => new Promise<void>(resolve => { finish = resolve }), state => states.push(state), () => current)
  current = false
  finish()
  await run
  expect(states).toEqual(['pending'])
})

it('does not report errors from a stale action', async () => {
  const states: string[] = []
  let current = true
  let reported = false
  const run = runGlassAction(
    () => Promise.reject(new Error('stale failure')),
    state => states.push(state),
    () => current,
    () => { reported = true },
  )
  current = false
  await run
  expect(states).toEqual(['pending'])
  expect(reported).toBe(false)
})
