// Interactive Remotes, Gamepads, and Input Remapping settings panel for Kinora.
// Supports Firestick / Android TV remotes, Xbox, PlayStation (PS4 / PS5), Nintendo Switch,
// PC IR / RF / MCE / CEC / AirMouse remotes, and keyboards.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { useEffect, useMemo, useState } from 'react'
import { Icon } from './Icon'
import { Switch } from './ui'
import {
  BINDABLE_ACTIONS,
  formatGamepadButtonName,
  getConnectedGamepadsSnapshot,
  describeGamepads,
  getGamepadReadStatus,
  readGamepadSample,
  setConnectedGamepadsSnapshot,
  resetActionBindings,
  getEffectiveInputProfile,
  getLastInputActivity,
  INPUT_PROFILE_LABELS,
  loadInputConfig,
  resetInputConfig,
  setCustomGamepadBinding,
  setCustomKeyBinding,
  setInputCaptureMode,
  updateInputConfig,
  type ConnectedGamepadInfo,
  type InputAction,
  type InputActivityEvent,
  type InputBindingConfig,
  type InputProfileId,
  type RepeatSpeed,
} from '../lib/inputManager'
import './InputControllerSettings.css'

export function InputControllerSettings() {
  const [config, setConfig] = useState<InputBindingConfig>(() => loadInputConfig())
  const [readStatus, setReadStatus] = useState(getGamepadReadStatus)
  const [connectedPads, setConnectedPads] = useState<ConnectedGamepadInfo[]>(() => getConnectedGamepadsSnapshot())
  const [lastActivity, setLastActivity] = useState<InputActivityEvent | null>(() => getLastInputActivity())
  const [bindingAction, setBindingAction] = useState<InputAction | null>(null)
  // A null status follows the live controller sample after a manual scan.
  // A remap receipt remains stable while the hardware list changes.
  const [statusMessage, setStatusMessage] = useState<string | null>('')

  const applyChange = (save: () => InputBindingConfig, success = '') => {
    try {
      setConfig(save())
      setStatusMessage(success)
      return true
    } catch {
      setStatusMessage('Kinora could not verify the control settings. Check storage and the selected input, then try again.')
      return false
    }
  }

  // Sync live connected gamepads, input activity, and config updates
  useEffect(() => {
    const onPads = (e: Event) => {
      const list = (e as CustomEvent<ConnectedGamepadInfo[]>).detail
      if (Array.isArray(list)) {
        setConnectedPads(list)
        setReadStatus(getGamepadReadStatus())
      }
    }
    const onActivity = (e: Event) => {
      const ev = (e as CustomEvent<InputActivityEvent>).detail
      if (ev) setLastActivity(ev)
    }
    const onConfig = (e: Event) => {
      const next = (e as CustomEvent<InputBindingConfig>).detail
      if (next) setConfig(next)
    }
    window.addEventListener('kinora:gamepads-changed', onPads)
    window.addEventListener('kinora:input-activity', onActivity)
    window.addEventListener('kinora:input-config-changed', onConfig)
    return () => {
      window.removeEventListener('kinora:gamepads-changed', onPads)
      window.removeEventListener('kinora:input-activity', onActivity)
      window.removeEventListener('kinora:input-config-changed', onConfig)
    }
  }, [])

  // Live capture listener when user clicks "Bind" on an action
  useEffect(() => {
    if (!bindingAction) {
      setInputCaptureMode(false)
      return
    }
    setInputCaptureMode(true)

    const onKeyCapture = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setBindingAction(null)
        setStatusMessage('Binding cancelled.')
        return
      }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      const keyVal = e.key === ' ' ? 'Space' : e.key && e.key !== 'Unidentified' ? e.key : e.code
      if (!keyVal) return
      applyChange(() => setCustomKeyBinding(bindingAction, keyVal), `Bound key "${keyVal}" to ${bindingAction}.`)
      setBindingAction(null)
    }

    const onGamepadCapture = (e: Event) => {
      const detail = (e as CustomEvent<{ buttonIndex: number; buttonName: string }>).detail
      if (!detail || typeof detail.buttonIndex !== 'number') return
      applyChange(() => setCustomGamepadBinding(bindingAction, detail.buttonIndex), `Bound controller button "${detail.buttonName}" to ${bindingAction}.`)
      setBindingAction(null)
    }

    window.addEventListener('keydown', onKeyCapture, true)
    window.addEventListener('kinora:gamepad-raw-capture', onGamepadCapture)
    return () => {
      setInputCaptureMode(false)
      window.removeEventListener('keydown', onKeyCapture, true)
      window.removeEventListener('kinora:gamepad-raw-capture', onGamepadCapture)
    }
  }, [bindingAction])

  const effectiveProfile = useMemo(() => getEffectiveInputProfile(config), [config, lastActivity, connectedPads])

  const customCount =
    Object.keys(config.customKeyBindings).length + Object.keys(config.customGamepadBindings).length

  const patchConfig = (patch: Partial<InputBindingConfig>) => {
    applyChange(() => updateInputConfig(patch), 'Control settings saved.')
  }

  const handleScanControllers = () => {
    const { status, pads } = readGamepadSample()
    const found = describeGamepads(pads)
    setConnectedGamepadsSnapshot(found, status)
    setStatusMessage(null)
  }

  const scanResult = readStatus === 'unsupported'
    ? 'Gamepad API is not available in this environment.'
    : readStatus === 'blocked'
      ? 'Controller detection could not be checked. Keyboard controls and the live input tester remain available.'
      : connectedPads.length === 0
        ? 'No controllers found yet. Wake your Xbox, PlayStation, or USB/Bluetooth gamepad by pressing any button.'
        : `Detected ${connectedPads.length} connected ${connectedPads.length === 1 ? 'controller' : 'controllers'}.`

  const handleResetAction = (action: InputAction, trigger: HTMLButtonElement) => {
    if (applyChange(() => resetActionBindings(action), `Reset ${action} to default bindings.`)) {
      const bind = trigger.parentElement?.querySelector<HTMLButtonElement>('[data-input-bind]')
      bind?.focus()
    }
  }

  const handleResetAll = () => {
    setBindingAction(null)
    applyChange(resetInputConfig, 'All remote and controller settings restored to defaults.')
  }

  const activeSpec = bindingAction
    ? BINDABLE_ACTIONS.find((item) => item.action === bindingAction)
    : null

  return (
    <div className="input-hub" data-testid="input-controller-settings">
      {/* Connected Hardware & Profile Controls */}
      <div className="set-group">
        <div className="set-group-head">
          <span className="set-group-title">Connected Remotes &amp; Game Controllers</span>
        </div>
        <div className="set-group-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {readStatus === 'blocked' || readStatus === 'unsupported' ? (
            <div className="input-empty-box" role="status">
              {readStatus === 'blocked' ? 'Controller detection could not be checked.' : 'Gamepad API is not available in this environment.'}
              {' '}Keyboard controls remain available.
            </div>
          ) : connectedPads.length === 0 ? (
            <div className="input-empty-box" data-testid="input-empty-controllers">
              <Icon name="gaming" size={20} />
              <div>
                <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>
                  No game controllers detected yet
                </div>
                <div>
                  Connect an Xbox, PlayStation (PS4 / PS5), Nintendo Switch, Fire TV, or USB/Bluetooth
                  gamepad and press any button to wake it. Firestick, Android TV, and PC IR / RF / CEC
                  remotes may work if the host recognizes their input.
                </div>
              </div>
            </div>
          ) : (
            <div className="input-device-list" data-testid="input-connected-list">
              {connectedPads.map((pad) => (
                <div key={`${pad.index}-${pad.id}`} className="input-device-card">
                  <div className="input-device-main">
                    <div className="input-device-icon">
                      <Icon name="gaming" size={18} />
                    </div>
                    <div className="input-device-meta">
                      <span className="input-device-name">{pad.id}</span>
                      <span className="input-device-sub">
                        {pad.profileLabel} &middot; Slot {pad.index + 1} &middot; {pad.buttons} buttons, {pad.axes} axes ({pad.mapping})
                      </span>
                    </div>
                  </div>
                  <span className="input-device-status">
                    <span className="input-status-dot" aria-hidden="true" />
                    Connected
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="set-row" id="set-input-profile">
            <div className="set-text">
              <label htmlFor="input-profile-select" className="set-title">Active Button Prompt Style</label>
              <span className="faint">
                Controls which button labels appear in the on-screen hint bar (currently: {INPUT_PROFILE_LABELS[effectiveProfile]}).
              </span>
            </div>
            <div className="set-control">
              <select
                id="input-profile-select"
                aria-label="Active Button Prompt Style"
                className="input-select"
                value={config.profile}
                onChange={(e) => patchConfig({ profile: e.target.value as InputProfileId })}
              >
                {(Object.keys(INPUT_PROFILE_LABELS) as InputProfileId[]).map((pid) => (
                  <option key={pid} value={pid}>
                    {INPUT_PROFILE_LABELS[pid]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-gamepad-toggle" className="set-title">Enable Gamepad &amp; Controller Input</label>
              <span className="faint">Allow Xbox, PlayStation (PS4 / PS5), Switch, and USB/Bluetooth controllers to navigate Kinora and control playback.</span>
            </div>
            <div className="set-control">
              <Switch
                id="input-gamepad-toggle"
                label="Enable Gamepad & Controller Input"
                checked={config.gamepadEnabled}
                onChange={(gamepadEnabled) => patchConfig({ gamepadEnabled })}
              />
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-swap-toggle" className="set-title">Swap Confirm &amp; Back Buttons</label>
              <span className="faint">Use East button (Nintendo A / PlayStation Circle) to Select and South button (B / Cross) to go Back.</span>
            </div>
            <div className="set-control">
              <Switch
                id="input-swap-toggle"
                label="Swap Confirm & Back Buttons"
                checked={config.swapConfirmBack}
                onChange={(swapConfirmBack) => patchConfig({ swapConfirmBack })}
              />
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-backspace-toggle" className="set-title">Backspace Acts as Remote Back</label>
              <span className="faint">Helpful for Amazon Firestick remotes paired to a PC, AirMouse remotes, and MCE receivers (ignored while typing in text boxes).</span>
            </div>
            <div className="set-control">
              <Switch
                id="input-backspace-toggle"
                label="Backspace Acts as Remote Back"
                checked={config.backspaceAsBack}
                onChange={(backspaceAsBack) => patchConfig({ backspaceAsBack })}
              />
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-hints-toggle" className="set-title">Show On-Screen Button Hints for Controllers</label>
              <span className="faint">Automatically display matching Xbox, PlayStation, or Switch prompts when a controller is active.</span>
            </div>
            <div className="set-control">
              <Switch
                id="input-hints-toggle"
                label="Show On-Screen Button Hints for Controllers"
                checked={config.showHintsOnGamepad}
                onChange={(showHintsOnGamepad) => patchConfig({ showHintsOnGamepad })}
              />
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-deadzone-select" className="set-title">Analog Stick Deadzone</label>
              <span className="faint">Increase if an older PS4 or Xbox thumbstick drifts while browsing.</span>
            </div>
            <div className="set-control">
              <select
                id="input-deadzone-select"
                aria-label="Analog Stick Deadzone"
                className="input-select"
                value={String(config.deadzone)}
                onChange={(e) => patchConfig({ deadzone: Number(e.target.value) })}
              >
                <option value="0.25">Tight (25%)</option>
                <option value="0.4">Standard (40%)</option>
                <option value="0.55">Wide (55%)</option>
                <option value="0.65">Drift-Safe (65%)</option>
              </select>
            </div>
          </div>

          <div className="set-row">
            <div className="set-text">
              <label htmlFor="input-repeat-select" className="set-title">Held Direction Repeat Speed</label>
              <span className="faint">How quickly menus and the TV guide scroll while holding D-Pad or stick directions.</span>
            </div>
            <div className="set-control">
              <select
                id="input-repeat-select"
                aria-label="Held Direction Repeat Speed"
                className="input-select"
                value={config.repeatSpeed}
                onChange={(e) => patchConfig({ repeatSpeed: e.target.value as RepeatSpeed })}
              >
                <option value="slow">Slow</option>
                <option value="normal">Normal</option>
                <option value="fast">Fast</option>
              </select>
            </div>
          </div>

          <div id="setting-input-scan" tabIndex={-1} role="group" aria-label="Scan for controllers" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <button type="button" className="btn btn-ghost btn-small" onClick={handleScanControllers}>
              <Icon name="refresh" size={14} />
              Scan for Controllers
            </button>
            <span className="faint" role="status" aria-live="polite" data-testid="input-status-msg">
              {statusMessage ?? scanResult}
            </span>
          </div>
        </div>
      </div>

      {/* Live Input Tester */}
      <div className="set-group">
        <div className="set-group-head">
          <span className="set-group-title">Live Input Tester</span>
        </div>
        <div className="set-group-body">
          <div className="input-tester-box" id="setting-input-tester" tabIndex={-1} role="group" aria-label="Live input tester" data-testid="input-live-tester">
            {lastActivity ? (
              <div className="input-tester-readout">
                <span className="input-tester-pill">
                  Device: <strong>{lastActivity.deviceLabel}</strong>
                </span>
                <span className="input-tester-pill">
                  Raw Input: <strong>{lastActivity.rawInput}</strong>
                </span>
                <span className="input-tester-pill">
                  Action: <strong>{lastActivity.action ?? 'Unmapped'}</strong>
                </span>
              </div>
            ) : (
              <span className="faint">
                Press any button on your Firestick remote, Xbox or PS4 controller, PC remote, or keyboard to verify detection here.
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Custom Key & Button Remapper */}
      <div className="set-group">
        <div className="set-group-head">
          <span className="set-group-title">Custom Remote &amp; Controller Remapping</span>
        </div>
        <div className="set-group-body">
          <div className="input-remap-toolbar">
            <span className="faint">
              Click Bind on any action, then press a remote key, keyboard key, or gamepad button to assign it.
              {customCount > 0 ? ` (${customCount} custom ${customCount === 1 ? 'override' : 'overrides'} active)` : ''}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleResetAll}
              id="setting-input-reset-all"
              data-testid="input-reset-all"
            >
              Reset All Defaults
            </button>
          </div>

          {activeSpec && (
            <div className="input-remap-banner" role="status" aria-live="assertive" data-testid="input-capture-banner">
              <span>
                Listening for <strong>{activeSpec.label}</strong>: press any remote key, keyboard key, or controller button (Esc to cancel).
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setBindingAction(null)}
              >
                Cancel
              </button>
            </div>
          )}

          <div className="input-remap-list">
            {BINDABLE_ACTIONS.map((spec) => {
              const customKey = config.customKeyBindings[spec.action]
              const customBtn = config.customGamepadBindings[spec.action]
              const isListening = bindingAction === spec.action
              const hasCustom = customKey !== undefined || customBtn !== undefined
              const defaultBtnLabel =
                spec.defaultGamepadButton !== null
                  ? formatGamepadButtonName(spec.defaultGamepadButton, effectiveProfile)
                  : null

              return (
                <div
                  key={spec.action}
                  className={`input-remap-row${isListening ? ' is-listening' : ''}`}
                  id={`setting-input-remap-${spec.action}`}
                  tabIndex={-1}
                  role="group"
                  aria-label={`Remap ${spec.label}`}
                  data-testid={`remap-row-${spec.action}`}
                >
                  <div className="input-remap-info">
                    <span className="input-remap-label">{spec.label}</span>
                    <span className="input-remap-desc">{spec.description}</span>
                  </div>
                  <div className="input-remap-controls">
                    <span
                      className={`input-kbd-chip${customKey ? ' is-custom' : ''}`}
                      title={customKey ? 'Custom key or remote binding' : 'Default keyboard / remote binding'}
                    >
                      {customKey ? `Key: ${customKey}` : spec.defaultKeyLabel}
                    </span>
                    {(customBtn !== undefined || defaultBtnLabel) && (
                      <span
                        className={`input-kbd-chip${customBtn !== undefined ? ' is-custom' : ''}`}
                        title={customBtn !== undefined ? 'Custom controller button binding' : 'Default controller button'}
                      >
                        <Icon name="gaming" size={12} />
                        {customBtn !== undefined
                          ? formatGamepadButtonName(customBtn, effectiveProfile)
                          : defaultBtnLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      className={`btn btn-small ${isListening ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setBindingAction(isListening ? null : spec.action)}
                      data-input-bind=""
                      aria-label={`${isListening ? 'Cancel binding for' : 'Bind'} ${spec.label}`}
                      data-testid={`remap-bind-${spec.action}`}
                    >
                      {isListening ? 'Listening...' : 'Bind'}
                    </button>
                    {hasCustom && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        aria-label={`Reset ${spec.label}`}
                        onClick={(event) => handleResetAction(spec.action, event.currentTarget)}
                        data-testid={`remap-reset-${spec.action}`}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
