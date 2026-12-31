// Universal Input & Hardware Remote Manager for Kinora.
// Unifies Firestick / Android TV remotes, Xbox, PlayStation (PS4 / PS5), Nintendo,
// PC IR / RF / MCE / CEC / AirMouse remotes, and keyboards into canonical actions.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

export type InputProfileId =
  | 'auto'
  | 'keyboard'
  | 'firestick'
  | 'xbox'
  | 'playstation'
  | 'nintendo'
  | 'pc-remote'
  | 'generic-gamepad'

export type ResolvedInputProfile = Exclude<InputProfileId, 'auto'>

export type InputSourceKind = 'keyboard' | 'remote' | 'gamepad' | 'touch' | 'pointer'

export type InputAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'back'
  | 'home'
  | 'menu'
  | 'search'
  | 'playPause'
  | 'stop'
  | 'seekBack'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'subtitles'
  | 'info'
  | 'fullscreen'
  | 'guide'
  | 'channelUp'
  | 'channelDown'
  | 'recall'
  | 'channelsDrawer'
  | 'pageUp'
  | 'pageDown'
  | 'colorRed'
  | 'colorGreen'
  | 'colorYellow'
  | 'colorBlue'

export type RepeatSpeed = 'slow' | 'normal' | 'fast'

export interface InputBindingConfig {
  profile: InputProfileId
  gamepadEnabled: boolean
  swapConfirmBack: boolean
  backspaceAsBack: boolean
  showHintsOnGamepad: boolean
  deadzone: number
  repeatSpeed: RepeatSpeed
  customKeyBindings: Partial<Record<InputAction, string>>
  customGamepadBindings: Partial<Record<InputAction, number>>
}

export interface ConnectedGamepadInfo {
  index: number
  id: string
  profile: ResolvedInputProfile
  profileLabel: string
  mapping: string
  buttons: number
  axes: number
  connected: boolean
}

export interface InputActivityEvent {
  action: InputAction | null
  source: InputSourceKind
  profile: ResolvedInputProfile
  deviceLabel: string
  rawInput: string
  timestamp: number
}

export interface ProfileHintGlyphs {
  profile: ResolvedInputProfile
  profileLabel: string
  ok: string
  back: string
  guide: string
  recall: string
  menu: string
  info: string
  playPause: string
  channel: string
  seek: string
}

export interface BindableActionSpec {
  action: InputAction
  label: string
  description: string
  defaultKeyLabel: string
  defaultGamepadButton: number | null
}

const STORAGE_KEY = 'kinora.inputConfig.v1'

export const DEFAULT_INPUT_CONFIG: InputBindingConfig = {
  profile: 'auto',
  gamepadEnabled: true,
  swapConfirmBack: false,
  backspaceAsBack: true,
  showHintsOnGamepad: true,
  deadzone: 0.4,
  repeatSpeed: 'normal',
  customKeyBindings: {},
  customGamepadBindings: {},
}

export const REPEAT_TIMINGS: Record<RepeatSpeed, { initialDelayMs: number; repeatIntervalMs: number }> = {
  slow: { initialDelayMs: 460, repeatIntervalMs: 220 },
  normal: { initialDelayMs: 340, repeatIntervalMs: 135 },
  fast: { initialDelayMs: 240, repeatIntervalMs: 85 },
}

export const INPUT_PROFILE_LABELS: Record<InputProfileId, string> = {
  auto: 'Auto-detect active device',
  firestick: 'Firestick / Android TV Remote',
  xbox: 'Xbox Controller (360 / One / Series)',
  playstation: 'PlayStation Controller (PS4 / PS5)',
  nintendo: 'Nintendo Switch / Pro Controller',
  'pc-remote': 'PC Remote (MCE / IR / RF / CEC / AirMouse)',
  'generic-gamepad': 'Generic USB / Bluetooth Gamepad',
  keyboard: 'PC Keyboard',
}

