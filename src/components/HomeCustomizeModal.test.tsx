// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeCustomizeModal } from './HomeCustomizeModal'
import { ToastProvider } from './Toast'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider } from '../state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Home customization persistence feedback', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('shows a save failure when the section layout cannot be written', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith('kinora.home_sections.v1.')) throw new Error('Storage unavailable')
      nativeSetItem(key, value)
    })
    try {
      await act(async () => {
        root.render(
          <ProfileProvider>
            <StoreProvider>
              <ToastProvider><HomeCustomizeModal open onClose={() => {}} /></ToastProvider>
            </StoreProvider>
          </ProfileProvider>,
        )
      })

      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="Hide Continue Watching"]')!.click()
      })

      expect(host.querySelector('[role="status"]')?.textContent).toContain('Save failed')
      expect(setItem).toHaveBeenCalled()
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
