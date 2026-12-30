// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistReport, SavedState } from '../lib/native'
import { createSource, toSaved } from '../state/playlists'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { Sources } from './Sources'

const native = vi.hoisted(() => ({ inNativeShell: vi.fn(() => true), loadSources: vi.fn(), saveSources: vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  inNativeShell: native.inNativeShell,
  loadSources: native.loadSources,
  saveSources: native.saveSources,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const report: PlaylistReport = { channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'fixture.example' }
const source = createSource('pl-receipt-feedback', {
  name: 'Receipt feedback fixture', origin: 'file', url: null, label: 'fixture.m3u',
}, report, 1000)
const foreign = createSource('pl-unrelated-receipt', {
  name: 'Unrelated receipt fixture', origin: 'file', url: null, label: 'other.m3u',
}, report, 2000)

it('shows neutral restart guidance for an unconfirmed playlist removal', async () => {
  const saved = new Map<string, string>()
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)!
    if (key.startsWith('kinora.')) saved.set(key, localStorage.getItem(key)!)
  }
  for (const key of saved.keys()) localStorage.removeItem(key)

  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockReset().mockImplementation(async (options?: { receiptOnly?: boolean }) => ({
    sources: options?.receiptOnly ? [toSaved(source), toSaved(foreign)] : [toSaved(source)],
    guides: [], mappings: [], xtreamSources: [], notice: null,
  }))
  native.saveSources.mockReset().mockImplementation(async (next: SavedState) => {
    if (next.sources.some((row) => row.id === source.id)) return
    throw new Error('Authored lost native reply with conflicting readback.')
  })

  const host = document.body.appendChild(document.createElement('div'))
  const root: Root = createRoot(host)
  const click = (label: string) => act(async () => {
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((entry) => entry.textContent?.trim() === label)
    expect(button, `button ${label}`).toBeDefined()
    button!.click()
  })
  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/sources']}>
        <ProfileProvider><StoreProvider initialPlaylists={[source]}><ToastProvider><Sources /></ToastProvider></StoreProvider></ProfileProvider>
      </MemoryRouter>,
    ))
    await act(async () => host.querySelector<HTMLButtonElement>('.source-main')!.click())
    await click('Remove')
    await click('Remove source')
    await vi.waitFor(() => expect(host.textContent).toContain('Playlist removal could not be verified. Restart Kinora to reload the exact saved sources before editing.'))
    expect(host.textContent).not.toContain('Guide removal could not be confirmed')
    expect(host.textContent).not.toContain('Could not save the removal. The playlist and saved items are unchanged.')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    for (const key of Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)) {
      if (key.startsWith('kinora.')) localStorage.removeItem(key)
    }
    for (const [key, value] of saved) localStorage.setItem(key, value)
    vi.restoreAllMocks()
  }
})
