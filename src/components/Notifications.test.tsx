// @vitest-environment happy-dom
import { act, StrictMode, useLayoutEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationProvider, useNotifications } from './Notifications'
import { ToastProvider, useToast } from './Toast'
import { UIStateProvider } from '../state/uiState'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement
let actionRuns = 0

function Harness() {
  const toast = useToast()
  const notifications = useNotifications()
  return (
    <>
      <button id="open-center" onClick={notifications.openCenter}>Open center</button>
      <button id="send-toast" onClick={() => toast('Saved settings', { label: 'Undo', run: () => { actionRuns += 1 } })}>Send toast</button>
      <button id="send-pausable" onClick={() => notifications.push('Kinora', 'Temporary message', { duration: 1000, inAppOnly: true })}>Send temporary</button>
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  actionRuns = 0
  vi.useFakeTimers()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function renderProviders() {
  await act(async () => root.render(
    <NotificationProvider>
      <ToastProvider><Harness /></ToastProvider>
    </NotificationProvider>,
  ))
}

describe('unified toast and notification provider', () => {
  it('stores a legacy toast once and delivers it only in the in-app live region', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-toast')!.click())

    expect(host.querySelectorAll('[data-notification-announcer="polite"][aria-live="polite"]')).toHaveLength(1)
    expect(host.querySelector('.toast')?.textContent).toContain('Saved settings')
    expect(host.querySelector('.ds-toast')).toBeNull()
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1') || '[]').some((n: { message: string }) => n.message === 'Saved settings')).toBe(true)
  })

  it('keeps the dismissible history modal under Drawer appearance rather than the live toast role', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-pausable')!.click())
    const toast = host.querySelector<HTMLElement>('.ds-toast')!
    expect(toast.dataset.materialSurface).toBe('notification')

    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => { opener.focus(); opener.click() })
    const center = host.querySelector<HTMLElement>('[role="dialog"][aria-label="Notification Center"]')!
    expect(center.dataset.materialSurface).toBe('drawer')
    expect(center.getAttribute('aria-modal')).toBe('true')
    expect(toast.dataset.materialSurface).toBe('notification')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close notification center')
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(opener)
  })

  it('reserves measured right-panel geometry, but not when the same center becomes a bottom sheet', async () => {
    await act(async () => root.render(
      <UIStateProvider>
        <NotificationProvider>
          <ToastProvider><Harness /></ToastProvider>
        </NotificationProvider>
      </UIStateProvider>,
    ))
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    const reservation = () => document.documentElement.style.getPropertyValue('--ui-right-drawer-width')
    await act(async () => { opener.focus(); opener.click() })
    const drawer = host.querySelector<HTMLElement>('.ds-notif-drawer')!
    const backdrop = drawer.parentElement!
    let width = 404
    Object.defineProperty(drawer, 'offsetWidth', { configurable: true, get: () => width })
    await act(async () => {
      backdrop.style.alignItems = 'flex-start'
      backdrop.style.paddingRight = '24px'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('428px')
    await act(async () => {
      width = 392
      backdrop.style.paddingRight = '16px'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('408px')
    await act(async () => {
      backdrop.style.alignItems = 'flex-end'
      window.dispatchEvent(new Event('resize'))
    })
    expect(reservation()).toBe('0px')
    expect(host.querySelector('.ds-notif-drawer')).toBe(drawer)
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(host.querySelector('.ds-notif-drawer')).toBeNull()
    expect(reservation()).toBe('0px')
    expect(document.activeElement).toBe(opener)
  })

  it('runs an action once and removes it from persisted notification history', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-toast')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.toast button')!.click())
    expect(actionRuns).toBe(1)

    await act(async () => host.querySelector<HTMLButtonElement>('#open-center')!.click())
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.textContent).not.toContain('Undo')
  })

  it('pauses transient dismissal while hovered and restores focus after Escape', async () => {
    await renderProviders()
    await act(async () => host.querySelector<HTMLButtonElement>('#send-pausable')!.click())
    const toast = host.querySelector('.ds-toast')!
    const pauseTarget = toast.querySelector<HTMLButtonElement>('button')!
    await act(async () => pauseTarget.focus())
    await act(async () => vi.advanceTimersByTime(1500))
    expect(host.querySelector('.ds-toast')).not.toBeNull()
    await act(async () => pauseTarget.blur())
    await act(async () => vi.advanceTimersByTime(1000))
    expect(host.querySelector('.ds-toast')).toBeNull()

    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    await act(async () => opener.focus())
    await act(async () => opener.click())
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('stacks legacy and standard toasts outside announcement lanes, deduplicates by dedupeKey, and filters library notifications', async () => {
    function DedupeHarness() {
      const toast = useToast()
      const notifications = useNotifications()
      return (
        <>
          <button id="both" onClick={() => {
            toast('Saved profile')
            notifications.push('Update available', 'Kinora v0.6.3 is ready.', { level: 'info', category: 'system', dedupeKey: 'upd-0.6.3', inAppOnly: true })
            notifications.push('Update available', 'Kinora v0.6.3 is ready (refreshed).', { level: 'info', category: 'system', dedupeKey: 'upd-0.6.3', inAppOnly: true })
            notifications.push('Recording completed', 'Evening News', { level: 'success', category: 'library', inAppOnly: true, silent: true })
          }}>Trigger</button>
          <button id="open-center" onClick={notifications.openCenter}>Open center</button>
        </>
      )
    }

    await act(async () => root.render(
      <NotificationProvider>
        <ToastProvider><DedupeHarness /></ToastProvider>
      </NotificationProvider>,
    ))

    await act(async () => host.querySelector<HTMLButtonElement>('#both')!.click())

    const stack = host.querySelector('.ds-toast-stack')
    expect(stack).not.toBeNull()
    expect(stack?.matches('[aria-live], [role="status"], [role="alert"]')).toBe(false)
    expect(stack?.querySelector('.toast.toast-success')?.textContent).toContain('Saved profile')
    expect(stack?.querySelectorAll('.ds-toast')).toHaveLength(1)
    expect(stack?.querySelector('.ds-toast')?.textContent).toContain('refreshed')

    await act(async () => host.querySelector<HTMLButtonElement>('#open-center')!.click())
    const filterButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('.ds-notif-filter-chip'))
    const libraryChip = filterButtons.find((b) => b.textContent?.trim() === 'Library')
    expect(libraryChip).toBeDefined()
    await act(async () => libraryChip!.click())
    expect(host.querySelector('.ds-notif-list')?.textContent).toContain('Recording completed')
    expect(host.querySelector('.ds-notif-list')?.textContent).not.toContain('Update available')
  })

  it('opens nonempty notification history on Close without mutating unread receipts', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'owned', category: 'library', level: 'info', title: 'Owned fixture', message: 'Retain unread', timestamp: 400, read: false },
    ]))
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    opener.focus()
    await act(async () => opener.click())
    const drawer = host.querySelector<HTMLElement>('[aria-label="Notification Center"]')!
    const close = drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    expect(document.activeElement).toBe(close)
    expect(drawer.querySelector('.ds-notif-unread-badge')?.textContent).toBe('1 new')
    await act(async () => close.click())
    expect(document.activeElement).toBe(opener)
    expect(JSON.parse(localStorage.getItem('kinora.notifications.v1') ?? '[]')[0]).toMatchObject({id:'owned',read:false})
  })

  it('keeps focus on adjacent visible rows, then on Close when notification controls disappear', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'first', category: 'library', level: 'info', title: 'First', message: 'One', timestamp: 400, read: false },
      { id: 'hidden', category: 'system', level: 'info', title: 'Hidden', message: 'Two', timestamp: 300, read: false },
      { id: 'middle', category: 'library', level: 'info', title: 'Middle', message: 'Three', timestamp: 200, read: false },
      { id: 'last', category: 'library', level: 'info', title: 'Last', message: 'Four', timestamp: 100, read: true },
    ]))
    await renderProviders()
    const opener = host.querySelector<HTMLButtonElement>('#open-center')!
    opener.focus()
    await act(async () => opener.click())
    const drawer = host.querySelector<HTMLElement>('[role="dialog"]')!
    const filter = [...drawer.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Library')!
    await act(async () => filter.click())
    const dismiss = (title: string) => [...drawer.querySelectorAll('li')]
      .find((row) => row.querySelector('.ds-notif-item-title')?.textContent === title)!
      .querySelector<HTMLButtonElement>('[aria-label="Dismiss notification"]')!
    const close = drawer.querySelector<HTMLButtonElement>('[aria-label="Close notification center"]')!
    const clickFocused = async (button: HTMLButtonElement) => {
      button.focus()
      await act(async () => button.click())
    }

    await clickFocused(dismiss('Middle'))
    expect(document.activeElement).toBe(dismiss('Last'))
    await clickFocused(dismiss('Last'))
    expect(document.activeElement).toBe(dismiss('First'))
    await clickFocused(dismiss('First'))
    expect(document.activeElement).toBe(close)
    expect(drawer.textContent).toContain('All caught up')
    expect(drawer.textContent).not.toContain('Hidden')

    const clearAll = [...drawer.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Clear all')!
    await clickFocused(clearAll)
    expect(document.activeElement).toBe(close)
    expect(drawer.textContent).not.toContain('Clear all')
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(opener)
  })

  it('routes each non-silent push through one persistent live lane in FIFO order, including identical rapid pushes', async () => {
    localStorage.setItem('kinora.notifications.v1', JSON.stringify([
      { id: 'restored', title: 'Restored failure', message: 'Old error must not be announced', level: 'error', category: 'system', timestamp: 400, read: false },
    ]))
    function AnnouncementHarness() {
      const notifications = useNotifications()
      return <>
        <button id="send-batch" onClick={() => {
          const action = { label: 'Undo action', run: vi.fn() }
          notifications.push('Saved', 'Same message', { action, duration: 6000, inAppOnly: true })
          notifications.push('Saved', 'Same message', { action, duration: 6000, inAppOnly: true })
          notifications.push('Update failed', 'Signature mismatch', { level: 'error', action, duration: 6000, inAppOnly: true })
          notifications.push('Check settings', 'Source warning', { level: 'warning', duration: 6000, inAppOnly: true })
          notifications.push('Silent title', 'Silent message', { level: 'error', silent: true, inAppOnly: true })
        }}>Send batch</button>
        <button id="open-history" onClick={notifications.openCenter}>Open history</button>
        <button id="clear-history" onClick={notifications.clearAll}>Clear history</button>
      </>
    }
    const render = () => root.render(<NotificationProvider><AnnouncementHarness /></NotificationProvider>)
    const tick = async (ms: number) => { await act(async () => vi.advanceTimersByTime(ms)) }
    await act(async () => render())
    const polite = host.querySelector<HTMLDivElement>('[data-notification-announcer="polite"]')!
    const assertive = host.querySelector<HTMLDivElement>('[data-notification-announcer="assertive"]')!
    const text = () => [polite.textContent, assertive.textContent]
    expect(polite.getAttribute('aria-live')).toBe('polite')
    expect(assertive.getAttribute('aria-live')).toBe('assertive')
    for (const lane of [polite, assertive]) {
      expect(lane.getAttribute('aria-atomic')).toBe('true')
      expect(lane.getAttribute('aria-relevant')).toBe('additions text')
      expect(lane.closest('.ds-toast-stack')).toBeNull()
      expect(lane.querySelector('button, [tabindex], [role="alert"], [aria-live]')).toBeNull()
    }
    expect(text()).toEqual(['', '']) // Restored history is not a push.
    await act(async () => host.querySelector<HTMLButtonElement>('#send-batch')!.click())
    const stack = host.querySelector('.ds-toast-stack')!
    expect(stack.querySelector('.ds-toast-error')).not.toBeNull()
    expect(stack.querySelectorAll('[aria-live], [role="alert"], [role="status"]')).toHaveLength(0)
    expect(stack.querySelector('button')?.textContent).toBe('Undo action')
    expect(host.querySelectorAll('[data-notification-announcer]')).toHaveLength(2)
    expect(text()).toEqual(['', ''])
    await tick(100); expect(text()).toEqual(['Saved. Same message', ''])
    // Render/history/dismiss do not change or restart an already written announcement.
    await act(async () => { render(); host.querySelector<HTMLButtonElement>('#open-history')!.click() })
    expect(host.querySelector('[data-notification-announcer="polite"]')).toBe(polite)
    expect(host.querySelector('[data-notification-announcer="assertive"]')).toBe(assertive)
    expect(text()).toEqual(['Saved. Same message', ''])
    await act(async () => host.querySelector<HTMLButtonElement>('#clear-history')!.click())
    expect(stack.querySelector('.ds-toast')).toBeNull()
    expect(text()).toEqual(['Saved. Same message', ''])
    await tick(1200); expect(text()).toEqual(['', ''])
    await tick(100); expect(text()).toEqual(['Saved. Same message', '']) // Identical second explicit push.
    await tick(1200); expect(text()).toEqual(['', ''])
    await tick(100); expect(text()).toEqual(['', 'Update failed. Signature mismatch'])
    await tick(1200); expect(text()).toEqual(['', ''])
    await tick(100); expect(text()).toEqual(['Check settings. Source warning', ''])
    await tick(1200); expect(text()).toEqual(['', ''])
    await tick(10000); expect(text()).toEqual(['', '']) // No silent/restored/removal/re-render replay.
  })

  it('keeps an early queued push exactly once through StrictMode effect replay and cancels a pending write on unmount', async () => {
    function EarlyHarness() {
      const notifications = useNotifications()
      const issued = useRef(false)
      useLayoutEffect(() => {
        if (issued.current) return
        issued.current = true
        notifications.push('Early', 'One explicit push', { inAppOnly: true })
      }, [notifications])
      return <button id="late" onClick={() => notifications.push('Late', 'Must not write to detached node', { inAppOnly: true })}>Late</button>
    }
    await act(async () => root.render(<StrictMode><NotificationProvider><EarlyHarness /></NotificationProvider></StrictMode>))
    const lane = host.querySelector<HTMLDivElement>('[data-notification-announcer="polite"]')!
    expect(lane.textContent).toBe('')
    await act(async () => vi.advanceTimersByTime(100))
    expect(lane.textContent).toBe('Early. One explicit push')
    await act(async () => vi.advanceTimersByTime(1200))
    expect(lane.textContent).toBe('')
    await act(async () => vi.advanceTimersByTime(1000))
    expect(lane.textContent).toBe('')
    await act(async () => host.querySelector<HTMLButtonElement>('#late')!.click())
    expect(lane.textContent).toBe('')
    // Unmount the provider without unmounting the test Root twice in cleanup.
    await act(async () => root.render(null))
    expect(lane.isConnected).toBe(false)
    await act(async () => vi.advanceTimersByTime(10000))
    expect(lane.textContent).toBe('')
  })
})
