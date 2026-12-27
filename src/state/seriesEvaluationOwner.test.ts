import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSeriesEvaluationActive, runOwnedSeriesEvaluation, seriesRetryDelay } from './seriesEvaluationOwner'

const authority = vi.hoisted(() => ({ reserveProfilePreferenceMutation: vi.fn() }))
vi.mock('./profilePreferenceAuthority', () => authority)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

describe('series evaluation owner', () => {
  it('rejects a stale owner before native mutation and drains admission', async () => {
    const release = vi.fn()
    authority.reserveProfilePreferenceMutation.mockReturnValue({ isHeld: () => true, release })
    const begin = deferred<number | null>()
    let current = true
    const transport = { begin: vi.fn(() => begin.promise), evaluate: vi.fn(), retire: vi.fn(async () => true) }
    const result = runOwnedSeriesEvaluation([], () => current, transport)
    expect(isSeriesEvaluationActive()).toBe(true)
    current = false
    begin.resolve(1)
    await expect(result).rejects.toThrow('owner changed')
    expect(transport.evaluate).not.toHaveBeenCalled()
    expect(transport.retire).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledOnce()
    expect(isSeriesEvaluationActive()).toBe(false)
  })

  it('releases authority after a failed inert allocation without submitting a mutation', async () => {
    const release = vi.fn()
    authority.reserveProfilePreferenceMutation.mockReturnValue({ isHeld: () => true, release })
    const transport = { begin: vi.fn(async () => { throw new Error('late allocation') }), evaluate: vi.fn(), retire: vi.fn() }
    await expect(runOwnedSeriesEvaluation([], () => true, transport)).rejects.toThrow('late allocation')
    expect(transport.evaluate).not.toHaveBeenCalled()
    expect(transport.retire).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
  })

  it('retains authority through uncertain transport failure and retries retirement', async () => {
    vi.useFakeTimers()
    const release = vi.fn()
    authority.reserveProfilePreferenceMutation.mockReturnValue({ isHeld: () => true, release })
    const transport = {
      begin: vi.fn(async () => 1),
      evaluate: vi.fn(async () => { throw new Error('transport failed') }),
      retire: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true),
    }
    const result = runOwnedSeriesEvaluation([], () => true, transport)
    const rejected = expect(result).rejects.toThrow('transport failed')
    await vi.advanceTimersByTimeAsync(0)
    expect(isSeriesEvaluationActive()).toBe(true)
    expect(release).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    await rejected
    expect(transport.retire).toHaveBeenCalledTimes(2)
    expect(release).toHaveBeenCalledOnce()
    expect(isSeriesEvaluationActive()).toBe(false)
  })
})

it('bounds repeated retry delays', () => {
  expect([0, 1, 2, 3, 4, 100].map(seriesRetryDelay)).toEqual([5000, 10000, 20000, 40000, 60000, 60000])
})
