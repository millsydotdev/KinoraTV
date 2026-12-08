// 10-Foot Universal Gamepad Navigation Engine for Kinora.
// Supports Xbox (360 / One / Series), PlayStation (PS4 DualShock 4 / PS5 DualSense),
// Nintendo Switch / Pro, Amazon Fire TV Game Controller, 8BitDo, and raw Linux/DirectInput pads.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import {
  detectGamepadProfile,
  formatGamepadButtonName,
  INPUT_PROFILE_LABELS,
  isInputCaptureMode,
  loadInputConfig,
  REPEAT_TIMINGS,
  setConnectedGamepadsSnapshot,
  type ConnectedGamepadInfo,
  type InputAction,
  type InputBindingConfig,
  type ResolvedInputProfile,
} from './inputManager'

export type GamepadAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'back'
  | 'guide'
  | 'recall'
  | 'home'
  | 'channelUp'
  | 'channelDown'
  | 'playPause'
  | 'stop'
  | 'seekBack'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'info'
  | 'search'
  | 'menu'
  | 'subtitles'
  | 'fullscreen'
  | 'pageUp'
  | 'pageDown'

export interface GamepadActionMeta {
  gamepadIndex: number
  gamepadId: string
  profile: ResolvedInputProfile
  rawInput: string
}

export interface GamepadControllerOptions {
  onAction: (action: GamepadAction, meta?: GamepadActionMeta) => void
  repeatIntervalMs?: number
  initialDelayMs?: number
  getConfig?: () => InputBindingConfig
}

export interface GamepadLike {
  readonly index?: number
  readonly id?: string
  readonly mapping?: string
  readonly connected?: boolean
  readonly buttons: readonly { readonly pressed: boolean; readonly value?: number }[]
  readonly axes: readonly number[]
}

const POV_HAT_EPSILON = 0.16

/** Decodes standard DirectInput / Linux evdev POV hat axis values into cardinal directions. */
export function decodePovHatAxis(value: number | undefined): {
  up: boolean
  down: boolean
  left: boolean
  right: boolean
} {
  if (value === undefined || !Number.isFinite(value) || value > 1.05 || value < -1.05) {
    return { up: false, down: false, left: false, right: false }
  }
  // Standard HID Hat encoding:
  // -1.000 = N, -0.714 = NE, -0.428 = E, -0.143 = SE, 0.143 = S, 0.428 = SW, 0.714 = W, 1.000 = NW
  const near = (target: number) => Math.abs(value - target) <= POV_HAT_EPSILON
  return {
    up: near(-1.0) || near(-0.714) || near(1.0),
    right: near(-0.714) || near(-0.428) || near(-0.143),
    down: near(-0.143) || near(0.143) || near(0.428),
    left: near(0.428) || near(0.714) || near(1.0),
  }
}

function isButtonDown(btn: { readonly pressed: boolean; readonly value?: number } | undefined, threshold = 0.5): boolean {
  if (!btn) return false
  if (btn.pressed) return true
  return typeof btn.value === 'number' && btn.value >= threshold
}

export class GamepadController {
  private active = false
  private rafId: number | null = null
  private onAction: (action: GamepadAction, meta?: GamepadActionMeta) => void
  private fixedRepeatIntervalMs: number | undefined
  private fixedInitialDelayMs: number | undefined
  private getConfig: () => InputBindingConfig
  private lastActionTime = new Map<string, number>()
  private holdStartTime = new Map<string, number>()
  private buttonPressed = new Map<string, boolean>()
  private rawButtonPressed = new Map<string, boolean>()
  private connectedGamepads = new Map<number, string>()

  constructor(options: GamepadControllerOptions) {
    this.onAction = options.onAction
    this.fixedRepeatIntervalMs = options.repeatIntervalMs
    this.fixedInitialDelayMs = options.initialDelayMs
    this.getConfig = options.getConfig ?? loadInputConfig
  }

