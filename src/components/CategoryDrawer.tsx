import { useState, useMemo, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { Icon, resolveIconName, type IconName } from './Icon'
import type { Bouquet } from '../lib/bouquetManager'
import { getTopOverlay } from '../lib/overlayFocus'
import './CategoryDrawer.css'

interface CategoryDrawerProps {
  open: boolean
  onClose: () => void
  groups: string[]
  activeGroup: string
  onSelectGroup: (group: string) => void
  categoryCounts: Map<string, number>
  onOpenManager: () => void
  bouquets?: Bouquet[]
}

function getCategoryIcon(g: string): IconName {
  const lower = g.toLowerCase()
  if (lower === 'all') return 'tv'
  if (lower === 'favourites') return 'heart'
  if (lower === 'recently watched') return 'history'
  if (lower === 'catch-up') return 'rotateCw'
  if (lower === 'reminders') return 'bell'
  if (lower.includes('sport')) return 'sports'
  if (lower.includes('movie') || lower.includes('cinema')) return 'film'
  if (lower.includes('news')) return 'news'
  if (lower.includes('doc')) return 'documentary'
  if (lower.includes('music')) return 'music'
  if (lower.includes('kid') || lower.includes('animation')) return 'sparkles'
  if (lower.includes('game') || lower.includes('gaming')) return 'gaming'
  if (lower.includes('edu')) return 'education'
  return 'tag'
}

export function CategoryDrawer({
  open,
  onClose,
  groups,
  activeGroup,
  onSelectGroup,
  categoryCounts,
  onOpenManager,
  bouquets = [],
}: CategoryDrawerProps) {
  const [filter, setFilter] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const focusTimeoutRef = useRef<number | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const backdrop = drawerRef.current?.parentElement
    const main = backdrop?.closest('main')
    const shell = main?.closest('.shell')
    if (!backdrop || !main || !shell) return

    const place = () => {
      const top = shell.querySelector(':scope > .offline-banner') ? main.getBoundingClientRect().top : 0
      backdrop.style.paddingTop = top > 0 ? Math.ceil(top) + 'px' : ''
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    const trackNotice = () => {
      resize?.disconnect()
      const notice = shell.querySelector(':scope > .offline-banner')
      if (notice) resize?.observe(notice)
      place()
    }
    const changes = new MutationObserver(trackNotice)
    changes.observe(shell, { childList: true })
    trackNotice()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place)
    return () => {
      changes.disconnect()
      resize?.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place)
    }
  }, [open])

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusTimeoutRef.current = window.setTimeout(() => inputRef.current?.focus(), 50)
      return () => {
        if (focusTimeoutRef.current !== null) window.clearTimeout(focusTimeoutRef.current)
      }
    } else {
      setFilter('')
      if (focusTimeoutRef.current !== null) window.clearTimeout(focusTimeoutRef.current)
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus()
      previousFocusRef.current = null
    }
  }, [open])

  // Standard Ch+/Ch-/Recall must stay inside the local category dialog, not
  // fall through to the global tuner. Do not intercept explicit app/server commands.
  useEffect(() => {
    if (!open) return
    const retainChannel = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if ((action === 'channelUp' || action === 'channelDown' || action === 'recall') &&
          drawerRef.current && getTopOverlay() === drawerRef.current) event.preventDefault()
    }
    window.addEventListener('kinora:input-action', retainChannel)
    return () => window.removeEventListener('kinora:input-action', retainChannel)
  }, [open])

  // Handle escape key
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  const filteredGroups = useMemo(() => {
    const categories = groups.filter((group) => !group.startsWith('bouquet:'))
    if (!filter.trim()) return categories
    const q = filter.trim().toLowerCase()
    return categories.filter((g) => g.toLowerCase().includes(q))
  }, [groups, filter])
  const shortcuts: string[] = filteredGroups.filter((group) => group === 'All' || group === 'Favourites' || group === 'Recently Watched')
  const browseGroups = filteredGroups.filter((group) => !shortcuts.includes(group))
  const filteredBouquets = useMemo(() => {
    if (!filter.trim()) return bouquets
    const q = filter.trim().toLowerCase()
    return bouquets.filter((bouquet) => bouquet.name.toLowerCase().includes(q))
  }, [bouquets, filter])

  const keepTabInDrawer = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const panel = drawerRef.current
    const items = panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')
    const first = items?.[0]
    const last = items?.[items.length - 1]
    if (!first || !last) return
    if (event.shiftKey && (document.activeElement === first || !panel?.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !panel?.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  }

  if (!open) return null

  return (
    <div className="category-drawer-backdrop" onClick={onClose} role="presentation">
      <div
        className="category-drawer-panel material-surface"
        data-material-surface="channelDrawer"
        ref={drawerRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={keepTabInDrawer}
        role="dialog"
        aria-modal="true"
        aria-label="Channel Categories and Bouquets"
        data-input-scope="live-guide-categories"
      >
        <div className="category-drawer-viewport">
        <div className="category-drawer-head">
          <div className="category-drawer-title">
            <Icon name="layoutSidebar" size={18} />
            <div><h2>Categories</h2><p>Choose the channels shown in the guide.</p></div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close categories drawer"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="category-drawer-search">
          <Icon name="search" size={14} className="category-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="category-search-field"
            aria-label="Search categories and bouquets"
            placeholder="Filter categories and bouquets"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <button
              type="button"
              className="icon-btn-micro"
              onClick={() => setFilter('')}
              aria-label="Clear filter"
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </div>

        <div className="category-drawer-content">
          {filteredBouquets.length > 0 && (
            <div className="category-section">
              <span className="category-section-title">{filter ? 'Matching Bouquets' : 'Custom Bouquets'}</span>
              <div className="category-items">
                {filteredBouquets.map((b) => {
                  const isSelected = activeGroup === `bouquet:${b.id}`
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`category-item-btn ${isSelected ? 'is-selected' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        onSelectGroup(`bouquet:${b.id}`)
                        onClose()
                      }}
                    >
                      <Icon name={resolveIconName(b.icon, 'sparkles')} size={15} className="cat-icon" />
                      <span className="cat-name" title={b.name}>{b.name}</span>
                      <span className="cat-count">{b.channelIds.length}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {[
            { label: 'Quick picks', items: shortcuts },
            { label: 'Browse categories', items: browseGroups },
          ].map(({ label, items }) => items.length > 0 && (
            <div className="category-section" key={label}>
              <span className="category-section-title">{label}</span>
              <div className="category-items">
                {items.map((g) => {
                  const isSelected = activeGroup === g
                  const count = categoryCounts.get(g)
                  return (
                    <button
                      key={g}
                      type="button"
                      className={`category-item-btn ${isSelected ? 'is-selected' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        onSelectGroup(g)
                        onClose()
                      }}
                    >
                      <Icon name={getCategoryIcon(g)} size={16} className="cat-icon" />
                      <span className="cat-name" title={g}>{g}</span>
                      {count !== undefined && (
                        <span className="cat-count tnum">{count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {filteredGroups.length === 0 && filteredBouquets.length === 0 && (
            <p className="category-search-empty" role="status">No categories or bouquets match “{filter.trim()}”.</p>
          )}
        </div>

        <div className="category-drawer-footer">
          <button
            type="button"
            className="btn btn-secondary category-manage-btn"
            onClick={() => {
              onClose()
              onOpenManager()
            }}
          >
            <Icon name="edit" size={14} />
            <span>Manage Bouquets & Categories</span>
          </button>
        </div>
        </div>
      </div>
    </div>
  )
}
