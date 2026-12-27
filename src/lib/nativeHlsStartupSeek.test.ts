// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNativeHlsStartupSeekRecovery, NATIVE_HLS_STARTUP_SEEK_GRACE_MS as grace } from './nativeHlsStartupSeek'

function fixture() {
  const media = document.createElement('video')
  const state = {
    source: 'blob:https://fixture.invalid/current', time: .081, ready: 1,
    paused: false, seeking: true, ended: false, error: null as MediaError | null,
    width: 640, ranges: [[.08, 4.005333]] as [number, number][], owner: true,
  }
  const clockWrite = vi.fn()
  Object.defineProperties(media, {
    currentSrc: { get: () => state.source },
    currentTime: { get: () => state.time, set: clockWrite },
    readyState: { get: () => state.ready },
    paused: { get: () => state.paused },
    seeking: { get: () => state.seeking },
    ended: { get: () => state.ended },
    error: { get: () => state.error },
    videoWidth: { get: () => state.width },
    buffered: { get: () => ({
      length: state.ranges.length, start: (i: number) => state.ranges[i]![0], end: (i: number) => state.ranges[i]![1],
    }) },
  })
  const recover = vi.fn()
  const recovery = createNativeHlsStartupSeekRecovery(media, () => state.owner, recover)
  return { state, recover, recovery, clockWrite }
}

afterEach(() => vi.useRealTimers())

describe('native startup seeking inside a real buffered range', () => {
  it('requires a gap event and one uninterrupted grace on the exact buffered decoder; does not change the clock', () => {
    vi.useFakeTimers()
    const { state, recover, recovery, clockWrite } = fixture()
    recovery.buffered()
    vi.advanceTimersByTime(grace)
    expect(recover).not.toHaveBeenCalled()
    recovery.gap()
    vi.advanceTimersByTime(grace - 1)
    recovery.gap(); recovery.buffered() // duplicate witnesses do not extend the grace
    expect(recover).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(recover).toHaveBeenCalledExactlyOnceWith({ source: state.source, time: .081, contiguousAhead: 4.005333 - .081 })
    recovery.gap(); recovery.buffered()
    vi.advanceTimersByTime(grace * 2)
    expect(recover).toHaveBeenCalledTimes(1)
    expect(clockWrite).not.toHaveBeenCalled()
  })

  it('never adds disconnected buffered ranges or recovers after the continuous range shrinks', () => {
    vi.useFakeTimers()
    const { state, recover, recovery } = fixture()
    state.ranges = [[.08, 1.999999], [6, 12]]
    recovery.gap()
    vi.advanceTimersByTime(grace * 2)
    expect(recover).not.toHaveBeenCalled()
    state.ranges = [[.08, 4.005333]]
    recovery.buffered()
    vi.advanceTimersByTime(grace - 1)
    state.ranges = [[.08, 1.999999], [6, 12]]
    vi.advanceTimersByTime(1)
    expect(recover).not.toHaveBeenCalled()
    state.ranges = [[.08, 12.08]]
    recovery.buffered()
    vi.advanceTimersByTime(grace)
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it('restarts a full grace after observed buffer shrink and regrowth before the old deadline', () => {
    vi.useFakeTimers()
    const { state, recover, recovery } = fixture()
    recovery.gap()
    vi.advanceTimersByTime(grace / 2)
    state.ranges = [[.08, 1.99]]
    recovery.buffered()
    vi.advanceTimersByTime(grace / 4)
    state.ranges = [[.08, 12.08]]
    recovery.buffered()
    vi.advanceTimersByTime(grace / 4)
    expect(recover).not.toHaveBeenCalled()
    vi.advanceTimersByTime(grace * 3 / 4 - 1)
    expect(recover).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it.each(['completed-seek', 'paused', 'retired-owner', 'retired-helper', 'source-changed', 'clock-changed', 'ready-data'] as const)(
    'refuses the pending recovery when the exact observation changes: %s', scenario => {
      vi.useFakeTimers()
      const { state, recover, recovery, clockWrite } = fixture()
      recovery.gap()
      vi.advanceTimersByTime(grace - 1)
      if (scenario === 'completed-seek') state.seeking = false
      if (scenario === 'paused') state.paused = true
      if (scenario === 'retired-owner') state.owner = false
      if (scenario === 'retired-helper') recovery.retire()
      if (scenario === 'source-changed') state.source = 'blob:https://fixture.invalid/replacement'
      if (scenario === 'clock-changed') state.time = .09
      if (scenario === 'ready-data') state.ready = 2
      vi.advanceTimersByTime(1)
      expect(recover).not.toHaveBeenCalled()
      expect(clockWrite).not.toHaveBeenCalled()
    },
  )

  it('does not admit an unbuffered, noninitial or nonadaptive seek', () => {
    vi.useFakeTimers()
    const { state, recover, recovery } = fixture()
    state.time = 2
    recovery.gap()
    vi.advanceTimersByTime(grace)
    state.time = .04
    recovery.gap()
    vi.advanceTimersByTime(grace)
    state.time = .081
    state.source = 'https://fixture.invalid/direct'
    recovery.gap()
    vi.advanceTimersByTime(grace)
    expect(recover).not.toHaveBeenCalled()
  })
})
