import { vi } from 'vitest'

/**
 * Happy DOM supplies no CSS layout (even a mounted positioned element with
 * explicit dimensions reports an all-zero rect). These caller interaction
 * tests need a usable ordinary menu surface; actual layout and collision
 * behavior is tested separately in ContextMenu and the hosted browser.
 *
 * Supply only the mounted menu's border box and its actual rows. Preserve
 * native bounds for every other element and all real React action handlers.
 * Install in an individual test; restore the returned spy at teardown.
 */
export function installContextMenuLayoutFixture() {
  const nativeBounds = HTMLElement.prototype.getBoundingClientRect
  const size = (value: string, fallback: number) => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const rowHeight = (row: Element) => row.matches('[role="separator"]') ? 9 : 34
  const panelRows = (panel: HTMLElement) => Array.from(panel.querySelector('.ds-context-list')?.children ?? [])
  const headerHeight = (panel: HTMLElement) => panel.querySelector('.ds-context-header') ? 34 : 0
  const panelRect = (panel: HTMLElement) => {
    const rows = panelRows(panel)
    // The actual CSS supplies 6px padding and 1px border per side,
    // 2px row gap, 34px desktop row minimum, and 17rem media-card width.
    const naturalHeight = 14 + headerHeight(panel) + rows.reduce((sum, row) => sum + rowHeight(row), 0)
      + Math.max(0, rows.length - 1) * 2
    const width = Math.min(panel.matches('.is-media-card-menu') ? 272 : 256, size(panel.style.maxWidth, 292))
    const height = Math.min(naturalHeight, size(panel.style.maxHeight, window.innerHeight - 16))
    return new DOMRect(size(panel.style.left, 0), size(panel.style.top, 0), width, height)
  }
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('.ds-context-menu[role="menu"]')) return panelRect(this)
    const panel = this.matches('[role="menuitem"]') ? this.closest<HTMLElement>('.ds-context-menu[role="menu"]') : null
    if (!panel) return nativeBounds.call(this)
    const rows = panelRows(panel)
    const index = rows.indexOf(this)
    if (index < 0) return nativeBounds.call(this)
    const rect = panelRect(panel)
    const preceding = rows.slice(0, index).reduce((sum, row) => sum + rowHeight(row) + 2, 0)
    return new DOMRect(rect.left + 7, rect.top + 7 + headerHeight(panel) + preceding - panel.scrollTop,
      rect.width - 14, rowHeight(this))
  })
}
