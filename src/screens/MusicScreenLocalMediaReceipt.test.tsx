// @vitest-environment happy-dom
import { act, useEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalLibrary, LocalMediaCatalogue } from '../lib/native'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { LocalMediaProvider, useLocalMedia } from '../state/localMedia'
import { StoreProvider, useStore } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { MusicScreen } from './MusicScreen'

const bridge = vi.hoisted(() => ({
  getLocalLibraries: vi.fn(),
  getLocalMediaCatalogue: vi.fn(),
  getStorageVolumesInfo: vi.fn(),
  listen: vi.fn(),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...bridge,
}))
vi.mock('../components/MediaCategoryPage', () => ({
  MediaCategoryPage: ({ customBannerHero }: { customBannerHero: ReactNode }) => <>{customBannerHero}</>,
}))

const library: LocalLibrary = {
  id: 'fixture-music-owner', name: 'Disposable authored fixture', mediaType: 'music',
  folders: ['/fixture/disposable/music'], lastScannedAt: 1, autoScan: false, scanIntervalHours: 24,
}
const track = {
  id: 'fixture-local-track', libraryId: library.id, title: 'Disposable fixture track', artist: 'Fixture artist',
  album: null, trackNumber: 1, durationSecs: 30, format: 'wav' as const,
  streamUrl: 'kstream://localhost/local/fixture-local-track/stream',
}
const catalogue: LocalMediaCatalogue = { movies: [], series: [], music: [track], totalMediaBytes: 0 }

function Capture() {
  const store = useStore()
  const profiles = useProfiles()
  const local = useLocalMedia()
  const [, setParams] = useSearchParams()
  const location = useLocation()
  const snapshot = profiles.getProfileOwnershipSnapshot()
  return <>
    <MusicScreen />
    <button type="button" onClick={() => profiles.switchProfile('peer')}>Switch peer</button>
    <button type="button" onClick={() => profiles.switchProfile('default')}>Switch owner</button>
    <button type="button" onClick={() => snapshot && setParams({
      folder: library.id, play: track.id, musicProfile: snapshot.profileId, musicEpoch: String(snapshot.epoch),
    }, { replace: true })}>Install current intent</button>
    <output data-testid="current-audio">{store.mediaLibrary.currentAudio?.id ?? ''}</output>
    <output data-testid="music-search">{location.search}</output>
    <output data-testid="local-receipt">{JSON.stringify({
      catalogueStatus: local.catalogueStatus, librariesStatus: local.librariesStatus,
      catalogueHasReceipt: local.catalogueHasReceipt, catalogueRevision: local.catalogueRevision,
      librariesRevision: local.librariesRevision,
      current: local.isIndexReceiptCurrent(local.catalogueRevision, local.librariesRevision),
      trackIds: local.catalogue.music?.map(row => row.id) ?? [],
    })}</output>
  </>
}

function InstallInitialIntent() {
  const profiles = useProfiles()
  const [, setParams] = useSearchParams()
  const snapshot = profiles.getProfileOwnershipSnapshot()
  const installed = useRef(false)
  useEffect(() => {
    if (!snapshot || installed.current) return
    installed.current = true
    setParams({ folder: library.id, play: track.id, musicProfile: snapshot.profileId, musicEpoch: String(snapshot.epoch) }, { replace: true })
  }, [setParams, snapshot?.epoch, snapshot?.profileId])
  return <Capture />
}

function app() {
  return <MemoryRouter initialEntries={['/music']}>
    <ProfileProvider><StoreProvider initialDemo={false}><LocalMediaProvider><ToastProvider>
      <InstallInitialIntent />
    </ToastProvider></LocalMediaProvider></StoreProvider></ProfileProvider>
  </MemoryRouter>
}

beforeEach(() => {
  bridge.getLocalLibraries.mockReset()
  bridge.getLocalMediaCatalogue.mockReset()
  bridge.getStorageVolumesInfo.mockReset()
  bridge.listen.mockReset().mockResolvedValue(() => {})
  bridge.getStorageVolumesInfo.mockResolvedValue(null)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  seedProfileRegistryFixture('peer')
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  clearProfileRegistryFixture()
})

it('publishes the real current native index receipt without reviving an A-to-B-to-A retired Music intent', async () => {
  let resolveLibraries!: (value: LocalLibrary[]) => void
  let resolveCatalogue!: (value: LocalMediaCatalogue) => void
  bridge.getLocalLibraries.mockImplementationOnce(() => new Promise(resolve => { resolveLibraries = resolve }))
  bridge.getLocalMediaCatalogue.mockImplementationOnce(() => new Promise(resolve => { resolveCatalogue = resolve }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const output = (selector: string) => host.querySelector<HTMLOutputElement>(selector)!
  const click = async (label: string) => {
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label)
    if (!button) throw new Error(`Missing ${label}`)
    await act(async () => button.click())
  }
  try {
    await act(async () => root.render(app()))
    expect(output('[data-testid="music-search"]').textContent).toContain('musicProfile=default')
    expect(JSON.parse(output('[data-testid="local-receipt"]').textContent!).catalogueStatus).toBe('checking')

    await click('Switch peer')
    await click('Switch owner')
    expect(output('[data-testid="music-search"]').textContent).toBe('')

    await act(async () => {
      resolveLibraries([library])
      resolveCatalogue(catalogue)
      await Promise.resolve()
      await Promise.resolve()
    })
    const receipt = JSON.parse(output('[data-testid="local-receipt"]').textContent!)
    expect(receipt).toMatchObject({
      catalogueStatus: 'ready', librariesStatus: 'ready', catalogueHasReceipt: true,
      current: true, trackIds: [track.id],
    })
    expect(receipt.catalogueRevision).toBeGreaterThan(0)
    expect(receipt.librariesRevision).toBeGreaterThan(0)
    expect(output('[data-testid="current-audio"]').textContent).toBe('')
    expect(output('[data-testid="music-search"]').textContent).toBe('')

    await click('Install current intent')
    expect(output('[data-testid="current-audio"]').textContent).toBe(track.id)
    expect(output('[data-testid="music-search"]').textContent).toContain(`folder=${library.id}`)
    expect(output('[data-testid="music-search"]').textContent).not.toContain('play=')
    expect(output('[data-testid="music-search"]').textContent).not.toContain('musicProfile=')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
