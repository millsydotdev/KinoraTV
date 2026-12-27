/** In-process menu occurrence authority. Equal row data never revives an old open. */
export function createChannelContextOccurrence<T extends object>() {
  let serial = 0
  let latest: object | null = null
  let active: object | null = null
  return {
    open(receipt: T): T & { serial: number } {
      const opened = { ...receipt, serial: ++serial }
      latest = active = opened
      return opened
    },
    isCurrent(receipt: object) { return active === receipt },
    close(receipt: object) {
      if (active !== receipt) return false
      active = null
      return true
    },
    retire() { latest = active = null },
    mayRestoreFocus(receipt: object) { return active === null && latest === receipt },
  }
}

/** Shared by the real menu action callback and the direct retained-callback regression. */
export function guardChannelContextAction(current: () => boolean, close: () => void, run?: () => void) {
  return () => {
    if (!current()) { close(); return }
    run?.()
  }
}

/** Deferred focus uses the closed occurrence and its still-current row owner. */
export function scheduleChannelContextFocus(
  anchor: HTMLButtonElement,
  mayRestore: () => boolean,
  rowCurrent: () => boolean,
  overlayPresent: () => boolean,
) {
  window.requestAnimationFrame(() => {
    if (!mayRestore() || !rowCurrent()) return
    // The authority read may reenter. Recheck the exact occurrence and actual
    // DOM/focus after it; outside dismissal preserves the clicked control.
    if (overlayPresent() || !mayRestore() || document.activeElement !== document.body ||
        !anchor.isConnected || anchor.closest('[hidden], [inert], [aria-hidden="true"]')) return
    anchor.focus({ preventScroll: true })
  })
}