export const BINDABLE_ACTIONS: readonly BindableActionSpec[] = [
  { action: 'select', label: 'Select / OK', description: 'Activate focused item or toggle player controls', defaultKeyLabel: 'Enter / OK', defaultGamepadButton: 0 },
  { action: 'back', label: 'Back / Return', description: 'Close overlay, drawer, or return to previous screen', defaultKeyLabel: 'Esc / Back', defaultGamepadButton: 1 },
  { action: 'playPause', label: 'Play / Pause', description: 'Toggle active video or audio playback', defaultKeyLabel: 'Space / MediaPlayPause', defaultGamepadButton: 9 },
  { action: 'guide', label: 'Live TV Guide', description: 'Open Live TV or toggle in-player EPG drawer', defaultKeyLabel: 'G / Guide / F2', defaultGamepadButton: 2 },
  { action: 'recall', label: 'Previous Channel', description: 'Jump back to the last watched live channel', defaultKeyLabel: 'P / Q / Last', defaultGamepadButton: 3 },
  { action: 'channelUp', label: 'Channel Up', description: 'Tune to the next live channel', defaultKeyLabel: 'ChannelUp / PageUp', defaultGamepadButton: 5 },
  { action: 'channelDown', label: 'Channel Down', description: 'Tune to the previous live channel', defaultKeyLabel: 'ChannelDown / PageDown', defaultGamepadButton: 4 },
  { action: 'seekBack', label: 'Rewind / Seek -10s', description: 'Jump backward 10 seconds or previous track', defaultKeyLabel: 'MediaRewind', defaultGamepadButton: 6 },
  { action: 'seekForward', label: 'Fast Forward / Seek +10s', description: 'Jump forward 10 seconds or next track', defaultKeyLabel: 'MediaFastForward', defaultGamepadButton: 7 },
  { action: 'search', label: 'Search / Command Palette', description: 'Open global search and command palette', defaultKeyLabel: '/ / Search / F3', defaultGamepadButton: 8 },
  { action: 'menu', label: 'Menu / Quick Drawer', description: 'Open channel drawer in player or command menu', defaultKeyLabel: 'ContextMenu / Menu', defaultGamepadButton: null },
  { action: 'info', label: 'Info / Now & Next', description: 'Show programme info bar or playback diagnostics', defaultKeyLabel: 'I / Info', defaultGamepadButton: 11 },
  { action: 'mute', label: 'Mute / Unmute', description: 'Toggle audio mute', defaultKeyLabel: 'M / AudioVolumeMute', defaultGamepadButton: 10 },
  { action: 'volumeUp', label: 'Volume Up', description: 'Increase playback volume', defaultKeyLabel: 'AudioVolumeUp', defaultGamepadButton: null },
  { action: 'volumeDown', label: 'Volume Down', description: 'Decrease playback volume', defaultKeyLabel: 'AudioVolumeDown', defaultGamepadButton: null },
  { action: 'subtitles', label: 'Toggle Subtitles', description: 'Enable or cycle subtitle tracks', defaultKeyLabel: 'C / Subtitle', defaultGamepadButton: null },
  { action: 'fullscreen', label: 'Toggle Fullscreen', description: 'Enter or exit fullscreen playback', defaultKeyLabel: 'F', defaultGamepadButton: null },
  { action: 'stop', label: 'Stop Playback', description: 'Stop current stream and exit player', defaultKeyLabel: 'MediaStop', defaultGamepadButton: null },
  { action: 'home', label: 'Home Screen', description: 'Jump straight to Kinora Home', defaultKeyLabel: 'BrowserHome / Alt+Home', defaultGamepadButton: 16 },
]

let activeProfileState: ResolvedInputProfile = 'keyboard'
let lastInputSourceState: InputSourceKind = 'keyboard'
let connectedGamepadsState: ConnectedGamepadInfo[] = []
let lastActivityState: InputActivityEvent | null = null
let captureModeActive = false

