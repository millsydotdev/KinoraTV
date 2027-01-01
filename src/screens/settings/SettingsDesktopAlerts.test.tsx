// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider } from '../../state/profiles'
import { seedProfileRegistryFixture } from '../../state/profileRegistry.fixture'
import { StoreProvider } from '../../state/store'
import { NotificationsSection } from './SettingsSystemSections'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('desktop alert capability status', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it.each([
    ['granted', 'Permission granted'],
    ['denied', 'Blocked. Allow notifications in your browser or system settings.'],
  ] as const)('reports existing %s permission without requiring a permission request API', async (permission, expected) => {
    class ExistingNotification {
      static permission: NotificationPermission = permission
    }
    vi.stubGlobal('Notification', ExistingNotification)
    localStorage.clear()
    seedProfileRegistryFixture()
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ refreshSchedule: 'manual' }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(
        <MemoryRouter><ProfileProvider><StoreProvider initialDemo={false}><NotificationsSection /></StoreProvider></ProfileProvider></MemoryRouter>,
      ))
      expect(typeof window.Notification.requestPermission).toBe('undefined')
      expect([...host.querySelectorAll<HTMLElement>('[role="status"]')].some(status => status.textContent?.includes(expected))).toBe(true)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
