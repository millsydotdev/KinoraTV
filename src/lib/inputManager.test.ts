// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_INPUT_CONFIG,
  dispatchUnifiedInputAction,
  detectGamepadProfile,
  formatGamepadButtonName,
  getEffectiveInputProfile,
  getLastInputActivity,
  getLastInputSource,
  getProfileHintGlyphs,
  loadInputConfig,
  reportInputActivity,
  resetInputConfig,
  resolveKeyboardAction,
  saveInputConfig,
  setCustomGamepadBinding,
  setCustomKeyBinding,
  setConnectedGamepadsSnapshot,
} from './inputManager'

describe('inputManager universal input profiles and bindings', () => {
  beforeEach(() => {
    localStorage.clear()
    resetInputConfig()
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'Keyboard', rawInput: 'test-reset' })
  })

  it('detects PlayStation (PS4/PS5), Xbox, Nintendo, Fire TV, and generic controllers', () => {
    expect(detectGamepadProfile('Sony Interactive Entertainment Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation')
    expect(detectGamepadProfile('DualSense Wireless Controller (054c:0ce6)')).toBe('playstation')
    expect(detectGamepadProfile('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox')
    expect(detectGamepadProfile('XInput Controller (STANDARD GAMEPAD)')).toBe('xbox')
    expect(detectGamepadProfile('Pro Controller (Vendor: 057e Product: 2009)')).toBe('nintendo')
    expect(detectGamepadProfile('Amazon Fire TV Game Controller (Vendor: 1949)')).toBe('firestick')
    expect(detectGamepadProfile('8BitDo Ultimate 2C Wireless')).toBe('generic-gamepad')
  })

  it('formats controller button names and profile hint glyphs accurately', () => {
    expect(formatGamepadButtonName(0, 'playstation')).toBe('Cross')
    expect(formatGamepadButtonName(1, 'playstation')).toBe('Circle')
    expect(formatGamepadButtonName(9, 'playstation')).toBe('Options')
    expect(formatGamepadButtonName(0, 'xbox')).toBe('A')
    expect(formatGamepadButtonName(4, 'xbox')).toBe('LB')
    expect(formatGamepadButtonName(0, 'nintendo')).toBe('B')
    expect(formatGamepadButtonName(1, 'nintendo')).toBe('A')

    const psDefault = getProfileHintGlyphs('playstation', false)
    expect(psDefault.ok).toBe('Cross')
    expect(psDefault.back).toBe('Circle')

    const psSwapped = getProfileHintGlyphs('playstation', true)
    expect(psSwapped.ok).toBe('Circle')
    expect(psSwapped.back).toBe('Cross')

    const xbox = getProfileHintGlyphs('xbox', false)
    expect(xbox.ok).toBe('A')
    expect(xbox.channel).toBe('LB / RB')
  })

  it('resolves Firestick, Android TV, PC remote, and Smart TV hardware keys', () => {
    const mk = (key: string, extra: Partial<KeyboardEvent> & { keyCode?: number } = {}) => ({
      key,
      code: extra.code ?? key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...extra,
    })

    expect(resolveKeyboardAction(mk('MediaPlayPause'))?.action).toBe('playPause')
    expect(resolveKeyboardAction(mk('MediaRewind'))?.action).toBe('seekBack')
    expect(resolveKeyboardAction(mk('MediaFastForward'))?.action).toBe('seekForward')
    expect(resolveKeyboardAction(mk('MediaStop'))?.action).toBe('stop')
    expect(resolveKeyboardAction(mk('BrowserBack'))?.action).toBe('back')
    expect(resolveKeyboardAction(mk('Backspace'))?.action).toBe('back')
    expect(resolveKeyboardAction(mk('ContextMenu'))?.action).toBe('menu')
    expect(resolveKeyboardAction(mk('Guide'))?.action).toBe('guide')
    expect(resolveKeyboardAction(mk('Info'))?.action).toBe('info')
    expect(resolveKeyboardAction(mk('Subtitle'))?.action).toBe('subtitles')
    expect(resolveKeyboardAction(mk('MediaLast'))?.action).toBe('recall')
    expect(resolveKeyboardAction(mk('AudioVolumeMute'))?.action).toBe('mute')
    expect(resolveKeyboardAction(mk('AudioVolumeUp'))?.action).toBe('volumeUp')
    expect(resolveKeyboardAction(mk('AudioVolumeDown'))?.action).toBe('volumeDown')
    expect(resolveKeyboardAction(mk('BrowserHome'))?.action).toBe('home')
    expect(resolveKeyboardAction(mk('Select'))?.action).toBe('select')

    // Legacy Smart TV / CEC keyCode fallback
    expect(resolveKeyboardAction(mk('Unidentified', { keyCode: 403 }))?.action).toBe('colorRed')
    expect(resolveKeyboardAction(mk('Unidentified', { keyCode: 461 }))?.action).toBe('back')

    // Never intercepts when actively typing in a text field
    expect(resolveKeyboardAction(mk('Backspace'), DEFAULT_INPUT_CONFIG, { typing: true })).toBeNull()

    // Respects backspaceAsBack = false
    const noBs = { ...DEFAULT_INPUT_CONFIG, backspaceAsBack: false }
    expect(resolveKeyboardAction(mk('Backspace'), noBs)).toBeNull()
  })

  it('resolves a saved Space binding on key-only remotes while leaving typing alone', () => {
    const config = setCustomKeyBinding('guide', ' ')
    const event = { key: ' ', code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
    expect(config.customKeyBindings.guide).toBe('Space')
    expect(resolveKeyboardAction(event, loadInputConfig())?.action).toBe('guide')
    expect(resolveKeyboardAction(event, config, { typing: true })).toBeNull()
  })

  it('persists custom key and gamepad bindings and avoids duplicate conflicts', () => {
    setCustomKeyBinding('guide', 'F9')
    expect(loadInputConfig().customKeyBindings.guide).toBe('F9')

    // Rebinding F9 to search clears it from guide
    setCustomKeyBinding('search', 'F9')
    expect(loadInputConfig().customKeyBindings.guide).toBeUndefined()
    expect(loadInputConfig().customKeyBindings.search).toBe('F9')

    // Custom key binding resolves with priority
    const hit = resolveKeyboardAction({
      key: 'F9',
      code: 'F9',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    })
    expect(hit?.action).toBe('search')

    // Gamepad bindings persist and deduplicate cleanly
    setCustomGamepadBinding('playPause', 6)
    expect(loadInputConfig().customGamepadBindings.playPause).toBe(6)
    setCustomGamepadBinding('mute', 6)
    expect(loadInputConfig().customGamepadBindings.playPause).toBeUndefined()
    expect(loadInputConfig().customGamepadBindings.mute).toBe(6)
  })

  it('sanitizes invalid stored config values and tracks active auto-detected profile', () => {
    localStorage.setItem(
      'kinora.inputConfig.v1',
      JSON.stringify({ profile: 'unknown', deadzone: 99, repeatSpeed: 'turbo' }),
    )
    const loaded = loadInputConfig()
    expect(loaded.profile).toBe('auto')
    expect(loaded.deadzone).toBe(0.75)
    expect(loaded.repeatSpeed).toBe('normal')

    reportInputActivity({
      action: 'select',
      source: 'gamepad',
      profile: 'playstation',
      deviceLabel: 'DualShock 4',
      rawInput: 'Cross',
    })
    expect(getEffectiveInputProfile(loaded)).toBe('playstation')

    const forced = saveInputConfig({ ...loaded, profile: 'xbox' })
    expect(getEffectiveInputProfile(forced)).toBe('xbox')
  })

  it('keeps desktop arrows on keyboard modality and classifies explicit TV arrows as remote', () => {
    const arrow = { key: 'ArrowLeft', code: 'ArrowLeft', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
    expect(resolveKeyboardAction(arrow)?.source).toBe('keyboard')
    expect(resolveKeyboardAction(arrow, DEFAULT_INPUT_CONFIG, { tvMode: true })).toMatchObject({ source: 'remote', inferredProfile: 'firestick' })
  })

  it('does not activate idle connected gamepads and resets modality when the active pad disconnects', () => {
    const pads = [{ index: 0, id: 'Pad A', profile: 'generic-gamepad' as const, profileLabel: 'Gamepad', mapping: 'standard', buttons: 17, axes: 4, connected: true }]
    setConnectedGamepadsSnapshot(pads)
    expect(getLastInputSource()).toBe('keyboard')

    reportInputActivity({ action: 'right', source: 'gamepad', profile: 'generic-gamepad', deviceLabel: 'Pad A', rawInput: 'Left Stick Right' })
    setConnectedGamepadsSnapshot([])
    expect(getLastInputSource()).toBe('keyboard')
    expect(getLastInputActivity()).toBeNull()
  })

  it('dispatches synthetic actions without replacing the active modality', () => {
    reportInputActivity({ action: 'right', source: 'remote', profile: 'pc-remote', deviceLabel: 'Remote', rawInput: 'Right' })
    dispatchUnifiedInputAction('left', {
      source: 'keyboard',
      profile: 'keyboard',
      deviceLabel: 'Keyboard',
      rawInput: 'ArrowLeft',
      recordActivity: false,
    })
    expect(getLastInputSource()).toBe('remote')
    expect(getLastInputActivity()?.rawInput).toBe('Right')
  })
})
