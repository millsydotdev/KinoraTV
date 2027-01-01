// @vitest-environment happy-dom
// A bundled guide can become durable even when its checked-save reply is uncertain.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { GuideSummary, PlaylistChannel, PlaylistReport, SavedState } from '../lib/native'
import { StoreProvider } from '../state/store'
import { AddSource } from './Sources'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(() => true),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  fetchPlaylist: vi.fn(),
  fetchGuide: vi.fn(),
  removeGuide: vi.fn(),
}))
vi.mock('../lib/native', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/native')>()), ...native }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const channel: PlaylistChannel = {
  key: 'fixture:one', tvgId: 'fixture:one', name: 'Fixture Channel', group: 'Fixture',
  logo: null, language: null, country: null, chno: 1, streamUrl: 'https://streams.example/one',
  streamDisplay: 'https://streams.example/…',
}
const report: PlaylistReport = {
  channels: [channel], skipped: 0, duplicates: 0, warnings: [], host: 'lists.example',
  epgUrls: ['https://guides.example/list.xml'],
}
const guide: GuideSummary = {
  publication: 'a'.repeat(32), channels: 1, programmes: 1, first: 1, last: 2,
  fetchedAt: 3, skipped: 0, duplicates: 0, warnings: [],
}

let root: Root
let host: HTMLDivElement
let durable: SavedState

const text = () => host.textContent ?? ''
const button = (label: string) => {
  const value = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim().includes(label))
  if (!value) throw new Error(`Missing button ${label}: ${text().slice(0, 240)}`)
  return value
}
const click = (target: HTMLElement) => act(async () => { target.click() })
async function typeUrl(value: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="url"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  localStorage.clear()
  durable = { sources: [], guides: [], mappings: [], xtreamSources: [] }
  native.loadSources.mockReset().mockImplementation(async () => ({ ...structuredClone(durable), notice: null }))
  native.saveSources.mockReset().mockImplementation(async (next: SavedState) => {
    if (native.saveSources.mock.calls.length === 1) {
      durable = structuredClone(next)
      return
    }
    // The save may have reached storage despite a lost/refused reply. Return a
    // different document on the exact read-back so the store must require recovery.
    durable = { ...structuredClone(next), sources: next.sources.map((row) => ({ ...row, name: `${row.name} changed elsewhere` })) }
    throw new Error('Synthetic save reply lost after a peer write')
  })
  native.fetchPlaylist.mockReset().mockResolvedValue(report)
  native.fetchGuide.mockReset().mockResolvedValue(guide)
  native.removeGuide.mockReset().mockResolvedValue(undefined)
})
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  host?.remove()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('bundled XMLTV checked-add feedback', () => {
  it('requires verification after an uncertain guide receipt without claiming guide failure or success', async () => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/sources/add']}>
          <ToastProvider>
            <StoreProvider>
              <Routes><Route path="/sources/add" element={<AddSource />} /><Route path="/sources" element={<div>Sources ready</div>} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    await typeUrl('https://lists.example/list.m3u')
    await click(button('Scan & Validate'))
    expect(text()).toContain('Playlist read: 1 channel')
    await click(button('Continue'))
    const bundled = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    await act(async () => { bundled.click() })
    expect(bundled.checked).toBe(true)
    await click(button('Add Source'))

    expect(native.saveSources).toHaveBeenCalledTimes(2)
    expect(native.fetchGuide).toHaveBeenCalledWith(expect.stringMatching(/^gd-/), 'https://guides.example/list.xml')
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(text()).toMatch(/could not be verified|restart/i)
    const toast = host.querySelector('.toasts')?.textContent ?? ''
    expect(toast).toMatch(/could not be verified|restart/i)
    expect(toast).not.toContain('bundled XMLTV guide could not be saved')
    expect(toast).not.toContain('Imported bundled TV guide')
  })
})
