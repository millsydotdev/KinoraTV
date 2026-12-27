// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultTypography, resolveTypography } from '../lib/typography'
import { NotificationProvider, useNotifications } from './Notifications'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const key = 'kinora.notifications.v1'
const seed = [
  { id: 'a', category: 'library', level: 'info', title: 'Library', message: 'First entry', timestamp: 200, read: false },
  { id: 'b', category: 'system', level: 'info', title: 'System', message: 'Second entry', timestamp: 100, read: false },
]
let host: HTMLElement
let root: Root
let center: ReturnType<typeof useNotifications>
let initialStyle: string
function Harness() {
  center = useNotifications()
  return <button type="button" onClick={center.openCenter}>Show notifications</button>
}
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(key, JSON.stringify(seed))
  initialStyle = document.documentElement.style.cssText
  const { bodyScale } = resolveTypography({ ...defaultTypography, textScale: 150, density: 'compact' }, 'standard')
  document.documentElement.style.fontSize = 16 * bodyScale + 'px'
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
  document.documentElement.style.cssText = initialStyle
})

const drawer = () => host.querySelector<HTMLElement>('[aria-label="Notification Center"]')!
const button = (label: string) => [...host.querySelectorAll('button')].find(b =>
  b.textContent?.trim() === label || b.getAttribute('aria-label') === label ||
  b.getAttribute('aria-label')?.startsWith(label + ':'))!
const error = () => drawer().querySelector<HTMLElement>('[role=alert]')
const status = () => drawer().querySelector('[role=status]')?.textContent
const saved = () => JSON.parse(localStorage.getItem(key)!)
async function click(target: HTMLButtonElement) {
  target.focus()
  await act(async () => target.click())
}
async function open() {
  await act(async () => root.render(<NotificationProvider><Harness /></NotificationProvider>))
  await click(button('Show notifications'))
  expect(getComputedStyle(document.documentElement).fontSize).toBe('24px')
}
function refuse(mode: 'throw' | 'ignore' | 'commit then throw' = 'throw') {
  const write = localStorage.setItem.bind(localStorage)
  return vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    if (name !== key) return write(name, value)
    if (mode === 'ignore') return
    if (mode === 'commit then throw') write(name, value)
    throw new Error('Synthetic storage refusal')
  })
}

it.each(['Clear all', 'Dismiss notification', 'Mark read', 'Mark all read'])(
  'keeps %s retryable on refused save, then confirms the durable result', async label => {
    await open()
    const target = button(label)
    const blocked = refuse()
    await click(target)
    expect(saved()).toEqual(seed)
    expect.soft(center.unreadCount).toBe(2)
    expect.soft(drawer().querySelectorAll('.ds-notif-item').length).toBe(2)
    expect.soft(drawer().textContent).not.toContain('All caught up')
    expect.soft(document.activeElement === target).toBe(true)
    expect.soft(error()?.textContent ?? '').toMatch(/could not save/i)
    expect.soft(Boolean(error()?.id && drawer().getAttribute('aria-describedby') === error()?.id)).toBe(true)
    expect.soft(status() ?? '').toBe('')
    blocked.mockRestore()
    await click(target)
    const expected = label === 'Clear all' ? [] : label === 'Dismiss notification' ? seed.slice(1)
      : seed.map((row, index) => ({ ...row, read: label === 'Mark all read' || index === 0 }))
    expect(saved()).toEqual(expected)
    expect(error()).toBeNull()
    expect(status()).toMatch(label.startsWith('Mark') ? /marked.*read/i : /dismissed|cleared/i)
    if (label === 'Clear all') expect(document.activeElement === button('Close notification center')).toBe(true)
    await click(button('Close notification center'))
    await click(button('Show notifications'))
    expect(status() ?? '').toBe('')
    await act(async () => root.render(null))
    await open()
    expect(center.notifications).toEqual(expected)
  },
)

it('requires readback before displaying the empty state even for a silently ignored write', async () => {
  await open()
  const blocked = refuse('ignore')
  await click(button('Clear all'))
  blocked.mockRestore()
  expect(saved()).toEqual(seed)
  expect(drawer().textContent).not.toContain('All caught up')
  expect(error()?.textContent).toMatch(/could not save/i)
})

it('accepts an exact confirmed write even when storage threw after committing it', async () => {
  await open()
  const blocked = refuse('commit then throw')
  await click(button('Clear all'))
  blocked.mockRestore()
  expect(saved()).toEqual([])
  expect(drawer().textContent).toContain('All caught up')
  expect(error()).toBeNull()
  expect(status()).toMatch(/cleared/i)
})

