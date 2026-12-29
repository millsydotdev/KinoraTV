// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import * as native from '../lib/native'
import type { MediaResource } from '../data/personalLibrary'
import { ToastContext, ToastProvider } from '../components/Toast'
import { StoreContext, StoreProvider, useStore } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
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

it('imports a discovered XMLTV guide without a lineup scan or programme request before the checked save', async () => {
  const resource: MediaResource = {
    id: 'authored-guide', name: 'Authored guide', description: 'XMLTV fixture',
    resourceType: 'xmltv', category: 'tv', subcategory: 'guides', provider: 'Fixture',
    url: 'https://guides.example/schedule.xml', discoveryUrl: 'https://guides.example/about',
    dateDiscovered: '2026-12-07', lastVerified: '2026-12-07', verificationStatus: 'discovered',
    provides: 'TV listings', supportedByKinora: true, tags: [],
  }
  const summary = { publication: 'a'.repeat(32), channels: 1, programmes: 0, first: null, last: null, fetchedAt: 1, skipped: 0, duplicates: 0, warnings: [] }
  const fetch = vi.spyOn(native, 'fetchGuide').mockResolvedValue(summary)
  const query = vi.spyOn(native, 'guideProgrammes').mockResolvedValue(null)
  const discard = vi.spyOn(native, 'removeGuide').mockResolvedValue(undefined)
  const save = vi.fn<ReturnType<typeof useStore>['addCheckedGuide']>()
    .mockResolvedValueOnce({ status: 'failed', reason: 'guide-preview-stale' })
    .mockImplementation(async (id) => ({ status: 'saved' as const, id }))
  const notify = vi.fn()
  const readChannels = vi.fn(() => [{
    id: 'pl-1~one', number: 1, name: 'One', group: 'TV', categories: ['TV'], logoUrl: null,
    mark: { text: 'O', tone: 'blue' }, streamUrl: null, hd: false, sourceId: 'pl-1', tvgId: 'one',
  }])
  function Directory() {
    const store = useStore()
    const value = {
      ...store, get channels() { return readChannels() }, canWriteSourceOwner: () => true,
      addCheckedGuide: save, mediaLibrary: { ...store.mediaLibrary, allResources: [resource] },
    }
    return <StoreContext.Provider value={value}><ToastContext.Provider value={notify}><SourcesMasterDiscovery /></ToastContext.Provider></StoreContext.Provider>
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => { root.render(<MemoryRouter><ToastProvider><StoreProvider><Directory /></StoreProvider></ToastProvider></MemoryRouter>) })
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Open details for Authored guide"]')!.click() })
    const add = () => act(async () => {
      Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('Import to XMLTV Guides'))!.click()
    })
    readChannels.mockClear()
    await add()
    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('guide changed'), { level: 'error' })
    expect(discard).toHaveBeenCalledExactlyOnceWith(fetch.mock.calls[0]![0], summary.publication)
    await add()
    expect(save).toHaveBeenLastCalledWith(fetch.mock.calls[1]![0], expect.objectContaining({ url: resource.url }), summary, expect.any(Function))
    expect(notify).toHaveBeenLastCalledWith('Added Authored guide. No programmes listed.', { level: 'success' })
    expect(discard).toHaveBeenCalledTimes(1)
    expect(readChannels).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    fetch.mockRestore()
    query.mockRestore()
    discard.mockRestore()
  }
})

it('retires the previous profile’s importing indicator without clearing a newer directory import', async () => {
  localStorage.clear()
  seedProfileRegistryFixture('second')
  const guide: MediaResource = {
    id: 'shared-guide', name: 'Shared guide', description: 'XMLTV fixture',
    resourceType: 'xmltv', category: 'tv', subcategory: 'guides', provider: 'Fixture',
    url: 'https://fixture.invalid/schedule.xml', discoveryUrl: 'https://fixture.invalid/about',
    dateDiscovered: '2026-12-07', lastVerified: '2026-12-07', verificationStatus: 'discovered',
    provides: 'TV listings', supportedByKinora: true, tags: [],
  }
  let releaseOld!: () => void
  let releaseNew!: () => void
  const fetch = vi.spyOn(native, 'fetchGuide')
    .mockReturnValueOnce(new Promise(resolve => { releaseOld = () => resolve(null) }))
    .mockReturnValueOnce(new Promise(resolve => { releaseNew = () => resolve(null) }))
  const discard = vi.spyOn(native, 'removeGuide').mockResolvedValue(undefined)
  const notify = vi.fn()
  let profiles!: ReturnType<typeof useProfiles>
  function Directory() {
    profiles = useProfiles()
    const store = useStore()
    const value = { ...store, mediaLibrary: { ...store.mediaLibrary, allResources: [guide] } }
    return <StoreContext.Provider value={value}><ToastContext.Provider value={notify}><SourcesMasterDiscovery /></ToastContext.Provider></StoreContext.Provider>
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const button = (label: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.includes(label))
  try {
    await act(async () => root.render(<MemoryRouter><ProfileProvider><StoreProvider><Directory /></StoreProvider></ProfileProvider></MemoryRouter>))
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Open details for Shared guide"]')!.click())
    await act(async () => button('Import to XMLTV Guides')!.click())
    expect(fetch).toHaveBeenCalledOnce()
    expect(button('Scanning Guide...')?.disabled).toBe(true)
    await act(async () => profiles.switchProfile('second'))
    expect(profiles.activeProfile.id).toBe('second')
    expect(button('Import to XMLTV Guides')?.disabled).toBe(false)
    await act(async () => button('Import to XMLTV Guides')!.click())
    expect(fetch).toHaveBeenCalledTimes(2)
    await act(async () => releaseOld())
    expect(button('Scanning Guide...')?.disabled).toBe(true)
    expect(notify).not.toHaveBeenCalled()
    await act(async () => releaseNew())
    expect(button('Import to XMLTV Guides')?.disabled).toBe(false)
    expect(notify).toHaveBeenCalledOnce()
    expect(discard).toHaveBeenCalledTimes(2)
  } finally {
    await act(async () => { releaseOld(); releaseNew(); root.unmount() })
    host.remove()
    fetch.mockRestore()
    discard.mockRestore()
    localStorage.clear()
  }
})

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
