// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { MenuStudy } from './LabOverlayFamilies'
import { PrismPopoverParityStudy } from './PrismPopoverParityStudy'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('Menu comparison fixture uses the pinned 48px icon-only More trigger and matching basic items', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    act(() => root.render(<MenuStudy />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-anchored-menu-trigger')!
    expect(trigger.getAttribute('aria-label')).toBe('More')
    expect(trigger.hasAttribute('data-menu-trigger-icon-only')).toBe(true)
    expect(trigger.getAttribute('data-menu-align')).toBe('center')
    expect(trigger.querySelector('.kp-menu-trigger-glyph')).not.toBeNull()
    act(() => trigger.click())
    expect(Array.from(document.querySelectorAll('.kp-anchored-menu-panel [role=menuitem]'), item => item.textContent?.trim())).toEqual([
      'Save to library', 'Share', 'Download', 'Move to', 'Delete',
    ])
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('Popover comparison fixture uses the pinned Remind me task, Alarm trigger and three icon-bearing choices', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const previousMotion = document.documentElement.dataset.motion
  document.documentElement.dataset.motion = 'reduce'
  try {
    act(() => root.render(<PrismPopoverParityStudy open />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const dialog = host.querySelector<HTMLElement>('[role=dialog]')!
    expect(trigger.textContent).toContain('Remind me')
    expect(dialog.querySelector('h2')?.textContent).toBe('Remind me')
    expect(dialog.querySelector('p')?.textContent).toBe('We will send one notification, then leave you alone.')
    expect(dialog.querySelector('.kp-popover-close')).toBeNull()
    const actions = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.kp-popover-action'))
    expect(actions.map(action => action.textContent?.trim())).toEqual(['In an hour', 'Tonight at 8', 'Tomorrow morning'])
    expect(actions.every(action => action.querySelector('svg'))).toBe(true)
    act(() => actions[1]!.click())
    expect(host.querySelector('[data-popover-parity-study]')?.getAttribute('data-parity-selection')).toBe('Tonight at 8')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(() => root.unmount())
    host.remove()
    if (previousMotion === undefined) delete document.documentElement.dataset.motion
    else document.documentElement.dataset.motion = previousMotion
  }
})