/** Detects a controller profile from its Web Gamepad API ID string. */
export function detectGamepadProfile(id: string): ResolvedInputProfile {
  const lower = (id || '').toLowerCase()
  if (
    lower.includes('045e') ||
    lower.includes('xbox') ||
    lower.includes('x-box') ||
    lower.includes('xinput') ||
    lower.includes('microsoft')
  ) {
    return 'xbox'
  }
  if (
    lower.includes('057e') ||
    lower.includes('nintendo') ||
    lower.includes('switch') ||
    lower.includes('joy-con') ||
    lower.includes('pro controller')
  ) {
    return 'nintendo'
  }
  if (
    lower.includes('1949') ||
    lower.includes('fire tv') ||
    lower.includes('amazon')
  ) {
    return 'firestick'
  }
  if (
    lower.includes('054c') ||
    lower.includes('sony') ||
    lower.includes('dualshock') ||
    lower.includes('dualsense') ||
    lower.includes('playstation') ||
    lower.includes('ps4') ||
    lower.includes('ps5') ||
    lower.includes('ps3') ||
    lower.includes('wireless controller')
  ) {
    return 'playstation'
  }
  return 'generic-gamepad'
}

/** Human-readable button name for a standard gamepad button index on the given profile. */
export function formatGamepadButtonName(buttonIndex: number, profile: ResolvedInputProfile = 'generic-gamepad'): string {
  if (profile === 'playstation') {
    const map: Record<number, string> = {
      0: 'Cross',
      1: 'Circle',
      2: 'Square',
      3: 'Triangle',
      4: 'L1',
      5: 'R1',
      6: 'L2',
      7: 'R2',
      8: 'Share / Create',
      9: 'Options',
      10: 'L3',
      11: 'R3',
      12: 'D-Pad Up',
      13: 'D-Pad Down',
      14: 'D-Pad Left',
      15: 'D-Pad Right',
      16: 'PS Button',
      17: 'Touchpad',
    }
    return map[buttonIndex] ?? `Button ${buttonIndex}`
  }
  if (profile === 'xbox') {
    const map: Record<number, string> = {
      0: 'A',
      1: 'B',
      2: 'X',
      3: 'Y',
      4: 'LB',
      5: 'RB',
      6: 'LT',
      7: 'RT',
      8: 'View',
      9: 'Menu',
      10: 'LS',
      11: 'RS',
      12: 'D-Pad Up',
      13: 'D-Pad Down',
      14: 'D-Pad Left',
      15: 'D-Pad Right',
      16: 'Xbox Guide',
    }
    return map[buttonIndex] ?? `Button ${buttonIndex}`
  }
  if (profile === 'nintendo') {
    const map: Record<number, string> = {
      0: 'B',
      1: 'A',
      2: 'Y',
      3: 'X',
      4: 'L',
      5: 'R',
      6: 'ZL',
      7: 'ZR',
      8: 'Minus (-)',
      9: 'Plus (+)',
      10: 'LS',
      11: 'RS',
      12: 'D-Pad Up',
      13: 'D-Pad Down',
      14: 'D-Pad Left',
      15: 'D-Pad Right',
      16: 'Home',
    }
    return map[buttonIndex] ?? `Button ${buttonIndex}`
  }
  const generic: Record<number, string> = {
    0: 'A / Btn 0',
    1: 'B / Btn 1',
    2: 'X / Btn 2',
    3: 'Y / Btn 3',
    4: 'L1 / LB',
    5: 'R1 / RB',
    6: 'L2 / LT',
    7: 'R2 / RT',
    8: 'Select / Back',
    9: 'Start / Menu',
    10: 'L3',
    11: 'R3',
    12: 'D-Pad Up',
    13: 'D-Pad Down',
    14: 'D-Pad Left',
    15: 'D-Pad Right',
    16: 'Home',
  }
  return generic[buttonIndex] ?? `Button ${buttonIndex}`
}

