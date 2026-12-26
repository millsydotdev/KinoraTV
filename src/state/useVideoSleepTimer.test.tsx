// @vitest-environment happy-dom
import { act, StrictMode, Suspense, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { programmeSleepTarget, useVideoSleepTimer } from './useVideoSleepTimer'

it('keeps a monotonic deadline through active video renders, pause, restart and seek; only explicit re-arm or Cancel changes it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date', 'performance'] })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const pause = vi.fn()
  function Fixture({ owner, marker }: { owner: string; marker: string }) {
    const { timer, arm, cancel } = useVideoSleepTimer(owner, () => pause(owner, marker))
    return <>
      <button type="button" id="arm" onClick={() => arm(4, 1, 'programme')}>Arm</button>
      <button type="button" id="later" onClick={() => arm(6, 1, 'programme')}>Re-arm</button>
      <button type="button" id="cancel" onClick={cancel}>Cancel</button>
      <button type="button" id="precise" onClick={() => arm(4.563, 1, 'programme', 'owned-timing')}>Exact programme</button>
      <output>{timer?.seconds ?? 'off'}</output>
    </>
  }

  const render = (owner: string, marker: string) => act(async () => root.render(<Fixture owner={owner} marker={marker} />))
  const click = (id: string) => act(async () => container.querySelector<HTMLButtonElement>('#' + id)!.click())
  const tick = (ms: number) => act(async () => { vi.advanceTimersByTime(ms) })
  const display = () => container.querySelector('output')!.textContent
  try {
    await render('profile-A:title-a', 'initial')
    await click('arm')
    expect(display()).toBe('4')
    const start = performance.now()
    vi.setSystemTime(new Date(Date.now() + 6 * 60 * 60 * 1000))
    expect(performance.now()).toBe(start)
    for (let i = 1; i <= 15; i++) {
      await tick(250)
      await render('profile-A:title-a', i === 2 ? 'paused' : i === 4 ? 'restarted' : i === 9 ? 'seek-to-800' : 'real-position-' + i)
    }
    expect(display()).toBe('1')
    expect(pause).not.toHaveBeenCalled()
    await tick(250)
    expect(display()).toBe('off')
    expect(pause.mock.calls).toEqual([['profile-A:title-a', 'real-position-15']])
    await tick(3000)
    expect(pause).toHaveBeenCalledTimes(1)

    await click('precise')
    await tick(4500)
    expect(display()).toBe('1')
    expect(pause).toHaveBeenCalledTimes(1)
    await tick(250)
    expect(display()).toBe('off')
    expect(pause).toHaveBeenCalledTimes(2)
    pause.mockClear()

    // The superseded short schedule no longer owns an expiry.
    await click('arm')
    await tick(2000)
    await click('later')
    await tick(2500)
    expect(display()).toBe('4')
    expect(pause).not.toHaveBeenCalled()
    await click('cancel')
    await tick(6000)
    expect(display()).toBe('off')
    expect(pause).not.toHaveBeenCalled()

    // Leaving the exact scope cancels silently; switching back cannot resurrect it.
    await click('arm')
    await tick(3750)
    await render('profile-B:title-a', 'other-owner')
    expect(display()).toBe('off')
    await render('profile-A:title-b', 'different-title')
    await render('profile-A:title-a', 'same-title-later')
    await tick(2000)
    expect(display()).toBe('off')
    expect(pause).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('retains all programme deadline milliseconds, withholds unconfirmed or stale slots, and distinguishes a replaced slot', () => {
  const slot = { id: 'channel@1', title: 'Owned bulletin', start: 1000, stop: 5563 }
  expect(programmeSleepTarget(slot, 1000)).toMatchObject({ remaining: 4.563, stop: 5563 })
  expect(programmeSleepTarget(slot, 5562)).toMatchObject({ remaining: .001 })
  expect(programmeSleepTarget(slot, 5563)).toBeNull()
  expect(programmeSleepTarget(slot, 999)).toBeNull()
  expect(programmeSleepTarget({ ...slot, stopEstimated: true }, 1000)).toBeNull()
  expect(programmeSleepTarget({ ...slot, stop: Infinity }, 1000)).toBeNull()
  expect(programmeSleepTarget({ ...slot, stop: 5999 }, 1000)?.key).not.toBe(programmeSleepTarget(slot, 1000)?.key)
})


it('reconciles a throttled elapsed deadline on page return without stopping a replacement owner or interpreting wall-clock changes as elapsed time', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  let elapsed = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const pause = vi.fn()
  function Fixture({ owner }: { owner: string }) {
    const { arm, cancel, timer } = useVideoSleepTimer(owner, () => pause(owner))
    return <>
      <button id="arm" onClick={() => arm(3, 1, 'minutes')}>Arm</button>
      <button id="cancel" onClick={cancel}>Cancel</button>
      <output>{timer?.seconds ?? 'off'}</output>
    </>
  }
  const render = (owner: string) => act(async () => root.render(<Fixture owner={owner} />))
  const click = (id: string) => act(async () => host.querySelector<HTMLButtonElement>('#' + id)!.click())
  const focus = () => act(async () => { window.dispatchEvent(new Event('focus')) })
  const show = () => act(async () => { window.dispatchEvent(new Event('pageshow')) })
  const changeVisibility = (state: DocumentVisibilityState) => act(async () => {
    visibility.mockReturnValue(state)
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const display = () => host.querySelector('output')!.textContent
  try {
    await render('A')
    await click('arm')
    await changeVisibility('hidden')
    elapsed = 1500
    vi.setSystemTime(new Date(Date.now() + 86_400_000))
    await changeVisibility('visible')
    expect(display()).toBe('2')
    expect(pause).not.toHaveBeenCalled()
    // No fake interval runs. A resume event immediately catches up.
    elapsed = 3001
    await show()
    expect(display()).toBe('off')
    expect(pause.mock.calls).toEqual([['A']])
    await focus()
    await show()
    expect(pause).toHaveBeenCalledTimes(1)
    pause.mockClear()

    await click('arm')
    await changeVisibility('hidden')
    elapsed = 7000
    await render('B')
    await render('A')
    await changeVisibility('visible')
    await focus()
    expect(display()).toBe('off')
    expect(pause).not.toHaveBeenCalled()

    await render('B')
    await click('arm')
    elapsed = 10_001
    await focus()
    expect(pause.mock.calls).toEqual([['B']])
    await click('arm')
    await click('cancel')
    elapsed = 20_000
    await show()
    expect(pause).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    visibility.mockRestore()
    clock.mockRestore()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('refuses retained arm and cancel callbacks after committed owner replacement, return and unmount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const pause = vi.fn()
  type Controls = Pick<ReturnType<typeof useVideoSleepTimer>, 'arm' | 'cancel'>
  let controls: Controls | undefined
  function Fixture({ owner }: { owner: string }) {
    const current = useVideoSleepTimer(owner, () => pause(owner))
    useLayoutEffect(() => { controls = current }, [current])
    return <output>{current.timer?.seconds ?? 'off'}</output>
  }
  const render = (owner: string) => act(async () => root.render(<Fixture owner={owner} />))
  const display = () => host.querySelector('output')!.textContent
  let mounted = true
  try {
    await render('A')
    const retiredA = controls!
    await act(async () => { expect(retiredA.arm(3, 1, 'minutes')).toBe(true) })
    await render('B')
    const retiredB = controls!
    await act(async () => {
      expect(retiredB.arm(5, 1, 'minutes')).toBe(true)
      expect(retiredA.arm(1, 1, 'minutes')).toBe(false)
      expect(retiredA.cancel()).toBe(false)
    })
    expect(display()).toBe('5')

    await render('A')
    const newA = controls!
    expect(display()).toBe('off')
    await act(async () => {
      expect(newA.arm(4, 1, 'minutes')).toBe(true)
      expect(retiredA.cancel()).toBe(false)
      expect(retiredA.arm(1, 1, 'minutes')).toBe(false)
      expect(retiredB.arm(1, 1, 'minutes')).toBe(false)
    })
    expect(display()).toBe('4')
    // A finite input whose conversion to milliseconds overflows is not a timer.
    await act(async () => { expect(newA.arm(Number.MAX_VALUE, 1, 'minutes')).toBe(false) })
    expect(display()).toBe('4')
    await act(async () => { vi.advanceTimersByTime(4000) })
    expect(pause.mock.calls).toEqual([['A']])
    expect(display()).toBe('off')

    await act(async () => { expect(newA.arm(3, 1, 'minutes')).toBe(true) })
    await act(async () => root.unmount())
    mounted = false
    await act(async () => {
      expect(newA.arm(1, 1, 'minutes')).toBe(false)
      expect(newA.cancel()).toBe(false)
      vi.advanceTimersByTime(4000)
      window.dispatchEvent(new Event('pageshow'))
    })
    expect(pause.mock.calls).toEqual([['A']])
  } finally {
    if (mounted) await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('retires a retained-state Suspense hide and reconnect, with fresh controls only after reveal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const pause = vi.fn()
  const retainedStates: object[] = []
  type Controls = Pick<ReturnType<typeof useVideoSleepTimer>, 'arm' | 'cancel'>
  let controls: Controls | undefined
  let reveal!: () => void
  const held = new Promise<void>(resolve => { reveal = resolve })
  function Fixture({ suspended }: { suspended: boolean }) {
    const current = useVideoSleepTimer('same owner', () => pause())
    const retained = useRef({})
    useLayoutEffect(() => {
      controls = current
      retainedStates.push(retained.current)
    }, [current])
    if (suspended) throw held
    return <output>{current.timer?.seconds ?? 'off'}</output>
  }
  const render = (suspended: boolean) => root.render(
    <StrictMode><Suspense fallback={<p>Loading</p>}>
      <Fixture suspended={suspended} />
    </Suspense></StrictMode>,
  )
  const display = () => host.querySelector('output')!.textContent
  try {
    await act(async () => render(false))
    const old = controls!
    const state = retainedStates.at(-1)
    expect(state).toBeDefined()
    await act(async () => { expect(old.arm(2, 1, 'minutes')).toBe(true) })
    expect(display()).toBe('2')
    await act(async () => render(true))
    expect(host.querySelector('p')?.textContent).toBe('Loading')
    await act(async () => {
      expect(old.cancel()).toBe(false)
      expect(old.arm(1, 1, 'minutes')).toBe(false)
      vi.advanceTimersByTime(3000)
    })
    expect(pause).not.toHaveBeenCalled()

    await act(async () => {
      render(false)
      reveal()
      await held
    })
    expect(host.querySelector('p')).toBeNull()
    expect(retainedStates.at(-1)).toBe(state)
    expect(display()).toBe('off')
    const fresh = controls!
    expect(fresh.arm).not.toBe(old.arm)
    await act(async () => {
      expect(fresh.arm(3, 1, 'minutes')).toBe(true)
      expect(old.arm(1, 1, 'minutes')).toBe(false)
      expect(old.cancel()).toBe(false)
    })
    expect(display()).toBe('3')
    await act(async () => { vi.advanceTimersByTime(3000) })
    expect(display()).toBe('off')
    expect(pause).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
