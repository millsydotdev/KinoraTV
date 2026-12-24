// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { StoreProvider } from '../state/store'
import { Library } from './Library'

const key = 'kinora.library.v2'
const peerKey = key + '.peer'
const legacyKey = 'kinora.library.v1'
const fixture = JSON.stringify({ watchlist: ['movie:tears-of-steel'] })
const peer = JSON.stringify({ watchlist: ['movie:sintel'] })
const legacy = JSON.stringify({ watchlist: ['movie:big-buck-bunny'] })
const app = () => (
  <MemoryRouter initialEntries={['/library?tab=watchlist']}>
    <ProfileProvider><StoreProvider initialDemo={false}>
      <ToastProvider><Library /></ToastProvider>
    </StoreProvider></ProfileProvider>
  </MemoryRouter>
)
beforeEach(() => seedProfileRegistryFixture('peer'))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

describe('unavailable library access in the actual Library UI', () => {
  it.each(['{broken', '', '[]', '{"watchlist":["movie:tears-of-steel"],"history":[{"ref":17,"at":"broken"}]}'])(
    'does not expose false empty controls for unreadable v2 %j despite a valid legacy copy', raw => {
      localStorage.setItem(key, raw)
      localStorage.setItem(legacyKey, legacy)
      localStorage.setItem(peerKey, peer)
      const html = renderToStaticMarkup(app())
      const doc = new DOMParser().parseFromString(html, 'text/html')
      expect(doc.querySelector('.library-access-notice [role="status"]')?.textContent).toContain('Kinora will not automatically reset this library')
      expect(doc.querySelector('.library-access-notice button')?.textContent).toBe('Retry library access')
      const panel = doc.querySelector('#lib-panel')!
      expect(panel.textContent).toContain('Saved activity is unavailable, not empty.')
      expect(panel.textContent).not.toContain('Your watchlist is empty')
      expect(panel.querySelector('button')).toBeNull()
      expect(localStorage.getItem(key)).toBe(raw)
      expect(localStorage.getItem(legacyKey)).toBe(legacy)
      expect(localStorage.getItem(peerKey)).toBe(peer)
    },
  )

  it('retries the same readable owner after a genuine refused read and restores keyboard focus', async () => {
    const exactBytes = '  ' + fixture + '\n'
    localStorage.setItem(key, exactBytes)
    localStorage.setItem(peerKey, peer)
    localStorage.setItem(legacyKey, legacy)
    const read = localStorage.getItem.bind(localStorage)
    let deny = true
    vi.spyOn(localStorage, 'getItem').mockImplementation(name => {
      if (name === key && deny) throw new Error('Authored profile read refusal')
      return read(name)
    })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    try {
      await act(async () => root.render(app()))
      const retry = () => host.querySelector<HTMLButtonElement>('.library-access-notice button')!
      expect(retry()).not.toBeNull()
      retry().focus()
      await act(async () => retry().click())
      expect(retry()).not.toBeNull()
      expect(document.activeElement).toBe(retry())
      expect(read(key)).toBe(exactBytes)
      deny = false
      await act(async () => retry().click())
      expect(retry()).toBeNull()
      expect(host.querySelector('#lib-panel')?.textContent).toContain('Tears of Steel')
      expect(document.activeElement?.id).toBe('lib-tab-watchlist')
      expect(read(key)).toBe(exactBytes)
      expect(read(peerKey)).toBe(peer)
      expect(read(legacyKey)).toBe(legacy)
      const remove = host.querySelector<HTMLButtonElement>('button[aria-label="Remove Tears of Steel"]')!
      expect(remove).not.toBeNull()
      await act(async () => remove.click())
      expect(JSON.parse(read(key)!).watchlist).toEqual([])
      expect(read(peerKey)).toBe(peer)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  }, 20_000)
})