/** Returns button hint glyphs adapted to the active input device profile. */
export function getProfileHintGlyphs(
  profile: ResolvedInputProfile,
  swapConfirmBack = false,
): ProfileHintGlyphs {
  switch (profile) {
    case 'playstation':
      return {
        profile,
        profileLabel: 'PlayStation',
        ok: swapConfirmBack ? 'Circle' : 'Cross',
        back: swapConfirmBack ? 'Cross' : 'Circle',
        guide: 'Square',
        recall: 'Triangle',
        menu: 'Options',
        info: 'R3',
        playPause: 'Options',
        channel: 'L1 / R1',
        seek: 'L2 / R2',
      }
    case 'xbox':
      return {
        profile,
        profileLabel: 'Xbox',
        ok: swapConfirmBack ? 'B' : 'A',
        back: swapConfirmBack ? 'A' : 'B',
        guide: 'X',
        recall: 'Y',
        menu: 'Menu',
        info: 'RS',
        playPause: 'Menu',
        channel: 'LB / RB',
        seek: 'LT / RT',
      }
    case 'nintendo':
      return {
        profile,
        profileLabel: 'Nintendo',
        ok: swapConfirmBack ? 'A' : 'B',
        back: swapConfirmBack ? 'B' : 'A',
        guide: 'Y',
        recall: 'X',
        menu: '+',
        info: 'RS',
        playPause: '+',
        channel: 'L / R',
        seek: 'ZL / ZR',
      }
    case 'generic-gamepad':
      return {
        profile,
        profileLabel: 'Gamepad',
        ok: swapConfirmBack ? 'B' : 'A',
        back: swapConfirmBack ? 'A' : 'B',
        guide: 'X',
        recall: 'Y',
        menu: 'START',
        info: 'R3',
        playPause: 'START',
        channel: 'LB / RB',
        seek: 'LT / RT',
      }
    case 'firestick':
      return {
        profile,
        profileLabel: 'Firestick / TV Remote',
        ok: 'OK',
        back: 'BACK',
        guide: 'GUIDE',
        recall: 'LAST',
        menu: 'MENU',
        info: 'INFO',
        playPause: 'PLAY',
        channel: 'CH +/-',
        seek: 'RW / FF',
      }
    case 'pc-remote':
      return {
        profile,
        profileLabel: 'PC Remote',
        ok: 'OK',
        back: 'BACK',
        guide: 'GUIDE',
        recall: 'LAST',
        menu: 'MENU',
        info: 'INFO',
        playPause: 'PLAY',
        channel: 'CH +/-',
        seek: 'RW / FF',
      }
    case 'keyboard':
    default:
      return {
        profile: 'keyboard',
        profileLabel: 'Keyboard',
        ok: 'OK',
        back: 'BACK',
        guide: 'G',
        recall: 'P',
        menu: 'MENU',
        info: 'INFO',
        playPause: 'SPACE',
        channel: 'PG UP/DN',
        seek: 'LEFT/RIGHT',
      }
  }
}

function clampDeadzone(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return DEFAULT_INPUT_CONFIG.deadzone
  return Math.max(0.15, Math.min(0.75, Math.round(val * 100) / 100))
}

function sanitizeConfig(raw: unknown): InputBindingConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_INPUT_CONFIG, customKeyBindings: {}, customGamepadBindings: {} }
  const obj = raw as Record<string, unknown>
  const validProfiles = new Set<string>(Object.keys(INPUT_PROFILE_LABELS))
  const validSpeeds = new Set<string>(['slow', 'normal', 'fast'])

  const customKeyBindings: Partial<Record<InputAction, string>> = {}
  if (obj.customKeyBindings && typeof obj.customKeyBindings === 'object') {
    for (const [k, v] of Object.entries(obj.customKeyBindings as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim().length > 0 && v.length <= 48) {
        customKeyBindings[k as InputAction] = v
      }
    }
  }

  const customGamepadBindings: Partial<Record<InputAction, number>> = {}
  if (obj.customGamepadBindings && typeof obj.customGamepadBindings === 'object') {
    for (const [k, v] of Object.entries(obj.customGamepadBindings as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 64) {
        customGamepadBindings[k as InputAction] = v
      }
    }
  }

  return {
    profile: typeof obj.profile === 'string' && validProfiles.has(obj.profile)
      ? (obj.profile as InputProfileId)
      : DEFAULT_INPUT_CONFIG.profile,
    gamepadEnabled: typeof obj.gamepadEnabled === 'boolean' ? obj.gamepadEnabled : DEFAULT_INPUT_CONFIG.gamepadEnabled,
    swapConfirmBack: typeof obj.swapConfirmBack === 'boolean' ? obj.swapConfirmBack : DEFAULT_INPUT_CONFIG.swapConfirmBack,
    backspaceAsBack: typeof obj.backspaceAsBack === 'boolean' ? obj.backspaceAsBack : DEFAULT_INPUT_CONFIG.backspaceAsBack,
    showHintsOnGamepad: typeof obj.showHintsOnGamepad === 'boolean' ? obj.showHintsOnGamepad : DEFAULT_INPUT_CONFIG.showHintsOnGamepad,
    deadzone: clampDeadzone(obj.deadzone),
    repeatSpeed: typeof obj.repeatSpeed === 'string' && validSpeeds.has(obj.repeatSpeed)
      ? (obj.repeatSpeed as RepeatSpeed)
      : DEFAULT_INPUT_CONFIG.repeatSpeed,
    customKeyBindings,
    customGamepadBindings,
  }
}

