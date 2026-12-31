// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodePovHatAxis, GamepadController, type GamepadAction, type GamepadActionMeta } from './gamepadNav'
import { DEFAULT_INPUT_CONFIG, resetInputConfig, setInputCaptureMode } from './inputManager'

function makeButtons(pressedIndices: number[] = [], length = 17) {
  return Array.from({ length }, (_, idx) => ({
    pressed: pressedIndices.includes(idx),
    value: pressedIndices.includes(idx) ? 1 : 0,
  }))
}

describe('gamepadNav', () => {
  beforeEach(() => {
    localStorage.clear()
    resetInputConfig()
    setInputCaptureMode(false)
  })

  it('uses one controller sample for both discovery and dispatch on each poll', () => {
    const old = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')
    const getPads = vi.fn().mockReturnValueOnce([{ index: 0, connected: true, id: 'Xbox',
      axes: [0, 0], buttons: makeButtons([0]) }]).mockReturnValue([])
    const onAction = vi.fn()
    const controller = new GamepadController({ onAction })
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getPads })
    try {
      controller.start()
      expect(getPads).toHaveBeenCalledTimes(1)
      expect(onAction).toHaveBeenCalledTimes(1)
    } finally {
      controller.stop()
      if (old) Object.defineProperty(navigator, 'getGamepads', old)
      else Reflect.deleteProperty(navigator, 'getGamepads')
    }
  })

  it('detects directional input and triggers action callbacks', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
    })

    const mockGamepad = {
      buttons: makeButtons([13]),
      axes: [0, 0],
    }

    controller.evaluateGamepadState(mockGamepad)
    expect(actions).toEqual(['down'])
  })

  it('detects analog stick navigation past deadzone', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
    })

    const mockGamepad = {
      buttons: makeButtons(),
      axes: [0.8, 0.0],
    }

    controller.evaluateGamepadState(mockGamepad)
    expect(actions).toEqual(['right'])
  })

  it('does not emit navigation for multiple connected idle controllers', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({ onAction: (action) => actions.push(action) })
    for (let index = 0; index < 3; index++) {
      controller.evaluateGamepadState({ index, id: `Idle ${index}`, connected: true, buttons: makeButtons(), axes: [0, 0, 0, 0] })
    }
    expect(actions).toEqual([])
  })

  it('clears held buttons when a controller disconnects and reconnects', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({ onAction: (action) => actions.push(action), repeatIntervalMs: 0 })
    const pad = { index: 0, id: 'Xbox Controller', connected: true, mapping: 'standard', buttons: makeButtons([0]), axes: [0, 0] } as unknown as Gamepad
    const previous = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')
    const getGamepads = vi.fn<() => Gamepad[]>().mockReturnValue([pad])
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getGamepads })
    try {
      controller.syncConnectedSnapshot()
      controller.evaluateGamepadState(pad)
      getGamepads.mockReturnValue([])
      controller.syncConnectedSnapshot()
      getGamepads.mockReturnValue([pad])
      controller.syncConnectedSnapshot()
      controller.evaluateGamepadState(pad)
      expect(actions).toEqual(['select', 'select'])
    } finally {
      if (previous) Object.defineProperty(navigator, 'getGamepads', previous)
      else delete (navigator as unknown as Record<string, unknown>).getGamepads
    }
  })

  it('maps face buttons, bumpers, triggers, and media buttons to actions', () => {
    const actions: GamepadAction[] = []
    const metas: (GamepadActionMeta | undefined)[] = []
    const controller = new GamepadController({
      onAction: (act, meta) => {
        actions.push(act)
        metas.push(meta)
      },
      repeatIntervalMs: 0,
    })

    // PS4 Cross (0), Triangle (3), L2 (6), R2 (7), Options (9), L3 (10), R3 (11), PS Home (16)
    const psId = 'Sony DualShock 4 Wireless Controller (054c:09cc)'
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([0]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([3]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([6]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([7]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([9]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([10]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([11]), axes: [0, 0, 0, 0] })
    controller.evaluateGamepadState({ id: psId, mapping: 'standard', buttons: makeButtons([16]), axes: [0, 0, 0, 0] })

    expect(actions).toEqual(['select', 'recall', 'seekBack', 'seekForward', 'playPause', 'mute', 'info', 'home'])
    expect(metas[0]?.profile).toBe('playstation')
    expect(metas[0]?.rawInput).toBe('Cross')
  })

  it('supports swapping confirm and back buttons for Nintendo / Circle-confirm preference', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
      getConfig: () => ({ ...DEFAULT_INPUT_CONFIG, swapConfirmBack: true }),
    })

    controller.evaluateGamepadState({ id: 'Nintendo Switch Pro Controller (057e:2009)', mapping: 'standard', buttons: makeButtons([1]), axes: [0, 0] })
    controller.evaluateGamepadState({ id: 'Nintendo Switch Pro Controller (057e:2009)', mapping: 'standard', buttons: makeButtons([0]), axes: [0, 0] })

    expect(actions).toEqual(['select', 'back'])
  })

  it('supports raw Linux / DirectInput POV hat axes and non-standard D-pad axes', () => {
    expect(decodePovHatAxis(-1.0)).toEqual({ up: true, down: false, left: false, right: false })
    expect(decodePovHatAxis(-0.428)).toEqual({ up: false, down: false, left: false, right: true })
    expect(decodePovHatAxis(0.143)).toEqual({ up: false, down: true, left: false, right: false })
    expect(decodePovHatAxis(0.714)).toEqual({ up: false, down: false, left: true, right: false })
    expect(decodePovHatAxis(3.285)).toEqual({ up: false, down: false, left: false, right: false })

    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
    })

    // Non-standard raw Linux DualShock 4 using axes[6..7] for D-Pad
    const axes = [0, 0, -1, 0, 0, -1, 1, 0]
    controller.evaluateGamepadState({
      id: 'Sony Computer Entertainment Wireless Controller',
      mapping: '',
      buttons: makeButtons(),
      axes,
    })

    // Crucially: resting analog trigger axes[2] = -1 must NOT trigger volume/seek on raw pads
    expect(actions).toEqual(['right'])
  })

  it('supports standard right-stick volume and seek controls', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
    })

    controller.evaluateGamepadState({
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: makeButtons(),
      axes: [0, 0, 0, -0.9],
    })
    controller.evaluateGamepadState({
      id: 'Xbox Wireless Controller',
      mapping: 'standard',
      buttons: makeButtons(),
      axes: [0, 0, 0.9, 0],
    })

    expect(actions).toEqual(['volumeUp', 'seekForward'])
  })

  it('respects custom gamepad button overrides and capture mode', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({
      onAction: (act) => actions.push(act),
      repeatIntervalMs: 0,
      getConfig: () => ({
        ...DEFAULT_INPUT_CONFIG,
        customGamepadBindings: { subtitles: 2 },
      }),
    })

    controller.evaluateGamepadState({ id: 'Xbox Wireless Controller', mapping: 'standard', buttons: makeButtons([2]), axes: [0, 0] })
    expect(actions).toEqual(['subtitles'])

    // In capture mode, emits raw capture event instead of firing action
    const captured: number[] = []
    const onCapture = (e: Event) => {
      captured.push((e as CustomEvent<{ buttonIndex: number }>).detail.buttonIndex)
    }
    window.addEventListener('kinora:gamepad-raw-capture', onCapture)
    setInputCaptureMode(true)
    controller.evaluateGamepadState({ id: 'Xbox Wireless Controller', mapping: 'standard', buttons: makeButtons([5]), axes: [0, 0] })
    window.removeEventListener('kinora:gamepad-raw-capture', onCapture)

    expect(captured).toEqual([5])
    expect(actions).toEqual(['subtitles'])
  })

  it('fires non-repeatable actions only on press edges', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({ onAction: (act) => actions.push(act), repeatIntervalMs: 0 })
    const pad = { buttons: makeButtons(), axes: [0, 0] }
    const select = { buttons: makeButtons([0]), axes: [0, 0] }

    controller.evaluateGamepadState(select)
    controller.evaluateGamepadState(select)
    controller.evaluateGamepadState(pad)
    controller.evaluateGamepadState(select)

    expect(actions).toEqual(['select', 'select'])
  })

  it('keeps held directional input repeatable', () => {
    const actions: GamepadAction[] = []
    const controller = new GamepadController({ onAction: (act) => actions.push(act), repeatIntervalMs: 0 })
    const down = { buttons: makeButtons(), axes: [0, 0.8] }

    controller.evaluateGamepadState(down)
    controller.evaluateGamepadState(down)

    expect(actions).toEqual(['down', 'down'])
  })
})