  public start(): void {
    if (this.active || typeof window === 'undefined') return
    this.active = true
    window.addEventListener('gamepadconnected', this.handleConnectionEvent)
    window.addEventListener('gamepaddisconnected', this.handleConnectionEvent)
    this.syncConnectedSnapshot()
    this.poll()
  }

  public stop(): void {
    this.active = false
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.handleConnectionEvent)
      window.removeEventListener('gamepaddisconnected', this.handleConnectionEvent)
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.lastActionTime.clear()
    this.holdStartTime.clear()
    this.buttonPressed.clear()
    this.rawButtonPressed.clear()
    this.connectedGamepads.clear()
  }

  public isActive(): boolean {
    return this.active
  }

  private handleConnectionEvent = () => {
    this.syncConnectedSnapshot()
  }

  public syncConnectedSnapshot(): ConnectedGamepadInfo[] {
    const pads = this.readGamepads()
    const snapshot: ConnectedGamepadInfo[] = []
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i]
      if (!gp || gp.connected === false) continue
      const id = gp.id || `Controller ${gp.index ?? i}`
      const profile = detectGamepadProfile(id)
      snapshot.push({
        index: gp.index ?? i,
        id,
        profile,
        profileLabel: INPUT_PROFILE_LABELS[profile],
        mapping: gp.mapping || 'raw',
        buttons: gp.buttons.length,
        axes: gp.axes.length,
        connected: true,
      })
    }
    const connected = new Map(snapshot.map(({ index, id }) => [index, id]))
    for (const [index, id] of this.connectedGamepads) {
      if (connected.get(index) === id) continue
      const prefix = `${index}:`
      for (const state of [this.lastActionTime, this.holdStartTime, this.buttonPressed, this.rawButtonPressed]) {
        for (const key of state.keys()) if (key.startsWith(prefix)) state.delete(key)
      }
    }
    this.connectedGamepads = connected
    setConnectedGamepadsSnapshot(snapshot)
    return snapshot
  }

  private readGamepads(): readonly (Gamepad | null)[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return []
    try {
      return navigator.getGamepads() || []
    } catch {
      return []
    }
  }

  private canTriggerRepeatable(key: string, pressed: boolean, now: number, config: InputBindingConfig): boolean {
    if (!pressed) {
      this.holdStartTime.delete(key)
      this.lastActionTime.delete(key)
      return false
    }

    const timings = REPEAT_TIMINGS[config.repeatSpeed] ?? REPEAT_TIMINGS.normal
    const repeatInterval = this.fixedRepeatIntervalMs ?? timings.repeatIntervalMs
    const initialDelay = this.fixedInitialDelayMs ?? (this.fixedRepeatIntervalMs === 0 ? 0 : timings.initialDelayMs)

    const startedAt = this.holdStartTime.get(key)
    if (startedAt === undefined) {
      this.holdStartTime.set(key, now)
      this.lastActionTime.set(key, now)
      return true
    }

    if (repeatInterval === 0) {
      this.lastActionTime.set(key, now)
      return true
    }

    if (now - startedAt < initialDelay) {
      return false
    }

    const last = this.lastActionTime.get(key) ?? 0
    if (now - last >= repeatInterval) {
      this.lastActionTime.set(key, now)
      return true
    }
    return false
  }

  private buttonEdge(key: string, pressed: boolean): boolean {
    const wasPressed = this.buttonPressed.get(key) ?? false
    this.buttonPressed.set(key, pressed)
    return pressed && !wasPressed
  }

  private rawButtonEdge(key: string, pressed: boolean): boolean {
    const wasPressed = this.rawButtonPressed.get(key) ?? false
    this.rawButtonPressed.set(key, pressed)
    return pressed && !wasPressed
  }

  private resolveDefaultButtonMap(
    profile: ResolvedInputProfile,
    mapping: string,
    swapConfirmBack: boolean,
  ): Partial<Record<GamepadAction, number[]>> {
    // Raw Linux evdev DualShock 4 / DualSense sometimes exposes Cross=0, Circle=1, Triangle=2, Square=3
    // or standard web layout Cross=0, Circle=1, Square=2, Triangle=3.
    const isRawPs = profile === 'playstation' && mapping !== 'standard'
    const selectBtn = swapConfirmBack ? 1 : 0
    const backBtn = swapConfirmBack ? 0 : 1
    const guideBtn = isRawPs ? 3 : 2
    const recallBtn = isRawPs ? 2 : 3

    return {
      select: [selectBtn],
      back: [backBtn],
      guide: [guideBtn],
      recall: [recallBtn],
      channelDown: [4],
      channelUp: [5],
      seekBack: [6],
      seekForward: [7],
      search: [8],
      playPause: [9],
      mute: [10],
      info: [11],
      home: [16],
    }
  }

  public evaluateGamepadState(gamepad: GamepadLike): void {
    const config = this.getConfig()
    if (!config.gamepadEnabled) return
    if (gamepad.connected === false) return

    const now = Date.now()
    const padIndex = gamepad.index ?? 0
    const padId = gamepad.id || `Controller ${padIndex}`
    const mapping = gamepad.mapping ?? 'standard'
    const profile = detectGamepadProfile(padId)
    const deadzone = config.deadzone

    // Live capture mode for Settings button remapping: intercept raw button presses without navigating.
    if (isInputCaptureMode()) {
      for (let idx = 0; idx < gamepad.buttons.length; idx++) {
        const down = isButtonDown(gamepad.buttons[idx], 0.6)
        if (this.rawButtonEdge(`${padIndex}:raw:${idx}`, down)) {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('kinora:gamepad-raw-capture', {
                detail: {
                  gamepadIndex: padIndex,
                  gamepadId: padId,
                  profile,
                  buttonIndex: idx,
                  buttonName: formatGamepadButtonName(idx, profile),
                },
              }),
            )
          }
          return
        }
      }
      return
    }

    const emit = (action: GamepadAction, rawInput: string) => {
      this.onAction(action, {
        gamepadIndex: padIndex,
        gamepadId: padId,
        profile,
        rawInput,
      })
    }

    // 1. Directional input: D-Pad buttons (12-15), Left Stick (axes 0-1),
    //    plus raw Linux/DirectInput D-Pad axes (6-7) and POV Hat (axis 9).
    const isStandard = mapping === 'standard'
    const rawHat = !isStandard ? decodePovHatAxis(gamepad.axes[9]) : { up: false, down: false, left: false, right: false }
    const rawDpadX = !isStandard && gamepad.axes.length >= 8 ? (gamepad.axes[6] ?? 0) : 0
    const rawDpadY = !isStandard && gamepad.axes.length >= 8 ? (gamepad.axes[7] ?? 0) : 0

    const upPressed = Boolean(
      gamepad.buttons[12]?.pressed ||
      (gamepad.axes[1] !== undefined && gamepad.axes[1] < -deadzone) ||
      rawDpadY < -0.5 ||
      rawHat.up,
    )
    const downPressed = Boolean(
      gamepad.buttons[13]?.pressed ||
      (gamepad.axes[1] !== undefined && gamepad.axes[1] > deadzone) ||
      rawDpadY > 0.5 ||
      rawHat.down,
    )
    const leftPressed = Boolean(
      gamepad.buttons[14]?.pressed ||
      (gamepad.axes[0] !== undefined && gamepad.axes[0] < -deadzone) ||
      rawDpadX < -0.5 ||
      rawHat.left,
    )
    const rightPressed = Boolean(
      gamepad.buttons[15]?.pressed ||
      (gamepad.axes[0] !== undefined && gamepad.axes[0] > deadzone) ||
      rawDpadX > 0.5 ||
      rawHat.right,
    )

    if (this.canTriggerRepeatable(`${padIndex}:up`, upPressed, now, config)) {
      emit('up', gamepad.buttons[12]?.pressed ? 'D-Pad Up' : 'Left Stick Up')
    }
    if (this.canTriggerRepeatable(`${padIndex}:down`, downPressed, now, config)) {
      emit('down', gamepad.buttons[13]?.pressed ? 'D-Pad Down' : 'Left Stick Down')
    }
    if (this.canTriggerRepeatable(`${padIndex}:left`, leftPressed, now, config)) {
      emit('left', gamepad.buttons[14]?.pressed ? 'D-Pad Left' : 'Left Stick Left')
    }
    if (this.canTriggerRepeatable(`${padIndex}:right`, rightPressed, now, config)) {
      emit('right', gamepad.buttons[15]?.pressed ? 'D-Pad Right' : 'Left Stick Right')
    }

    // 2. Right analog stick (standard mapping only, so raw analog triggers on axes 2/5 are never misread)
    if (isStandard && gamepad.axes.length >= 4) {
      const rx = gamepad.axes[2] ?? 0
      const ry = gamepad.axes[3] ?? 0
      const rUp = ry < -Math.max(deadzone, 0.55)
      const rDown = ry > Math.max(deadzone, 0.55)
      const rLeft = rx < -Math.max(deadzone, 0.6)
      const rRight = rx > Math.max(deadzone, 0.6)

      if (this.canTriggerRepeatable(`${padIndex}:rUp`, rUp, now, config)) {
        emit('volumeUp', 'Right Stick Up')
      }
      if (this.canTriggerRepeatable(`${padIndex}:rDown`, rDown, now, config)) {
        emit('volumeDown', 'Right Stick Down')
      }
      if (this.canTriggerRepeatable(`${padIndex}:rLeft`, rLeft, now, config)) {
        emit('seekBack', 'Right Stick Left')
      }
      if (this.canTriggerRepeatable(`${padIndex}:rRight`, rRight, now, config)) {
        emit('seekForward', 'Right Stick Right')
      }
    }

    // 3. Build effective button -> action map (custom overrides first, then profile defaults)
    const defaults = this.resolveDefaultButtonMap(profile, mapping, config.swapConfirmBack)
    const customOverrides = config.customGamepadBindings
    const overriddenButtonSet = new Set<number>()
    for (const btn of Object.values(customOverrides)) {
      if (typeof btn === 'number') overriddenButtonSet.add(btn)
    }

    // Check custom bindings first
    for (const [actionKey, btnIndex] of Object.entries(customOverrides)) {
      if (typeof btnIndex !== 'number') continue
      const action = actionKey as InputAction
      const down = isButtonDown(gamepad.buttons[btnIndex], 0.55)
      if (this.buttonEdge(`${padIndex}:custom:${action}:${btnIndex}`, down)) {
        emit(action as GamepadAction, formatGamepadButtonName(btnIndex, profile))
      }
    }

    // Check default action bindings (skipping actions or buttons taken over by custom bindings)
    for (const [actionKey, btnIndices] of Object.entries(defaults)) {
      const action = actionKey as GamepadAction
      if (customOverrides[action] !== undefined) continue
      if (!btnIndices || btnIndices.length === 0) continue

      const activeBtn = btnIndices.find(
        (idx) => !overriddenButtonSet.has(idx) && isButtonDown(gamepad.buttons[idx], 0.55),
      )
      const down = activeBtn !== undefined
      if (this.buttonEdge(`${padIndex}:default:${action}`, down) && activeBtn !== undefined) {
        emit(action, formatGamepadButtonName(activeBtn, profile))
      }
    }
  }

  private poll = () => {
    if (!this.active) return
    const gamepads = this.readGamepads()
    this.syncConnectedSnapshot()
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i]
      if (gp && gp.connected !== false) {
        this.evaluateGamepadState(gp)
      }
    }
    this.rafId = window.requestAnimationFrame(this.poll)
  }
}