// Reads used for partial writes must not turn denied or damaged storage into
// defaults. Navigation may still fall back to defaults while storage recovers.
function readInputConfig(): InputBindingConfig {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw === null) return sanitizeConfig(null)
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid input preferences')
  return sanitizeConfig(value)
}

export function loadInputConfig(): InputBindingConfig {
  try {
    return readInputConfig()
  } catch {
    return sanitizeConfig(null)
  }
}

/** Publish a configuration only when input dispatch can read back the same bytes. */
export function saveInputConfig(next: InputBindingConfig): InputBindingConfig {
  const clean = sanitizeConfig(next)
  const encoded = JSON.stringify(clean)
  localStorage.setItem(STORAGE_KEY, encoded)
  if (localStorage.getItem(STORAGE_KEY) !== encoded) throw new Error('Input preferences could not be verified')
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:input-config-changed', { detail: clean }))
  }
  return clean
}

export function resetActionBindings(action: InputAction): InputBindingConfig {
  const current = readInputConfig()
  delete current.customKeyBindings[action]
  delete current.customGamepadBindings[action]
  return saveInputConfig(current)
}

export function updateInputConfig(patch: Partial<InputBindingConfig>): InputBindingConfig {
  const current = readInputConfig()
  return saveInputConfig({
    ...current,
    ...patch,
    customKeyBindings: patch.customKeyBindings ?? current.customKeyBindings,
    customGamepadBindings: patch.customGamepadBindings ?? current.customGamepadBindings,
  })
}

export function resetInputConfig(): InputBindingConfig {
  return saveInputConfig({
    ...DEFAULT_INPUT_CONFIG,
    customKeyBindings: {},
    customGamepadBindings: {},
  })
}

export function setCustomKeyBinding(action: InputAction, key: string | null): InputBindingConfig {
  const current = readInputConfig()
  const nextKeys = { ...current.customKeyBindings }
  if (key === null) {
    delete nextKeys[action]
  } else {
    if (key === ' ') key = 'Space'
    if (!key.trim() || key.length > 48) throw new Error('Unsupported key')
    // Ensure one key maps cleanly to one action
    for (const [existingAction, existingKey] of Object.entries(nextKeys)) {
      if (existingKey === key && existingAction !== action) {
        delete nextKeys[existingAction as InputAction]
      }
    }
    nextKeys[action] = key
  }
  return saveInputConfig({ ...current, customKeyBindings: nextKeys })
}

export function setCustomGamepadBinding(action: InputAction, buttonIndex: number | null): InputBindingConfig {
  const current = readInputConfig()
  const nextButtons = { ...current.customGamepadBindings }
  if (buttonIndex === null) {
    delete nextButtons[action]
  } else {
    if (!Number.isInteger(buttonIndex) || buttonIndex < 0 || buttonIndex > 64) throw new Error('Unsupported button')
    for (const [existingAction, existingBtn] of Object.entries(nextButtons)) {
      if (existingBtn === buttonIndex && existingAction !== action) {
        delete nextButtons[existingAction as InputAction]
      }
    }
    nextButtons[action] = buttonIndex
  }
  return saveInputConfig({ ...current, customGamepadBindings: nextButtons })
}

