export const overlaySelector = [
  'dialog[open]', '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]',
  '#header-search-dropdown', '.modal-backdrop', '.ds-command-backdrop',
  '[data-voice-interaction="active"]',
  '.ds-notif-drawer', '.ds-task-center.is-open', '.header-profile-dropdown', '.ds-drawer-panel', '.ds-bottom-sheet',
  '.player-drawer.is-open', '.epg-drawer.is-open', '.qcd-drawer.is-open',
  '.home-side-hub:not(.is-collapsed)',
  '.audio-now-playing-overlay', '.ambient-screensaver', '.ambient-screensaver-backdrop',
].join(', ')

export function getTopOverlay(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  let top: HTMLElement | null = null
  let topLayer = -Infinity
  for (const candidate of document.querySelectorAll<HTMLElement>(overlaySelector)) {
    if (candidate.closest('[hidden], [inert], [aria-hidden="true"]')) continue
    let layer = 0
    let visible = true
    for (let node: HTMLElement | null = candidate; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden') {
        visible = false
        break
      }
      if (node instanceof HTMLDialogElement && node.open) {
        layer = Infinity
        break
      }
      layer = Math.max(layer, Number.parseInt(style.zIndex, 10) || 0)
    }
    if (visible && layer >= topLayer) {
      top = candidate
      topLayer = layer
    }
  }
  return top
}
