// Render the real, committed local-profile catalogue without substituting its
// channel projection. The static HTML fixtures do not run the owner effects.
import { act, useLayoutEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistSource } from './playlists'
import { seedProfileRegistryFixture } from './profileRegistry.fixture'
import { ProfileProvider, useProfiles } from './profiles'
import { StoreProvider, useStore } from './store'

const actualWindow = window

export async function renderMountedCatalogue(path: string, route: string, element: ReactNode,
  playlists: PlaylistSource[], demo = false, verifyInitialPresentation = false): Promise<string> {
  // Other static tests intentionally replace window. Only this mount gets the
  // actual DOM window and restores the previous one before returning.
  const priorWindow = globalThis.window
  const actScope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const hadAct = Object.hasOwn(actScope, 'IS_REACT_ACT_ENVIRONMENT')
  const priorAct = actScope.IS_REACT_ACT_ENVIRONMENT
  const previousStorage: Array<[string, string]> = []
  let storageTouched = false
  let host: HTMLDivElement | undefined
  let root: Root | undefined
  const ids = playlists.flatMap(source => source.channels.map(channel => channel.id))
  const names = playlists.flatMap(source => source.channels.map(channel => channel.name))
  const receipts: Array<{ ready: boolean; owner: boolean; visible: boolean[]; text: string }> = []
  function Probe() {
    const store = useStore()
    const profile = useProfiles()
    const ready = store.userPreferences.readAuthorityReady
    const projection = store.homeChannelPreferenceProjection
    const visible = ids.map(id => projection?.resolveMember(id).status === 'visible')
    const owner = profile.isProfileOwnershipCurrent() && profile.getProfileOwnershipSnapshot()?.profileId === 'default'
    // Capture the actual committed DOM for this exact render snapshot, before
    // parent owner layout effects schedule the next render.
    useLayoutEffect(() => {
      receipts.push({ ready, owner, visible, text: host?.textContent ?? '' })
    })
    return <Routes><Route path={route} element={element} /></Routes>
  }
  try {
    globalThis.window = actualWindow
    actScope.IS_REACT_ACT_ENVIRONMENT = true
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      const value = key === null ? null : localStorage.getItem(key)
      if (key !== null && value !== null) previousStorage.push([key, value])
    }
    host = document.createElement('div')
    document.body.append(host)
    const mountedRoot = root = createRoot(host)
    storageTouched = true
    localStorage.clear()
    seedProfileRegistryFixture()
    await act(async () => {
      mountedRoot.render(<MemoryRouter initialEntries={[path]}><ProfileProvider>
        <StoreProvider initialPlaylists={playlists} initialDemo={demo}>
          <ToastProvider><Probe /></ToastProvider>
        </StoreProvider>
      </ProfileProvider></MemoryRouter>)
    })
    expect(ids.length).toBeGreaterThan(0)
    expect(receipts[0]?.ready).toBe(false)
    expect(receipts[0]?.visible).toEqual(ids.map(() => false))
    if (verifyInitialPresentation) {
      for (const name of names) expect(receipts[0]?.text).not.toContain(name)
    }
    expect(receipts.at(-1)?.owner).toBe(true)
    expect(receipts.at(-1)?.ready).toBe(true)
    expect(receipts.at(-1)?.visible).toEqual(ids.map(() => true))
    return host.innerHTML
  } finally {
    try {
      if (root) await act(async () => root?.unmount())
    } finally {
      try {
        host?.remove()
      } finally {
        try {
          if (storageTouched) {
            localStorage.clear()
            for (const [key, value] of previousStorage) localStorage.setItem(key, value)
          }
        } finally {
          globalThis.window = priorWindow
          if (hadAct) actScope.IS_REACT_ACT_ENVIRONMENT = priorAct
          else delete actScope.IS_REACT_ACT_ENVIRONMENT
        }
      }
    }
  }
}
