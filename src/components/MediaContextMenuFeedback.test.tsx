// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { MediaContextMenu } from './MediaContextMenu'
import { NotificationProvider } from './Notifications'
import { ToastProvider } from './Toast'

vi.mock('../state/store', () => ({
  useStore: () => ({ library: { watchlist: [], favourites: [], watched: [], progress: {} } }),
}))
vi.mock('./ArtworkDiagnosticsModal', () => ({ ArtworkDiagnosticsModal: () => null }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it.each([true, false])('classifies the actual Copy Link menu outcome from the clipboard result, copied=%s', async copied => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = copied ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('No se pudo copiar'))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Harness() {
    const [open, setOpen] = useState(true)
    return <MediaContextMenu isOpen={open} position={{ x: 20, y: 20 }} onClose={() => setOpen(false)}
      itemRef="movie:fixture" title="Fixture title" detailUrl="/movies/fixture" kind="movie" />
  }
  try {
    localStorage.clear()
    await act(async () => root.render(<MemoryRouter><NotificationProvider><ToastProvider><Harness /></ToastProvider></NotificationProvider></MemoryRouter>))
    const copy = document.body.querySelector<HTMLButtonElement>('[role="menu"] [data-menu-item-id="copy-link"]')!
    expect(copy).not.toBeNull()
    await act(async () => copy.click())
    expect(writeText).toHaveBeenCalledExactlyOnceWith(window.location.origin + '/movies/fixture')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    const row = host.querySelector('.toast.toast-' + (copied ? 'success' : 'error'))!
    expect(row.querySelector('.kinora-notice-message')?.textContent).toBe(copied ? 'Link copied to clipboard' : 'Could not access clipboard')
    expect(row.querySelector('.kinora-notice-icon svg.tabler-icon-' + (copied ? 'check' : 'circle-x'))).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
    localStorage.clear()
  }
})