/** Resolves a KeyboardEvent (including Firestick, Android TV, MCE, CEC, AirMouse, and custom bindings) into a canonical InputAction. */
export function resolveKeyboardAction(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'> & { keyCode?: number },
  config: InputBindingConfig = loadInputConfig(),
  context: { tvMode?: boolean; onWatchRoute?: boolean; typing?: boolean } = {},
): { action: InputAction; source: InputSourceKind; inferredProfile?: ResolvedInputProfile } | null {
  if (context.typing) return null

  const key = e.key || ''
  const code = e.code || ''
  const keyCode = typeof e.keyCode === 'number' ? e.keyCode : 0

  // 1. Check user custom key bindings first (exact match on key or code)
  for (const [action, boundKey] of Object.entries(config.customKeyBindings)) {
    if (!boundKey) continue
    // KeyboardEvent.code can be empty on remotes. Match the canonical name
    // persisted by setCustomKeyBinding without changing default shortcuts.
    if (key === boundKey || code === boundKey || (key === ' ' && boundKey === 'Space')) {
      return { action: action as InputAction, source: 'remote' }
    }
  }

  // 2. Android / Firestick / Smart TV / PC Media Remote hardware keys
  switch (key) {
    case 'ArrowUp':
    case 'Up':
      return { action: 'up', source: context.tvMode ? 'remote' : 'keyboard', inferredProfile: context.tvMode ? 'firestick' : undefined }
    case 'ArrowDown':
    case 'Down':
      return { action: 'down', source: context.tvMode ? 'remote' : 'keyboard', inferredProfile: context.tvMode ? 'firestick' : undefined }
    case 'ArrowLeft':
    case 'Left':
      return { action: 'left', source: context.tvMode ? 'remote' : 'keyboard', inferredProfile: context.tvMode ? 'firestick' : undefined }
    case 'ArrowRight':
    case 'Right':
      return { action: 'right', source: context.tvMode ? 'remote' : 'keyboard', inferredProfile: context.tvMode ? 'firestick' : undefined }
    case 'Select':
    case 'Accept':
    case 'Execute':
    case 'GamepadSelect':
      return { action: 'select', source: 'remote', inferredProfile: 'firestick' }
    case 'BrowserBack':
    case 'GoBack':
    case 'Back':
    case 'XF86Back':
    case 'AppSwitch':
      return { action: 'back', source: 'remote', inferredProfile: 'firestick' }
    case 'Escape':
      return { action: 'back', source: 'keyboard' }
    case 'Backspace':
      if (config.backspaceAsBack && !e.ctrlKey && !e.metaKey && !e.altKey) {
        return { action: 'back', source: 'remote', inferredProfile: 'pc-remote' }
      }
      return null
    case 'BrowserHome':
    case 'GoHome':
      return { action: 'home', source: 'remote', inferredProfile: 'firestick' }
    case 'Home':
      if ((e.altKey && !e.ctrlKey && !e.metaKey) || (context.tvMode && !e.ctrlKey && !e.metaKey && !e.shiftKey)) {
        return { action: 'home', source: 'remote', inferredProfile: 'firestick' }
      }
      return null
    case 'ContextMenu':
    case 'Menu':
      return { action: 'menu', source: 'remote', inferredProfile: 'firestick' }
    case 'BrowserSearch':
    case 'Search':
    case 'Find':
      return { action: 'search', source: 'remote', inferredProfile: 'firestick' }
    case 'MediaPlayPause':
    case 'Play':
    case 'Pause':
    case 'MediaPlay':
    case 'MediaPause':
    case 'PlayPause':
      return { action: 'playPause', source: 'remote', inferredProfile: 'firestick' }
    case 'MediaStop':
    case 'Stop':
      return { action: 'stop', source: 'remote', inferredProfile: 'pc-remote' }
    case 'MediaRewind':
    case 'Rewind':
    case 'MediaTrackPrevious':
      return { action: 'seekBack', source: 'remote', inferredProfile: 'firestick' }
    case 'MediaFastForward':
    case 'FastForward':
    case 'MediaTrackNext':
      return { action: 'seekForward', source: 'remote', inferredProfile: 'firestick' }
    case 'AudioVolumeUp':
    case 'VolumeUp':
      return { action: 'volumeUp', source: 'remote', inferredProfile: 'pc-remote' }
    case 'AudioVolumeDown':
    case 'VolumeDown':
      return { action: 'volumeDown', source: 'remote', inferredProfile: 'pc-remote' }
    case 'AudioVolumeMute':
    case 'VolumeMute':
      return { action: 'mute', source: 'remote', inferredProfile: 'pc-remote' }
    case 'ChannelUp':
    case 'MediaChannelUp':
      return { action: 'channelUp', source: 'remote', inferredProfile: 'firestick' }
    case 'ChannelDown':
    case 'MediaChannelDown':
      return { action: 'channelDown', source: 'remote', inferredProfile: 'firestick' }
    case 'PageUp':
      return { action: 'channelUp', source: 'keyboard' }
    case 'PageDown':
      return { action: 'channelDown', source: 'keyboard' }
    case 'Guide':
    case 'TV':
    case 'Live':
    case 'Epg':
      return { action: 'guide', source: 'remote', inferredProfile: 'firestick' }
    case 'Info':
    case 'DisplaySwap':
      return { action: 'info', source: 'remote', inferredProfile: 'pc-remote' }
    case 'Subtitle':
    case 'ClosedCaptionToggle':
    case 'Caption':
      return { action: 'subtitles', source: 'remote', inferredProfile: 'pc-remote' }
    case 'MediaLast':
    case 'Last':
      return { action: 'recall', source: 'remote', inferredProfile: 'pc-remote' }
    case 'ColorF0Red':
      return { action: 'colorRed', source: 'remote', inferredProfile: 'pc-remote' }
    case 'ColorF1Green':
      return { action: 'colorGreen', source: 'remote', inferredProfile: 'pc-remote' }
    case 'ColorF2Yellow':
      return { action: 'colorYellow', source: 'remote', inferredProfile: 'pc-remote' }
    case 'ColorF3Blue':
      return { action: 'colorBlue', source: 'remote', inferredProfile: 'pc-remote' }
    case 'F1':
      if (!e.ctrlKey && !e.altKey && !e.metaKey) return { action: 'colorRed', source: 'keyboard' }
      return null
    case 'F2':
      if (!e.ctrlKey && !e.altKey && !e.metaKey) return { action: 'colorGreen', source: 'keyboard' }
      return null
    case 'F3':
      if (!e.ctrlKey && !e.altKey && !e.metaKey) return { action: 'colorYellow', source: 'keyboard' }
      return null
    case 'F4':
      if (!e.ctrlKey && !e.altKey && !e.metaKey) return { action: 'colorBlue', source: 'keyboard' }
      return null
  }

  // 3. Legacy Smart TV / HbbTV / WebOS / Tizen / CEC keyCode fallbacks
  if (keyCode === 403) return { action: 'colorRed', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 404) return { action: 'colorGreen', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 405) return { action: 'colorYellow', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 406) return { action: 'colorBlue', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 415) return { action: 'playPause', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 19) return { action: 'playPause', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 413) return { action: 'stop', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 412) return { action: 'seekBack', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 417) return { action: 'seekForward', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 427) return { action: 'channelUp', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 428) return { action: 'channelDown', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 457) return { action: 'info', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 458) return { action: 'guide', source: 'remote', inferredProfile: 'pc-remote' }
  if (keyCode === 461 || keyCode === 10009) return { action: 'back', source: 'remote', inferredProfile: 'pc-remote' }

  return null
}