it('retains the same pending Undo on a refused clear and consumes it exactly once', async () => {
  await open()
  const undo = vi.fn()
  await act(async () => center.push('Library', 'Removed entry', { inAppOnly: true, action: { label: 'Undo', run: undo } }))
  const action = drawer().querySelector<HTMLButtonElement>('.ds-notif-item-action')!
  const toastAction = host.querySelector<HTMLButtonElement>('.ds-toast-action-btn')!
  const before = localStorage.getItem(key)
  const blocked = refuse()
  await click(button('Clear all'))
  blocked.mockRestore()
  expect(localStorage.getItem(key)).toBe(before)
  expect.soft(action.isConnected && toastAction.isConnected).toBe(true)
  await click(action)
  await act(async () => toastAction.click())
  expect(undo).toHaveBeenCalledOnce()
  expect(host.querySelector('.ds-toast-action-btn')).toBeNull()
})

it('does not replace unreadable history with a welcome or an incoming toast', async () => {
  const read = localStorage.getItem.bind(localStorage)
  const denied = vi.spyOn(localStorage, 'getItem').mockImplementation(name => {
    if (name === key) throw new Error('Synthetic read refusal')
    return read(name)
  })
  await open()
  await act(async () => center.push('Library', 'Session notice', { inAppOnly: true }))
  denied.mockRestore()
  expect(saved()).toEqual(seed)
  expect(drawer().textContent).not.toContain('Welcome to Kinora')
  expect(error()?.textContent).toMatch(/unavailable/i)
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Session notice')
})

it('keeps unreadable bytes intact and distinguishes unavailable history from a real empty list', async () => {
  localStorage.setItem(key, '{incomplete')
  await open()
  expect(localStorage.getItem(key)).toBe('{incomplete')
  expect(drawer().textContent).not.toMatch(/Welcome to Kinora|All caught up/)
  expect(error()?.textContent).toMatch(/unavailable/i)
})

it('refuses a stale drawer clear after the saved history changed elsewhere', async () => {
  await open()
  const newer = [{ ...seed[0], id: 'new', message: 'New entry' }]
  localStorage.setItem(key, JSON.stringify(newer))
  await click(button('Clear all'))
  expect(saved()).toEqual(newer)
  expect(error()?.textContent).toMatch(/changed/i)
  expect(drawer().textContent).not.toContain('All caught up')
})

it('keeps incoming messages usable during failure and includes them when a later change succeeds', async () => {
  await open()
  const blocked = refuse()
  await act(async () => {
    center.push('Library', 'One', { inAppOnly: true })
    center.push('Library', 'Two', { inAppOnly: true })
  })
  expect(center.notifications.map(n => n.message)).toEqual(['Two', 'One', 'First entry', 'Second entry'])
  expect(saved()).toEqual(seed)
  expect.soft(error()?.textContent ?? '').toMatch(/could not save/i)
  blocked.mockRestore()
  await click(button('Mark all read'))
  expect(saved()).toEqual(center.notifications)
  expect(center.unreadCount).toBe(0)
  expect(error()).toBeNull()
})

it('initializes the existing welcome only when the history key is absent', async () => {
  localStorage.removeItem(key)
  await open()
  expect(saved()).toMatchObject([{ id: 'notif-welcome', read: false }])
  expect(error()).toBeNull()
})

it('does not replace a valid empty list with a welcome', async () => {
  localStorage.setItem(key, '[]')
  await open()
  expect(saved()).toEqual([])
  expect(drawer().textContent).toContain('All caught up')
  expect(error()).toBeNull()
})

it('does not claim success or failure when a committed write cannot be read back', async () => {
  await open()
  const read = localStorage.getItem.bind(localStorage)
  const write = localStorage.setItem.bind(localStorage)
  let wrote = false
  const writer = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    write(name, value)
    if (name === key) wrote = true
  })
  const reader = vi.spyOn(localStorage, 'getItem').mockImplementation(name => {
    if (name === key && wrote) throw new Error('Synthetic readback failure')
    return read(name)
  })
  await click(button('Clear all'))
  reader.mockRestore()
  writer.mockRestore()
  expect(saved()).toEqual([])
  expect(drawer().textContent).not.toContain('All caught up')
  expect(error()?.textContent ?? '').toMatch(/could not verify/i)
  expect(status() ?? '').toBe('')
})

it('keeps newer saved entries when a late background notice arrives', async () => {
  await open()
  const updated = JSON.stringify([{ ...seed[0], message: 'Other window' }])
  localStorage.setItem(key, updated)
  await act(async () => center.push('Library', 'Background', { inAppOnly: true }))
  expect(localStorage.getItem(key)).toBe(updated)
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Background')
  expect(error()?.textContent).toMatch(/changed/i)
})
