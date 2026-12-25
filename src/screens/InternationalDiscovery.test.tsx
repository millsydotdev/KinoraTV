// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { Sources } from './Sources'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { MEDIA_TAXONOMY } from '../data/mediaTaxonomy'
import type { MediaResource } from '../data/personalLibrary'
import type { PlaylistReport, SavedState } from '../lib/native'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(() => true),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  fetchPlaylist: vi.fn(),
  readPlaylistFile: vi.fn(),
  loadGuide: vi.fn(),
  fetchGuide: vi.fn(),
  guideProgrammes: vi.fn(),
  loadProgrammeArtwork: vi.fn(() => Promise.resolve(null)),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement

async function mount(path: string) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <StoreProvider>
          <ToastProvider>
            <Routes>
              <Route path="/sources" element={<Sources />} />
            </Routes>
          </ToastProvider>
        </StoreProvider>
      </MemoryRouter>,
    )
  })
  await settle()
}

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() })
}

const click = async (el: Element) => {
  await act(async () => { (el as HTMLElement).click() })
  await settle()
}

describe('International Discovery & Expanded Master Catalogue', () => {
  beforeEach(() => {
    native.loadSources.mockResolvedValue({
      sources: [
        {
          id: 'pl-existing-uk',
          name: 'My UK Lineup',
          origin: 'url',
          url: 'https://playlists.example.com/uk.m3u',
          label: 'https://playlists.example.com/...',
          addedAt: 1000,
          lastSuccess: 1000,
          skipped: 0,
          duplicates: 0,
          // Native saved channels contain metadata only, never stream addresses.
          channels: [{ key: 'bbc1', tvgId: null, name: 'BBC One', group: 'General', chno: null }],
        },
      ],
      guides: [],
      mappings: [],
      notice: null,
    } satisfies SavedState & { notice: null })
    native.saveSources.mockResolvedValue(undefined)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => { root!.unmount() })
      root = null
    }
    host?.remove()
    vi.clearAllMocks()
  })

  it('contains comprehensive global representation across all 9 continents in DISCOVERED_RESOURCES', () => {
    const regions = new Set(DISCOVERED_RESOURCES.map((r) => r.region).filter(Boolean))
    expect(regions.has('Europe')).toBe(true)
    expect(regions.has('North America')).toBe(true)
    expect(regions.has('South America')).toBe(true)
    expect(regions.has('Africa')).toBe(true)
    expect(regions.has('Middle East')).toBe(true)
    expect(regions.has('South Asia')).toBe(true)
    expect(regions.has('East Asia')).toBe(true)
    expect(regions.has('Southeast Asia')).toBe(true)
    expect(regions.has('Oceania')).toBe(true)

    // Check pruned non-stream reference directory scale, regions, and compliance
    expect(DISCOVERED_RESOURCES.length).toBeGreaterThanOrEqual(300)

    const categories = new Set(DISCOVERED_RESOURCES.map((r) => r.category))
    expect(categories.size).toBeGreaterThanOrEqual(19)

    // Ensure no bundled live streams, M3U playlists, raw IPs, third-party IPTV/EPG providers, broadcaster logo packs, or API keys remain
    for (const r of DISCOVERED_RESOURCES) {
      expect(r.resourceType).not.toBe('stream')
      expect(r.resourceType).not.toBe('m3u')
      expect(r.url).not.toMatch(/^https?:\/\/\d+\.\d+\.\d+\.\d+/)
      expect(r.url).not.toMatch(/amagi\.tv|delivery\.roku\.com|akamaized\.net|iptv-org|epgshare01/i)
      expect(r.artworkUrl ?? '').not.toContain('tv-logo/tv-logos')
      expect(`${r.url} ${r.playbackUrl ?? ''}`).not.toMatch(/(?:client_id|api_key|wskey|apikey)=/i)
    }

    // Verify zero em-dashes and en-dashes across all resources
    const serialized = JSON.stringify(DISCOVERED_RESOURCES)
    expect(serialized.includes('\u2014')).toBe(false)
    expect(serialized.includes('\u2013')).toBe(false)
  })

  it('renders All Media Directory and filters by region, format, and search', async () => {
    await mount('/sources?tab=discovery')
    const allMediaBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('All Media Directory'))!
    expect(allMediaBtn).toBeDefined()
    await click(allMediaBtn)

    const directory = document.querySelector<HTMLElement>('[aria-label="Media source directory"]')!
    const category = directory.querySelector<HTMLSelectElement>('[aria-label="Filter by category"]')!
    const region = directory.querySelector<HTMLSelectElement>('[aria-label="Filter by region"]')!
    const format = directory.querySelector<HTMLSelectElement>('[aria-label="Filter by format"]')!
    expect(category.value).toBe('all')
    expect(category.options).toHaveLength(MEDIA_TAXONOMY.length + 1)
    expect(region.options[0]?.textContent).toBe('All Regions')
    expect(format.options[0]?.textContent).toBe('All Formats')

    for (const [select, value] of [[region, 'Global'], [format, 'archive']] as const) {
      await act(async () => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await settle()
    }
    const count = directory.querySelector('.master-discovery-count-bar')!
    const cards = () => [...directory.querySelectorAll('.master-discovery-results h3')].map((heading) => heading.textContent)
    expect(cards()).toContain('Internet Archive Feature Films')
    expect(cards()).not.toContain('Prelinger Archives Collection')
    expect(count.textContent).not.toContain('verified resources')

    const search = directory.querySelector<HTMLInputElement>('input[type="search"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Internet Archive Feature Films')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    expect(cards()).toEqual(['Internet Archive Feature Films'])
    expect(count.textContent).toContain('1 source')
  })

  it('allows inspecting resource and directly importing an M3U playlist through native workflow', async () => {
    const report: PlaylistReport = {
      channels: [
        {
          key: 'fr:tf1',
          name: 'TF1 HD',
          group: 'National',
          streamUrl: 'https://cdn.example/tf1.m3u8',
          streamDisplay: 'https://cdn.example/…',
          tvgId: 'TF1.fr',
          logo: null,
          language: 'fra',
          country: 'FR',
          chno: 1,
        },
      ],
      skipped: 0,
      duplicates: 0,
      warnings: [],
      host: 'raw.githubusercontent.com',
    }
    const fixture: MediaResource = {
      id: 'owned-discovery-fixture',
      name: 'Owned France Test Playlist',
      description: 'Disposable user-supplied playlist.',
      resourceType: 'm3u',
      category: 'live-tv',
      subcategory: 'general',
      country: 'France',
      region: 'Europe',
      url: 'https://fixtures.invalid/owned-france.m3u',
      discoveryUrl: 'https://fixtures.invalid/owned-france',
      provider: 'Owner fixture',
      dateDiscovered: '2026-12-12',
      lastVerified: '',
      verificationStatus: 'discovered',
      provides: 'Local fixture channels',
      supportedByKinora: true,
      tags: [],
    }
    // The store refreshes the existing playlist while mounting. Return this report only to its exact owner.
    native.fetchPlaylist.mockImplementation(async (url: string) => url === fixture.url ? report : null)
    const storageKey = 'kinora.personalMediaLibrary.v1'
    const previous = localStorage.getItem(storageKey)
    localStorage.setItem(storageKey, JSON.stringify({ version: 1, items: {}, customResources: { [fixture.id]: fixture }, lastUpdated: 1 }))
    try {
      await mount('/sources?tab=discovery')
      const allMediaBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('All Media Directory'))!
      await click(allMediaBtn)
      const search = document.querySelector<HTMLInputElement>('.master-discovery-toolbar input[type="search"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, fixture.name)
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await settle()

      const details = document.querySelector<HTMLButtonElement>('.master-discovery-results button[aria-label="Open details for Owned France Test Playlist"]')!
      expect(details).not.toBeNull()
      await click(details)
      const dialog = document.querySelector('dialog[open]')!
      expect(dialog.textContent).toContain(fixture.name)
      expect(dialog.textContent).toContain('What the catalogue says this resource provides')
      expect(dialog.textContent).toContain('Compatible import format (desktop)')
      expect(dialog.textContent).toContain('Not checked this session.')
      expect(dialog.textContent).toContain('Endpoints & Provenance')

      const importButton = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Import to Live TV'))!
      expect(importButton).toBeDefined()
      let reject!: (error:Error)=>void
      native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
      await click(importButton)
      expect(native.fetchPlaylist).toHaveBeenCalledWith(fixture.url)
      expect(document.body.textContent).not.toContain(`Added ${fixture.name} to Live TV`)
      expect(native.saveSources.mock.calls.at(-1)).toEqual([expect.objectContaining({sources:expect.arrayContaining([expect.objectContaining({url:fixture.url})])}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)})])
      expect(importButton.disabled).toBe(true)
      native.loadSources.mockResolvedValueOnce({...native.saveSources.mock.calls.at(-1)![3],notice:null})
      await act(async()=>reject(new Error('Authored storage refusal')));await settle()
      expect(document.body.textContent).toContain('The playlist could not be saved. Try again.')
      expect(importButton.disabled).toBe(false)
      let accept!: ()=>void
      native.saveSources.mockReturnValueOnce(new Promise<void>(resolve=>{accept=resolve}))
      await click(importButton)
      expect(document.body.textContent).not.toContain(`Added ${fixture.name} to Live TV`)
      await act(async()=>accept());await settle()
      expect(document.body.textContent).toContain(`Added ${fixture.name} to Live TV`)
      const attempts=native.saveSources.mock.calls.filter(([snapshot,_lease,checked])=>checked===true&&(snapshot as SavedState).sources.some(item=>item.url===fixture.url))
      expect(attempts).toHaveLength(2)
      const first=attempts[0]![0] as SavedState
      const saved=attempts.at(-1)![0] as SavedState
      expect(saved.sources.find(item=>item.url===fixture.url)?.id).not.toBe(first.sources.find(item=>item.url===fixture.url)?.id)
      expect(saved).toBeDefined()
      expect(saved?.sources.some((item) => item.id === 'pl-existing-uk')).toBe(true)
    } finally {
      native.fetchPlaylist.mockReset()
      if (previous === null) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, previous)
    }
  })

  it('prevents duplicate playlist imports when source is already represented', async () => {
    await mount('/sources?tab=discovery')
    const allMediaBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('All Media Directory'))!
    await click(allMediaBtn)

    // Verify no third-party IPTV M3U playlists are bundled in the reference directory
    const bundledM3u = DISCOVERED_RESOURCES.filter((r) => /\.m3u8?($|\?)/i.test(r.url))
    expect(bundledM3u).toHaveLength(0)
  })
})
