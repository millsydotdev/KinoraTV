// Central application command dispatcher for Kinora 0.6.0.
// Unifies keyboard shortcuts, remote controls, UI controls, and future AI/Jarvis integrations.
// Follows strict project typography rules: zero em-dashes across all code and comments.

export type CommandType =
  | 'navigate'
  | 'playMedia'
  | 'pausePlayback'
  | 'resumePlayback'
  | 'togglePlayback'
  | 'changeChannel'
  | 'searchMedia'
  | 'setVolume'
  | 'adjustVolume'
  | 'toggleMute'
  | 'setMuted'
  | 'toggleViewMode'
  | 'openSettings'
  | 'openQuickSettings'
  | 'togglePiP'

export interface CommandPayloadMap {
  navigate: { to: string; replace?: boolean }
  playMedia: { ref?: string; streamUrl?: string; title?: string; subtitle?: string; isLive?: boolean; channelId?: string }
  pausePlayback: Record<string, never>
  resumePlayback: Record<string, never>
  togglePlayback: Record<string, never>
  changeChannel: { direction?: 'up' | 'down'; channelId?: string; channelNumber?: number }
  searchMedia: { query: string; mediaKind?: string }
  setVolume: { level: number }
  adjustVolume: { delta: number }
  toggleMute: Record<string, never>
  setMuted: { muted: boolean }
  toggleViewMode: { mode?: 'tv' | 'desktop' }
  openSettings: { section?: string }
  openQuickSettings: Record<string, never>
  togglePiP: { state?: 'docked' | 'minimized' | 'hidden' | 'fullscreen' }
}

export interface KinoraCommand<K extends CommandType = CommandType> {
  type: K
  payload?: CommandPayloadMap[K]
  source?: 'keyboard' | 'remote' | 'ui' | 'api' | 'voice'
  timestamp?: number
}

// Returning false explicitly refuses a typed command. A legacy void return
// still acknowledges dispatch; an accepted request is not a completion receipt.
type CommandHandler<K extends CommandType = CommandType> = (cmd: KinoraCommand<K>) => void | boolean

const handlers = new Map<CommandType, Set<CommandHandler<any>>>()

export function hasCommandHandler(type: CommandType): boolean {
  return Boolean(handlers.get(type)?.size)
}

/** Registers a listener for a specific command type. Returns an unregister cleanup function. */
export function registerCommandHandler<K extends CommandType>(
  type: K,
  handler: CommandHandler<K>
): () => void {
  let bucket = handlers.get(type)
  if (!bucket) {
    bucket = new Set()
    handlers.set(type, bucket)
  }
  bucket.add(handler as CommandHandler<any>)
  return () => {
    bucket?.delete(handler as CommandHandler<any>)
    if (bucket?.size === 0) {
      handlers.delete(type)
    }
  }
}

/** Dispatches a Kinora application command to registered listeners and global window events. */
export function dispatchKinoraCommand<K extends CommandType>(
  command: KinoraCommand<K>,
  options: { requireHandler?: boolean } = {},
): boolean {
  const stamped: KinoraCommand<K> = {
    ...command,
    timestamp: command.timestamp ?? Date.now(),
  }

  // 1. Notify typed memory listeners
  const bucket = handlers.get(command.type)
  if (options.requireHandler && !bucket?.size) return false
  let succeeded = true
  if (bucket && bucket.size > 0) {
    bucket.forEach((fn) => {
      try {
        if (fn(stamped) === false) succeeded = false
      } catch (err) {
        succeeded = false
        console.error(`Error in command handler for ${command.type}:`, err)
      }
    })
  }

  // A guarded command refused by its typed authority must not fall through
  // to an unqualified DOM listener as an apparently accepted action.
  if (options.requireHandler && !succeeded) return false

  // 2. Dispatch DOM custom event for decoupled listeners
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('kinora:command', { detail: stamped }))
      // Also emit individual event for easy backward-compatible bindings
      window.dispatchEvent(new CustomEvent(`kinora:command:${command.type}`, { detail: stamped }))
    } catch {
      // In non-DOM testing environments
    }
  }

  return succeeded
}

// Convenience helper wrappers

export function kinoraNavigate(to: string, replace = false): boolean {
  return dispatchKinoraCommand({
    type: 'navigate',
    payload: { to, replace },
    source: 'ui',
  })
}

export function kinoraPlayMedia(payload: CommandPayloadMap['playMedia']): boolean {
  return dispatchKinoraCommand({
    type: 'playMedia',
    payload,
    source: 'ui',
  })
}

export function kinoraPausePlayback(): boolean {
  return dispatchKinoraCommand({
    type: 'pausePlayback',
    payload: {},
    source: 'ui',
  })
}

export function kinoraResumePlayback(): boolean {
  return dispatchKinoraCommand({
    type: 'resumePlayback',
    payload: {},
    source: 'ui',
  })
}

export function kinoraTogglePlayback(): boolean {
  return dispatchKinoraCommand({
    type: 'togglePlayback',
    payload: {},
    source: 'ui',
  })
}

export function kinoraChangeChannel(direction: 'up' | 'down', channelNumber?: number): boolean {
  return dispatchKinoraCommand({
    type: 'changeChannel',
    payload: { direction, channelNumber },
    source: 'ui',
  })
}

export function kinoraSetVolume(level: number): boolean {
  return dispatchKinoraCommand({
    type: 'setVolume',
    payload: { level: Math.max(0, Math.min(1, level)) },
    source: 'ui',
  })
}

export function kinoraToggleMute(): boolean {
  return dispatchKinoraCommand({
    type: 'toggleMute',
    payload: {},
    source: 'ui',
  })
}

export function kinoraToggleViewMode(mode?: 'tv' | 'desktop'): boolean {
  return dispatchKinoraCommand({
    type: 'toggleViewMode',
    payload: { mode },
    source: 'ui',
  })
}

export function kinoraSearchMedia(query: string): boolean {
  return dispatchKinoraCommand({
    type: 'searchMedia',
    payload: { query },
    source: 'ui',
  })
}

export function kinoraOpenSettings(section?: string): boolean {
  return dispatchKinoraCommand({
    type: 'openSettings',
    payload: { section },
    source: 'ui',
  })
}

export function kinoraTogglePiP(state?: 'docked' | 'minimized' | 'hidden' | 'fullscreen'): boolean {
  return dispatchKinoraCommand({
    type: 'togglePiP',
    payload: { state },
    source: 'ui',
  })
}
