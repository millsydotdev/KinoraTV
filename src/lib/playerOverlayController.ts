// Centralised deterministic overlay state controller for Kinora Player Control Centre.
// Governs all 12 primary overlay modes, 6-layer monotonic z-index exclusivity,
// 11 Control Hub submenu categories, Broadcast Hub progressive expansion,
// auto-hide timer coordination, and deterministic Escape/Back layer unwinding.
// Zero em-dashes across all code and comments.

export type PlayerOverlayMode =
  | 'standard'
  | 'cinema'
  | 'minimal'
  | 'info'
  | 'browse'
  | 'mini-guide'
  | 'controls'
  | 'diagnostics'
  | 'multiview'
  | 'compact'
  | 'restricted'
  | 'recovery'

export type BroadcastHubLevel =
  | 'hidden'
  | 'compact'
  | 'now-next'
  | 'synopsis'
  | 'browse'
  | 'mini-grid'
  | 'context'

export type PlayerDrawerKind =
  | 'none'
  | 'controls'
  | 'channels'
  | 'epg'
  | 'servers'
  | 'diagnostics'

export type ControlHubCategoryId =
  | 'video'
  | 'audio'
  | 'subtitles'
  | 'playback'
  | 'livetv'
  | 'recording'
  | 'sources'
  | 'display'
  | 'devices'
  | 'tools'
  | 'a11y'

export type BlockingModalKind = 'none' | 'restricted' | 'recovery' | 'inactivity'

export interface PlayerOverlayState {
  mode: PlayerOverlayMode
  controlsVisible: boolean
  hubLevel: BroadcastHubLevel
  hubPinned: boolean
  drawer: PlayerDrawerKind
  controlCategory: ControlHubCategoryId | null
  blockingModal: BlockingModalKind
}

export type PlayerOverlayAction =
  | { type: 'SHOW_HUD' }
  | { type: 'AUTO_HIDE_HUD' }
  | { type: 'AUTO_DISMISS_COMPACT_HUB' }
  | { type: 'SET_MODE'; mode: PlayerOverlayMode }
  | { type: 'TOGGLE_CINEMA' }
  | { type: 'OPEN_HUB'; level: Exclude<BroadcastHubLevel, 'hidden'> }
  | { type: 'TOGGLE_HUB_PIN' }
  | { type: 'CLOSE_HUB' }
  | { type: 'OPEN_DRAWER'; drawer: Exclude<PlayerDrawerKind, 'none'>; category?: ControlHubCategoryId | null }
  | { type: 'OPEN_CONTROL_CATEGORY'; category: ControlHubCategoryId | null }
  | { type: 'CLOSE_DRAWER' }
  | { type: 'SET_BLOCKING_MODAL'; modal: BlockingModalKind }
  | { type: 'UNWIND' }

export const INITIAL_PLAYER_OVERLAY_STATE: PlayerOverlayState = {
  mode: 'standard',
  controlsVisible: true,
  hubLevel: 'hidden',
  hubPinned: false,
  drawer: 'none',
  controlCategory: null,
  blockingModal: 'none',
}

/** Returns true only when no interactive overlay, drawer, pinned hub, or blocking modal is holding focus. */
export function shouldAutoHideHud(state: PlayerOverlayState): boolean {
  if (state.blockingModal !== 'none') return false
  if (state.drawer !== 'none') return false
  if (state.hubPinned) return false
  if (state.hubLevel !== 'hidden' && state.hubLevel !== 'compact') return false
  if (state.mode === 'cinema' || state.mode === 'multiview' || state.mode === 'recovery') return false
  return true
}

/** Transient Layer 5 feedback is strictly suppressed whenever a Layer 6 blocking modal is active. */
export function allowsTransientFeedback(state: PlayerOverlayState): boolean {
  return state.blockingModal === 'none'
}

