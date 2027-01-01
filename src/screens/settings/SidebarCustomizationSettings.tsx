import { useLayoutEffect, useRef } from 'react'
import { useProfiles } from '../../state/profiles'
import {
  childId, defaultCustomization, navGroups, orderSidebarItems,
  PROTECTED_ROOT_DESTINATIONS, SIDEBAR_ITEM_IDS, sidebarOrderRank, useSidebarCustomization, type NavLeaf,
} from '../../lib/sidebarNavigation'
import { Icon } from '../../components/Icon'

export function SidebarCustomizationSettings() {
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const [customization, update, saveWasNotConfirmed] = useSidebarCustomization(profileId)

  const editor = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<{ profileId: string; id: string; action: 'up' | 'down' | 'favourite' } | null>(null)
  useLayoutEffect(() => {
    const next = pendingFocus.current
    pendingFocus.current = null
    if (!next || next.profileId !== profileId || !editor.current) return
    const row = [...editor.current.querySelectorAll<HTMLElement>('[data-navigation-item]')]
      .find((item) => item.dataset.navigationItem === next.id)
    const preferred = row?.querySelector<HTMLButtonElement>(`[data-navigation-action="${next.action}"]`)
    const reverse = next.action === 'up' ? 'down' : 'up'
    const target = preferred?.disabled ? row?.querySelector<HTMLButtonElement>(`[data-navigation-action="${reverse}"]`) : preferred
    if (target && !target.disabled) target.focus()
  }, [customization, profileId])

  const retainFocus = (button: HTMLButtonElement, id: string, action: 'up' | 'down' | 'favourite') => {
    if (document.activeElement === button) pendingFocus.current = { profileId, id, action }
  }

  const move = (id: string, direction: -1 | 1, siblings: string[], button: HTMLButtonElement) => {
    const index = siblings.indexOf(id)
    const neighbour = siblings[index + direction]
    if (index < 0 || !neighbour) return
    const order = [...SIDEBAR_ITEM_IDS].sort((a, b) => sidebarOrderRank(customization, a) - sidebarOrderRank(customization, b))
    const from = order.indexOf(id)
    const to = order.indexOf(neighbour)
    ;[order[from], order[to]] = [order[to]!, order[from]!]
    retainFocus(button, id, direction === -1 ? 'up' : 'down')
    update({ ...customization, order })
  }

  const row = (label: string, id: string, siblings: string[], child = false) => (
    <div className={`settings-navigation-row${child ? ' is-child' : ''}`} key={id} data-navigation-item={id}>
      <span>{label}</span>
      <div className="settings-navigation-actions">
        <button
          type="button"
          aria-label={`${customization.favorites.includes(id) ? 'Remove' : 'Add'} ${label} ${customization.favorites.includes(id) ? 'from' : 'to'} favourites`}
          aria-pressed={customization.favorites.includes(id)}
          data-navigation-action="favourite"
          onClick={(event) => {
            retainFocus(event.currentTarget, id, 'favourite')
            update({
              ...customization,
              favorites: customization.favorites.includes(id)
                ? customization.favorites.filter((item) => item !== id)
                : [...customization.favorites, id],
            })
          }}
        >
          <Icon name="star" size={14} />
        </button>
        <button
          type="button"
          aria-label={`${customization.hidden.includes(id) ? 'Show' : 'Hide'} ${label}`}
          aria-pressed={customization.hidden.includes(id)}
          disabled={PROTECTED_ROOT_DESTINATIONS.has(id)}
          onClick={() => update({
            ...customization,
            hidden: customization.hidden.includes(id)
              ? customization.hidden.filter((item) => item !== id)
              : [...customization.hidden, id],
          })}
        >
          {customization.hidden.includes(id) ? 'Show' : 'Hide'}
        </button>
        <button
          type="button"
          aria-label={`Move ${label} up`}
          disabled={siblings.indexOf(id) === 0}
          data-navigation-action="up"
          onClick={(event) => move(id, -1, siblings, event.currentTarget)}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label={`Move ${label} down`}
          disabled={siblings.indexOf(id) === siblings.length - 1}
          data-navigation-action="down"
          onClick={(event) => move(id, 1, siblings, event.currentTarget)}
        >
          ↓
        </button>
      </div>
    </div>
  )

  return (
    <div ref={editor} className="settings-navigation-customization" role="group" aria-label="Navigation customization">
      <p>Changes apply to this profile. Favourites stay above other destinations in their group. Home, Sources, and Help stay visible.</p>
      {saveWasNotConfirmed && <p role="status" className="settings-navigation-save-error">Save not confirmed. Check storage and retry.</p>}
      <div className="settings-navigation-toolbar">
        <label className="settings-navigation-density">
          <span>Navigation density</span>
          <select
            id="settings-navigation-density" aria-label="Navigation density"
            value={customization.density}
            onChange={(event) => update({ ...customization, density: event.target.value === 'compact' ? 'compact' : 'comfortable' })}
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => update(defaultCustomization)}
        >
          Reset navigation
        </button>
      </div>
      {navGroups.map((group) => {
        const sections = orderSidebarItems(group.sections, (section) => section.id, customization)
        const sameTier = (items: string[], id: string) => items.filter((item) => customization.favorites.includes(item) === customization.favorites.includes(id))
        const sectionIds = sections.map((section) => section.id)
        return (
          <section key={group.id} className="settings-navigation-group" aria-label={group.title ?? 'Main destinations'}>
            <h3>{group.title ?? 'Main destinations'}</h3>
            {sections.map((section) => {
              const getId = (leaf: NavLeaf) => childId(section, leaf)
              const children = orderSidebarItems(section.children ?? [], getId, customization)
              const childIds = children.map(getId)
              return (
                <div key={section.id} className="settings-navigation-branch">
                  {row(section.label, section.id, sameTier(sectionIds, section.id))}
                  {children.map((leaf) => row(leaf.label, getId(leaf), sameTier(childIds, getId(leaf)), true))}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
