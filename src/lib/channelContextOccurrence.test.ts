// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createChannelContextOccurrence, guardChannelContextAction, scheduleChannelContextFocus } from './channelContextOccurrence'

describe('Live TV channel context occurrence', () => {
  it('retires retained run and generic after-run close before reopening an identical row', () => {
    const gate = createChannelContextOccurrence<{ row: object }>()
    const row = {}
    const tune = vi.fn()
    const onClose = vi.fn()
    let preferenceCurrent = true
    const callbacks = (receipt: object) => {
      const close = () => { if (gate.close(receipt)) onClose() }
      const run = guardChannelContextAction(() => gate.isCurrent(receipt) && preferenceCurrent, close, tune)
      return { close, run }
    }
    const first = gate.open({ row })
    const old = callbacks(first)
    old.close()
    expect(gate.mayRestoreFocus(first)).toBe(true)
    const second = gate.open({ row })
    const next = callbacks(second)
    // No render or DOM detachment is needed for either stale callback to fail.
    old.run()
    old.close()
    expect(tune).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(gate.isCurrent(second)).toBe(true)
    expect(gate.mayRestoreFocus(first)).toBe(false)
    next.run()
    expect(tune).toHaveBeenCalledTimes(1)
    preferenceCurrent = false
    next.run()
    next.close() // ContextMenu also closes after invoking its action.
    expect(tune).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(gate.mayRestoreFocus(second)).toBe(true)
    gate.retire()
    expect(gate.mayRestoreFocus(second)).toBe(false)
  })

  it('restores a real anchor only for the held frame with unchanged row owner and occurrence', () => {
    const gate = createChannelContextOccurrence<{ row: object }>()
    const row = {}
    const anchor = document.createElement('button')
    document.body.append(anchor)
    let owner = {}
    let held: FrameRequestCallback | undefined
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      held = callback
      return 1
    })
    const closeAndSchedule = (reenter = false) => {
      const receipt = gate.open({ row })
      const captured = owner
      expect(gate.close(receipt)).toBe(true)
      scheduleChannelContextFocus(anchor, () => gate.mayRestoreFocus(receipt), () => {
        if (reenter) gate.open({ row })
        return owner === captured
      }, () => false)
    }
    const release = () => {
      expect(held).toBeTypeOf('function')
      const callback = held!
      held = undefined
      callback(0)
    }
    try {
      anchor.focus()
      anchor.blur()
      expect(document.activeElement).toBe(document.body)
      closeAndSchedule()
      release()
      expect(document.activeElement).toBe(anchor)
      anchor.blur()
      closeAndSchedule()
      owner = {}
      release()
      expect(anchor.isConnected).toBe(true)
      expect(document.activeElement).toBe(document.body)
      closeAndSchedule(true)
      release()
      expect(document.activeElement).toBe(document.body)
    } finally { frame.mockRestore(); anchor.remove() }
  })
})