/** Resolves the effective display profile given user settings and currently active hardware. */
export function getEffectiveInputProfile(config: InputBindingConfig = loadInputConfig()): ResolvedInputProfile {
  if (config.profile !== 'auto') return config.profile
  if (typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android-tv' && activeProfileState === 'keyboard') {
    return 'firestick'
  }
  return activeProfileState
}

export function getLastInputSource(): InputSourceKind {
  return lastInputSourceState
}

export function getConnectedGamepadsSnapshot(): ConnectedGamepadInfo[] {
  return connectedGamepadsState
}

export function getLastInputActivity(): InputActivityEvent | null {
  return lastActivityState
}

export function setInputCaptureMode(active: boolean): void {
  captureModeActive = active
}

export function isInputCaptureMode(): boolean {
  return captureModeActive
}

export function describeGamepads(pads: readonly (Gamepad | null)[]): ConnectedGamepadInfo[] {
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
      buttons: gp.buttons?.length ?? 0,
      axes: gp.axes?.length ?? 0,
      connected: true,
    })
  }
  return snapshot
}

type GamepadReadStatus = 'unchecked' | 'available' | 'unsupported' | 'blocked'
let gamepadReadStatus: GamepadReadStatus = 'unchecked'
export function getGamepadReadStatus(): GamepadReadStatus {
  return gamepadReadStatus
}

