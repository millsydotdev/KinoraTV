// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { createSource, toSaved, type PlaylistSource } from '../state/playlists'
import type { PlaylistReport } from '../lib/native'
import { Sources } from './Sources'

const native = vi.hoisted(() => ({ inNativeShell: vi.fn(() => true), loadSources: vi.fn(), saveSources: vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  inNativeShell: native.inNativeShell,
  loadSources: native.loadSources,
  saveSources: native.saveSources,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const report: PlaylistReport = {
  channels: [{ key: 'fixture-channel', tvgId: 'fixture-channel', name: 'Fixture channel', group: 'News', logo: null,
    language: null, country: null, chno: null, streamUrl: 'https://fixture.example/live.m3u8', streamDisplay: 'https://fixture.example/…' }],
  skipped: 0, duplicates: 0, warnings: [], host: 'fixture.example',
}
const playlist: PlaylistSource = createSource('source-removal-owner', {
  name: 'Owned fixture playlist', origin: 'file', url: null, label: 'fixture.m3u',
}, report, 1000)

function SwitchProfile() {
  const { switchProfile } = useProfiles()
  return <button type="button" onClick={() => switchProfile('guest')}>Switch to guest</button>
}

it.each([
  { outcome: 'saved', reject: false },
  { outcome: 'failed', reject: true },
])('does not publish a playlist-removal $outcome result after its confirming profile is replaced', async ({ reject }) => {
  const saved = new Map<string, string>()
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('kinora.')) saved.set(key, localStorage.getItem(key)!)
  }
  for (const key of saved.keys()) localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([
    { id: 'owner', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'guest', name: 'Guest', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem('kinora.active_profile.v1', 'owner')

  let settleRemoval!: (reject?: boolean) => void
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockReset().mockResolvedValue({ sources: [toSaved(playlist)], guides: [], mappings: [], notice: null })
  native.saveSources.mockReset().mockImplementation(async (savedState: { sources: PlaylistSource[] }) => {
    if (savedState.sources.length === 0) await new Promise<void>((resolve, rejectSave) => {
      settleRemoval = (shouldReject = false) => shouldReject ? rejectSave(new Error('fixture save refused')) : resolve()
    })
  })

  const host = document.body.appendChild(document.createElement('div'))
  const root: Root = createRoot(host)
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((entry) => entry.textContent?.trim() === label)!
  const click = (label: string) => act(async () => button(label).click())

  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/sources']}>
        <ProfileProvider><StoreProvider initialPlaylists={[playlist]}><ToastProvider>
          <SwitchProfile />
          <Sources />
        </ToastProvider></StoreProvider></ProfileProvider>
      </MemoryRouter>,
    ))
    await act(async () => host.querySelector<HTMLButtonElement>('.source-main')!.click())
    await click('Remove')
    await click('Remove source')
    await vi.waitFor(() => expect(settleRemoval).toBeTypeOf('function'))
    await click('Switch to guest')
    await act(async () => settleRemoval(reject))
    expect(host.textContent).not.toContain('Removed Owned fixture playlist and its channels')
    expect(host.textContent).not.toContain('Could not save the removal. The playlist and saved items are unchanged.')
  } finally {
    settleRemoval?.()
    await act(async () => root.unmount())
    host.remove()
    for (const key of Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)) {
      if (key.startsWith('kinora.')) localStorage.removeItem(key)
    }
    for (const [key, value] of saved) localStorage.setItem(key, value)
    vi.restoreAllMocks()
  }
})
