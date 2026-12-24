// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ProfileProvider } from '../../state/profiles'
import { seedProfileRegistryFixture } from '../../state/profileRegistry.fixture'
import { StoreProvider } from '../../state/store'
import { NotificationsSection } from './SettingsSystemSections'

it('keeps the saved background task detail on refusal and accepts the real setting on retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const key = 'kinora.prefs.v2'
  localStorage.clear()
  seedProfileRegistryFixture()
  localStorage.setItem(key, JSON.stringify({ taskFeedbackDetail: 'essential', refreshSchedule: 'manual' }))
  const write = localStorage.setItem.bind(localStorage)
  let refuse = false
  const writes = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    if (refuse && name === key) throw new Error('Held owned profile write')
    return write(name, value)
  })
  try {
    await act(async () => root.render(
      <MemoryRouter><ProfileProvider><StoreProvider initialDemo={false}><NotificationsSection /></StoreProvider></ProfileProvider></MemoryRouter>,
    ))
    const select = host.querySelector<HTMLSelectElement>('#task-feedback-detail')!
    const read = () => JSON.parse(localStorage.getItem(key)!).taskFeedbackDetail
    const choose = (value: string) => act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(select.value).toBe('essential')
    const row = host.querySelector('#set-task-feedback-detail')!
    const composite = row.querySelector('.set-control > .settings-task-feedback-control')
    expect(composite?.contains(select)).toBe(true)
    expect(composite?.querySelector('#task-feedback-detail-hint')?.textContent).toContain('Essential shows status')
    expect(select.labels?.[0]?.textContent).toBe('Background task detail')
    expect(select.getAttribute('aria-describedby')).toBe('task-feedback-detail-hint')
    const original = localStorage.getItem(key)
    refuse = true
    await choose('technical')
    expect(writes).toHaveBeenCalledWith(key, expect.any(String))
    expect(select.value).toBe('essential')
    expect(localStorage.getItem(key)).toBe(original)
    expect(composite?.querySelector('#task-feedback-detail-error[role="alert"]')?.textContent).toContain('Your previous setting is still active.')
    expect(select.getAttribute('aria-describedby')).toBe('task-feedback-detail-hint task-feedback-detail-error')
    refuse = false
    await choose('technical')
    expect(select.value).toBe('technical')
    expect(read()).toBe('technical')
    expect(composite?.querySelector('[role="alert"]')).toBeNull()
    expect(select.getAttribute('aria-describedby')).toBe('task-feedback-detail-hint')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    writes.mockRestore()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})
