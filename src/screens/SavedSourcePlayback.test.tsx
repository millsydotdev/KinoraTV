// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { MediaResource } from '../data/personalLibrary'
import { ToastProvider } from '../components/Toast'
import { StoreContext, StoreProvider, useStore } from '../state/store'
import { Library } from './Library'
import { SourcesMasterDiscovery } from './SourcesMasterDiscovery'
import { SourcesPersonalTab } from './SourcesPersonalTab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const station: MediaResource = {
  id: 'saved-example-fm', name: 'Example FM', description: 'Synthetic station',
  resourceType: 'stream', category: 'radio', subcategory: 'community-radio',
  url: 'https://example.test/morning.mp3', provider: 'Example',
  discoveryUrl: 'https://example.test/about', dateDiscovered: '2026-12-07', lastVerified: '2026-12-07',
  verificationStatus: 'discovered', provides: 'Live radio', supportedByKinora: true, tags: [],
  playbackUrl: 'https://example.test/morning.mp3', playbackType: 'audio',
}

function Fixture({ Screen }: { Screen: typeof Library }) {
  const store = useStore()
  const value = {
    ...store,
    mediaLibrary: {
      ...store.mediaLibrary,
      allResources: [station],
      mySources: [{ resourceId: station.id, resource: station, addedAt: 1, isFavourite: false }],
    },
  }
  return <StoreContext.Provider value={value}><Screen /></StoreContext.Provider>
}

describe('saved/discovered source playback controls', () => {
  it.each([
    ['Library overview', Library],
    ['Saved Sources', SourcesPersonalTab],
    ['Discovery', SourcesMasterDiscovery],
  ] as const)('pauses and resumes a stream in %s', async (_name, Screen) => {
    // This screen fixture limits the visible catalogue; its playback owner
    // still reads the real profile store, as it does for a saved station.
    localStorage.setItem('kinora.personalMediaLibrary.v1', JSON.stringify({
      version: 1, customResources: { [station.id]: station }, lastUpdated: 1,
      items: { [station.id]: { resourceId: station.id, enabled: true, addedAt: 1, isFavourite: false } },
    }))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ToastProvider>
              <StoreProvider>
                <Fixture Screen={Screen} />
              </StoreProvider>
            </ToastProvider>
          </MemoryRouter>,
        )
      })
      const card = host.querySelector('[aria-label="Open details for Example FM"]')!.closest('article')!
      const click = async (label: string) => act(async () => {
        const action = Array.from(card.querySelectorAll('button')).find((button) => button.getAttribute('aria-label') === label)
        expect(action).toBeTruthy()
        action!.click()
      })
      await click('Play stream')
      await click('Pause')
      await click('Play stream')
      await click('Pause')
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
      localStorage.clear()
    }
  })

  it('explains an empty Favourites filter and restores saved sources when reset', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ToastProvider>
              <StoreProvider>
                <Fixture Screen={SourcesPersonalTab} />
              </StoreProvider>
            </ToastProvider>
          </MemoryRouter>,
        )
      })

      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[title="Filter by favourites"]')!.click()
      })
      expect(host.textContent).toContain('No personal resources match your filters')
      expect(host.textContent).not.toContain('Your personal media library is empty')

      await act(async () => {
        Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Reset filters'))!.click()
      })
      expect(host.querySelector('[aria-label="Open details for Example FM"]')).toBeTruthy()

      await act(async () => {
        const status = host.querySelector<HTMLSelectElement>('select[aria-label="Filter personal resources by status"]')!
        status.value = 'disabled'
        status.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(host.textContent).toContain('No personal resources match your filters')

      await act(async () => {
        Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Reset filters'))!.click()
      })
      expect(host.querySelector('[aria-label="Open details for Example FM"]')).toBeTruthy()
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
      localStorage.clear()
    }
  })
})
