// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { executeTransactionalRestore, type KinoraBackupPayload, type RestoreSelectionOptions } from '../lib/encryptedBackup'
import { localMusicFavouriteRef } from '../lib/localMusicFavourites'
import { usePersonalMediaLibrary, type PersonalMediaLibrary } from './mediaLibrary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ownerKey = 'kinora.personalMediaLibrary.v1'
const otherKey = ownerKey + '.other'
const a = 'la_8252273170699792745'
const b = 'la_7795123712881116492'
const aRef = localMusicFavouriteRef(a)!
const bRef = localMusicFavouriteRef(b)!
const source = DISCOVERED_RESOURCES[0]!
const originalWrite = localStorage.setItem.bind(localStorage)
const useFixtureWriter = (writer: typeof localStorage.setItem) => {
  Object.defineProperty(localStorage, 'setItem', { value: writer, configurable: true, writable: true })
}

describe('local-only track favourites in the existing Personal Media contract', () => {
  let root: Root
  let host: HTMLDivElement
  let shelf: PersonalMediaLibrary
  const render = (profileId = 'default') => act(async () => root.render(<Shelf profileId={profileId} />))
  const open = () => { root = createRoot(host) }
  function Shelf({ profileId }: { profileId: string }) {
    shelf = usePersonalMediaLibrary(profileId)
    return null
  }

  beforeEach(async () => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.append(host)
    open()
    await render()
  })

  afterEach(async () => {
    useFixtureWriter(originalWrite)
    await act(async () => root.unmount())
    host.remove()
  })

  it('keeps the scanner identity, avoids My Sources/sync, and reloads isolated profiles', async () => {
    await act(async () => shelf.toggleResourceFavourite(source.id))
    await act(async () => {
      expect(shelf.setLocalMusicFavourite(a, true)).toBe(true)
      expect(JSON.parse(localStorage.getItem(ownerKey)!).items[aRef]).toEqual({
        resourceId: aRef, isFavourite: true, addedAt: expect.any(Number),
      })
      expect(shelf.setLocalMusicFavourite('la_a_path_or_title', true)).toBe(false)
    })
    expect([...shelf.localMusicFavourites]).toEqual([a])
    expect(shelf.mySources.map((item) => item.resourceId)).toEqual([source.id])
    expect(shelf.isResourceFavourite(source.id)).toBe(true)
    expect(shelf.currentAudio).toBeNull()
    expect(shelf.audioQueue).toEqual([])
    const staleOwnerWriter = shelf.setLocalMusicFavourite

    await render('other')
    expect(shelf.localMusicFavourites.size).toBe(0)
    await act(async () => {
      expect(staleOwnerWriter(b, true)).toBe(false)
      expect(shelf.setLocalMusicFavourite(b, true)).toBe(true)
    })
    const owner = localStorage.getItem(ownerKey)
    const other = localStorage.getItem(otherKey)
    expect(owner).toContain(aRef)
    expect(owner).not.toContain(bRef)
    expect(other).toContain(bRef)
    expect(other).not.toContain(aRef)

    await act(async () => root.unmount())
    open()
    await render()
    expect([...shelf.localMusicFavourites]).toEqual([a])
    await act(async () => { expect(shelf.setLocalMusicFavourite(a, false)).toBe(true) })
    expect(shelf.localMusicFavourites.size).toBe(0)
    expect(shelf.mySources.map((item) => item.resourceId)).toEqual([source.id])
    expect(localStorage.getItem(otherKey)).toBe(other)
  })

  it('refuses an exact failed write without losing either the favourite or sibling records', async () => {
    await act(async () => {
      shelf.toggleResourceFavourite(source.id)
      expect(shelf.setLocalMusicFavourite(a, true)).toBe(true)
    })
    const before = localStorage.getItem(ownerKey)
    useFixtureWriter((key, value) => {
      if (key === ownerKey) throw new DOMException('Synthetic mutation refused', 'QuotaExceededError')
      originalWrite(key, value)
    })
    await act(async () => {
      expect(shelf.setLocalMusicFavourite(b, true)).toBe(false)
      expect(shelf.setLocalMusicFavourite(a, false)).toBe(false)
    })
    expect(localStorage.getItem(ownerKey)).toBe(before)
    expect([...shelf.localMusicFavourites]).toEqual([a])
    expect(shelf.mySources.map((item) => item.resourceId)).toEqual([source.id])
  })

  it('round-trips the existing v1 portable shelf and checked encrypted selection without a new key', async () => {
    await act(async () => { expect(shelf.setLocalMusicFavourite(a, true)).toBe(true) })
    const exported = shelf.exportPersonalLibrary()
    expect(JSON.parse(exported)).toMatchObject({
      app: 'Kinora', version: 1, items: { [aRef]: { resourceId: aRef, isFavourite: true } }, customResources: {},
    })
    expect(exported).not.toMatch(/filePath|streamUrl|kstream|http|customResource":/)
    await act(async () => {
      expect(shelf.setLocalMusicFavourite(a, false)).toBe(true)
    })
    expect(shelf.localMusicFavourites.size).toBe(0)
    await act(async () => { expect(shelf.importPersonalLibrary(exported)).toMatchObject({ success: true, count: 1 }) })
    expect([...shelf.localMusicFavourites]).toEqual([a])
    await act(async () => { expect(shelf.setLocalMusicFavourite(a, false)).toBe(true) })
    const originalShelf = localStorage.getItem(ownerKey)
    const selected: KinoraBackupPayload = {
      app: 'Kinora', version: 3, exportedAt: '2026-12-11T00:00:00Z',
      prefs: { fixture: true }, library: {}, personalMedia: exported, whatsNewSeen: ['fixture'],
    }
    const options: RestoreSelectionOptions = {
      restorePrefs: true, restoreLibrary: false, restoreSources: false, restoreBouquets: false,
      restoreSmartCollections: false, restorePersonalMedia: true,
    }
    let refuse = true
    useFixtureWriter((key, value) => {
      if (key === ownerKey && refuse) throw new DOMException('Synthetic backup write refused', 'QuotaExceededError')
      originalWrite(key, value)
    })
    let prefs: { fixture: boolean } = { fixture: false }
    const restore = () => executeTransactionalRestore(selected, options, {
      profileId: 'default', progressStorageKey: 'fixture-reading', aiVoiceStorageKey: 'fixture-voice',
      storage: localStorage,
      getPrefs: () => prefs, importPrefs: (next) => { prefs = next },
      getLibrary: () => ({}), importLibrary: () => {},
      importPersonalMedia: (json: string) => shelf.importPersonalLibrary(json).success,
      loadSources: async () => null, saveSources: async () => {},
      getLocalLibraries: async () => [], saveLocalLibrary: async () => {}, deleteLocalLibrary: async () => {},
      checkLocalPathsExist: async () => [], dvrGetConfig: async () => null, dvrSaveConfig: async () => {},
      dvrGetRules: async () => [], dvrSaveRule: async () => {}, dvrDeleteRule: async () => {},
    })
    await act(async () => {
      await expect(restore()).rejects.toMatchObject({ rollbackComplete: true })
    })
    expect(localStorage.getItem(ownerKey)).toBe(originalShelf)
    expect(localStorage.getItem('kinora.whats_new_seen.v1')).toBeNull()
    expect(shelf.localMusicFavourites.size).toBe(0)
    expect(prefs).toEqual({ fixture: false })

    refuse = false
    await act(async () => { await restore() })
    expect([...shelf.localMusicFavourites]).toEqual([a])
    expect(shelf.mySources).toEqual([])
    expect(prefs).toEqual({ fixture: true })
    expect(localStorage.getItem(otherKey)).toBeNull()
  })
})
