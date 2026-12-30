// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistReport, SavedState } from '../lib/native'
import { createSource, toSaved, type PlaylistSource } from './playlists'
import { StoreProvider, useStore } from './store'

const native = vi.hoisted(() => ({ inNativeShell: vi.fn(() => true), loadSources: vi.fn(), saveSources: vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const report: PlaylistReport = {
  channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'fixture.example',
}

let source: PlaylistSource
let preimage: SavedState
let durable: SavedState
let readback: SavedState
let store: ReturnType<typeof useStore>
let root: Root
let host: HTMLDivElement
let loadOptions: Array<unknown>
let commitBeforeReplyLoss: boolean

function Probe() {
  store = useStore()
  return <output data-recovery>{store.sourceRestartRequired ?? ''}</output>
}

async function mount() {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => {
    root.render(<StoreProvider initialDemo={false} initialPlaylists={[source]}><Probe /></StoreProvider>)
  })
  await vi.waitFor(() => expect(store.restored).toBe(true))
  await vi.waitFor(() => expect(store.playlists.map(row => row.id)).toEqual([source.id]))
}

async function removeAndSettle() {
  let pending!: ReturnType<typeof store.removePlaylist>
  await act(async () => { pending = store.removePlaylist(source.id) })
  let result: Awaited<typeof pending> | undefined
  await act(async () => { result = await pending })
  return result
}

beforeEach(() => {
  localStorage.clear()
  source = createSource('pl-receipt-owned-fixture', {
    name: 'Receipt fixture playlist', origin: 'file', url: null, label: 'fixture.m3u',
  }, report, 1000)
  preimage = { sources: [toSaved(source)], guides: [], mappings: [], xtreamSources: [] }
  durable = structuredClone(preimage)
  readback = structuredClone(preimage)
  loadOptions = []
  commitBeforeReplyLoss = true
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockReset().mockImplementation(async (options?: unknown) => {
    loadOptions.push(options)
    const state = (options as { receiptOnly?: boolean } | undefined)?.receiptOnly ? readback : durable
    return { ...structuredClone(state), notice: null }
  })
  native.saveSources.mockReset().mockImplementation(async (next: SavedState) => {
    if (next.sources.some(row => row.id === source.id)) {
      durable = structuredClone(next)
      return
    }
    if (commitBeforeReplyLoss) durable = structuredClone(next)
    throw new Error('Authored lost native response after source removal.')
  })
})

afterEach(async () => {
  if (root) await act(async () => root.unmount())
  host?.remove()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('playlist removal exact receipt after a lost native reply', () => {
  it('accepts removal only after the exact postimage is read back', async () => {
    commitBeforeReplyLoss = true
    await mount()
    readback = { ...structuredClone(preimage), sources: [] }

    await expect(removeAndSettle()).resolves.toBe('saved')

    expect(loadOptions.some(option => (option as { receiptOnly?: boolean } | undefined)?.receiptOnly === true)).toBe(true)
    expect(durable.sources).toEqual([])
    expect(store.playlists).toEqual([])
    expect(store.sourceRestartRequired).toBeNull()
  })

  it('keeps the source and reports failure when readback proves the exact preimage remains', async () => {
    commitBeforeReplyLoss = false
    await mount()
    readback = structuredClone(preimage)

    await expect(removeAndSettle()).resolves.toBe('failed')

    expect(loadOptions.some(option => (option as { receiptOnly?: boolean } | undefined)?.receiptOnly === true)).toBe(true)
    expect(durable).toEqual(preimage)
    expect(store.playlists.map(row => row.id)).toEqual([source.id])
    expect(store.sourceRestartRequired).toBeNull()
  })

  it('requires restart when readback is neither the exact preimage nor the requested postimage', async () => {
    commitBeforeReplyLoss = true
    await mount()
    const foreign = createSource('pl-foreign-fixture', {
      name: 'Concurrent fixture playlist', origin: 'file', url: null, label: 'concurrent.m3u',
    }, report, 2000)
    readback = { ...structuredClone(preimage), sources: [toSaved(source), toSaved(foreign)] }

    await expect(removeAndSettle()).resolves.toBe('uncertain')

    expect(loadOptions.some(option => (option as { receiptOnly?: boolean } | undefined)?.receiptOnly === true)).toBe(true)
    expect(store.playlists.map(row => row.id)).toEqual([source.id])
    await vi.waitFor(() => expect(host.querySelector('.source-recovery-startup')).not.toBeNull())
    expect(host.textContent).toMatch(/Restart Kinora/i)
    expect(host.textContent).toContain('Playlist removal could not be verified. Restart Kinora to reload the exact saved sources before editing.')
  })
})
