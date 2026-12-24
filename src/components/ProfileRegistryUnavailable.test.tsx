// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileRegistryUnavailable } from './ProfileRegistryUnavailable'
import { ProfileRegistryPodcastBootstrap } from './ProfileRegistryPodcastBootstrap'
import type { ProfileRegistryRead } from '../state/profileRegistry'

const boundary = vi.hoisted(() => ({
  initialize: vi.fn<(receipt: unknown) => Promise<boolean>>(),
}))
vi.mock('../lib/native', () => ({ inNativeShell: () => true }))
vi.mock('../state/podcastSubscriptions', () => ({ initializePodcastStorage: boundary.initialize }))

const receipt: Extract<ProfileRegistryRead, { status: 'ready' }> = {
  status: 'ready',
  profiles: [{ id: 'kid', name: 'Fixture child', avatarColor: '#e50914', avatarIcon: 'user', isKids: true, createdAt: 1 }],
  activeId: 'kid', registryRaw: '[fixture]', activeRaw: 'kid',
}
afterEach(() => { vi.unstubAllGlobals(); boundary.initialize.mockReset() })

describe('profile registry recovery', () => {
  it('offers only retry, starts from a named focus landmark and updates the actual refusal status', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const onRetry = vi.fn()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    try {
      await act(async () => root.render(<ProfileRegistryUnavailable onRetry={onRetry} />))
      expect(host.querySelector('main')?.getAttribute('aria-labelledby')).toBe('profile-registry-title')
      expect(document.activeElement?.id).toBe('profile-registry-title')
      const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')]
      expect(buttons).toHaveLength(1)
      expect(host.querySelector('input, a, [role="menu"]')).toBeNull()
      buttons[0]!.focus()
      await act(async () => buttons[0]!.click())
      expect(onRetry).toHaveBeenCalledOnce()
      expect(document.activeElement).toBe(buttons[0])
      expect(host.querySelector('[role="status"]')?.textContent).toContain('still unavailable after attempt 1')
      expect(host.textContent).not.toContain('Fixture child')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('keeps owner children unmounted while native admission is pending, shares strict-mode flight and retries after refusal', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const onRetry = vi.fn()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    let release!: (ok: boolean) => void
    boundary.initialize.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    boundary.initialize.mockResolvedValueOnce(true)
    try {
      await act(async () => root.render(<StrictMode><ProfileRegistryPodcastBootstrap receipt={receipt} onRetry={onRetry}>
        <div data-testid="owner-child">Fixture child</div>
      </ProfileRegistryPodcastBootstrap></StrictMode>))
      expect(boundary.initialize).toHaveBeenCalledOnce()
      expect(boundary.initialize).toHaveBeenCalledWith(receipt)
      expect(host.querySelector('[data-testid="owner-child"]')).toBeNull()
      expect(host.textContent).toContain('Opening household profiles')
      await act(async () => release(false))
      expect(host.querySelector('[data-testid="owner-child"]')).toBeNull()
      expect(host.textContent).toContain('Household profiles unavailable')
      await act(async () => host.querySelector<HTMLButtonElement>('button')!.click())
      expect(onRetry).toHaveBeenCalledOnce()
      expect(boundary.initialize).toHaveBeenCalledTimes(2)
      expect(host.querySelector('[data-testid="owner-child"]')?.textContent).toBe('Fixture child')
    } finally { await act(async () => root.unmount()); host.remove() }
  })
})
