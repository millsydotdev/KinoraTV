// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { getBookshelfStorageKey } from '../state/bookshelf'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { StoreProvider } from '../state/store'
import { LocalMediaProvider } from '../state/localMedia'
import * as native from '../lib/native'
import { DiscoverScreen } from './DiscoverScreen'

vi.mock('../lib/native', async (original) => ({
  ...await original<typeof native>(),
  getLocalMediaCatalogue: vi.fn(),
}))

const shelfKey = getBookshelfStorageKey('default')
const peerShelfKey = getBookshelfStorageKey('peer')
const cachedBook = (id: string, title: string) => ({
  id, title, author: 'Fixture reader', format: 'epub',
  addedAt: '2026-06-01T00:00:00.000Z', lastOpenedAt: '2026-06-01T00:00:00.000Z',
  hasCachedFile: true,
})
const emptyLocal: native.LocalMediaCatalogue = { movies: [], series: [], totalMediaBytes: 0 }
let switchProfile: ((id: string) => void) | undefined
function ProfileSwitchCapture() {
  switchProfile = useProfiles().switchProfile
  return <DiscoverScreen />
}
const app = () => (
  <MemoryRouter initialEntries={['/discover?type=books']}>
    <ProfileProvider><StoreProvider initialDemo={false}><LocalMediaProvider><ToastProvider>
      <ProfileSwitchCapture />
    </ToastProvider></LocalMediaProvider></StoreProvider></ProfileProvider>
  </MemoryRouter>
)

beforeEach(() => {
  localStorage.clear()
  seedProfileRegistryFixture('peer')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.mocked(native.getLocalMediaCatalogue).mockResolvedValue(emptyLocal)
  switchProfile = undefined
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

async function mount() {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(app()))
  return { host, root }
}

it('distinguishes an unreadable bookshelf from a genuinely empty current shelf', async () => {
  localStorage.setItem(shelfKey, '{broken shelf bytes')
  const { host, root } = await mount()
  try {
    expect(host.textContent).toContain('Bookshelf unavailable')
    expect(host.textContent).toContain('This does not confirm that your Bookshelf is empty.')
    expect(host.textContent).not.toContain('Your Bookshelf is empty')
    expect(host.querySelector('[data-rail-id="discover-owned-media"]')).toBeNull()

    localStorage.setItem(shelfKey, '[]')
    await act(async () => host.querySelector<HTMLButtonElement>('.discover-bookshelf-unavailable button')!.click())
    expect(host.textContent).toContain('Your Bookshelf is empty')
    expect(host.textContent).not.toContain('Bookshelf unavailable')
    expect(host.querySelector<HTMLAnchorElement>('.discover-bookshelf-empty a')?.getAttribute('href')).toBe('/books')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('retires prior-profile book rows and preserves the exact current owner route', async () => {
  localStorage.setItem(shelfKey, JSON.stringify([cachedBook('epub:default-private', 'Default shelf title')]))
  localStorage.setItem(peerShelfKey, JSON.stringify([cachedBook('epub:peer-owned', 'Peer shelf title')]))
  const { host, root } = await mount()
  try {
    const defaultLink = host.querySelector<HTMLAnchorElement>('.discover-owned-card')
    expect(defaultLink?.textContent).toContain('Default shelf title')
    expect(defaultLink?.getAttribute('href')).toMatch(/^\/books\?open=epub%3Adefault-private&openProfile=default&openEpoch=\d+$/)

    expect(switchProfile).toBeTypeOf('function')
    await act(async () => switchProfile?.('peer'))
    expect(host.textContent).toContain('Peer shelf title')
    expect(host.textContent).not.toContain('Default shelf title')
    expect(host.querySelector<HTMLAnchorElement>('.discover-owned-card')?.getAttribute('href')).toMatch(/^\/books\?open=epub%3Apeer-owned&openProfile=peer&openEpoch=\d+$/)

    await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: shelfKey, oldValue: null, newValue: '[]' })))
    expect(host.textContent).toContain('Peer shelf title')
    expect(host.textContent).not.toContain('Default shelf title')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})


it('does not mislabel a cached book filtered by the active profile as an unavailable cache', async () => {
  const registry = JSON.parse(localStorage.getItem('kinora.profiles.v1') ?? '[]') as Array<Record<string, unknown>>
  registry[0]!.isKids = true
  localStorage.setItem('kinora.profiles.v1', JSON.stringify(registry))
  localStorage.setItem(shelfKey, JSON.stringify([cachedBook('epub:filtered', 'Adult horror title')]))
  const { host, root } = await mount()
  try {
    expect(host.textContent).toContain('No books are available to open in this view')
    expect(host.textContent).not.toContain('No cached books are ready to open')
    expect(host.querySelector('[data-rail-id="discover-owned-media"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