export function readGamepadSample(): { status: GamepadReadStatus; pads: readonly (Gamepad | null)[] } {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return { status: 'unsupported', pads: [] }
    }
    const pads = navigator.getGamepads()
    if (!pads) return { status: 'blocked', pads: [] }
    return { status: 'available', pads }
  } catch {
    return { status: 'blocked', pads: [] }
  }
}

export function setConnectedGamepadsSnapshot(list: ConnectedGamepadInfo[], status: GamepadReadStatus = 'available'): void {
  const statusChanged = status !== gamepadReadStatus
  gamepadReadStatus = status
  const prevKey = connectedGamepadsState.map((g) => `${g.index}:${g.id}:${g.connected}`).join('|')
  const nextKey = list.map((g) => `${g.index}:${g.id}:${g.connected}`).join('|')
  connectedGamepadsState = list
  if ((statusChanged || prevKey !== nextKey) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:gamepads-changed', { detail: list }))
  }
  if (lastInputSourceState === 'gamepad' && !list.some((gamepad) => gamepad.id === lastActivityState?.deviceLabel)) {
    resetInputModality()
  }
}

export function resetInputModality(): void {
  const changed = activeProfileState !== 'keyboard' || lastInputSourceState !== 'keyboard'
  activeProfileState = 'keyboard'
  lastInputSourceState = 'keyboard'
  lastActivityState = null
  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:input-device-changed', {
      detail: { profile: activeProfileState, source: lastInputSourceState },
    }))
  }
}

export function reportInputActivity(event: Omit<InputActivityEvent, 'timestamp'>): void {
  const stamped: InputActivityEvent = {
    ...event,
    timestamp: Date.now(),
  }
  lastActivityState = stamped
  const prevProfile = activeProfileState
  const prevSource = lastInputSourceState
  activeProfileState = event.profile
  lastInputSourceState = event.source

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:input-activity', { detail: stamped }))
    if (prevProfile !== activeProfileState || prevSource !== lastInputSourceState) {
      window.dispatchEvent(
        new CustomEvent('kinora:input-device-changed', {
          detail: { profile: activeProfileState, source: lastInputSourceState },
        }),
      )
    }
  }
}

/** Dispatches a unified canonical input action event for screens (Player, LiveTV, App shell). */
export function dispatchUnifiedInputAction(
  action: InputAction,
  meta: { source: InputSourceKind; profile: ResolvedInputProfile; deviceLabel: string; rawInput: string; recordActivity?: boolean },
): boolean {
  const { recordActivity, ...actionMeta } = meta
  if (recordActivity !== false) {
    reportInputActivity({
      action,
      source: actionMeta.source,
      profile: actionMeta.profile,
      deviceLabel: actionMeta.deviceLabel,
      rawInput: actionMeta.rawInput,
    })
  }
  if (typeof window === 'undefined') return false
  const ev = new CustomEvent('kinora:input-action', {
    detail: { action, ...actionMeta },
    cancelable: true,
  })
  return !window.dispatchEvent(ev)
}
