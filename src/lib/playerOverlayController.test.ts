import { describe, expect, it } from 'vitest'
import {
  INITIAL_PLAYER_OVERLAY_STATE,
  allowsTransientFeedback,
  hasOverlayToUnwind,
  reducePlayerOverlay,
  shouldAutoHideHud,
  type ControlHubCategoryId,
  type PlayerOverlayMode,
} from './playerOverlayController'

describe('playerOverlayController (centralised 12-mode overlay state machine)', () => {
  it('supports all 12 primary overlay modes deterministically', () => {
    const modes: PlayerOverlayMode[] = [
      'standard',
      'cinema',
      'minimal',
      'info',
      'browse',
      'mini-guide',
      'controls',
      'diagnostics',
      'multiview',
      'compact',
      'restricted',
      'recovery',
    ]
    for (const mode of modes) {
      const next = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'SET_MODE', mode })
      expect(next.mode).toBe(mode)
    }
  })

  it('enforces mutual exclusivity between Layer 3 Broadcast Hub and Layer 4 Drawers', () => {
    let s = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'OPEN_HUB', level: 'browse' })
    expect(s.hubLevel).toBe('browse')
    expect(s.drawer).toBe('none')

    // Opening a drawer closes the Broadcast Hub cleanly
    s = reducePlayerOverlay(s, { type: 'OPEN_DRAWER', drawer: 'controls', category: 'audio' })
    expect(s.drawer).toBe('controls')
    expect(s.controlCategory).toBe('audio')
    expect(s.hubLevel).toBe('hidden')

    // Re-opening the Broadcast Hub closes the drawer cleanly
    s = reducePlayerOverlay(s, { type: 'OPEN_HUB', level: 'mini-grid' })
    expect(s.hubLevel).toBe('mini-grid')
    expect(s.drawer).toBe('none')
    expect(s.controlCategory).toBeNull()
  })

  it('unwinds nested submenu -> drawer -> hub -> cinema deterministically', () => {
    let s = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, {
      type: 'OPEN_DRAWER',
      drawer: 'controls',
      category: 'subtitles',
    })
    expect(hasOverlayToUnwind(s)).toBe(true)

    // 1. Submenu unwinds back to 11-category root
    s = reducePlayerOverlay(s, { type: 'UNWIND' })
    expect(s.drawer).toBe('controls')
    expect(s.controlCategory).toBeNull()

    // 2. Root drawer unwinds to standard
    s = reducePlayerOverlay(s, { type: 'UNWIND' })
    expect(s.drawer).toBe('none')
    expect(s.mode).toBe('standard')
    expect(hasOverlayToUnwind(s)).toBe(false)

    // 3. Multi-level Broadcast Hub unwinds browse -> now-next -> hidden
    s = reducePlayerOverlay(s, { type: 'OPEN_HUB', level: 'browse' })
    s = reducePlayerOverlay(s, { type: 'UNWIND' })
    expect(s.hubLevel).toBe('now-next')
    s = reducePlayerOverlay(s, { type: 'UNWIND' })
    expect(s.hubLevel).toBe('hidden')

    // 4. Cinema Mode unwinds back to standard with visible HUD
    s = reducePlayerOverlay(s, { type: 'TOGGLE_CINEMA' })
    expect(s.mode).toBe('cinema')
    expect(s.controlsVisible).toBe(false)
    s = reducePlayerOverlay(s, { type: 'UNWIND' })
    expect(s.mode).toBe('standard')
    expect(s.controlsVisible).toBe(true)
  })

  it('suspends auto-hide timers whenever drawers, hubs, or blocking modals are open', () => {
    expect(shouldAutoHideHud(INITIAL_PLAYER_OVERLAY_STATE)).toBe(true)

    const withDrawer = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'OPEN_DRAWER', drawer: 'controls' })
    expect(shouldAutoHideHud(withDrawer)).toBe(false)

    const withHub = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'OPEN_HUB', level: 'browse' })
    expect(shouldAutoHideHud(withHub)).toBe(false)

    const withModal = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'SET_BLOCKING_MODAL', modal: 'restricted' })
    expect(shouldAutoHideHud(withModal)).toBe(false)
    expect(allowsTransientFeedback(withModal)).toBe(false)

    // Unpinned L1 compact channel banner permits the independent HUD timer and does not trap Escape exit
    const compact = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'OPEN_HUB', level: 'compact' })
    expect(shouldAutoHideHud(compact)).toBe(true)
    const hudHidden = reducePlayerOverlay(compact, { type: 'AUTO_HIDE_HUD' })
    expect(hudHidden).toMatchObject({ controlsVisible:false, hubLevel:'compact' })
    expect(reducePlayerOverlay(hudHidden, { type:'AUTO_DISMISS_COMPACT_HUB' })).toMatchObject({ controlsVisible:false, hubLevel:'hidden' })
    const expanded = reducePlayerOverlay(compact, { type:'OPEN_HUB', level:'now-next' })
    expect(reducePlayerOverlay(expanded, { type:'AUTO_DISMISS_COMPACT_HUB' })).toBe(expanded)
    expect(hasOverlayToUnwind(compact)).toBe(false)

    // Pinning the hub holds HUD visible and registers as an active overlay to unwind on Escape
    const pinnedCompact = reducePlayerOverlay(compact, { type: 'TOGGLE_HUB_PIN' })
    expect(reducePlayerOverlay(pinnedCompact, { type:'AUTO_DISMISS_COMPACT_HUB' })).toBe(pinnedCompact)
    expect(shouldAutoHideHud(pinnedCompact)).toBe(false)
    expect(hasOverlayToUnwind(pinnedCompact)).toBe(true)
  })

  it('supports opening all 11 Control Hub categories', () => {
    const categories: ControlHubCategoryId[] = [
      'video',
      'audio',
      'subtitles',
      'playback',
      'livetv',
      'recording',
      'sources',
      'display',
      'devices',
      'tools',
      'a11y',
    ]
    for (const category of categories) {
      const next = reducePlayerOverlay(INITIAL_PLAYER_OVERLAY_STATE, { type: 'OPEN_CONTROL_CATEGORY', category })
      expect(next.drawer).toBe('controls')
      expect(next.controlCategory).toBe(category)
    }
  })
})
