// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { SourcesPersonalTab } from './SourcesPersonalTab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Saved Sources import feedback', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('does not report a personal-library import when profile storage rejects it', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const key = 'kinora.personalMediaLibrary.v1'
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ToastProvider>
              <StoreProvider><SourcesPersonalTab /></StoreProvider>
            </ToastProvider>
          </MemoryRouter>,
        )
      })
      const previous = localStorage.getItem(key)
      vi.spyOn(localStorage, 'setItem').mockImplementation((writeKey, value) => {
        if (writeKey === key) throw new Error('Storage unavailable')
        nativeSetItem(writeKey, value)
      })
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
      const file = new File([JSON.stringify({
        app: 'Kinora',
        version: 1,
        items: { fixture: { resourceId: 'fixture', addedAt: 1, isFavourite: true } },
        customResources: {},
      })], 'personal-library.json', { type: 'application/json' })
      Object.defineProperty(input, 'files', { configurable: true, value: [file] })
      await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

      expect(host.textContent).toContain('Could not save the imported personal library')
      expect(host.textContent).not.toContain('Successfully imported')
      expect(localStorage.getItem(key)).toBe(previous)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