export function reducePlayerOverlay(
  state: PlayerOverlayState,
  action: PlayerOverlayAction,
): PlayerOverlayState {
  switch (action.type) {
    case 'SHOW_HUD':
      if (state.mode === 'cinema') return state
      return { ...state, controlsVisible: true }

    case 'AUTO_HIDE_HUD':
      if (!shouldAutoHideHud(state)) return state
      return { ...state, controlsVisible: false }

    case 'AUTO_DISMISS_COMPACT_HUB':
      if (state.hubLevel !== 'compact' || !shouldAutoHideHud(state)) return state
      return { ...state, hubLevel: 'hidden', mode: 'standard' }

    case 'TOGGLE_CINEMA':
      if (state.mode === 'cinema') {
        return {
          ...state,
          mode: 'standard',
          controlsVisible: true,
        }
      }
      return {
        ...state,
        mode: 'cinema',
        controlsVisible: false,
        hubLevel: 'hidden',
        drawer: 'none',
        controlCategory: null,
      }

    case 'OPEN_HUB':
      return {
        ...state,
        mode: action.level === 'browse' || action.level === 'mini-grid' ? 'browse' : 'info',
        controlsVisible: true,
        hubLevel: action.level,
        drawer: 'none',
        controlCategory: null,
      }

    case 'TOGGLE_HUB_PIN':
      return {
        ...state,
        hubPinned: !state.hubPinned,
      }

    case 'CLOSE_HUB':
      return {
        ...state,
        mode: state.drawer === 'none' ? 'standard' : state.mode,
        hubLevel: 'hidden',
        hubPinned: false,
      }

    case 'OPEN_DRAWER': {
      const modeMap: Record<Exclude<PlayerDrawerKind, 'none'>, PlayerOverlayMode> = {
        controls: 'controls',
        channels: 'mini-guide',
        epg: 'mini-guide',
        servers: 'controls',
        diagnostics: 'diagnostics',
      }
      return {
        ...state,
        mode: modeMap[action.drawer],
        controlsVisible: true,
        hubLevel: 'hidden',
        drawer: action.drawer,
        controlCategory: action.drawer === 'controls' ? (action.category ?? null) : null,
      }
    }

    case 'OPEN_CONTROL_CATEGORY':
      return {
        ...state,
        mode: 'controls',
        controlsVisible: true,
        hubLevel: 'hidden',
        drawer: 'controls',
        controlCategory: action.category,
      }

    case 'CLOSE_DRAWER':
      return {
        ...state,
        mode: 'standard',
        drawer: 'none',
        controlCategory: null,
      }

    case 'SET_BLOCKING_MODAL':
      return {
        ...state,
        blockingModal: action.modal,
        mode: action.modal === 'restricted' ? 'restricted' : action.modal === 'recovery' ? 'recovery' : state.mode,
        hubLevel: action.modal !== 'none' ? 'hidden' : state.hubLevel,
        drawer: action.modal !== 'none' ? 'none' : state.drawer,
        controlCategory: action.modal !== 'none' ? null : state.controlCategory,
      }

    case 'SET_MODE': {
      const m = action.mode
      if (m === 'cinema') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'cinema', controlsVisible: false }
      }
      if (m === 'minimal') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'minimal', controlsVisible: true }
      }
      if (m === 'info') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'info', hubLevel: 'synopsis' }
      }
      if (m === 'browse') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'browse', hubLevel: 'browse' }
      }
      if (m === 'mini-guide') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'mini-guide', drawer: 'epg' }
      }
      if (m === 'controls') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'controls', drawer: 'controls' }
      }
      if (m === 'diagnostics') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'diagnostics', drawer: 'diagnostics' }
      }
      if (m === 'restricted') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'restricted', blockingModal: 'restricted' }
      }
      if (m === 'recovery') {
        return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: 'recovery', blockingModal: 'recovery' }
      }
      return { ...INITIAL_PLAYER_OVERLAY_STATE, mode: m, controlsVisible: true }
    }

    case 'UNWIND': {
      // Deterministic top-down layer unwind:
      // 1. Submenu back to Control Hub root
      if (state.drawer === 'controls' && state.controlCategory !== null) {
        return { ...state, controlCategory: null }
      }
      // 2. Close Layer 4 drawer
      if (state.drawer !== 'none') {
        return { ...state, drawer: 'none', controlCategory: null, mode: 'standard' }
      }
      // 3. Step back Layer 3 Broadcast Hub (context/mini-grid/browse -> now-next -> hidden)
      if (state.hubLevel === 'context' || state.hubLevel === 'mini-grid' || state.hubLevel === 'browse') {
        return { ...state, hubLevel: 'now-next', mode: 'info' }
      }
      if (state.hubLevel !== 'hidden') {
        return { ...state, hubLevel: 'hidden', hubPinned: false, mode: 'standard' }
      }
      // 4. Exit Cinema Mode
      if (state.mode === 'cinema') {
        return { ...state, mode: 'standard', controlsVisible: true }
      }
      return state
    }
  }
}

/** Returns true if Escape/Back has an active interactive overlay layer left to unwind before exiting Player. */
export function hasOverlayToUnwind(state: PlayerOverlayState): boolean {
  const hasInteractiveHub =
    state.hubLevel !== 'hidden' && (state.hubLevel !== 'compact' || state.hubPinned)
  return (
    state.drawer !== 'none' ||
    hasInteractiveHub ||
    state.mode === 'cinema'
  )
}
