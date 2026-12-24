// @vitest-environment happy-dom
// User-supplied Source Index Discovery end to end: zero hardcoded third-party playlists,
// adding any GitHub/Markdown/JSON index URL, caching locally, filtering, and explicit import
// through the ordinary guarded playlist and XMLTV guide flows.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistChannel, PlaylistReport, SavedSource, SavedSourceIndex, SourceIndexReport } from '../lib/native'
import { StoreProvider } from '../state/store'
import { LiveTV } from './LiveTV'
import { Sources } from './Sources'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(() => true),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  fetchPlaylist: vi.fn(),
  readPlaylistFile: vi.fn(),
  loadGuide: vi.fn(),
  fetchGuide: vi.fn(),
  guideProgrammes: vi.fn(),
  fetchSourceIndex: vi.fn(),
  loadSourceIndexes: vi.fn(),
  saveSourceIndexes: vi.fn(),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sampleIndex: SourceIndexReport = {
  sourceUrl: 'https://github.com/example-org/public-broadcasts',
  resolvedUrl: 'https://raw.githubusercontent.com/example-org/public-broadcasts/main/README.md',
  title: 'Public Broadcasts',
  fetchedAt: Date.now(),
  skipped: 0,
  entries: [
    {
      id: 'idx-0',
      name: 'United Kingdom',
      url: 'https://lists.example.com/uk.m3u',
      kind: 'playlist',
      category: 'Countries',
      country: 'UK',
      channels: 24,
    },
    {
      id: 'idx-1',
      name: 'UK XMLTV Schedule',
      url: 'https://lists.example.com/uk.xml.gz',
      kind: 'guide',
      category: 'Guides',
      country: 'UK',
      channels: null,
    },
  ],
}

const channel = (key: string, name: string): PlaylistChannel => ({
  key,
  tvgId: null,
  name,
  group: 'News',
  logo: null,
  language: null,
  country: null,
  chno: null,
  streamUrl: 'https://cdn.example/live/1.m3u8',
  streamDisplay: 'https://cdn.example/...',
})

const report: PlaylistReport = {
  channels: [channel('name:1', 'News One'), channel('name:2', 'News Two')],
  skipped: 0,
  duplicates: 0,
  warnings: [],
  host: 'lists.example.com',
}

const saved: SavedSource = {
  id: 'pl-mine',
  name: 'My lineup',
  origin: 'url',
  url: 'https://playlists.example/list.m3u',
  label: 'https://playlists.example/...',
  addedAt: 1,
  lastSuccess: 1,
  skipped: 0,
  duplicates: 0,
  channels: [{ key: 'name:x', tvgId: null, name: 'Mine One', group: null, chno: null }],
}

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
              <Route path="/live" element={<LiveTV />} />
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
const text = () => document.body.textContent ?? ''

beforeEach(() => {
  localStorage.clear()
  for (const fn of Object.values(native)) fn.mockReset()
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockResolvedValue({ sources: [saved], guides: [], mappings: [], notice: null })
  native.saveSources.mockResolvedValue(undefined)
  native.fetchPlaylist.mockResolvedValue(report)
  native.loadGuide.mockResolvedValue(null)
  native.guideProgrammes.mockResolvedValue([])
  native.fetchGuide.mockResolvedValue({ channels: 10, programmes: 120, fetchedAt: Date.now(), warnings: [] })
  native.fetchSourceIndex.mockResolvedValue(sampleIndex)
  let savedIndexes: SavedSourceIndex[] = []
  native.loadSourceIndexes.mockImplementation(async () => structuredClone(savedIndexes))
  native.saveSourceIndexes.mockImplementation(async (indexes: SavedSourceIndex[]) => { savedIndexes = structuredClone(indexes) })
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  host.remove()
  document.body.replaceChildren()
})

describe('User-supplied Source Index Discovery', () => {
  it('ships with zero hardcoded third-party playlists and never auto-fetches remote indexes', async () => {
    await mount('/sources?tab=discovery')
    expect(native.loadSourceIndexes).toHaveBeenCalledTimes(1)
    expect(native.fetchSourceIndex).not.toHaveBeenCalled()
    expect(text()).toContain('zero hardcoded third-party playlists')
    expect(text()).toContain('No source indexes added yet')
  })

  it('adds a GitHub source index, saves it natively, reopens it and imports a playlist', async () => {
    await mount('/sources?tab=discovery')

    const input = document.querySelector<HTMLInputElement>('#source-index-url-input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'https://github.com/example-org/public-broadcasts',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const form = document.querySelector<HTMLFormElement>('.source-index-form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await settle()

    expect(native.fetchSourceIndex).toHaveBeenCalledWith('https://github.com/example-org/public-broadcasts')
    expect(text()).toContain('Public Broadcasts')
    expect(text()).toContain('United Kingdom')
    expect(text()).toContain('UK XMLTV Schedule')
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(native.saveSourceIndexes).toHaveBeenCalledWith([expect.objectContaining({ id: expect.any(String), ...sampleIndex })])
    await act(async () => root!.unmount())
    host.remove()
    await mount('/sources?tab=discovery')
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(1)
    expect(native.loadSourceIndexes).toHaveBeenCalledTimes(2)
    expect(text()).toContain('Public Broadcasts')
    expect(text()).toContain('United Kingdom')

    // Click Import on United Kingdom playlist
    const importButtons = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Import',
    )
    expect(importButtons.length).toBeGreaterThan(0)
    await act(async () => {
      importButtons[0]!.click()
    })
    await settle()

    expect(native.fetchPlaylist).toHaveBeenCalledWith('https://lists.example.com/uk.m3u')
    expect(text()).toContain('Imported')
  })
})
